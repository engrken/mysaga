import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { POSTURE_SQL, collectTenantPosture, summarizeTenantPosture } from "../scripts/tenant-db-posture-core.mjs";

const script = readFileSync(new URL("../scripts/audit-tenant-database.mjs", import.meta.url), "utf8");

test("catalog inventory consists only of single SELECT statements", () => {
  for (const [name, sql] of Object.entries(POSTURE_SQL)) {
    assert.match(sql.trimStart(), /^SELECT\b/i, name);
    assert.equal((sql.match(/;/g) ?? []).length, 0, name);
  }
});

test("audit CLI requires explicit read-only confirmation and begins a read-only transaction", () => {
  assert.match(script, /--confirm-read-only/);
  assert.match(script, /SET TRANSACTION READ ONLY/);
  assert.match(script, /process\.env\.DATABASE_URL\?\.trim\(\)/);
  assert.doesNotMatch(script, /MAIN_POSTGRES_PRISMA_URL/);
  assert.doesNotMatch(script, /prisma\.migrate|prisma db push|CREATE POLICY|ALTER TABLE|\bGRANT\b|\bREVOKE\b/i);
});

test("summary reports only direct tenant-key candidates and does not misclassify child tables", () => {
  const summary = summarizeTenantPosture({
    tables: [
      { table_name: "User", has_school_id: true, has_organization_id: false, rls_enabled: false, rls_forced: false, policy_count: 0 },
      { table_name: "Score", has_school_id: false, has_organization_id: false, rls_enabled: false, rls_forced: false, policy_count: 0 },
      { table_name: "GlobalAdminAudit", has_school_id: false, has_organization_id: false, rls_enabled: false, rls_forced: false, policy_count: 0 }
    ],
    policies: [], memberships: [], grants: [], sequences: []
  });
  assert.equal(summary.publicTableCount, 3);
  assert.equal(summary.directTenantKeyTableCount, 1);
  assert.deepEqual(summary.directTenantKeyTablesMissingRls, ["User"]);
  assert.deepEqual(summary.directTenantKeyTablesMissingPolicies, ["User"]);
});

test("collector fails closed unless PostgreSQL confirms the transaction is read-only", async () => {
  await assert.rejects(
    collectTenantPosture({ $queryRawUnsafe: async () => [{ transaction_read_only: "off" }] }),
    /active read-only PostgreSQL transaction/
  );
});

test("collector reads every catalog section after the read-only session check", async () => {
  const calls = [];
  const fixtures = {
    identity: [{ database_name: "test", runtime_role: "runtime_test", login_role: "runtime_test", active_schema: "public", transaction_read_only: "on" }],
    runtimeRole: [{ rolname: "runtime_test", is_superuser: false, bypasses_rls: false }],
    memberships: [],
    tables: [{ table_name: "User", has_school_id: true, has_organization_id: false, rls_enabled: false, rls_forced: false, policy_count: 0 }],
    policies: [], grants: [], sequences: []
  };
  const transaction = {
    async $queryRawUnsafe(sql) {
      const entry = Object.entries(POSTURE_SQL).find(([, value]) => value === sql);
      assert.ok(entry, "collector must use a fixed catalog query");
      calls.push(entry[0]);
      return fixtures[entry[0]];
    }
  };
  const report = await collectTenantPosture(transaction);
  assert.deepEqual(calls, ["identity", "runtimeRole", "memberships", "tables", "policies", "grants", "sequences"]);
  assert.equal(report.summary.directTenantKeyTableCount, 1);
});
