import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import pg from "pg";

const { Client } = pg;
const connectionString = process.env.DATABASE_URL;
if (!connectionString) throw new Error("DATABASE_URL is required for the isolated migration test.");

const migration = await readFile(
  new URL("../prisma/migrations/20261216120000_tenant_billing_decimal_precision/migration.sql", import.meta.url),
  "utf8"
);

async function withSchema(schema, run) {
  const client = new Client({ connectionString });
  await client.connect();
  await client.query(`CREATE SCHEMA "${schema}"`);
  await client.query(`SET search_path TO "${schema}"`);
  try {
    await client.query(`
      CREATE TABLE "TenantPayment" (
        "id" TEXT PRIMARY KEY,
        "schoolId" TEXT NOT NULL,
        "amount" DOUBLE PRECISION NOT NULL,
        "reference" TEXT
      );
      CREATE TABLE "TenantInvoice" (
        "id" TEXT PRIMARY KEY,
        "schoolId" TEXT NOT NULL,
        "amount" DOUBLE PRECISION NOT NULL
      );
    `);
    return await run(client);
  } finally {
    await client.query("ROLLBACK").catch(() => undefined);
    await client.query(`DROP SCHEMA "${schema}" CASCADE`).catch(() => undefined);
    await client.end();
  }
}

async function assertMigrationAbortsAtomically(schema, paymentRows, expectedMessage) {
  await withSchema(schema, async client => {
    for (const [id, schoolId, amount, reference] of paymentRows) {
      await client.query(
        'INSERT INTO "TenantPayment" ("id", "schoolId", "amount", "reference") VALUES ($1, $2, $3, $4)',
        [id, schoolId, amount, reference]
      );
    }
    await client.query(
      'INSERT INTO "TenantInvoice" ("id", "schoolId", "amount") VALUES ($1, $2, $3)',
      [`invoice-${schema}`, "school-1", 100.25]
    );

    let failure;
    try {
      await client.query(migration);
    } catch (error) {
      failure = error;
    }
    assert.ok(failure, `Expected migration to abort for ${schema}`);
    assert.match(String(failure.message), expectedMessage);

    await client.query("ROLLBACK");
    const columns = await client.query(
      "SELECT table_name, data_type FROM information_schema.columns WHERE table_schema = $1 AND column_name = 'amount' ORDER BY table_name",
      [schema]
    );
    assert.equal(columns.rows.length, 2);
    assert.ok(columns.rows.every(row => row.data_type === "double precision"), "failed migration must leave both Float columns unchanged");

    const indexes = await client.query(
      "SELECT indexname FROM pg_indexes WHERE schemaname = $1 AND indexname = 'TenantPayment_schoolId_reference_key'",
      [schema]
    );
    assert.equal(indexes.rowCount, 0, "failed migration must not leave a partial unique index");
  });
}

await withSchema("billing_migration_success_test", async client => {
  await client.query(
    'INSERT INTO "TenantPayment" ("id", "schoolId", "amount", "reference") VALUES ($1, $2, $3, $4), ($5, $2, $6, NULL)',
    ["payment-1", "school-1", 125.5, "REF-001", "payment-2", 499.99]
  );
  await client.query(
    'INSERT INTO "TenantInvoice" ("id", "schoolId", "amount") VALUES ($1, $2, $3)',
    ["invoice-1", "school-1", 625.49]
  );

  await client.query(migration);

  const columns = await client.query(
    "SELECT table_name, data_type, numeric_precision, numeric_scale FROM information_schema.columns WHERE table_schema = $1 AND column_name = 'amount' ORDER BY table_name",
    ["billing_migration_success_test"]
  );
  assert.equal(columns.rowCount, 2);
  assert.ok(columns.rows.every(row => row.data_type === "numeric" && row.numeric_precision === 12 && row.numeric_scale === 2));

  const payments = await client.query('SELECT "id", "amount"::text AS amount FROM "TenantPayment" ORDER BY "id"');
  assert.deepEqual(payments.rows, [
    { id: "payment-1", amount: "125.50" },
    { id: "payment-2", amount: "499.99" }
  ]);
  const invoice = await client.query('SELECT "amount"::text AS amount FROM "TenantInvoice" WHERE "id" = $1', ["invoice-1"]);
  assert.equal(invoice.rows[0].amount, "625.49");

  await client.query(
    'INSERT INTO "TenantPayment" ("id", "schoolId", "amount", "reference") VALUES ($1, $2, $3, NULL), ($4, $2, $5, NULL)',
    ["payment-null-1", "school-1", 1.0, "payment-null-2", 2.0]
  );
  await assert.rejects(
    client.query(
      'INSERT INTO "TenantPayment" ("id", "schoolId", "amount", "reference") VALUES ($1, $2, $3, $4)',
      ["payment-duplicate", "school-1", 2.0, "REF-001"]
    ),
    error => error.code === "23505"
  );
  await assert.rejects(
    client.query(
      'INSERT INTO "TenantPayment" ("id", "schoolId", "amount") VALUES ($1, $2, $3)',
      ["payment-over-cap", "school-1", 10000000.01]
    ),
    error => error.code === "23514"
  );
  await assert.rejects(
    client.query(
      'INSERT INTO "TenantInvoice" ("id", "schoolId", "amount") VALUES ($1, $2, $3)',
      ["invoice-over-cap", "school-1", 10000000.01]
    ),
    error => error.code === "23514"
  );
});

await assertMigrationAbortsAtomically(
  "billing_migration_subcent_test",
  [["payment-subcent", "school-1", 125.501, "REF-SUBCENT"]],
  /outside the approved PHP precision\/range policy/
);

await assertMigrationAbortsAtomically(
  "billing_migration_duplicate_test",
  [
    ["payment-duplicate-1", "school-1", 125.5, "REF-DUP"],
    ["payment-duplicate-2", "school-1", 499.99, "REF-DUP"]
  ],
  /duplicate school\/reference groups/
);

await assertMigrationAbortsAtomically(
  "billing_migration_blank_reference_test",
  [["payment-blank", "school-1", 125.5, "   "]],
  /blank references/
);

console.log("Tenant billing migration PostgreSQL tests passed: valid conversion, exact cents, NULL references, uniqueness, amount checks, and atomic rollback on sub-cent/duplicate/blank-reference preconditions.");
