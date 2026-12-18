import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import pg from "pg";

const { Client } = pg;
const connectionString = process.env.DATABASE_URL;
if (!connectionString) throw new Error("DATABASE_URL is required for the isolated announcement migration test.");

const migration = await readFile(
  new URL("../prisma/migrations/20261218180000_school_announcements_and_faculty_permissions/migration.sql", import.meta.url),
  "utf8"
);

const schema = "school_announcement_migration_test";
const client = new Client({ connectionString });

await client.connect();
try {
  await client.query('DROP SCHEMA IF EXISTS "' + schema + '" CASCADE');
  await client.query('CREATE SCHEMA "' + schema + '"');
  await client.query('SET search_path TO "' + schema + '"');
  await client.query("BEGIN");
  await client.query(`
    CREATE TABLE "User" (
      "id" TEXT PRIMARY KEY,
      "schoolId" TEXT NOT NULL
    );
    CREATE TABLE "Announcement" (
      "id" TEXT PRIMARY KEY,
      "schoolId" TEXT NOT NULL,
      "subjectId" TEXT NOT NULL,
      "authorId" TEXT NOT NULL,
      "title" TEXT NOT NULL,
      "body" TEXT NOT NULL,
      "status" TEXT NOT NULL,
      "isPinned" BOOLEAN NOT NULL DEFAULT false,
      "publishAt" TIMESTAMP(3),
      "expiresAt" TIMESTAMP(3),
      "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
  `);
  await client.query('INSERT INTO "User" ("id","schoolId") VALUES ($1,$2)', ["teacher-1","school-1"]);
  await client.query(
    'INSERT INTO "Announcement" ("id","schoolId","subjectId","authorId","title","body","status","isPinned","publishAt") VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)',
    ["class-notice-1","school-1","subject-1","teacher-1","Class notice","Existing content","PUBLISHED",true,new Date("2026-12-18T08:00:00Z")]
  );

  await client.query(migration);

  const subjectColumn = await client.query(
    "SELECT is_nullable FROM information_schema.columns WHERE table_schema=$1 AND table_name='Announcement' AND column_name='subjectId'",
    [schema]
  );
  assert.equal(subjectColumn.rows[0]?.is_nullable, "YES", "subjectId must support school-wide records");

  const permissionColumn = await client.query(
    "SELECT is_nullable, column_default FROM information_schema.columns WHERE table_schema=$1 AND table_name='User' AND column_name='canManageSchoolAnnouncements'",
    [schema]
  );
  assert.equal(permissionColumn.rows[0]?.is_nullable, "NO");
  assert.match(permissionColumn.rows[0]?.column_default ?? "", /false/);

  const preserved = await client.query('SELECT "id","subjectId","title","body","isPinned" FROM "Announcement" WHERE "id"=$1', ["class-notice-1"]);
  assert.deepEqual(preserved.rows[0], {
    id: "class-notice-1",
    subjectId: "subject-1",
    title: "Class notice",
    body: "Existing content",
    isPinned: true
  });

  await client.query(
    'INSERT INTO "Announcement" ("id","schoolId","subjectId","authorId","title","body","status","publishAt") VALUES ($1,$2,NULL,$3,$4,$5,$6,$7)',
    ["school-notice-1","school-1","teacher-1","School notice","All-school content","PUBLISHED",new Date("2026-12-18T09:00:00Z")]
  );
  const schoolNotice = await client.query('SELECT "id","subjectId" FROM "Announcement" WHERE "id"=$1', ["school-notice-1"]);
  assert.equal(schoolNotice.rows[0].subjectId, null);

  const index = await client.query(
    "SELECT indexname FROM pg_indexes WHERE schemaname=$1 AND indexname='Announcement_schoolId_status_isPinned_publishAt_idx'",
    [schema]
  );
  assert.equal(index.rowCount, 1, "school board query index must be created");
  await client.query("COMMIT");
  console.log("School announcement migration passed: class announcements preserved, subjectId nullable, faculty permission default false, school-wide insert supported, and tenant listing index created.");
} finally {
  await client.query("ROLLBACK").catch(() => undefined);
  await client.query('SET search_path TO public').catch(() => undefined);
  await client.query('DROP SCHEMA IF EXISTS "' + schema + '" CASCADE').catch(() => undefined);
  await client.end();
}
