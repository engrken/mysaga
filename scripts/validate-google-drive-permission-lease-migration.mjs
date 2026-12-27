import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import pg from "pg";

const { Client } = pg;
const connectionString = process.env.DATABASE_URL;
if (!connectionString) throw new Error("DATABASE_URL is required for the isolated Drive lease migration test.");

const migration = await readFile(
  new URL("../prisma/migrations/20261227000100_google_drive_permission_leases/migration.sql", import.meta.url),
  "utf8"
);
const schema = `drive_permission_lease_${process.pid}_${Date.now()}`;
if (!/^[a-z0-9_]+$/.test(schema)) throw new Error("Unsafe isolated test schema name.");

const client = new Client({ connectionString });
await client.connect();
try {
  await client.query(`CREATE SCHEMA "${schema}"`);
  await client.query(`SET search_path TO "${schema}"`);
  await client.query(`
    CREATE TYPE "GoogleDrivePermissionPurpose" AS ENUM ('CLASS_MATERIAL', 'STUDENT_SUBMISSION');
    CREATE TABLE "School" ("id" TEXT PRIMARY KEY);
    CREATE TABLE "User" (
      "id" TEXT PRIMARY KEY,
      "schoolId" TEXT NOT NULL,
      CONSTRAINT "User_schoolId_id_key" UNIQUE ("schoolId", "id")
    );
  `);
  await client.query(migration);

  const table = await client.query(
    "SELECT column_name, is_nullable FROM information_schema.columns WHERE table_schema = $1 AND table_name = 'GoogleDrivePermissionLease'",
    [schema]
  );
  assert.equal(table.rowCount, 22, "lease table must contain its full operation, ownership and audit projection");
  const primary = await client.query(
    `SELECT pg_get_constraintdef(oid) AS definition FROM pg_constraint WHERE conrelid = '"GoogleDrivePermissionLease"'::regclass AND contype = 'p'`,
  );
  assert.match(primary.rows[0]?.definition ?? "", /schoolId.*fileId.*googleSubject/);

  await client.query('INSERT INTO "School" ("id") VALUES ($1), ($2)', ["school-a", "school-b"]);
  await client.query(
    'INSERT INTO "User" ("id", "schoolId") VALUES ($1, $3), ($2, $3), ($4, $5), ($6, $5)',
    ["owner-a", "student-a", "school-a", "owner-b", "school-b", "student-b"]
  );
  const lease = {
    schoolId: "school-a",
    fileId: "drive-file-1",
    googleSubject: "google-recipient-1",
    action: "GRANT",
    status: "ACTIVE",
    operationToken: "operation-token-1",
    ownerUserId: "owner-a",
    recipientUserId: "student-a",
    recipientGoogleEmail: "student@example.test",
    ownerGoogleSubject: "google-owner-1",
    subjectId: "subject-1",
    purpose: "CLASS_MATERIAL"
  };
  const insert = async (record, onConflict = false) => {
    const conflictClause = onConflict
      ? 'ON CONFLICT ("schoolId", "fileId", "googleSubject") DO NOTHING'
      : "";
    return client.query(
      `INSERT INTO "GoogleDrivePermissionLease" (
        "schoolId", "fileId", "googleSubject", "action", "status",
        "operationToken", "ownerUserId", "recipientUserId",
        "recipientGoogleEmail", "ownerGoogleSubject", "subjectId", "purpose"
      ) VALUES ($1, $2, $3, $4::"GoogleDrivePermissionLeaseAction",
        $5::"GoogleDrivePermissionLeaseStatus", $6, $7, $8, $9, $10, $11,
        $12::"GoogleDrivePermissionPurpose") ${conflictClause}`,
      [
        record.schoolId, record.fileId, record.googleSubject, record.action,
        record.status, record.operationToken, record.ownerUserId,
        record.recipientUserId, record.recipientGoogleEmail,
        record.ownerGoogleSubject, record.subjectId, record.purpose
      ]
    );
  };

  const first = await insert(lease);
  assert.equal(first.rowCount, 1, "first operation must claim the lease");
  const duplicate = await insert({ ...lease, action: "REVOKE", operationToken: "operation-token-2" }, true);
  assert.equal(duplicate.rowCount, 0, "concurrent grant/revoke must not take the existing claim");
  const unchanged = await client.query(
    'SELECT "action", "operationToken" FROM "GoogleDrivePermissionLease" WHERE "schoolId"=$1 AND "fileId"=$2 AND "googleSubject"=$3',
    [lease.schoolId, lease.fileId, lease.googleSubject]
  );
  assert.deepEqual(unchanged.rows, [{ action: "GRANT", operationToken: "operation-token-1" }]);

  await client.query(
    'UPDATE "GoogleDrivePermissionLease" SET "status" = $1, "lastError" = $2 WHERE "operationToken" = $3',
    ["RECOVERY_REQUIRED", "provider result uncertain", lease.operationToken]
  );
  const held = await client.query(
    'SELECT "status" FROM "GoogleDrivePermissionLease" WHERE "operationToken" = $1',
    [lease.operationToken]
  );
  assert.equal(held.rows[0]?.status, "RECOVERY_REQUIRED", "uncertain operations remain durably blocked");

  await assert.rejects(
    insert({
      ...lease,
      fileId: "drive-file-cross-owner",
      ownerUserId: "owner-b",
      operationToken: "operation-token-3"
    }),
    error => error.code === "23503"
  );
  await assert.rejects(
    insert({
      ...lease,
      fileId: "drive-file-cross-recipient",
      recipientUserId: "student-b",
      operationToken: "operation-token-4"
    }),
    error => error.code === "23503"
  );

  const release = await client.query(
    'DELETE FROM "GoogleDrivePermissionLease" WHERE "schoolId"=$1 AND "fileId"=$2 AND "googleSubject"=$3 AND "operationToken"=$4',
    [lease.schoolId, lease.fileId, lease.googleSubject, "wrong-operation-token"]
  );
  assert.equal(release.rowCount, 0, "a different caller cannot release the claim");
  const exactRelease = await client.query(
    'DELETE FROM "GoogleDrivePermissionLease" WHERE "schoolId"=$1 AND "fileId"=$2 AND "googleSubject"=$3 AND "operationToken"=$4',
    [lease.schoolId, lease.fileId, lease.googleSubject, lease.operationToken]
  );
  assert.equal(exactRelease.rowCount, 1, "the exact operation owner can release its claim after reconciliation");
} finally {
  await client.query("ROLLBACK").catch(() => undefined);
  await client.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`).catch(() => undefined);
  await client.end();
}

console.log("Google Drive lease migration tests passed: composite uniqueness, no-overwrite claim, durable recovery state, tenant-composite FKs and exact-token release.");
