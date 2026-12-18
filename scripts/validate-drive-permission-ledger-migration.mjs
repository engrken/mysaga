import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import pg from "pg";

const { Client } = pg;
const connectionString = process.env.DATABASE_URL;
if (!connectionString) throw new Error("DATABASE_URL is required for the isolated migration test.");

const migration = await readFile(
  new URL("../prisma/migrations/20261218140000_preserve_drive_permission_ledger_on_class_delete/migration.sql", import.meta.url),
  "utf8"
);

const schema = "drive_permission_ledger_migration_test";
const client = new Client({ connectionString });
await client.connect();
try {
  await client.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
  await client.query(`CREATE SCHEMA "${schema}"`);
  await client.query(`SET search_path TO "${schema}"`);
  await client.query(`
    CREATE TABLE "Subject" (
      "id" TEXT PRIMARY KEY
    );
    CREATE TABLE "GoogleDriveFilePermission" (
      "id" TEXT PRIMARY KEY,
      "schoolId" TEXT NOT NULL,
      "fileId" TEXT NOT NULL,
      "permissionId" TEXT,
      "googleSubject" TEXT NOT NULL,
      "googleEmail" TEXT NOT NULL,
      "recipientUserId" TEXT NOT NULL,
      "subjectId" TEXT NOT NULL,
      CONSTRAINT "GoogleDriveFilePermission_subjectId_fkey"
        FOREIGN KEY ("subjectId") REFERENCES "Subject"("id")
        ON DELETE CASCADE ON UPDATE CASCADE
    );
  `);
  await client.query('INSERT INTO "Subject" ("id") VALUES ($1)', ["subject-delete-test"]);
  await client.query(
    `INSERT INTO "GoogleDriveFilePermission"
      ("id", "schoolId", "fileId", "permissionId", "googleSubject", "googleEmail", "recipientUserId", "subjectId")
      VALUES
      ($1, $2, $3, $4, $5, $6, $7, $8),
      ($9, $2, $10, $11, $5, $12, $13, $8)`,
    [
      "permission-ledger-1", "school-1", "drive-file-1", "provider-permission-1",
      "google-sub-1", "student1@example.test", "student-user-1", "subject-delete-test",
      "permission-ledger-2", "drive-file-2", "provider-permission-2",
      "student2@example.test", "student-user-2"
    ]
  );

  await client.query(migration);

  const constraint = await client.query(
    `SELECT confdeltype
       FROM pg_constraint
      WHERE conname = 'GoogleDriveFilePermission_subjectId_fkey'
        AND conrelid = '"GoogleDriveFilePermission"'::regclass`
  );
  assert.equal(constraint.rowCount, 1);
  assert.equal(constraint.rows[0].confdeltype, "n", "Subject deletion must use ON DELETE SET NULL");

  await client.query('DELETE FROM "Subject" WHERE "id" = $1', ["subject-delete-test"]);
  const remaining = await client.query(
    `SELECT "id", "fileId", "permissionId", "googleSubject", "googleEmail", "recipientUserId", "subjectId"
       FROM "GoogleDriveFilePermission"
      ORDER BY "id"`
  );
  assert.equal(remaining.rowCount, 2, "permission ledger rows must survive class deletion");
  assert.deepEqual(remaining.rows, [
    {
      id: "permission-ledger-1",
      fileId: "drive-file-1",
      permissionId: "provider-permission-1",
      googleSubject: "google-sub-1",
      googleEmail: "student1@example.test",
      recipientUserId: "student-user-1",
      subjectId: null
    },
    {
      id: "permission-ledger-2",
      fileId: "drive-file-2",
      permissionId: "provider-permission-2",
      googleSubject: "google-sub-1",
      googleEmail: "student2@example.test",
      recipientUserId: "student-user-2",
      subjectId: null
    }
  ]);
  console.log("Class-delete Drive permission migration passed: Subject deletion retained both exact ledger rows and nulled only the Subject references.");
} finally {
  await client.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`).catch(() => undefined);
  await client.end();
}
