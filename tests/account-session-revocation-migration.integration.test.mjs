import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { Pool } from "pg";

test("account session migration is additive and defaults old and new accounts to generation zero", {
  skip: process.env.ACCOUNT_SESSION_MIGRATION_TEST !== "true"
}, async () => {
  assert.equal(process.env.CI, "true", "Migration rehearsal is CI-only.");
  assert.ok(process.env.DATABASE_URL, "DATABASE_URL is required.");
  const databaseUrl = new URL(process.env.DATABASE_URL);
  assert.ok(["127.0.0.1", "localhost"].includes(databaseUrl.hostname),
    "Refusing to run the migration rehearsal against a remote database.");
  assert.equal(databaseUrl.pathname.slice(1), "saga_live_quiz_ci");

  const pool = new Pool({ connectionString: databaseUrl.toString(), max: 1 });
  const client = await pool.connect();
  const schema = `session_revocation_${randomUUID().replace(/-/g, "")}`;
  let transactionOpen = false;

  try {
    await client.query("BEGIN");
    transactionOpen = true;
    await client.query(`CREATE SCHEMA "${schema}"`);
    await client.query(`SET LOCAL search_path TO "${schema}", public`);

    // Model the minimum pre-existing User table contract. The test verifies
    // the exact migration file without replaying unrelated historical migrations.
    await client.query(`
      CREATE TABLE "User" (
        "id" TEXT PRIMARY KEY,
        "email" TEXT NOT NULL
      )
    `);
    await client.query(
      'INSERT INTO "User" ("id", "email") VALUES ($1, $2)',
      ["legacy-user", "legacy@example.invalid"]
    );

    const migrationPath = path.resolve(
      import.meta.dirname,
      "../prisma/migrations/20261225000200_account_session_revocation/migration.sql"
    );
    const migrationSql = await readFile(migrationPath, "utf8");
    await client.query(migrationSql);

    const existing = await client.query(
      'SELECT "sessionVersion" FROM "User" WHERE "id" = $1',
      ["legacy-user"]
    );
    assert.equal(existing.rows[0]?.sessionVersion, 0,
      "Existing accounts must receive generation zero.");

    await client.query(
      'INSERT INTO "User" ("id", "email") VALUES ($1, $2)',
      ["new-user", "new@example.invalid"]
    );
    const created = await client.query(
      'SELECT "sessionVersion" FROM "User" WHERE "id" = $1',
      ["new-user"]
    );
    assert.equal(created.rows[0]?.sessionVersion, 0,
      "New accounts must inherit generation zero.");

    await client.query(
      'UPDATE "User" SET "sessionVersion" = "sessionVersion" + 1 WHERE "id" = $1',
      ["legacy-user"]
    );
    const revoked = await client.query(
      'SELECT "sessionVersion" FROM "User" WHERE "id" = $1',
      ["legacy-user"]
    );
    assert.equal(revoked.rows[0]?.sessionVersion, 1,
      "An account generation increment must be persisted.");
  } finally {
    if (transactionOpen) {
      try { await client.query("ROLLBACK"); } catch { /* Preserve original failure. */ }
    }
    client.release();
    await pool.end();
  }
});
