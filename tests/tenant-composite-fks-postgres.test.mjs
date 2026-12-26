import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { Pool } from "pg";
import { test } from "node:test";

const migrationSql = readFileSync(fileURLToPath(new URL("../prisma/migrations/20261223000100_school_scoped_foreign_keys/migration.sql", import.meta.url)), "utf8");
const liveQuizParticipantMigrationSql = readFileSync(fileURLToPath(new URL("../prisma/migrations/20261225000100_live_quiz_participant_integrity/migration.sql", import.meta.url)), "utf8");
const expectedConstraints = ["TenantInvitation_schoolId_createdById_fkey","Subject_schoolId_teacherId_fkey","GoogleChatConnection_schoolId_teacherId_fkey","GoogleDriveConnection_schoolId_teacherId_fkey","GoogleDriveStudentConnection_schoolId_studentId_fkey","GoogleIdentity_schoolId_userId_fkey","GoogleDriveFilePermission_schoolId_ownerUserId_fkey","GoogleDriveFilePermission_schoolId_recipientUserId_fkey","GoogleDriveFilePermission_schoolId_subjectId_fkey","GoogleChatSpace_schoolId_subjectId_fkey","GoogleChatSpace_schoolId_teacherId_fkey","GoogleChatMembershipSync_schoolId_subjectId_fkey","GoogleChatMembershipSync_subjectId_enrollmentId_fkey","Announcement_schoolId_subjectId_fkey","Announcement_schoolId_authorId_fkey","SchoolAnnouncement_schoolId_authorId_fkey","LmsLiveQuizSession_schoolId_hostTeacherId_fkey","LmsLiveQuizFeedback_schoolId_sessionId_fkey","LmsLiveQuizFeedback_schoolId_userId_fkey","LmsLiveQuizParticipant_schoolId_sessionId_fkey","LmsLiveQuizParticipant_schoolId_studentId_fkey","LmsLiveQuizAnswer_sessionId_participantId_fkey"];
const expectedUniqueIndexes = ["User_schoolId_id_key","Subject_schoolId_id_key","Enrollment_subjectId_id_key","LmsLiveQuizSession_schoolId_id_key","GoogleIdentity_schoolId_userId_key","GoogleChatSpace_schoolId_subjectId_key","GoogleChatMembershipSync_subjectId_enrollmentId_key","LmsLiveQuizParticipant_sessionId_id_key"];

