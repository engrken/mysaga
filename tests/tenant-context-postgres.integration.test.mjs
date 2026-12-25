import assert from "node:assert/strict";
import test from "node:test";
import { Pool } from "pg";
import { TENANT_CONTEXT_SETTING_NAMES, withTransactionLocalTenantContext } from "../src/lib/tenant-context-core.ts";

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
  assert.equal(databaseUrl.pathname.slice(1), "saga_live_quiz_ci");

  // Use the already-declared pg dependency directly. Importing the generated
  // Prisma client with Node's strip-types loader fails on its extensionless
  // generated imports; the test only needs a transaction-shaped query client.
  const pool = new Pool({ connectionString: databaseUrl.toString(), max: 1 });

  const runTransaction = async work => {
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      const transaction = {
        async $queryRawUnsafe(sql, ...values) {
          const result = await client.query(sql, values);
          return result.rows;
        },
        async $executeRawUnsafe(sql, ...values) {
          const result = await client.query(sql, values);
          return result.rowCount;
        }
      };
      const result = await work(transaction);
      await client.query("COMMIT");
      return result;
    } catch (error) {
      try {
        await client.query("ROLLBACK");
      } catch {
        // Preserve the original transaction failure.
      }
      throw error;
    } finally {
      client.release();
    }
  };

  const withSchool = (schoolId, operation) => withTransactionLocalTenantContext(
    runTransaction,
    schoolId,
    settingName,
    operation
  );

  try {
    await pool.query(
      "DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = $runtime$" + runtimeRole + "$runtime$) THEN CREATE ROLE " + runtimeRole + " NOLOGIN; END IF; END $$"
    );
    await pool.query(
      "CREATE TEMP TABLE tenant_context_probe (tenant_id text NOT NULL, label text NOT NULL) ON COMMIT PRESERVE ROWS"
    );
    await pool.query(
      "INSERT INTO pg_temp.tenant_context_probe (tenant_id, label) VALUES ('school-a', 'A row'), ('school-b', 'B row')"
    );
    await pool.query(
      "GRANT SELECT, INSERT, UPDATE ON tenant_context_probe TO " + runtimeRole
    );
    await pool.query("ALTER TABLE tenant_context_probe ENABLE ROW LEVEL SECURITY");
    await pool.query("ALTER TABLE tenant_context_probe FORCE ROW LEVEL SECURITY");
    await pool.query(
      "CREATE POLICY tenant_context_probe_isolation ON tenant_context_probe " +
      "USING (tenant_id = NULLIF(current_setting('app.current_school_id', true), '') " +
      "OR tenant_id = NULLIF(current_setting('app.current_public_login_school_id', true), '') " +
      "OR current_setting('app.current_live_quiz_outbox_worker', true) = 'live-quiz-outbox-cron-v1') " +
      "WITH CHECK (tenant_id = NULLIF(current_setting('app.current_school_id', true), '') " +
      "OR tenant_id = NULLIF(current_setting('app.current_public_login_school_id', true), '') " +
      "OR current_setting('app.current_live_quiz_outbox_worker', true) = 'live-quiz-outbox-cron-v1')"
    );

    const readForSchool = async schoolId => withSchool(schoolId, async transaction => {
      await transaction.$executeRawUnsafe("SET LOCAL ROLE " + runtimeRole);
      const rows = await transaction.$queryRawUnsafe(
        "SELECT tenant_id, label FROM pg_temp.tenant_context_probe ORDER BY tenant_id"
      );
      const [backend] = await transaction.$queryRawUnsafe("SELECT pg_backend_pid() AS backend_pid");
      return { rows, backendPid: Number(backend.backend_pid) };
    });

    const workerRows = await withTransactionLocalTenantContext(
      runTransaction,
      "live-quiz-outbox-cron-v1",
      TENANT_CONTEXT_SETTING_NAMES.liveQuizOutboxWorker,
      async transaction => {
        await transaction.$executeRawUnsafe("SET LOCAL ROLE " + runtimeRole);
        return transaction.$queryRawUnsafe(
          "SELECT tenant_id, label FROM pg_temp.tenant_context_probe ORDER BY tenant_id"
        );
      }
    );
    assert.deepEqual(
      workerRows.map(row => row.tenant_id),
      ["school-a", "school-b"],
      "The dedicated worker marker must expose the cross-school queue fixture."
    );

    await pool.query(
      "CREATE TEMP TABLE tenant_manager_identity_probe (email text PRIMARY KEY, user_id text NOT NULL) ON COMMIT PRESERVE ROWS"
    );
    await pool.query(
      "INSERT INTO pg_temp.tenant_manager_identity_probe (email, user_id) VALUES " +
      "('manager@example.invalid', 'manager-user-a'), ('other@example.invalid', 'manager-user-b')"
    );
    await pool.query(
      "GRANT SELECT ON tenant_manager_identity_probe TO " + runtimeRole
    );
    await pool.query("ALTER TABLE tenant_manager_identity_probe ENABLE ROW LEVEL SECURITY");
    await pool.query("ALTER TABLE tenant_manager_identity_probe FORCE ROW LEVEL SECURITY");
    await pool.query(
      "CREATE POLICY tenant_manager_identity_probe_isolation ON tenant_manager_identity_probe " +
      "USING (current_setting('app.current_tenant_manager_identity', true) = 'tenant-manager-identity-bootstrap-v1' " +
      "AND email = 'manager@example.invalid')"
    );

    const publicLoginRows = await runTransaction(async transaction => {
      await transaction.$executeRawUnsafe("SET TRANSACTION READ ONLY");
      return withTransactionLocalTenantContext(
        async callback => callback(transaction),
        "school-b",
        TENANT_CONTEXT_SETTING_NAMES.publicLoginSchool,
        async contextualTransaction => {
          await contextualTransaction.$executeRawUnsafe("SET LOCAL ROLE " + runtimeRole);
          return contextualTransaction.$queryRawUnsafe(
            "SELECT tenant_id, label FROM pg_temp.tenant_context_probe ORDER BY tenant_id"
          );
        }
      );
    });
    assert.deepEqual(publicLoginRows.map(row => row.tenant_id), ["school-b"],
      "Public login may resolve records only within its selected school.");

    const otpOwnSchoolUpdate = await runTransaction(async transaction =>
      withTransactionLocalTenantContext(
        async callback => callback(transaction),
        "school-b",
        TENANT_CONTEXT_SETTING_NAMES.publicLoginSchool,
        async contextualTransaction => {
          await contextualTransaction.$executeRawUnsafe("SET LOCAL ROLE " + runtimeRole);
          return contextualTransaction.$executeRawUnsafe(
            "UPDATE pg_temp.tenant_context_probe SET label = $1 WHERE tenant_id = $2",
            "OTP verified school-b row",
            "school-b"
          );
        }
      )
    );
    assert.equal(otpOwnSchoolUpdate, 1,
      "Writable public-login completion may update only the selected school row.");

    const otpCrossSchoolUpdate = await runTransaction(async transaction =>
      withTransactionLocalTenantContext(
        async callback => callback(transaction),
        "school-b",
        TENANT_CONTEXT_SETTING_NAMES.publicLoginSchool,
        async contextualTransaction => {
          await contextualTransaction.$executeRawUnsafe("SET LOCAL ROLE " + runtimeRole);
          return contextualTransaction.$executeRawUnsafe(
            "UPDATE pg_temp.tenant_context_probe SET label = $1 WHERE tenant_id = $2",
            "must not update school-a",
            "school-a"
          );
        }
      )
    );
    assert.equal(otpCrossSchoolUpdate, 0,
      "Writable public-login completion must not update a different school's row.");

    const managerRows = await runTransaction(async transaction => {
      await transaction.$executeRawUnsafe("SET TRANSACTION READ ONLY");
      return withTransactionLocalTenantContext(
        async callback => callback(transaction),
        "tenant-manager-identity-bootstrap-v1",
        TENANT_CONTEXT_SETTING_NAMES.tenantManagerIdentity,
        async contextualTransaction => {
          await contextualTransaction.$executeRawUnsafe("SET LOCAL ROLE " + runtimeRole);
          return contextualTransaction.$queryRawUnsafe(
            "SELECT email, user_id FROM pg_temp.tenant_manager_identity_probe WHERE email = $1",
            "manager@example.invalid"
          );
        }
      );
    });
    assert.deepEqual(managerRows, [{ email: "manager@example.invalid", user_id: "manager-user-a" }]);

    const managerRowsWithoutCapability = await runTransaction(async transaction => {
      await transaction.$executeRawUnsafe("SET LOCAL ROLE " + runtimeRole);
      return transaction.$queryRawUnsafe(
        "SELECT email, user_id FROM pg_temp.tenant_manager_identity_probe"
      );
    });
    assert.deepEqual(managerRowsWithoutCapability, [],
      "A platform identity lookup must return no cross-school row without its dedicated marker.");

    const schoolA = await readForSchool("school-a");
    const schoolB = await readForSchool("school-b");
    assert.deepEqual(schoolA.rows.map(row => row.tenant_id), ["school-a"]);
    assert.deepEqual(schoolB.rows.map(row => row.tenant_id), ["school-b"]);
    assert.equal(schoolA.backendPid, schoolB.backendPid, "Pool max=1 must reuse the same PostgreSQL backend.");

    await withSchool("school-a", async transaction => {
      await transaction.$executeRawUnsafe("SET LOCAL ROLE " + runtimeRole);
      await transaction.$executeRawUnsafe(
        "INSERT INTO pg_temp.tenant_context_probe (tenant_id, label) VALUES ($1, $2)",
        "school-a",
        "allowed write"
      );
    });

    await assert.rejects(withSchool("school-a", async transaction => {
      await transaction.$executeRawUnsafe("SET LOCAL ROLE " + runtimeRole);
      await transaction.$executeRawUnsafe(
        "INSERT INTO pg_temp.tenant_context_probe (tenant_id, label) VALUES ($1, $2)",
        "school-b",
        "cross-school write must fail"
      );
    }));

    await assert.rejects(withSchool("school-b", async transaction => {
      await transaction.$executeRawUnsafe("SET LOCAL ROLE " + runtimeRole);
      throw new Error("intentional rollback");
    }), /intentional rollback/);

    const unscoped = await runTransaction(async transaction => {
      await transaction.$executeRawUnsafe("SET LOCAL ROLE " + runtimeRole);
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

    const workerMarkers = [
      {
        settingName: TENANT_CONTEXT_SETTING_NAMES.liveQuizOutboxWorker,
        marker: "live-quiz-outbox-cron-v1"
      },
      {
        settingName: TENANT_CONTEXT_SETTING_NAMES.tenantBillingReminderWorker,
        marker: "tenant-billing-reminder-cron-v1"
      },
      {
        settingName: TENANT_CONTEXT_SETTING_NAMES.tenantManagerIdentity,
        marker: "tenant-manager-identity-bootstrap-v1"
      }
    ];
    for (const worker of workerMarkers) {
      const confirmed = await withTransactionLocalTenantContext(
        runTransaction,
        worker.marker,
        worker.settingName,
        async transaction => {
          const [row] = await transaction.$queryRawUnsafe(
            "SELECT current_setting($1, true) AS worker_marker",
            worker.settingName
          );
          return row.worker_marker;
        }
      );
      assert.equal(confirmed, worker.marker);
    }

    await pool.query(
      "CREATE TEMP TABLE tenant_invitation_probe (token_hash text PRIMARY KEY, email text NOT NULL) ON COMMIT PRESERVE ROWS"
    );
    const invitationHashA = "a".repeat(64);
    const invitationHashB = "b".repeat(64);
    await pool.query(
      "INSERT INTO pg_temp.tenant_invitation_probe (token_hash, email) VALUES ($1, $2), ($3, $4)",
      [invitationHashA, "teacher-a@example.invalid", invitationHashB, "teacher-b@example.invalid"]
    );
    await pool.query("GRANT SELECT ON tenant_invitation_probe TO " + runtimeRole);
    await pool.query("ALTER TABLE tenant_invitation_probe ENABLE ROW LEVEL SECURITY");
    await pool.query("ALTER TABLE tenant_invitation_probe FORCE ROW LEVEL SECURITY");
    await pool.query(
      "CREATE POLICY tenant_invitation_probe_isolation ON tenant_invitation_probe " +
      "USING (token_hash = NULLIF(current_setting('app.current_public_tenant_invitation_hash', true), ''))"
    );

    const invitationRows = await runTransaction(async transaction => {
      await transaction.$executeRawUnsafe("SET TRANSACTION READ ONLY");
      return withTransactionLocalTenantContext(
        async callback => callback(transaction),
        invitationHashA,
        TENANT_CONTEXT_SETTING_NAMES.publicTenantInvitationHash,
        async contextualTransaction => {
          await contextualTransaction.$executeRawUnsafe("SET LOCAL ROLE " + runtimeRole);
          return contextualTransaction.$queryRawUnsafe(
            "SELECT token_hash, email FROM pg_temp.tenant_invitation_probe ORDER BY token_hash"
          );
        }
      );
    });
    assert.deepEqual(invitationRows, [{ token_hash: invitationHashA, email: "teacher-a@example.invalid" }],
      "Public invitation lookup must reveal only the exact token-hash row.");

    const invitationRowsWithoutCapability = await runTransaction(async transaction => {
      await transaction.$executeRawUnsafe("SET LOCAL ROLE " + runtimeRole);
      return transaction.$queryRawUnsafe("SELECT token_hash, email FROM pg_temp.tenant_invitation_probe");
    });
    assert.deepEqual(invitationRowsWithoutCapability, [],
      "Invitation records must remain invisible when the token capability is absent.");

    const workerContextAfterCommit = await runTransaction(async transaction => {
      const [row] = await transaction.$queryRawUnsafe(
        "SELECT current_setting($1, true) AS outbox_worker, current_setting($2, true) AS billing_worker, current_setting($3, true) AS manager_identity, current_setting($4, true) AS public_login_school, current_setting($5, true) AS invitation_hash",
        TENANT_CONTEXT_SETTING_NAMES.liveQuizOutboxWorker,
        TENANT_CONTEXT_SETTING_NAMES.tenantBillingReminderWorker,
        TENANT_CONTEXT_SETTING_NAMES.tenantManagerIdentity,
        TENANT_CONTEXT_SETTING_NAMES.publicLoginSchool,
        TENANT_CONTEXT_SETTING_NAMES.publicTenantInvitationHash
      );
      return row;
    });
    assert.ok(workerContextAfterCommit.outbox_worker === null || workerContextAfterCommit.outbox_worker === "",
      "Live Quiz worker capability must not leak after commit.");
    assert.ok(workerContextAfterCommit.billing_worker === null || workerContextAfterCommit.billing_worker === "",
      "Billing reminder worker capability must not leak after commit.");
    assert.ok(workerContextAfterCommit.manager_identity === null || workerContextAfterCommit.manager_identity === "",
      "Tenant-manager identity bootstrap capability must not leak after commit.");
    assert.ok(workerContextAfterCommit.public_login_school === null || workerContextAfterCommit.public_login_school === "",
      "Public login school selector must not leak after commit.");
    assert.ok(workerContextAfterCommit.invitation_hash === null || workerContextAfterCommit.invitation_hash === "",
      "Public invitation token capability must not leak after commit.");
  } finally {
    await pool.end();
  }
});
