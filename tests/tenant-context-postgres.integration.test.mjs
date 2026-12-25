import assert from "node:assert/strict";
import test from "node:test";
import { PrismaClient } from "../src/generated/prisma/client.ts";
import { PrismaPg } from "@prisma/adapter-pg";
import { withTransactionLocalTenantContext } from "../src/lib/tenant-context-core.ts";

const settingName = "app.current_school_id";
const runtimeRole = "saga_tenant_context_runtime_test";

test("transaction-local school context enforces synthetic RLS and clears on commit/rollback", {
  skip: process.env.LIVE_QUIZ_POSTGRES_INTEGRATION !== "true"
}, async () => {
  assert.equal(process.env.CI, "true", "This integration test is CI-only.");
  assert.ok(process.env.DATABASE_URL, "DATABASE_URL is required.");
  const databaseUrl = new URL(process.env.DATABASE_URL);
  assert.ok(["127.0.0.1", "localhost"].includes(databaseUrl.hostname),
    "Refusing to run tenant-context integration tests against a remote database.");
  assert.equal(databaseUrl.pathname.replace(/^\//, ""), "saga_live_quiz_ci");

  const prisma = new PrismaClient({
    adapter: new PrismaPg({ connectionString: databaseUrl.toString(), max: 1 })
  });
  const withSchool = (schoolId, operation) => withTransactionLocalTenantContext(
    callback => prisma.$transaction(callback, { maxWait: 10_000, timeout: 15_000 }),
    schoolId,
    settingName,
    operation
  );

  try {
    await prisma.$transaction(async transaction => {
      await transaction.$executeRawUnsafe(
        "DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'saga_tenant_context_runtime_test') THEN CREATE ROLE saga_tenant_context_runtime_test NOLOGIN; END IF; END $$"
      );
      await transaction.$executeRawUnsafe(
        "CREATE TEMP TABLE tenant_context_probe (tenant_id text NOT NULL, label text NOT NULL) ON COMMIT PRESERVE ROWS"
      );
      await transaction.$executeRawUnsafe(
        "INSERT INTO pg_temp.tenant_context_probe (tenant_id, label) VALUES ('school-a', 'A row'), ('school-b', 'B row')"
      );
      await transaction.$executeRawUnsafe(
        "GRANT SELECT, INSERT ON tenant_context_probe TO saga_tenant_context_runtime_test"
      );
      await transaction.$executeRawUnsafe("ALTER TABLE tenant_context_probe ENABLE ROW LEVEL SECURITY");
      await transaction.$executeRawUnsafe("ALTER TABLE tenant_context_probe FORCE ROW LEVEL SECURITY");
      await transaction.$executeRawUnsafe(
        "CREATE POLICY tenant_context_probe_isolation ON tenant_context_probe USING (tenant_id = NULLIF(current_setting('app.current_school_id', true), '')) WITH CHECK (tenant_id = NULLIF(current_setting('app.current_school_id', true), ''))"
      );
    });

    const readForSchool = async schoolId => withSchool(schoolId, async transaction => {
      await transaction.$executeRawUnsafe("SET LOCAL ROLE saga_tenant_context_runtime_test");
      const rows = await transaction.$queryRawUnsafe(
        "SELECT tenant_id, label FROM pg_temp.tenant_context_probe ORDER BY tenant_id"
      );
      const [backend] = await transaction.$queryRawUnsafe("SELECT pg_backend_pid() AS backend_pid");
      return { rows, backendPid: Number(backend.backend_pid) };
    });

    const schoolA = await readForSchool("school-a");
    const schoolB = await readForSchool("school-b");
    assert.deepEqual(schoolA.rows.map(row => row.tenant_id), ["school-a"]);
    assert.deepEqual(schoolB.rows.map(row => row.tenant_id), ["school-b"]);
    assert.equal(schoolA.backendPid, schoolB.backendPid, "Pool max=1 must reuse the same PostgreSQL backend.");

    await withSchool("school-a", async transaction => {
      await transaction.$executeRawUnsafe("SET LOCAL ROLE saga_tenant_context_runtime_test");
      await transaction.$executeRawUnsafe(
        "INSERT INTO pg_temp.tenant_context_probe (tenant_id, label) VALUES ($1, $2)",
        "school-a",
        "allowed write"
      );
    });

    await assert.rejects(withSchool("school-a", async transaction => {
      await transaction.$executeRawUnsafe("SET LOCAL ROLE saga_tenant_context_runtime_test");
      await transaction.$executeRawUnsafe(
        "INSERT INTO pg_temp.tenant_context_probe (tenant_id, label) VALUES ($1, $2)",
        "school-b",
        "cross-school write must fail"
      );
    }));

    await assert.rejects(withSchool("school-b", async transaction => {
      await transaction.$executeRawUnsafe("SET LOCAL ROLE saga_tenant_context_runtime_test");
      throw new Error("intentional rollback");
    }), /intentional rollback/);

    const unscoped = await prisma.$transaction(async transaction => {
      await transaction.$executeRawUnsafe("SET LOCAL ROLE saga_tenant_context_runtime_test");
      const rows = await transaction.$queryRawUnsafe(
        "SELECT tenant_id FROM pg_temp.tenant_context_probe ORDER BY tenant_id"
      );
      const [setting] = await transaction.$queryRawUnsafe(
        "SELECT current_setting($1, true) AS tenant_id", settingName
      );
      return { rows, tenantId: setting.tenant_id };
    });

    assert.deepEqual(unscoped.rows, [], "Missing context must expose no rows under the synthetic RLS policy.");
    assert.ok(unscoped.tenantId === null || unscoped.tenantId === "",
      "Transaction-local context must not leak into the next pooled transaction.");
  } finally {
    await prisma.$disconnect();
  }
});
