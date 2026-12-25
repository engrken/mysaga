import assert from "node:assert/strict";
import { Pool } from "pg";

const databaseUrl = process.env.DATABASE_URL;
assert.equal(process.env.CI, "true", "This historical baseline fixture is CI-only.");
assert.equal(process.env.LEGACY_SAGA_BASELINE_FIXTURE, "true",
  "Set LEGACY_SAGA_BASELINE_FIXTURE=true only in the disposable migration workflow.");
assert.ok(databaseUrl, "DATABASE_URL is required.");

const parsed = new URL(databaseUrl);
assert.ok(["127.0.0.1", "localhost"].includes(parsed.hostname),
  "Refusing to prepare a remote database.");
assert.equal(parsed.pathname.slice(1), "saga_live_quiz_ci",
  "Refusing to prepare an unexpected database.");

const pool = new Pool({ connectionString: parsed.toString(), max: 1 });

try {
  const existing = await pool.query(`
    SELECT table_name
    FROM information_schema.tables
    WHERE table_schema = 'public' AND table_type = 'BASE TABLE'
  `);
  assert.deepEqual(existing.rows, [],
    "The historical fixture expects a clean disposable PostgreSQL database.");

  // StudentDirectory predates the committed Prisma migration baseline. The
  // 20261108000700_school_tenant_isolation migration intentionally transforms
  // this legacy global table by adding schoolId and replacing its global keys.
  await pool.query(`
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

  await pool.query(`
    INSERT INTO "StudentDirectory"
      ("studentNumber", "firstName", "middleName", "lastName", "fullName",
       "email", "courseProgram", "yearLevel", "section", "updatedAt")
    VALUES
      ('CI-STUDENT-0001', 'CI', NULL, 'Student', 'CI Student',
       'ci-student@example.invalid', 'CI Program', '1', NULL, CURRENT_TIMESTAMP)
  `);

  const verify = await pool.query(`
    SELECT "studentNumber", "email"
    FROM "StudentDirectory"
    WHERE "studentNumber" = 'CI-STUDENT-0001'
  `);
  assert.equal(verify.rowCount, 1);
} finally {
  await pool.end();
}
