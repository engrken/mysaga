import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { Pool } from "pg";

test("legacy school-tenant migration backfills and scopes all three core tables", {
  skip: process.env.SCHOOL_TENANT_MIGRATION_TEST !== "true"
}, async () => {
  assert.equal(process.env.CI, "true", "Migration rehearsal is CI-only.");
  assert.equal(process.env.SCHOOL_TENANT_MIGRATION_TEST, "true");
  const url = new URL(process.env.DATABASE_URL || "");
  assert.ok(["127.0.0.1", "localhost"].includes(url.hostname),
    "Refusing to run migration rehearsal against a remote database.");
  assert.equal(url.pathname.slice(1), "saga_live_quiz_ci");

  const pool = new Pool({ connectionString: url.toString(), max: 1 });
  const client = await pool.connect();
  const schema = `school_tenant_migration_${randomUUID().replace(/-/g, "")}`;
  let inTransaction = false;

  try {
    await client.query("BEGIN");
    inTransaction = true;
    await client.query(`CREATE SCHEMA "${schema}"`);
    await client.query(`SET LOCAL search_path TO "${schema}", public`);

    // Model the pre-tenant legacy tables which migration 007 transforms.
    await client.query(`
      CREATE TABLE "User" (
        "id" TEXT PRIMARY KEY,
        "email" TEXT NOT NULL,
        "studentNumber" TEXT,
        "role" TEXT NOT NULL
      )
    `);
    await client.query('CREATE UNIQUE INDEX "User_email_key" ON "User" ("email")');
    await client.query('CREATE UNIQUE INDEX "User_studentNumber_key" ON "User" ("studentNumber")');

    await client.query(`
      CREATE TABLE "Subject" (
        "id" TEXT PRIMARY KEY,
        "teacherId" TEXT NOT NULL,
        "academicYear" TEXT NOT NULL,
        "term" TEXT NOT NULL,
        "gradeStatus" TEXT NOT NULL,
        "submittedAt" TIMESTAMP(3)
      )
    `);

    await client.query(`
      CREATE TABLE "StudentDirectory" (
        "studentNumber" TEXT NOT NULL,
        "firstName" TEXT NOT NULL,
        "middleName" TEXT,
        "lastName" TEXT NOT NULL,
        "fullName" TEXT NOT NULL,
        "email" TEXT NOT NULL,
        "courseProgram" TEXT NOT NULL,
        "yearLevel" TEXT NOT NULL,
        "section" TEXT,
        "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
        "updatedAt" TIMESTAMP(3) NOT NULL,
        CONSTRAINT "StudentDirectory_pkey" PRIMARY KEY ("studentNumber"),
        CONSTRAINT "StudentDirectory_email_key" UNIQUE ("email")
      )
    `);

    await client.query(
      'INSERT INTO "User" ("id", "email", "studentNumber", "role") VALUES ($1, $2, $3, $4)',
      ["legacy-teacher", "teacher@example.invalid", null, "TEACHER"]
    );
    await client.query(
      'INSERT INTO "Subject" ("id", "teacherId", "academicYear", "term", "gradeStatus") VALUES ($1, $2, $3, $4, $5)',
      ["legacy-subject", "legacy-teacher", "2026-2027", "1st", "DRAFT"]
    );
    await client.query(`
      INSERT INTO "StudentDirectory"
        ("studentNumber", "firstName", "middleName", "lastName", "fullName",
         "email", "courseProgram", "yearLevel", "section", "updatedAt")
      VALUES
        ('CI-STUDENT-0001', 'CI', NULL, 'Student', 'CI Student',
         'ci-student@example.invalid', 'CI Program', '1', NULL, CURRENT_TIMESTAMP)
    `);

    const migrationPath = path.resolve(
      import.meta.dirname,
      "../prisma/migrations/20261108000700_school_tenant_isolation/migration.sql"
    );
    await client.query(await readFile(migrationPath, "utf8"));

    for (const table of ["User", "Subject", "StudentDirectory"]) {
      const result = await client.query(
        `SELECT "schoolId" FROM "${table}" WHERE "${table === "StudentDirectory" ? "studentNumber" : "id"}" = $1`,
        [table === "User" ? "legacy-teacher" : table === "Subject" ? "legacy-subject" : "CI-STUDENT-0001"]
      );
      assert.equal(result.rows[0]?.schoolId, "school_fcu",
        `${table} legacy row should be backfilled to the seeded school.`);
    }

    const primaryKey = await client.query(`
      SELECT array_agg(attribute.attname::text ORDER BY key_column.ordinality) AS columns
      FROM pg_constraint constraint_row
      JOIN LATERAL unnest(constraint_row.conkey) WITH ORDINALITY AS key_column(attnum, ordinality)
        ON true
      JOIN pg_attribute attribute
        ON attribute.attrelid = constraint_row.conrelid
       AND attribute.attnum = key_column.attnum
      WHERE constraint_row.conrelid = '"StudentDirectory"'::regclass
        AND constraint_row.contype = 'p'
      GROUP BY constraint_row.oid
    `);
    assert.deepEqual(primaryKey.rows[0]?.columns, ["schoolId", "studentNumber"]);

    const foreignKeys = await client.query(`
      SELECT relation.relname AS table_name
      FROM pg_constraint constraint_row
      JOIN pg_class relation ON relation.oid = constraint_row.conrelid
      WHERE constraint_row.contype = 'f'
        AND constraint_row.conname IN (
          'User_schoolId_fkey',
          'Subject_schoolId_fkey',
          'StudentDirectory_schoolId_fkey'
        )
      ORDER BY relation.relname
    `);
    assert.deepEqual(foreignKeys.rows.map(row => row.table_name).sort(),
      ["StudentDirectory", "Subject", "User"]);
  } finally {
    if (inTransaction) {
      try { await client.query("ROLLBACK"); } catch { /* Preserve original failure. */ }
    }
    client.release();
    await pool.end();
  }
});
