import assert from "node:assert/strict";
import test from "node:test";
import { Pool } from "pg";

test("legacy StudentDirectory baseline is migrated to the school-scoped composite key", {
  skip: process.env.LEGACY_SAGA_BASELINE_FIXTURE !== "true"
}, async () => {
  assert.equal(process.env.CI, "true");
  const url = new URL(process.env.DATABASE_URL || "");
  assert.ok(["127.0.0.1", "localhost"].includes(url.hostname),
    "Refusing to inspect a remote database.");
  assert.equal(url.pathname.slice(1), "saga_live_quiz_ci");

  const pool = new Pool({ connectionString: url.toString(), max: 1 });
  try {
    const row = await pool.query(`
      SELECT "schoolId", "studentNumber", "email"
      FROM "StudentDirectory"
      WHERE "studentNumber" = 'CI-STUDENT-0001'
    `);
    assert.deepEqual(row.rows, [{
      schoolId: "school_fcu",
      studentNumber: "CI-STUDENT-0001",
      email: "ci-student@example.invalid"
    }]);

    const key = await pool.query(`
      SELECT array_agg(attribute.attname ORDER BY key_column.ordinality) AS columns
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
    assert.deepEqual(key.rows[0]?.columns, ["schoolId", "studentNumber"]);
  } finally {
    await pool.end();
  }
});