function requireDisposableDatabase() {
  assert.equal(process.env.LIVE_QUIZ_POSTGRES_INTEGRATION, "true", "Run only in the dedicated disposable PostgreSQL CI job.");
  assert.ok(process.env.DATABASE_URL, "DATABASE_URL is required.");
  const databaseName = new URL(process.env.DATABASE_URL).pathname.replace(/^\//, "");
  assert.equal(databaseName, "saga_live_quiz_ci", "Refusing to run outside saga_live_quiz_ci.");
}

async function expectForeignKeyViolation(client, label, sql, values) {
  try {
    await client.query(sql, values);
  } catch (error) {
    assert.equal(error.code, "23503", label + " must fail with a foreign-key violation.");
    return;
  }
  assert.fail(label + " unexpectedly accepted a cross-school relationship.");
}

test("SAGA tenant composite foreign keys reject cross-school links", { skip: process.env.LIVE_QUIZ_POSTGRES_INTEGRATION !== "true" }, async () => {
  requireDisposableDatabase();
  const pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 1 });
  const client = await pool.connect();
  const schemaName = "tenant_fk_" + randomUUID().replace(/-/g, "");
  try {
    await client.query('CREATE SCHEMA "' + schemaName + '"');
    await client.query('SET search_path TO "' + schemaName + '"');
    const ddl = [
      'CREATE TABLE "User" ("id" TEXT PRIMARY KEY, "schoolId" TEXT NOT NULL)',
      'CREATE TABLE "Subject" ("id" TEXT PRIMARY KEY, "schoolId" TEXT NOT NULL, "teacherId" TEXT NOT NULL, CONSTRAINT "Subject_teacherId_fkey" FOREIGN KEY ("teacherId") REFERENCES "User"("id") ON UPDATE CASCADE ON DELETE CASCADE)',
      'CREATE TABLE "Enrollment" ("id" TEXT PRIMARY KEY, "subjectId" TEXT NOT NULL)',
      'CREATE TABLE "LmsLiveQuizSession" ("id" TEXT PRIMARY KEY, "schoolId" TEXT NOT NULL, "hostTeacherId" TEXT NOT NULL, CONSTRAINT "LmsLiveQuizSession_hostTeacherId_fkey" FOREIGN KEY ("hostTeacherId") REFERENCES "User"("id") ON UPDATE CASCADE ON DELETE CASCADE)',
      'CREATE TABLE "TenantInvitation" ("schoolId" TEXT NOT NULL, "createdById" TEXT NOT NULL, CONSTRAINT "TenantInvitation_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON UPDATE CASCADE ON DELETE RESTRICT)',
      'CREATE TABLE "GoogleChatConnection" ("schoolId" TEXT NOT NULL, "teacherId" TEXT NOT NULL, CONSTRAINT "GoogleChatConnection_teacherId_fkey" FOREIGN KEY ("teacherId") REFERENCES "User"("id") ON UPDATE CASCADE ON DELETE CASCADE)',
      'CREATE TABLE "GoogleDriveConnection" ("schoolId" TEXT NOT NULL, "teacherId" TEXT NOT NULL, CONSTRAINT "GoogleDriveConnection_teacherId_fkey" FOREIGN KEY ("teacherId") REFERENCES "User"("id") ON UPDATE CASCADE ON DELETE CASCADE)',
      'CREATE TABLE "GoogleDriveStudentConnection" ("schoolId" TEXT NOT NULL, "studentId" TEXT NOT NULL, CONSTRAINT "GoogleDriveStudentConnection_studentId_fkey" FOREIGN KEY ("studentId") REFERENCES "User"("id") ON UPDATE CASCADE ON DELETE CASCADE)',
      'CREATE TABLE "GoogleIdentity" ("schoolId" TEXT NOT NULL, "userId" TEXT NOT NULL, CONSTRAINT "GoogleIdentity_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON UPDATE CASCADE ON DELETE CASCADE)',
      'CREATE TABLE "GoogleDriveFilePermission" ("schoolId" TEXT NOT NULL, "ownerUserId" TEXT NOT NULL, "recipientUserId" TEXT NOT NULL, "subjectId" TEXT NOT NULL, CONSTRAINT "GoogleDriveFilePermission_ownerUserId_fkey" FOREIGN KEY ("ownerUserId") REFERENCES "User"("id") ON UPDATE CASCADE ON DELETE CASCADE, CONSTRAINT "GoogleDriveFilePermission_recipientUserId_fkey" FOREIGN KEY ("recipientUserId") REFERENCES "User"("id") ON UPDATE CASCADE ON DELETE CASCADE, CONSTRAINT "GoogleDriveFilePermission_subjectId_fkey" FOREIGN KEY ("subjectId") REFERENCES "Subject"("id") ON UPDATE CASCADE ON DELETE CASCADE)',
      'CREATE TABLE "GoogleChatSpace" ("schoolId" TEXT NOT NULL, "subjectId" TEXT NOT NULL, "teacherId" TEXT NOT NULL, CONSTRAINT "GoogleChatSpace_subjectId_fkey" FOREIGN KEY ("subjectId") REFERENCES "Subject"("id") ON UPDATE CASCADE ON DELETE CASCADE, CONSTRAINT "GoogleChatSpace_teacherId_fkey" FOREIGN KEY ("teacherId") REFERENCES "User"("id") ON UPDATE CASCADE ON DELETE CASCADE)',
      'CREATE TABLE "GoogleChatMembershipSync" ("schoolId" TEXT NOT NULL, "subjectId" TEXT NOT NULL, "enrollmentId" TEXT NOT NULL, CONSTRAINT "GoogleChatMembershipSync_subjectId_fkey" FOREIGN KEY ("subjectId") REFERENCES "Subject"("id") ON UPDATE CASCADE ON DELETE CASCADE, CONSTRAINT "GoogleChatMembershipSync_enrollmentId_fkey" FOREIGN KEY ("enrollmentId") REFERENCES "Enrollment"("id") ON UPDATE CASCADE ON DELETE CASCADE)',
      'CREATE TABLE "Announcement" ("schoolId" TEXT NOT NULL, "subjectId" TEXT NOT NULL, "authorId" TEXT NOT NULL, CONSTRAINT "Announcement_subjectId_fkey" FOREIGN KEY ("subjectId") REFERENCES "Subject"("id") ON UPDATE CASCADE ON DELETE CASCADE, CONSTRAINT "Announcement_authorId_fkey" FOREIGN KEY ("authorId") REFERENCES "User"("id") ON UPDATE CASCADE ON DELETE RESTRICT)',
      'CREATE TABLE "SchoolAnnouncement" ("schoolId" TEXT NOT NULL, "authorId" TEXT NOT NULL, CONSTRAINT "SchoolAnnouncement_authorId_fkey" FOREIGN KEY ("authorId") REFERENCES "User"("id") ON UPDATE CASCADE ON DELETE RESTRICT)',
      'CREATE TABLE "LmsLiveQuizFeedback" ("schoolId" TEXT NOT NULL, "sessionId" TEXT NOT NULL, "userId" TEXT NOT NULL, CONSTRAINT "LmsLiveQuizFeedback_sessionId_fkey" FOREIGN KEY ("sessionId") REFERENCES "LmsLiveQuizSession"("id") ON UPDATE CASCADE ON DELETE CASCADE, CONSTRAINT "LmsLiveQuizFeedback_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON UPDATE CASCADE ON DELETE CASCADE)',
      'CREATE TABLE "LmsLiveQuizParticipant" ("id" TEXT PRIMARY KEY, "sessionId" TEXT NOT NULL, "studentId" TEXT NOT NULL, CONSTRAINT "LmsLiveQuizParticipant_sessionId_fkey" FOREIGN KEY ("sessionId") REFERENCES "LmsLiveQuizSession"("id") ON UPDATE CASCADE ON DELETE CASCADE, CONSTRAINT "LmsLiveQuizParticipant_studentId_fkey" FOREIGN KEY ("studentId") REFERENCES "User"("id") ON UPDATE CASCADE ON DELETE CASCADE)',
      'CREATE TABLE "LmsLiveQuizAnswer" ("id" TEXT PRIMARY KEY, "sessionId" TEXT NOT NULL, "participantId" TEXT NOT NULL, CONSTRAINT "LmsLiveQuizAnswer_sessionId_fkey" FOREIGN KEY ("sessionId") REFERENCES "LmsLiveQuizSession"("id") ON UPDATE CASCADE ON DELETE CASCADE, CONSTRAINT "LmsLiveQuizAnswer_participantId_fkey" FOREIGN KEY ("participantId") REFERENCES "LmsLiveQuizParticipant"("id") ON UPDATE CASCADE ON DELETE CASCADE)'
    ];
    await client.query(ddl.join(";\n") + ";");
    await client.query(migrationSql);


    await client.query('INSERT INTO "User" ("id","schoolId") VALUES ($1,$2),($3,$4),($5,$6),($7,$8)', ["teacher-a","school-a","teacher-b","school-b","student-a","school-a","student-b","school-b"]);
    await client.query('INSERT INTO "Subject" ("id","schoolId","teacherId") VALUES ($1,$2,$3),($4,$5,$6)', ["subject-a","school-a","teacher-a","subject-b","school-b","teacher-b"]);
    await client.query('INSERT INTO "Enrollment" ("id","subjectId") VALUES ($1,$2),($3,$4)', ["enrollment-a","subject-a","enrollment-b","subject-b"]);
    await client.query('INSERT INTO "LmsLiveQuizSession" ("id","schoolId","hostTeacherId") VALUES ($1,$2,$3),($4,$5,$6)', ["session-a","school-a","teacher-a","session-b","school-b","teacher-b"]);
    await client.query('INSERT INTO "LmsLiveQuizParticipant" ("id","sessionId","studentId") VALUES ($1,$2,$3),($4,$5,$6)', ["participant-a","session-a","student-a","participant-preflight-mismatch","session-a","student-b"]);
    let preflightError = null;
    try {
      await client.query(liveQuizParticipantMigrationSql);
    } catch (error) {
      preflightError = error;
      await client.query("ROLLBACK");
    }
    assert.match(preflightError?.message ?? "", /participant student belongs to a different school than the session/);
    const noPartialBackfill = await client.query("SELECT column_name FROM information_schema.columns WHERE table_schema = current_schema() AND table_name = 'LmsLiveQuizParticipant' AND column_name = 'schoolId'");
    assert.equal(noPartialBackfill.rowCount, 0, "Failed preflight must roll back the schema change.");
    await client.query('DELETE FROM "LmsLiveQuizParticipant" WHERE "id" = $1', ["participant-preflight-mismatch"]);
    await client.query(liveQuizParticipantMigrationSql);
    const found = await client.query("SELECT conname FROM pg_constraint WHERE connamespace = current_schema()::regnamespace AND contype = 'f' AND conname = ANY($1::text[])", [expectedConstraints]);
    assert.equal(found.rowCount, expectedConstraints.length, "Every composite tenant foreign key must be installed.");
    const indexes = await client.query("SELECT indexname FROM pg_indexes WHERE schemaname = current_schema() AND indexname = ANY($1::text[])", [expectedUniqueIndexes]);
    assert.equal(indexes.rowCount, expectedUniqueIndexes.length, "Every composite unique index must be installed.");
    const backfilled = await client.query('SELECT "schoolId" FROM "LmsLiveQuizParticipant" WHERE "id" = $1', ["participant-a"]);
    assert.equal(backfilled.rows[0].schoolId, "school-a", "Legacy participant school must be backfilled from its session.");
    await client.query('INSERT INTO "LmsLiveQuizParticipant" ("id","schoolId","sessionId","studentId") VALUES ($1,$2,$3,$4)', ["participant-b","school-b","session-b","student-b"]);
    await client.query('INSERT INTO "LmsLiveQuizAnswer" ("id","sessionId","participantId") VALUES ($1,$2,$3)', ["answer-a","session-a","participant-a"]);
    await expectForeignKeyViolation(client, "Live Quiz participant student", 'INSERT INTO "LmsLiveQuizParticipant" ("id","schoolId","sessionId","studentId") VALUES ($1,$2,$3,$4)', ["participant-cross-student","school-a","session-a","student-b"]);
    await expectForeignKeyViolation(client, "Live Quiz participant session school", 'INSERT INTO "LmsLiveQuizParticipant" ("id","schoolId","sessionId","studentId") VALUES ($1,$2,$3,$4)', ["participant-cross-session","school-a","session-b","student-b"]);
    await expectForeignKeyViolation(client, "Live Quiz answer participant session", 'INSERT INTO "LmsLiveQuizAnswer" ("id","sessionId","participantId") VALUES ($1,$2,$3)', ["answer-cross-session","session-a","participant-b"]);

    const cases = [
      ["Subject teacher",'INSERT INTO "Subject" ("id","schoolId","teacherId") VALUES ($1,$2,$3)',["bad-subject","school-a","teacher-b"]],
      ["Invitation creator",'INSERT INTO "TenantInvitation" ("schoolId","createdById") VALUES ($1,$2)',["school-a","teacher-b"]],
      ["Google Chat connection",'INSERT INTO "GoogleChatConnection" ("schoolId","teacherId") VALUES ($1,$2)',["school-a","teacher-b"]],
      ["Google Drive connection",'INSERT INTO "GoogleDriveConnection" ("schoolId","teacherId") VALUES ($1,$2)',["school-a","teacher-b"]],
      ["Google Drive student connection",'INSERT INTO "GoogleDriveStudentConnection" ("schoolId","studentId") VALUES ($1,$2)',["school-a","teacher-b"]],
      ["Google identity",'INSERT INTO "GoogleIdentity" ("schoolId","userId") VALUES ($1,$2)',["school-a","teacher-b"]],
      ["Drive permission owner",'INSERT INTO "GoogleDriveFilePermission" ("schoolId","ownerUserId","recipientUserId","subjectId") VALUES ($1,$2,$3,$4)',["school-a","teacher-b","teacher-a","subject-a"]],
      ["Drive permission recipient",'INSERT INTO "GoogleDriveFilePermission" ("schoolId","ownerUserId","recipientUserId","subjectId") VALUES ($1,$2,$3,$4)',["school-a","teacher-a","teacher-b","subject-a"]],
      ["Drive permission subject",'INSERT INTO "GoogleDriveFilePermission" ("schoolId","ownerUserId","recipientUserId","subjectId") VALUES ($1,$2,$3,$4)',["school-a","teacher-a","teacher-a","subject-b"]],
      ["Google Chat space subject",'INSERT INTO "GoogleChatSpace" ("schoolId","subjectId","teacherId") VALUES ($1,$2,$3)',["school-a","subject-b","teacher-a"]],
      ["Google Chat space teacher",'INSERT INTO "GoogleChatSpace" ("schoolId","subjectId","teacherId") VALUES ($1,$2,$3)',["school-a","subject-a","teacher-b"]],
      ["Google Chat membership subject",'INSERT INTO "GoogleChatMembershipSync" ("schoolId","subjectId","enrollmentId") VALUES ($1,$2,$3)',["school-a","subject-b","enrollment-b"]],
      ["Google Chat membership enrollment",'INSERT INTO "GoogleChatMembershipSync" ("schoolId","subjectId","enrollmentId") VALUES ($1,$2,$3)',["school-a","subject-a","enrollment-b"]],
      ["Announcement subject",'INSERT INTO "Announcement" ("schoolId","subjectId","authorId") VALUES ($1,$2,$3)',["school-a","subject-b","teacher-a"]],
      ["Announcement author",'INSERT INTO "Announcement" ("schoolId","subjectId","authorId") VALUES ($1,$2,$3)',["school-a","subject-a","teacher-b"]],
      ["School announcement author",'INSERT INTO "SchoolAnnouncement" ("schoolId","authorId") VALUES ($1,$2)',["school-a","teacher-b"]],
      ["Live Quiz host",'INSERT INTO "LmsLiveQuizSession" ("id","schoolId","hostTeacherId") VALUES ($1,$2,$3)',["bad-session","school-a","teacher-b"]],
      ["Live Quiz feedback session",'INSERT INTO "LmsLiveQuizFeedback" ("schoolId","sessionId","userId") VALUES ($1,$2,$3)',["school-a","session-b","teacher-a"]],
      ["Live Quiz feedback user",'INSERT INTO "LmsLiveQuizFeedback" ("schoolId","sessionId","userId") VALUES ($1,$2,$3)',["school-a","session-a","teacher-b"]]
    ];
    for (const [label,sql,values] of cases) await expectForeignKeyViolation(client,label,sql,values);
  } finally {
    await client.query('DROP SCHEMA IF EXISTS "' + schemaName + '" CASCADE').catch(() => undefined);
    client.release();
    await pool.end();
  }
});
