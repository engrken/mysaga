import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { randomUUID, createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
import { Pool } from "pg";
import { test } from "node:test";
import { createStaleLiveQuizSessionExpirer } from "../src/lib/live-quiz/session-maintenance-core.ts";
import { createLiveQuizEventStreamResponse } from "../src/lib/live-quiz/event-stream.ts";
import {
  LIVE_QUIZ_OUTBOX_CLAIM_SQL,
  LIVE_QUIZ_OUTBOX_MARK_PUBLISHED_SQL,
  LIVE_QUIZ_OUTBOX_SCHEDULE_RETRY_SQL,
  LIVE_QUIZ_OUTBOX_CLEANUP_SQL,
  LIVE_QUIZ_OUTBOX_DEAD_COUNT_SQL
} from "../src/lib/live-quiz/outbox-sql.ts";

const migrationPath = new URL("../prisma/migrations/20261220120000_live_quiz_foundation/migration.sql", import.meta.url);
const migrationSql = readFileSync(fileURLToPath(migrationPath), "utf8");

function requireDisposableDatabase() {
  assert.equal(
    process.env.LIVE_QUIZ_POSTGRES_INTEGRATION,
    "true",
    "This suite must run only in its dedicated disposable PostgreSQL CI job."
  );
  assert.ok(process.env.DATABASE_URL, "DATABASE_URL is required.");
  const databaseName = new URL(process.env.DATABASE_URL).pathname.replace(/^\//, "");
  assert.equal(
    databaseName,
    "saga_live_quiz_ci",
    "Refusing to run Live Quiz migration tests outside the dedicated saga_live_quiz_ci database."
  );
}

function id(prefix) {
  return `${prefix}_${randomUUID().replace(/-/g, "")}`;
}

async function insertSession(pool, input) {
  await pool.query(
    `INSERT INTO "LmsLiveQuizSession"
      ("id", "quizId", "schoolId", "hostTeacherId", "joinCodeHash", "status",
       "currentQuestionIndex", "settingsSnapshot", "questionSnapshot", "updatedAt")
     VALUES ($1, $2, $3, $4, $5, 'IN_PROGRESS', 0, $6::jsonb, $7::jsonb, NOW())`,
    [
      input.id,
      input.quizId,
      input.schoolId,
      input.hostTeacherId,
      createHash("sha256").update(input.id).digest("hex"),
      JSON.stringify({ questionSeconds: 20, speedBonusEnabled: true, maxSpeedBonusPoints: 50 }),
      JSON.stringify([
        { id: "question-1", questionType: "SINGLE_CHOICE", prompt: "Q1", points: 10 },
        { id: "question-2", questionType: "SINGLE_CHOICE", prompt: "Q2", points: 10 },
        { id: "question-3", questionType: "SINGLE_CHOICE", prompt: "Q3", points: 10 }
      ])
    ]
  );
}

async function insertParticipant(pool, participantId, sessionId, studentId) {
  await pool.query(
    `INSERT INTO "LmsLiveQuizParticipant" ("id", "sessionId", "studentId", "updatedAt")
     VALUES ($1, $2, $3, NOW())`,
    [participantId, sessionId, studentId]
  );
}

function createPostgresMaintenanceRunner(pool) {
  return async work => {
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      const tx = {
        async $queryRawUnsafe(query, ...values) {
          const result = await client.query(query, values);
          return result.rows;
        },
        lmsLiveQuizSession: {
          async update({ where, data }) {
            await client.query(
              `UPDATE "LmsLiveQuizSession"
               SET "status" = $2, "currentQuestionEndsAt" = $3,
                   "completedAt" = $4, "eventSequence" = $5, "updatedAt" = $4
               WHERE "id" = $1`,
              [where.id, data.status, data.currentQuestionEndsAt, data.completedAt, data.eventSequence]
            );
          }
        },
        lmsLiveQuizEvent: {
          async create({ data }) {
            await client.query(
              `INSERT INTO "LmsLiveQuizEvent"
                ("id", "sessionId", "sequence", "eventType", "payload", "createdAt")
               VALUES ($1, $2, $3, $4, $5::jsonb, NOW())`,
              [id("maintenance-event"), data.sessionId, data.sequence, data.eventType, JSON.stringify(data.payload)]
            );
          }
        }
      };
      const result = await work(tx);
      await client.query("COMMIT");
      return result;
    } catch (error) {
      await client.query("ROLLBACK").catch(() => undefined);
      throw error;
    } finally {
      client.release();
    }
  };
}

function createPostgresStreamStore(pool) {
  return {
    async countParticipants(sessionId) {
      const result = await pool.query(
        'SELECT COUNT(*)::int AS "count" FROM "LmsLiveQuizParticipant" WHERE "sessionId" = $1 AND "status" <> \'LEFT\'',
        [sessionId]
      );
      return result.rows[0].count;
    },
    async countConnectedParticipants(sessionId, presenceCutoff) {
      const result = await pool.query(
        'SELECT COUNT(*)::int AS "count" FROM "LmsLiveQuizParticipant" WHERE "sessionId" = $1 AND "status" = \'CONNECTED\' AND "lastSeenAt" >= $2',
        [sessionId, presenceCutoff]
      );
      return result.rows[0].count;
    },
    async findSession(sessionId, schoolId) {
      const result = await pool.query(
        'SELECT "id", "status", "currentQuestionIndex", "eventSequence" FROM "LmsLiveQuizSession" WHERE "id" = $1 AND "schoolId" = $2',
        [sessionId, schoolId]
      );
      return result.rows[0] ?? null;
    }
  };
}

async function readSseSnapshot(reader, expectedSequence) {
  const decoder = new TextDecoder();
  let buffer = "";
  while (true) {
    const { done, value } = await reader.read();
    assert.equal(done, false, `SSE stream closed before sequence ${expectedSequence} arrived.`);
    buffer += decoder.decode(value, { stream: true });
    for (const block of buffer.split(/\r?\n\r?\n/)) {
      const idLine = block.split(/\r?\n/).find(line => line.startsWith("id: "));
      if (idLine !== `id: ${expectedSequence}`) continue;
      const dataLine = block.split(/\r?\n/).find(line => line.startsWith("data: "));
      assert.ok(dataLine, "SSE snapshot must contain a data line.");
      return JSON.parse(dataLine.slice(6));
    }
  }
}

/**
 * Mirrors the persistence invariants used by the answer endpoint:
 * lock the session row, resolve an idempotency retry, enforce one answer per
 * participant/question, then atomically persist counters and two ordered events.
 */
async function submitAnswerThroughSessionLock(pool, input) {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const locked = await client.query(
      'SELECT "id" FROM "LmsLiveQuizSession" WHERE "id" = $1 AND "schoolId" = $2 FOR UPDATE',
      [input.sessionId, input.schoolId]
    );
    if (locked.rowCount !== 1) {
      await client.query("ROLLBACK");
      return { kind: "not-found" };
    }

    const byKey = await client.query(
      'SELECT "idempotencyKey", "sessionId", "participantId", "questionKey", "eventSequence" FROM "LmsLiveQuizAnswer" WHERE "idempotencyKey" = $1',
      [input.idempotencyKey]
    );
    if (byKey.rowCount) {
      const existing = byKey.rows[0];
      await client.query("COMMIT");
      return existing.sessionId === input.sessionId &&
        existing.participantId === input.participantId &&
        existing.questionKey === input.questionKey
        ? { kind: "replay", eventSequence: existing.eventSequence }
        : { kind: "idempotency-conflict" };
    }

    const existingForQuestion = await client.query(
      'SELECT "id" FROM "LmsLiveQuizAnswer" WHERE "participantId" = $1 AND "questionKey" = $2',
      [input.participantId, input.questionKey]
    );
    if (existingForQuestion.rowCount) {
      await client.query("COMMIT");
      return { kind: "question-conflict" };
    }

    const participant = await client.query(
      'SELECT "id" FROM "LmsLiveQuizParticipant" WHERE "id" = $1 AND "sessionId" = $2 AND "status" <> \'LEFT\' FOR UPDATE',
      [input.participantId, input.sessionId]
    );
    if (participant.rowCount !== 1) {
      await client.query("ROLLBACK");
      return { kind: "participant-not-found" };
    }

    const session = await client.query(
      'SELECT "eventSequence" FROM "LmsLiveQuizSession" WHERE "id" = $1',
      [input.sessionId]
    );
    const answerSequence = session.rows[0].eventSequence + 1;
    const leaderboardSequence = answerSequence + 1;
    const answerId = id("answer");
    await client.query(
      `INSERT INTO "LmsLiveQuizAnswer"
        ("id", "sessionId", "participantId", "questionKey", "idempotencyKey",
         "answerJson", "status", "serverReceivedAt", "eventSequence",
         "isCorrect", "gamePoints", "speedBonusPoints", "updatedAt")
       VALUES ($1, $2, $3, $4, $5, $6::jsonb, 'ACCEPTED', NOW(), $7, TRUE, 10, 0, NOW())`,
      [
        answerId,
        input.sessionId,
        input.participantId,
        input.questionKey,
        input.idempotencyKey,
        JSON.stringify({ selectedOptionId: "option-a" }),
        answerSequence
      ]
    );
    await client.query(
      `UPDATE "LmsLiveQuizParticipant"
       SET "lastSeenAt" = NOW(), "answerCount" = "answerCount" + 1,
           "correctCount" = "correctCount" + 1, "gamePoints" = "gamePoints" + 10,
           "updatedAt" = NOW()
       WHERE "id" = $1`,
      [input.participantId]
    );
    await client.query(
      'UPDATE "LmsLiveQuizSession" SET "eventSequence" = $2, "updatedAt" = NOW() WHERE "id" = $1',
      [input.sessionId, leaderboardSequence]
    );
    const acceptedCountResult = await client.query(
      `SELECT COUNT(*)::int AS "acceptedCount" FROM "LmsLiveQuizAnswer"
       WHERE "sessionId" = $1 AND "questionKey" = $2 AND "status" IN ('ACCEPTED', 'ACCEPTED_GRACE')`,
      [input.sessionId, input.questionKey]
    );
    const questionIndex = Number(input.questionKey.replace("question-", "")) - 1;
    await client.query(
      `INSERT INTO "LmsLiveQuizEvent" ("id", "sessionId", "sequence", "eventType", "payload")
       VALUES ($1, $2, $3, 'ANSWER_COUNT', $4::jsonb)`,
      [
        id("event"),
        input.sessionId,
        answerSequence,
        JSON.stringify({ questionIndex, acceptedCount: acceptedCountResult.rows[0].acceptedCount })
      ]
    );
    await client.query(
      `INSERT INTO "LmsLiveQuizEvent" ("id", "sessionId", "sequence", "eventType", "payload")
       VALUES ($1, $2, $3, 'LEADERBOARD_UPDATED', $4::jsonb)`,
      [
        id("event"),
        input.sessionId,
        leaderboardSequence,
        JSON.stringify({ questionIndex: 0 })
      ]
    );
    await client.query("COMMIT");
    return { kind: "created", eventSequence: answerSequence };
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

test("Live Quiz PostgreSQL multi-device, tenant, idempotency, and concurrency invariants", {
  skip: process.env.LIVE_QUIZ_POSTGRES_INTEGRATION !== "true"
}, async t => {
  requireDisposableDatabase();
  const pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 24 });

  try {
    // The CI database is dedicated and disposable. The only parent tables needed
    // for this migration are the primary keys referenced by its foreign keys.
    await pool.query(`
      CREATE TABLE "School" ("id" TEXT PRIMARY KEY);
      CREATE TABLE "User" ("id" TEXT PRIMARY KEY);
      CREATE TABLE "LmsQuiz" ("id" TEXT PRIMARY KEY);
    `);
    await pool.query(migrationSql);
    const leaderboardIndex = await pool.query(
      'SELECT indexname FROM pg_indexes WHERE schemaname = current_schema() AND indexname = $1',
      ["LmsLiveQuizParticipant_sessionId_gamePoints_correctCount_joinedAt_id_idx"]
    );
    assert.equal(leaderboardIndex.rowCount, 1, "The class leaderboard sort must use its dedicated index.");

    const schoolA = "school-a";
    const schoolB = "school-b";
    const teacherA = "teacher-a";
    const teacherB = "teacher-b";
    const quizA = "quiz-a";
    const quizB = "quiz-b";
    const sessionA = "session-a";
    const sessionB = "session-b";
    const studentIds = Array.from({ length: 22 }, (_, index) => `student-${index + 1}`);
    await pool.query(
      'INSERT INTO "School" ("id") VALUES ($1), ($2)',
      [schoolA, schoolB]
    );
    await pool.query(
      'INSERT INTO "User" ("id") SELECT value FROM unnest($1::text[]) AS value',
      [[teacherA, teacherB, ...studentIds, "student-outsider"]]
    );
    await pool.query(
      'INSERT INTO "LmsQuiz" ("id") VALUES ($1), ($2)',
      [quizA, quizB]
    );
    await insertSession(pool, {
      id: sessionA, quizId: quizA, schoolId: schoolA, hostTeacherId: teacherA
    });
    await insertSession(pool, {
      id: sessionB, quizId: quizB, schoolId: schoolB, hostTeacherId: teacherB
    });

    await t.test("tenant-scoped session and event queries do not cross school boundaries", async () => {
      const hiddenSession = await pool.query(
        'SELECT "id" FROM "LmsLiveQuizSession" WHERE "id" = $1 AND "schoolId" = $2',
        [sessionA, schoolB]
      );
      assert.equal(hiddenSession.rowCount, 0);

      await pool.query(
        `INSERT INTO "LmsLiveQuizEvent" ("id", "sessionId", "sequence", "eventType", "payload")
         VALUES ($1, $2, 1, 'SESSION_CREATED', $3::jsonb)`,
        [id("event"), sessionB, JSON.stringify({ questionCount: 3 })]
      );
      const tenantEvents = await pool.query(
        'SELECT "sequence" FROM "LmsLiveQuizEvent" WHERE "sessionId" = $1 ORDER BY "sequence"',
        [sessionA]
      );
      assert.deepEqual(tenantEvents.rows, []);

      const foreignParticipantId = "participant-foreign-school";
      await insertParticipant(pool, foreignParticipantId, sessionB, "student-outsider");
      const crossTenantAnswer = await submitAnswerThroughSessionLock(pool, {
        sessionId: sessionA,
        schoolId: schoolA,
        participantId: foreignParticipantId,
        questionKey: "question-1",
        idempotencyKey: "foreign_tenant_answer_key_001"
      });
      assert.deepEqual(crossTenantAnswer, { kind: "participant-not-found" });
    });

    await t.test("stale session expiry skips live locks and retains participant/answer history", async () => {
      const staleSessionId = "session-stale-expiry";
      const participantId = "participant-stale-expiry";
      await insertSession(pool, {
        id: staleSessionId, quizId: quizA, schoolId: schoolA, hostTeacherId: teacherA
      });
      await insertParticipant(pool, participantId, staleSessionId, studentIds[21]);
      await pool.query(
        `INSERT INTO "LmsLiveQuizAnswer"
          ("id", "sessionId", "participantId", "questionKey", "idempotencyKey",
           "answerJson", "status", "serverReceivedAt", "eventSequence",
           "isCorrect", "gamePoints", "speedBonusPoints", "updatedAt")
         VALUES ($1, $2, $3, 'question-1', $4, $5::jsonb, 'ACCEPTED', NOW(), 2, TRUE, 10, 0, NOW())`,
        [id("stale-answer"), staleSessionId, participantId, "stale_expiry_answer_key_001",
          JSON.stringify({ selectedOptionId: "option-a" })]
      );
      await pool.query(
        `UPDATE "LmsLiveQuizSession"
         SET "status" = 'PAUSED', "currentQuestionIndex" = 2, "eventSequence" = 4,
             "currentQuestionEndsAt" = NOW() + INTERVAL '20 seconds',
             "updatedAt" = NOW() - INTERVAL '25 hours'
         WHERE "id" = $1`,
        [staleSessionId]
      );

      const wakeups = [];
      const expire = createStaleLiveQuizSessionExpirer(
        createPostgresMaintenanceRunner(pool),
        async (_tx, sessionId, sequence) => wakeups.push({ sessionId, sequence })
      );

      // A host action holding the session row lock must win over the expiry scan.
      const hostClient = await pool.connect();
      try {
        await hostClient.query("BEGIN");
        await hostClient.query(
          'SELECT "id" FROM "LmsLiveQuizSession" WHERE "id" = $1 FOR UPDATE',
          [staleSessionId]
        );
        const skipped = await expire(5, new Date());
        assert.equal(skipped.expiredSessions, 0, "SKIP LOCKED must not wait for or cancel a row held by a host action.");
        await hostClient.query(
          'UPDATE "LmsLiveQuizSession" SET "updatedAt" = NOW() WHERE "id" = $1',
          [staleSessionId]
        );
        await hostClient.query("COMMIT");
      } catch (error) {
        await hostClient.query("ROLLBACK").catch(() => undefined);
        throw error;
      } finally {
        hostClient.release();
      }

      const recentlyUpdated = await expire(5, new Date());
      assert.equal(recentlyUpdated.expiredSessions, 0, "A recently updated session must remain active.");

      await pool.query(
        'UPDATE "LmsLiveQuizSession" SET "updatedAt" = NOW() - INTERVAL \'25 hours\' WHERE "id" = $1',
        [staleSessionId]
      );
      const expired = await expire(5, new Date());
      assert.equal(expired.expiredSessions, 1);
      assert.equal(expired.inactivityHours, 24);
      assert.deepEqual(wakeups, [{ sessionId: staleSessionId, sequence: 5 }]);

      const session = await pool.query(
        'SELECT "status", "eventSequence", "currentQuestionEndsAt", "completedAt" FROM "LmsLiveQuizSession" WHERE "id" = $1',
        [staleSessionId]
      );
      assert.equal(session.rows[0].status, "CANCELLED");
      assert.equal(session.rows[0].eventSequence, 5);
      assert.equal(session.rows[0].currentQuestionEndsAt, null);
      assert.ok(session.rows[0].completedAt instanceof Date);

      const cancellation = await pool.query(
        'SELECT "sequence", "eventType", "payload" FROM "LmsLiveQuizEvent" WHERE "sessionId" = $1',
        [staleSessionId]
      );
      assert.equal(cancellation.rowCount, 1);
      assert.equal(cancellation.rows[0].sequence, 5);
      assert.equal(cancellation.rows[0].eventType, "SESSION_CANCELLED");
      assert.equal(cancellation.rows[0].payload.reason, "STALE_SESSION_TIMEOUT");
      assert.equal(cancellation.rows[0].payload.questionIndex, 2);

      const retained = await pool.query(
        `SELECT
           (SELECT COUNT(*)::int FROM "LmsLiveQuizParticipant" WHERE "sessionId" = $1) AS "participants",
           (SELECT COUNT(*)::int FROM "LmsLiveQuizAnswer" WHERE "sessionId" = $1) AS "answers"`,
        [staleSessionId]
      );
      assert.deepEqual(retained.rows[0], { participants: 1, answers: 1 });
    });

    await t.test("parallel device joins converge on one participant per student and session", async () => {
      const sharedStudent = studentIds[20];
      const concurrentDeviceJoins = Array.from({ length: 16 }, (_, index) =>
        pool.query(
          `INSERT INTO "LmsLiveQuizParticipant"
            ("id", "sessionId", "studentId", "status", "lastSeenAt", "updatedAt")
           VALUES ($1, $2, $3, 'CONNECTED', NOW() + ($4::int * INTERVAL '1 millisecond'), NOW())
           ON CONFLICT ("sessionId", "studentId") DO UPDATE
             SET "status" = 'CONNECTED',
                 "lastSeenAt" = GREATEST("LmsLiveQuizParticipant"."lastSeenAt", EXCLUDED."lastSeenAt"),
                 "updatedAt" = NOW()`,
          [id("device"), sessionA, sharedStudent, index]
        )
      );
      await Promise.all(concurrentDeviceJoins);
      const rows = await pool.query(
        'SELECT "id", "status", "lastSeenAt" FROM "LmsLiveQuizParticipant" WHERE "sessionId" = $1 AND "studentId" = $2',
        [sessionA, sharedStudent]
      );
      assert.equal(rows.rowCount, 1);
      assert.equal(rows.rows[0].status, "CONNECTED");
    });

    await t.test("concurrent answer transactions serialize event sequences without lost increments", async () => {
      const participants = [];
      for (let index = 0; index < 20; index += 1) {
        const participantId = `participant-${index + 1}`;
        await insertParticipant(pool, participantId, sessionA, studentIds[index]);
        participants.push(participantId);
      }

      const submissions = await Promise.all(participants.map((participantId, index) =>
        submitAnswerThroughSessionLock(pool, {
          sessionId: sessionA,
          schoolId: schoolA,
          participantId,
          questionKey: "question-1",
          idempotencyKey: `parallel_answer_key_${index.toString().padStart(2, "0")}`
        })
      ));
      assert.equal(submissions.filter(result => result.kind === "created").length, 20);
      assert.equal(new Set(submissions.map(result => result.eventSequence)).size, 20);

      const session = await pool.query(
        'SELECT "eventSequence" FROM "LmsLiveQuizSession" WHERE "id" = $1',
        [sessionA]
      );
      assert.equal(session.rows[0].eventSequence, 40);

      const participantTotals = await pool.query(
        'SELECT SUM("answerCount")::int AS "answers", SUM("gamePoints")::int AS "points" FROM "LmsLiveQuizParticipant" WHERE "sessionId" = $1',
        [sessionA]
      );
      assert.equal(participantTotals.rows[0].answers, 20);
      assert.equal(participantTotals.rows[0].points, 200);
    });

    await t.test("same-device retries return the original receipt and cross-device duplicate answers are rejected", async () => {
      const sharedParticipant = await pool.query(
        'SELECT "id" FROM "LmsLiveQuizParticipant" WHERE "sessionId" = $1 AND "studentId" = $2',
        [sessionA, studentIds[20]]
      );
      const participantId = sharedParticipant.rows[0].id;
      const sameKey = "shared_device_retry_key_001";
      const duplicateRequests = await Promise.all(Array.from({ length: 8 }, () =>
        submitAnswerThroughSessionLock(pool, {
          sessionId: sessionA,
          schoolId: schoolA,
          participantId,
          questionKey: "question-2",
          idempotencyKey: sameKey
        })
      ));
      assert.equal(duplicateRequests.filter(result => result.kind === "created").length, 1);
      assert.equal(duplicateRequests.filter(result => result.kind === "replay").length, 7);

      const differentKeyRetries = await Promise.all([
        submitAnswerThroughSessionLock(pool, {
          sessionId: sessionA, schoolId: schoolA, participantId,
          questionKey: "question-3", idempotencyKey: "shared_device_question3_key_a"
        }),
        submitAnswerThroughSessionLock(pool, {
          sessionId: sessionA, schoolId: schoolA, participantId,
          questionKey: "question-3", idempotencyKey: "shared_device_question3_key_b"
        })
      ]);
      assert.equal(differentKeyRetries.filter(result => result.kind === "created").length, 1);
      assert.equal(differentKeyRetries.filter(result => result.kind === "question-conflict").length, 1);

      const answerCount = await pool.query(
        'SELECT COUNT(*)::int AS "count" FROM "LmsLiveQuizAnswer" WHERE "sessionId" = $1 AND "participantId" = $2',
        [sessionA, participantId]
      );
      assert.equal(answerCount.rows[0].count, 2);

      const counters = await pool.query(
        'SELECT "answerCount", "correctCount", "gamePoints" FROM "LmsLiveQuizParticipant" WHERE "id" = $1',
        [participantId]
      );
      assert.deepEqual(counters.rows[0], { answerCount: 2, correctCount: 2, gamePoints: 20 });
    });

    await t.test("replay pagination is strictly ordered, gap-free, and session-scoped", async () => {
      const collected = [];
      let cursor = 0;
      for (let page = 0; page < 20; page += 1) {
        const result = await pool.query(
          `SELECT "sequence", "eventType" FROM "LmsLiveQuizEvent"
           WHERE "sessionId" = $1 AND "sequence" > $2
           ORDER BY "sequence" ASC LIMIT 7`,
          [sessionA, cursor]
        );
        if (result.rowCount === 0) break;
        collected.push(...result.rows);
        cursor = result.rows[result.rows.length - 1].sequence;
      }

      assert.equal(collected.length, 44);
      assert.deepEqual(
        collected.map(row => row.sequence),
        Array.from({ length: 44 }, (_, index) => index + 1)
      );
      assert.equal(collected.filter(row => row.eventType === "ANSWER_COUNT").length, 22);
      assert.equal(collected.filter(row => row.eventType === "LEADERBOARD_UPDATED").length, 22);

      const otherSessionEvents = await pool.query(
        'SELECT "sequence" FROM "LmsLiveQuizEvent" WHERE "sessionId" = $1',
        [sessionA]
      );
      assert.equal(otherSessionEvents.rowCount, 44);
    });

    await t.test("PostgreSQL SSE supports 50 concurrent readers across sessions and tenants with reconnect cursors", async () => {
      const store = createPostgresStreamStore(pool);
      const sessionC = "session-sse-c";
      const sessionD = "session-sse-d";
      await insertSession(pool, {
        id: sessionC, quizId: quizA, schoolId: schoolA, hostTeacherId: teacherA
      });
      await insertSession(pool, {
        id: sessionD, quizId: quizB, schoolId: schoolB, hostTeacherId: teacherB
      });

      const streamTargets = [
        { sessionId: sessionA, schoolId: schoolA },
        { sessionId: sessionB, schoolId: schoolB },
        { sessionId: sessionC, schoolId: schoolA },
        { sessionId: sessionD, schoolId: schoolB }
      ];
      await Promise.all(streamTargets.map(target => pool.query(
        'UPDATE "LmsLiveQuizSession" SET "eventSequence" = 44 WHERE "id" = $1 AND "schoolId" = $2',
        [target.sessionId, target.schoolId]
      )));

      const initialSessions = await Promise.all(
        streamTargets.map(target => store.findSession(target.sessionId, target.schoolId))
      );
      const initialBySession = new Map();
      initialSessions.forEach((session, index) => {
        assert.ok(session);
        assert.equal(session.eventSequence, 44);
        initialBySession.set(streamTargets[index].sessionId, session);
      });

      // Tenant-scoped lookup must not reveal any of the four sessions to the other school.
      assert.equal(await store.findSession(sessionA, schoolB), null);
      assert.equal(await store.findSession(sessionB, schoolA), null);
      assert.equal(await store.findSession(sessionC, schoolB), null);
      assert.equal(await store.findSession(sessionD, schoolA), null);

      const readerTargets = Array.from(
        { length: 50 },
        (_, index) => streamTargets[index % streamTargets.length]
      );
      const readers = readerTargets.map(target => {
        const request = new Request(
          "http://localhost/api/lms/live-quiz/sessions/" + target.sessionId + "/events",
          {
            headers: {
              accept: "text/event-stream",
              "last-event-id": "43"
            }
          }
        );
        const response = createLiveQuizEventStreamResponse(request, {
          sessionId: target.sessionId,
          schoolId: target.schoolId,
          initialSession: initialBySession.get(target.sessionId),
          store,
          timing: {
            windowMs: 4_000,
            pollMs: 40,
            presenceRefreshMs: 200,
            heartbeatMs: 100
          }
        });
        assert.equal(response.status, 200);
        assert.match(response.headers.get("content-type") ?? "", /text\/event-stream/);
        return response.body.getReader();
      });

      const initialSnapshots = await Promise.all(readers.map(reader => readSseSnapshot(reader, 44)));
      for (let index = 0; index < initialSnapshots.length; index += 1) {
        assert.equal(initialSnapshots[index].session.id, readerTargets[index].sessionId);
        assert.equal(initialSnapshots[index].session.eventSequence, 44);
        assert.deepEqual(Object.keys(initialSnapshots[index]).sort(), ["serverNow", "session"]);
      }

      await Promise.all(streamTargets.map(async target => {
        await pool.query(
          'UPDATE "LmsLiveQuizSession" SET "eventSequence" = 45 WHERE "id" = $1 AND "schoolId" = $2',
          [target.sessionId, target.schoolId]
        );
        await pool.query(
          `INSERT INTO "LmsLiveQuizEvent" ("id", "sessionId", "sequence", "eventType", "payload")
           VALUES ($1, $2, 45, 'LEADERBOARD_UPDATED', $3::jsonb)`,
          [id("sse-event"), target.sessionId, JSON.stringify({ questionIndex: 2, studentName: "must-not-be-streamed" })]
        );
      }));

      const updates = await Promise.all(readers.map(reader => readSseSnapshot(reader, 45)));
      assert.equal(updates.length, 50);
      for (let index = 0; index < updates.length; index += 1) {
        assert.equal(updates[index].session.id, readerTargets[index].sessionId);
        assert.equal(updates[index].session.eventSequence, 45);
        assert.doesNotMatch(JSON.stringify(updates[index]), /must-not-be-streamed|studentName|questionSnapshot|answerJson/);
      }
      await Promise.all(readers.map(reader => reader.cancel()));

      // Reconnect to one session at its last successfully processed cursor.
      // JSON event replay remains responsible for fetching the durable event payload.
      const latest = await store.findSession(sessionA, schoolA);
      const reconnectRequest = new Request("http://localhost/api/lms/live-quiz/sessions/session-a/events", {
        headers: {
          accept: "text/event-stream",
          "last-event-id": "44"
        }
      });
      const reconnectResponse = createLiveQuizEventStreamResponse(reconnectRequest, {
        sessionId: sessionA,
        schoolId: schoolA,
        initialSession: latest,
        store,
        timing: { windowMs: 500, pollMs: 40, presenceRefreshMs: 100, heartbeatMs: 100 }
      });
      const reconnectReader = reconnectResponse.body.getReader();
      const reconnectSnapshot = await readSseSnapshot(reconnectReader, 45);
      assert.equal(reconnectSnapshot.session.eventSequence, 45);
      const replayAfterReconnect = await pool.query(
        'SELECT "sequence", "eventType" FROM "LmsLiveQuizEvent" WHERE "sessionId" = $1 AND "sequence" > $2 ORDER BY "sequence"',
        [sessionA, 44]
      );
      assert.deepEqual(replayAfterReconnect.rows, [{ sequence: 45, eventType: "LEADERBOARD_UPDATED" }]);
      await reconnectReader.cancel();
    });
    await t.test("transactional outbox claims are exclusive, tenant-aware, and retry safely", async () => {
      const outboxSessionA = "session-outbox-a";
      const outboxSessionB = "session-outbox-b";
      await insertSession(pool, {
        id: outboxSessionA, quizId: quizA, schoolId: schoolA, hostTeacherId: teacherA
      });
      await insertSession(pool, {
        id: outboxSessionB, quizId: quizB, schoolId: schoolB, hostTeacherId: teacherB
      });

      const rollbackClient = await pool.connect();
      try {
        await rollbackClient.query("BEGIN");
        await rollbackClient.query(
          `INSERT INTO "LmsLiveQuizEvent" ("id", "sessionId", "sequence", "eventType", "payload")
           VALUES ($1, $2, 1, 'SESSION_CREATED', $3::jsonb)`,
          [id("outbox-event"), outboxSessionA, JSON.stringify({ status: "WAITING" })]
        );
        await rollbackClient.query(
          `INSERT INTO "LmsLiveQuizOutbox" ("id", "sessionId", "sequence")
           VALUES ($1, $2, 1)`,
          [id("outbox"), outboxSessionA]
        );
        await rollbackClient.query("ROLLBACK");
      } finally {
        rollbackClient.release();
      }
      const rolledBack = await pool.query(
        'SELECT (SELECT COUNT(*)::int FROM "LmsLiveQuizEvent" WHERE "sessionId" = $1) AS "events", (SELECT COUNT(*)::int FROM "LmsLiveQuizOutbox" WHERE "sessionId" = $1) AS "outbox"',
        [outboxSessionA]
      );
      assert.deepEqual(rolledBack.rows[0], { events: 0, outbox: 0 });

      const commitClient = await pool.connect();
      try {
        await commitClient.query("BEGIN");
        await commitClient.query(
          'UPDATE "LmsLiveQuizSession" SET "eventSequence" = 1 WHERE "id" = $1',
          [outboxSessionA]
        );
        await commitClient.query(
          `INSERT INTO "LmsLiveQuizEvent" ("id", "sessionId", "sequence", "eventType", "payload")
           VALUES ($1, $2, 1, 'SESSION_CREATED', $3::jsonb)`,
          [id("outbox-event"), outboxSessionA, JSON.stringify({ status: "WAITING" })]
        );
        await commitClient.query(
          `INSERT INTO "LmsLiveQuizOutbox" ("id", "sessionId", "sequence")
           VALUES ($1, $2, 1)`,
          [id("outbox"), outboxSessionA]
        );
        await commitClient.query("COMMIT");
      } catch (error) {
        await commitClient.query("ROLLBACK").catch(() => undefined);
        throw error;
      } finally {
        commitClient.release();
      }

      await pool.query('UPDATE "LmsLiveQuizSession" SET "eventSequence" = 1 WHERE "id" = $1', [outboxSessionB]);
      await pool.query(
        `INSERT INTO "LmsLiveQuizEvent" ("id", "sessionId", "sequence", "eventType", "payload")
         VALUES ($1, $2, 1, 'SESSION_CREATED', $3::jsonb)`,
        [id("outbox-event"), outboxSessionB, JSON.stringify({ status: "WAITING" })]
      );
      await pool.query(
        `INSERT INTO "LmsLiveQuizOutbox" ("id", "sessionId", "sequence")
         VALUES ($1, $2, 1)`,
        [id("outbox"), outboxSessionB]
      );

      const leaseExpiredBefore = new Date(Date.now() - 30_000);
      const workerAClient = await pool.connect();
      let workerA;
      let workerB;
      try {
        // Keep worker A's claim transaction open while worker B claims.
        // This proves SKIP LOCKED hands the second worker a different row,
        // without depending on thread scheduling or autocommit timing.
        await workerAClient.query("BEGIN");
        workerA = await workerAClient.query(
          LIVE_QUIZ_OUTBOX_CLAIM_SQL,
          [1, "claim-worker-a", leaseExpiredBefore]
        );
        workerB = await pool.query(
          LIVE_QUIZ_OUTBOX_CLAIM_SQL,
          [1, "claim-worker-b", leaseExpiredBefore]
        );
        await workerAClient.query("COMMIT");
      } catch (error) {
        await workerAClient.query("ROLLBACK").catch(() => undefined);
        throw error;
      } finally {
        workerAClient.release();
      }
      const claimed = [...workerA.rows, ...workerB.rows];
      assert.equal(claimed.length, 2);
      assert.equal(new Set(claimed.map(row => row.id)).size, 2);
      assert.deepEqual(new Set(claimed.map(row => row.schoolId)), new Set([schoolA, schoolB]));
      assert.deepEqual(claimed.map(row => row.attemptCount).sort(), [1, 1]);

      const failedItem = claimed[0];
      const successfulItem = claimed[1];
      const failedClaimToken = workerA.rows[0]?.id === failedItem.id ? "claim-worker-a" : "claim-worker-b";
      const successfulClaimToken = workerA.rows[0]?.id === successfulItem.id ? "claim-worker-a" : "claim-worker-b";
      const scheduled = await pool.query(LIVE_QUIZ_OUTBOX_SCHEDULE_RETRY_SQL, [
        failedItem.id, failedClaimToken, new Date(Date.now() + 60_000), "PROVIDER_UNAVAILABLE", null
      ]);
      assert.equal(scheduled.rowCount, 1);
      const unavailable = await pool.query(
        'SELECT "attemptCount", "lastErrorCode", "claimedAt" FROM "LmsLiveQuizOutbox" WHERE "id" = $1',
        [failedItem.id]
      );
      assert.equal(unavailable.rows[0].attemptCount, 1);
      assert.equal(unavailable.rows[0].lastErrorCode, "PROVIDER_UNAVAILABLE");
      assert.equal(unavailable.rows[0].claimedAt, null);

      const noEarlyRetry = await pool.query(
        LIVE_QUIZ_OUTBOX_CLAIM_SQL,
        [5, "claim-too-early", new Date(Date.now() - 30_000)]
      );
      assert.equal(noEarlyRetry.rowCount, 0);

      await pool.query(
        `UPDATE "LmsLiveQuizOutbox" SET "availableAt" = NOW() - INTERVAL '1 second' WHERE "id" = $1`,
        [failedItem.id]
      );
      const retried = await pool.query(
        LIVE_QUIZ_OUTBOX_CLAIM_SQL,
        [1, "claim-retry", new Date(Date.now() - 30_000)]
      );
      assert.equal(retried.rowCount, 1);
      assert.equal(retried.rows[0].id, failedItem.id);
      assert.equal(retried.rows[0].attemptCount, 2);

      const markedFailedItem = await pool.query(LIVE_QUIZ_OUTBOX_MARK_PUBLISHED_SQL, [
        failedItem.id, "claim-retry", new Date()
      ]);
      const markedSuccessfulItem = await pool.query(LIVE_QUIZ_OUTBOX_MARK_PUBLISHED_SQL, [
        successfulItem.id, successfulClaimToken, new Date()
      ]);
      assert.equal(markedFailedItem.rowCount, 1);
      assert.equal(markedSuccessfulItem.rowCount, 1);

      const exhausted = await pool.query(
        LIVE_QUIZ_OUTBOX_CLAIM_SQL,
        [5, "claim-after-delivery", new Date(Date.now() - 30_000)]
      );
      assert.equal(exhausted.rowCount, 0);

      // A terminal failure is excluded from future claims and stays inspectable.
      const outboxSessionDead = "session-outbox-dead";
      await insertSession(pool, {
        id: outboxSessionDead, quizId: quizA, schoolId: schoolA, hostTeacherId: teacherA
      });
      const deadOutboxId = id("outbox-dead");
      await pool.query(
        `INSERT INTO "LmsLiveQuizOutbox" ("id", "sessionId", "sequence", "attemptCount", "availableAt") VALUES ($1, $2, 1, 11, NOW() - INTERVAL '1 second')`,
        [deadOutboxId, outboxSessionDead]
      );
      const deadCandidate = await pool.query(
        'SELECT outbox."id" FROM "LmsLiveQuizOutbox" AS outbox INNER JOIN "LmsLiveQuizSession" AS liveSession ON liveSession."id" = outbox."sessionId" WHERE outbox."id" = $1 AND outbox."publishedAt" IS NULL AND outbox."deadAt" IS NULL AND outbox."availableAt" <= NOW() AND outbox."claimedAt" IS NULL',
        [deadOutboxId]
      );
      assert.equal(deadCandidate.rowCount, 1, "dead-letter fixture must be eligible before claim");
      const deadClaim = await pool.query(LIVE_QUIZ_OUTBOX_CLAIM_SQL, [1, "claim-dead", new Date(Date.now() - 30_000)]);
      assert.equal(deadClaim.rowCount, 1);
      assert.equal(deadClaim.rows[0].id, deadOutboxId);
      const deadLetterAt = new Date();
      const deadLetter = await pool.query(LIVE_QUIZ_OUTBOX_SCHEDULE_RETRY_SQL, [
        deadClaim.rows[0].id, "claim-dead", new Date(Date.now() + 300_000), "MAX_ATTEMPTS_REACHED", deadLetterAt
      ]);
      assert.equal(deadLetter.rowCount, 1);
      const noDeadReclaim = await pool.query(LIVE_QUIZ_OUTBOX_CLAIM_SQL, [5, "claim-dead-again", new Date(Date.now() - 30_000)]);
      assert.equal(noDeadReclaim.rowCount, 0);
      const deadCount = await pool.query(LIVE_QUIZ_OUTBOX_DEAD_COUNT_SQL);
      assert.equal(deadCount.rows[0].count, 1);

      // Cleanup is bounded and only deletes successfully published rows outside retention.
      const oldPublishedId = id("outbox-old-published");
      const recentPublishedId = id("outbox-recent-published");
      const pendingId = id("outbox-pending");
      const eightDaysAgo = new Date(Date.now() - 8 * 24 * 60 * 60 * 1_000);
      const oneDayAgo = new Date(Date.now() - 24 * 60 * 60 * 1_000);
      await pool.query(
        'INSERT INTO "LmsLiveQuizOutbox" ("id", "sessionId", "sequence", "publishedAt") VALUES ($1, $2, 3, $3), ($4, $2, 4, $5), ($6, $2, 5, NULL)',
        [oldPublishedId, outboxSessionA, eightDaysAgo, recentPublishedId, oneDayAgo, pendingId]
      );
      const deleted = await pool.query(LIVE_QUIZ_OUTBOX_CLEANUP_SQL, [new Date(Date.now() - 7 * 24 * 60 * 60 * 1_000), 1]);
      assert.equal(deleted.rowCount, 1);
      const retained = await pool.query(
        'SELECT COUNT(*)::int AS "count" FROM "LmsLiveQuizOutbox" WHERE "id" = ANY($1::text[])',
        [[recentPublishedId, pendingId, deadClaim.rows[0].id]]
      );
      assert.equal(retained.rows[0].count, 3);
    });

  } finally {
    await pool.end();
  }
});
