import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import pg from "pg";

const { Client } = pg;
const connectionString = process.env.DATABASE_URL;
if (!connectionString) throw new Error("DATABASE_URL is required for the isolated migration test.");

const migration = await readFile(
  new URL("../prisma/migrations/20261218180000_school_announcements_native_chat/migration.sql", import.meta.url),
  "utf8"
);
const schema = "school_announcements_migration_test";
const client = new Client({ connectionString });

await client.connect();
try {
  await client.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
  await client.query(`CREATE SCHEMA "${schema}"`);
  await client.query(`SET search_path TO "${schema}"`);
  await client.query(`
    CREATE TYPE "AnnouncementStatus" AS ENUM ('DRAFT', 'PUBLISHED', 'ARCHIVED');
    CREATE TABLE "School" ("id" TEXT PRIMARY KEY);
    CREATE TABLE "User" ("id" TEXT PRIMARY KEY);
    CREATE TABLE "GoogleChatStudentConnection" (
      "id" TEXT PRIMARY KEY,
      "schoolId" TEXT NOT NULL,
      "studentId" TEXT NOT NULL
    );
    INSERT INTO "School" ("id") VALUES ('school-1');
    INSERT INTO "User" ("id") VALUES ('teacher-1');
    INSERT INTO "GoogleChatStudentConnection" ("id", "schoolId", "studentId")
      VALUES ('legacy-chat-link', 'school-1', 'student-1');
  `);

  await assert.rejects(
    client.query(migration),
    /GoogleChatStudentConnection still contains legacy student Google Chat OAuth records/
  );
  const announcementBeforeCleanup = await client.query(
    "SELECT table_name FROM information_schema.tables WHERE table_schema = $1 AND table_name = 'SchoolAnnouncement'",
    [schema]
  );
  assert.equal(announcementBeforeCleanup.rowCount, 0, "the guard must stop before applying any schema changes");

  // Simulate the separately approved legacy-token revocation/cleanup pass.
  await client.query('DELETE FROM "GoogleChatStudentConnection" WHERE "id" = $1', ["legacy-chat-link"]);
  await client.query(migration);

  const table = await client.query(
    "SELECT table_name FROM information_schema.tables WHERE table_schema = $1 AND table_name = 'SchoolAnnouncement'",
    [schema]
  );
  assert.equal(table.rowCount, 1, "SchoolAnnouncement table must be created");
  const columns = await client.query(
    "SELECT column_name, is_nullable FROM information_schema.columns WHERE table_schema = $1 AND table_name = 'SchoolAnnouncement'",
    [schema]
  );
  const names = new Set(columns.rows.map(row => row.column_name));
  for (const name of ["id", "schoolId", "authorId", "title", "body", "status", "isPinned", "publishAt", "expiresAt", "createdAt", "updatedAt"]) {
    assert.ok(names.has(name), `SchoolAnnouncement.${name} must exist`);
  }
  const indexes = await client.query(
    "SELECT indexname FROM pg_indexes WHERE schemaname = $1 AND tablename = 'SchoolAnnouncement'",
    [schema]
  );
  assert.ok(indexes.rows.some(row => row.indexname === "SchoolAnnouncement_schoolId_status_isPinned_publishAt_idx"));
  assert.ok(indexes.rows.some(row => row.indexname === "SchoolAnnouncement_authorId_createdAt_idx"));

  const fks = await client.query(
    `SELECT conname, confdeltype FROM pg_constraint WHERE conrelid = '"SchoolAnnouncement"'::regclass AND contype = 'f'`
  );
  assert.equal(fks.rowCount, 2);
  assert.ok(fks.rows.some(row => row.conname === "SchoolAnnouncement_schoolId_fkey" && row.confdeltype === "c"));
  assert.ok(fks.rows.some(row => row.conname === "SchoolAnnouncement_authorId_fkey" && row.confdeltype === "r"));

  await client.query(
    'INSERT INTO "SchoolAnnouncement" ("id", "schoolId", "authorId", "title", "body", "status", "isPinned", "updatedAt") VALUES ($1, $2, $3, $4, $5, $6, $7, NOW())',
    ["announcement-1", "school-1", "teacher-1", "Welcome", "School opens Monday.", "PUBLISHED", true]
  );
  const readBack = await client.query(
    'SELECT "status"::text AS status, "isPinned" FROM "SchoolAnnouncement" WHERE "id" = $1',
    ["announcement-1"]
  );
  assert.deepEqual(readBack.rows, [{ status: "PUBLISHED", isPinned: true }]);

  const legacy = await client.query(
    "SELECT table_name FROM information_schema.tables WHERE table_schema = $1 AND table_name = 'GoogleChatStudentConnection'",
    [schema]
  );
  assert.equal(legacy.rowCount, 0, "obsolete student-specific Google Chat OAuth table must be removed");
  await assert.rejects(
    client.query('DELETE FROM "User" WHERE "id" = $1', ["teacher-1"]),
    error => error.code === "23503"
  );
  await client.query('DELETE FROM "School" WHERE "id" = $1', ["school-1"]);
  const remaining = await client.query('SELECT COUNT(*)::int AS count FROM "SchoolAnnouncement"');
  assert.equal(remaining.rows[0].count, 0, "school deletion must cascade to its announcement board");
  console.log("School announcements/native Portal Chat migration passed: tenant table, enum, indexes, FK behavior, and removal of student Google Chat OAuth storage.");
} finally {
  await client.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`).catch(() => undefined);
  await client.end();
}
