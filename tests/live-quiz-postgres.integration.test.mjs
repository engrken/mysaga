import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { randomUUID, createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
import { Pool } from "pg";
import { test } from "node:test";

const migrationPath = new URL("../prisma/migrations/20261206000100_live_quiz_foundation/migration.sql", import.meta.url);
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

test("Live Quiz PostgreSQL multi-device, tenant, idempotency, and concurrency invariants", async t => {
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
  } finally {
    await pool.end();
  }
});
