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
      "CREATE TEMP TABLE tenant_invitation_probe (token_hash text PRIMARY KEY, email text NOT NULL, accepted boolean NOT NULL DEFAULT false) ON COMMIT PRESERVE ROWS"
    );
    const invitationHashA = "a".repeat(64);
    const invitationHashB = "b".repeat(64);
    await pool.query(
      "INSERT INTO pg_temp.tenant_invitation_probe (token_hash, email, accepted) VALUES ($1, $2, false), ($3, $4, false)",
      [invitationHashA, "teacher-a@example.invalid", invitationHashB, "teacher-b@example.invalid"]
    );
    await pool.query("GRANT SELECT, UPDATE ON tenant_invitation_probe TO " + runtimeRole);
    await pool.query("ALTER TABLE tenant_invitation_probe ENABLE ROW LEVEL SECURITY");
    await pool.query("ALTER TABLE tenant_invitation_probe FORCE ROW LEVEL SECURITY");
    await pool.query(
      "CREATE POLICY tenant_invitation_probe_isolation ON tenant_invitation_probe " +
      "USING (token_hash = NULLIF(current_setting('app.current_public_tenant_invitation_hash', true), '')) " +
      "WITH CHECK (token_hash = NULLIF(current_setting('app.current_public_tenant_invitation_hash', true), ''))"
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
    const invitationClaim = await runTransaction(async transaction =>
      withTransactionLocalTenantContext(
        async callback => callback(transaction),
        invitationHashA,
        TENANT_CONTEXT_SETTING_NAMES.publicTenantInvitationHash,
        async contextualTransaction => {
          await contextualTransaction.$executeRawUnsafe("SET LOCAL ROLE " + runtimeRole);
          return contextualTransaction.$executeRawUnsafe(
            "UPDATE pg_temp.tenant_invitation_probe SET accepted = true WHERE token_hash = $1 AND accepted = false",
            invitationHashA
          );
        }
      )
    );
    assert.equal(invitationClaim, 1,
      "Only the exact invitation token may be claimed under its capability.");

    const secondInvitationClaim = await runTransaction(async transaction =>
      withTransactionLocalTenantContext(
        async callback => callback(transaction),
        invitationHashA,
        TENANT_CONTEXT_SETTING_NAMES.publicTenantInvitationHash,
        async contextualTransaction => {
          await contextualTransaction.$executeRawUnsafe("SET LOCAL ROLE " + runtimeRole);
          return contextualTransaction.$executeRawUnsafe(
            "UPDATE pg_temp.tenant_invitation_probe SET accepted = true WHERE token_hash = $1 AND accepted = false",
            invitationHashA
          );
        }
      )
    );
    assert.equal(secondInvitationClaim, 0,
      "An invitation must not be claimable a second time after its accepted state is set.");


    const invitationRowsWithoutCapability = await runTransaction(async transaction => {
      await transaction.$executeRawUnsafe("SET LOCAL ROLE " + runtimeRole);
      return transaction.$queryRawUnsafe("SELECT token_hash, email FROM pg_temp.tenant_invitation_probe");
    });
    assert.deepEqual(invitationRowsWithoutCapability, [],
      "Invitation records must remain invisible when the token capability is absent.");

    await pool.query(
      "CREATE TEMP TABLE email_challenge_context_probe (challenge_id text PRIMARY KEY, binding_hash text NOT NULL, code_hash text NOT NULL, attempts integer NOT NULL DEFAULT 0) ON COMMIT PRESERVE ROWS"
    );
    const challengeIdA = "a".repeat(48);
    const challengeIdB = "b".repeat(48);
    const challengeBindingA = "c".repeat(64);
    const challengeBindingB = "d".repeat(64);
    await pool.query(
      "INSERT INTO pg_temp.email_challenge_context_probe (challenge_id, binding_hash, code_hash) VALUES ($1, $2, $3), ($4, $5, $6)",
      [challengeIdA, challengeBindingA, "e".repeat(64), challengeIdB, challengeBindingB, "f".repeat(64)]
    );
    await pool.query("GRANT SELECT, INSERT, UPDATE, DELETE ON email_challenge_context_probe TO " + runtimeRole);
    await pool.query("ALTER TABLE email_challenge_context_probe ENABLE ROW LEVEL SECURITY");
    await pool.query("ALTER TABLE email_challenge_context_probe FORCE ROW LEVEL SECURITY");
    await pool.query(
      "CREATE POLICY email_challenge_context_probe_isolation ON email_challenge_context_probe " +
      "USING (challenge_id = NULLIF(current_setting('app.current_public_email_challenge_id', true), '') " +
      "AND binding_hash = NULLIF(current_setting('app.current_public_email_challenge_binding_hash', true), '')) " +
      "WITH CHECK (challenge_id = NULLIF(current_setting('app.current_public_email_challenge_id', true), '') " +
      "AND binding_hash = NULLIF(current_setting('app.current_public_email_challenge_binding_hash', true), ''))"
    );

    const withEmailChallenge = (transaction, challengeId, bindingHash, operation) =>
      withTransactionLocalTenantContext(
        async callback => callback(transaction),
        challengeId,
        TENANT_CONTEXT_SETTING_NAMES.publicEmailChallengeId,
        async challengeScopedTx => withTransactionLocalTenantContext(
          async callback => callback(challengeScopedTx),
          bindingHash,
          TENANT_CONTEXT_SETTING_NAMES.publicEmailChallengeBindingHash,
          operation
        )
      );

    const ownChallengeRows = await runTransaction(async transaction =>
      withEmailChallenge(transaction, challengeIdA, challengeBindingA, async challengeTx => {
        await challengeTx.$executeRawUnsafe("SET LOCAL ROLE " + runtimeRole);
        return challengeTx.$queryRawUnsafe(
          "SELECT challenge_id, binding_hash FROM pg_temp.email_challenge_context_probe ORDER BY challenge_id"
        );
      })
    );
    assert.deepEqual(ownChallengeRows, [{ challenge_id: challengeIdA, binding_hash: challengeBindingA }],
      "The email challenge capability must reveal only the exact opaque ID and binding hash.");

    const mismatchedChallengeRows = await runTransaction(async transaction =>
      withEmailChallenge(transaction, challengeIdA, challengeBindingB, async challengeTx => {
        await challengeTx.$executeRawUnsafe("SET LOCAL ROLE " + runtimeRole);
        return challengeTx.$queryRawUnsafe(
          "SELECT challenge_id, binding_hash FROM pg_temp.email_challenge_context_probe"
        );
      })
    );
    assert.deepEqual(mismatchedChallengeRows, [],
      "A correct challenge ID with a different binding hash must reveal no challenge row.");

    const scopedChallengeMutation = await runTransaction(async transaction =>
      withEmailChallenge(transaction, challengeIdA, challengeBindingA, async challengeTx => {
        await challengeTx.$executeRawUnsafe("SET LOCAL ROLE " + runtimeRole);
        const own = await challengeTx.$executeRawUnsafe(
          "UPDATE pg_temp.email_challenge_context_probe SET attempts = attempts + 1 WHERE challenge_id = $1",
          challengeIdA
        );
        const foreign = await challengeTx.$executeRawUnsafe(
          "UPDATE pg_temp.email_challenge_context_probe SET attempts = attempts + 1 WHERE challenge_id = $1",
          challengeIdB
        );
        return { own, foreign };
      })
    );
    assert.deepEqual(scopedChallengeMutation, { own: 1, foreign: 0 },
      "The challenge capability may mutate only the exact challenge row.");

    const challengeIdC = "9".repeat(48);
    const challengeBindingC = "8".repeat(64);
    const insertedChallenge = await runTransaction(async transaction =>
      withEmailChallenge(transaction, challengeIdC, challengeBindingC, async challengeTx => {
        await challengeTx.$executeRawUnsafe("SET LOCAL ROLE " + runtimeRole);
        return challengeTx.$executeRawUnsafe(
          "INSERT INTO pg_temp.email_challenge_context_probe (challenge_id, binding_hash, code_hash) VALUES ($1, $2, $3)",
          challengeIdC, challengeBindingC, "7".repeat(64)
        );
      })
    );
    assert.equal(insertedChallenge, 1,
      "An email challenge may be created only for the exact ID and binding hash installed in its transaction.");

    const foreignChallengeDelete = await runTransaction(async transaction =>
      withEmailChallenge(transaction, challengeIdA, challengeBindingA, async challengeTx => {
        await challengeTx.$executeRawUnsafe("SET LOCAL ROLE " + runtimeRole);
        return challengeTx.$executeRawUnsafe(
          "DELETE FROM pg_temp.email_challenge_context_probe WHERE challenge_id = $1",
          challengeIdB
        );
      })
    );
    assert.equal(foreignChallengeDelete, 0,
      "Failed-delivery cleanup with one challenge capability must not delete another challenge.");

    const ownChallengeDelete = await runTransaction(async transaction =>
      withEmailChallenge(transaction, challengeIdC, challengeBindingC, async challengeTx => {
        await challengeTx.$executeRawUnsafe("SET LOCAL ROLE " + runtimeRole);
        return challengeTx.$executeRawUnsafe(
          "DELETE FROM pg_temp.email_challenge_context_probe WHERE challenge_id = $1",
          challengeIdC
        );
      })
    );
    assert.equal(ownChallengeDelete, 1,
      "Failed-delivery cleanup may delete the exact challenge that it issued.");

    const unscopedChallengeRows = await runTransaction(async transaction => {
      await transaction.$executeRawUnsafe("SET LOCAL ROLE " + runtimeRole);
      const rows = await transaction.$queryRawUnsafe(
        "SELECT challenge_id FROM pg_temp.email_challenge_context_probe ORDER BY challenge_id"
      );
      const [challengeSetting] = await transaction.$queryRawUnsafe(
        "SELECT current_setting($1, true) AS challenge_id",
        TENANT_CONTEXT_SETTING_NAMES.publicEmailChallengeId
      );
      const [bindingSetting] = await transaction.$queryRawUnsafe(
        "SELECT current_setting($1, true) AS binding_hash",
        TENANT_CONTEXT_SETTING_NAMES.publicEmailChallengeBindingHash
      );
      return { rows, challengeId: challengeSetting.challenge_id, bindingHash: bindingSetting.binding_hash };
    });
    assert.deepEqual(unscopedChallengeRows.rows, [],
      "No challenge row may be visible without the paired opaque ID and binding hash.");
    assert.ok(unscopedChallengeRows.challengeId === null || unscopedChallengeRows.challengeId === "");
    assert.ok(unscopedChallengeRows.bindingHash === null || unscopedChallengeRows.bindingHash === "",
      "Both transaction-local challenge settings must clear before pooled connection reuse.");

    await pool.query(
      "CREATE TEMP TABLE public_quick_check_probe (school_id text NOT NULL, student_number text NOT NULL, email text NOT NULL, label text NOT NULL) ON COMMIT PRESERVE ROWS"
    );
    await pool.query(
      "INSERT INTO pg_temp.public_quick_check_probe (school_id, student_number, email, label) VALUES " +
      "('school-a', 'STU-A', 'student-a@example.invalid', 'A'), " +
      "('school-a', 'STU-B', 'student-b@example.invalid', 'B'), " +
      "('school-b', 'STU-A', 'student-a@example.invalid', 'C'), " +
      "('school-a', 'STU-A', 'other@example.invalid', 'D')"
    );
    await pool.query("GRANT SELECT ON public_quick_check_probe TO " + runtimeRole);
    await pool.query("ALTER TABLE public_quick_check_probe ENABLE ROW LEVEL SECURITY");
    await pool.query("ALTER TABLE public_quick_check_probe FORCE ROW LEVEL SECURITY");
    await pool.query(
      "CREATE POLICY public_quick_check_probe_isolation ON public_quick_check_probe " +
      "USING (school_id = NULLIF(current_setting('app.current_public_quick_check_school_id', true), '') " +
      "AND student_number = NULLIF(current_setting('app.current_public_quick_check_student_number', true), '') " +
      "AND email = NULLIF(current_setting('app.current_public_quick_check_email', true), ''))"
    );

    const withQuickCheckScope = (transaction, schoolId, studentNumber, email, operation) =>
      withTransactionLocalTenantContext(
        async callback => callback(transaction),
        schoolId,
        TENANT_CONTEXT_SETTING_NAMES.publicQuickCheckSchoolId,
        async schoolTx => withTransactionLocalTenantContext(
          async callback => callback(schoolTx),
          studentNumber,
          TENANT_CONTEXT_SETTING_NAMES.publicQuickCheckStudentNumber,
          async studentTx => withTransactionLocalTenantContext(
            async callback => callback(studentTx),
            email,
            TENANT_CONTEXT_SETTING_NAMES.publicQuickCheckEmail,
            operation
          )
        )
      );

    const quickCheckRows = await runTransaction(async transaction => {
      await transaction.$executeRawUnsafe("SET TRANSACTION READ ONLY");
      return withQuickCheckScope(
        transaction,
        "school-a",
        "STU-A",
        "student-a@example.invalid",
        async quickCheckTx => {
          await quickCheckTx.$executeRawUnsafe("SET LOCAL ROLE " + runtimeRole);
          return quickCheckTx.$queryRawUnsafe(
            "SELECT school_id, student_number, email, label FROM pg_temp.public_quick_check_probe ORDER BY label"
          );
        }
      );
    });
    assert.deepEqual(quickCheckRows, [{
      school_id: "school-a",
      student_number: "STU-A",
      email: "student-a@example.invalid",
      label: "A"
    }], "The public quick-check capability may read only the exact school, Student ID and email tuple.");

    const wrongEmailRows = await runTransaction(async transaction => {
      await transaction.$executeRawUnsafe("SET TRANSACTION READ ONLY");
      return withQuickCheckScope(
        transaction,
        "school-a",
        "STU-A",
        "other@example.invalid",
        async quickCheckTx => {
          await quickCheckTx.$executeRawUnsafe("SET LOCAL ROLE " + runtimeRole);
          return quickCheckTx.$queryRawUnsafe(
            "SELECT school_id, student_number, email FROM pg_temp.public_quick_check_probe"
          );
        }
      );
    });
    assert.deepEqual(wrongEmailRows, [],
      "A matching school and Student ID with a different email must reveal no row.");

    const unscopedQuickCheckRows = await runTransaction(async transaction => {
      await transaction.$executeRawUnsafe("SET LOCAL ROLE " + runtimeRole);
      const rows = await transaction.$queryRawUnsafe(
        "SELECT school_id, student_number, email FROM pg_temp.public_quick_check_probe"
      );
      const settings = await transaction.$queryRawUnsafe(
        "SELECT current_setting($1, true) AS school_id, current_setting($2, true) AS student_number, current_setting($3, true) AS email",
        TENANT_CONTEXT_SETTING_NAMES.publicQuickCheckSchoolId,
        TENANT_CONTEXT_SETTING_NAMES.publicQuickCheckStudentNumber,
        TENANT_CONTEXT_SETTING_NAMES.publicQuickCheckEmail
      );
      return { rows, settings: settings[0] };
    });
    assert.deepEqual(unscopedQuickCheckRows.rows, [],
      "The quick-check scope must not leak to the next transaction.");
    for (const value of Object.values(unscopedQuickCheckRows.settings)) {
      assert.ok(value === null || value === "",
        "All three quick-check settings must clear before pooled connection reuse.");
    }

    await pool.query(
      "CREATE TEMP TABLE public_student_directory_school_probe (school_id text PRIMARY KEY, is_active boolean NOT NULL) ON COMMIT PRESERVE ROWS"
    );
    await pool.query(
      "INSERT INTO pg_temp.public_student_directory_school_probe (school_id, is_active) VALUES ('school-a', true), ('school-b', true), ('school-c', false), ('school-d', true)"
    );
    await pool.query(
      "CREATE TEMP TABLE public_student_directory_teacher_probe (school_id text NOT NULL, role text NOT NULL) ON COMMIT PRESERVE ROWS"
    );
    await pool.query(
      "INSERT INTO pg_temp.public_student_directory_teacher_probe (school_id, role) VALUES ('school-a', 'TEACHER'), ('school-b', 'TEACHER')"
    );
    await pool.query("GRANT SELECT ON public_student_directory_school_probe TO " + runtimeRole);
    await pool.query("GRANT SELECT ON public_student_directory_teacher_probe TO " + runtimeRole);
    await pool.query("ALTER TABLE public_student_directory_school_probe ENABLE ROW LEVEL SECURITY");
    await pool.query("ALTER TABLE public_student_directory_school_probe FORCE ROW LEVEL SECURITY");
    await pool.query("ALTER TABLE public_student_directory_teacher_probe ENABLE ROW LEVEL SECURITY");
    await pool.query("ALTER TABLE public_student_directory_teacher_probe FORCE ROW LEVEL SECURITY");
    await pool.query(
      "CREATE POLICY public_student_directory_school_probe_isolation ON public_student_directory_school_probe " +
      "USING (school_id = NULLIF(current_setting('app.current_public_student_directory_request_school_id', true), ''))"
    );
    await pool.query(
      "CREATE POLICY public_student_directory_teacher_probe_isolation ON public_student_directory_teacher_probe " +
      "USING (school_id = NULLIF(current_setting('app.current_public_student_directory_request_school_id', true), '') AND role = 'TEACHER')"
    );

    await pool.query(
      "CREATE TEMP TABLE public_student_directory_conflict_probe (school_id text NOT NULL, student_number text NOT NULL, email text NOT NULL, kind text NOT NULL) ON COMMIT PRESERVE ROWS"
    );
    await pool.query(
      "INSERT INTO pg_temp.public_student_directory_conflict_probe (school_id, student_number, email, kind) VALUES " +
      "('school-a', 'STU-A', 'other-a@example.invalid', 'directory-student-number'), " +
      "('school-a', 'OTHER', 'student-a@example.invalid', 'account-email'), " +
      "('school-b', 'STU-A', 'student-a@example.invalid', 'other-school'), " +
      "('school-a', 'OTHER', 'other@example.invalid', 'unrelated')"
    );
    await pool.query(
      "CREATE TEMP TABLE public_student_directory_pending_probe (school_id text NOT NULL, student_number text NOT NULL, status text NOT NULL) ON COMMIT PRESERVE ROWS"
    );
    await pool.query(
      "INSERT INTO pg_temp.public_student_directory_pending_probe (school_id, student_number, status) VALUES " +
      "('school-a', 'STU-A', 'PENDING'), ('school-a', 'STU-B', 'PENDING'), ('school-b', 'STU-A', 'PENDING')"
    );
    await pool.query(
      "CREATE TEMP TABLE public_student_directory_request_insert_probe (school_id text NOT NULL, student_number text NOT NULL, email text NOT NULL, status text NOT NULL) ON COMMIT PRESERVE ROWS"
    );
    await pool.query("GRANT SELECT ON public_student_directory_conflict_probe TO " + runtimeRole);
    await pool.query("GRANT SELECT ON public_student_directory_pending_probe TO " + runtimeRole);
    await pool.query("GRANT SELECT, INSERT ON public_student_directory_request_insert_probe TO " + runtimeRole);
    for (const table of [
      "public_student_directory_conflict_probe",
      "public_student_directory_pending_probe",
      "public_student_directory_request_insert_probe"
    ]) {
      await pool.query("ALTER TABLE " + table + " ENABLE ROW LEVEL SECURITY");
      await pool.query("ALTER TABLE " + table + " FORCE ROW LEVEL SECURITY");
    }
    await pool.query(
      "CREATE POLICY public_student_directory_conflict_probe_isolation ON public_student_directory_conflict_probe " +
      "USING (school_id = NULLIF(current_setting('app.current_public_student_directory_request_school_id', true), '') " +
      "AND (student_number = NULLIF(current_setting('app.current_public_student_directory_request_student_number', true), '') " +
      "OR email = NULLIF(current_setting('app.current_public_student_directory_request_email', true), '')))"
    );
    await pool.query(
      "CREATE POLICY public_student_directory_pending_probe_isolation ON public_student_directory_pending_probe " +
      "USING (school_id = NULLIF(current_setting('app.current_public_student_directory_request_school_id', true), '') " +
      "AND student_number = NULLIF(current_setting('app.current_public_student_directory_request_student_number', true), ''))"
    );
    await pool.query(
      "CREATE POLICY public_student_directory_request_insert_probe_isolation ON public_student_directory_request_insert_probe " +
      "USING (school_id = NULLIF(current_setting('app.current_public_student_directory_request_school_id', true), '') " +
      "AND student_number = NULLIF(current_setting('app.current_public_student_directory_request_student_number', true), '') " +
      "AND email = NULLIF(current_setting('app.current_public_student_directory_request_email', true), '')) " +
      "WITH CHECK (school_id = NULLIF(current_setting('app.current_public_student_directory_request_school_id', true), '') " +
      "AND student_number = NULLIF(current_setting('app.current_public_student_directory_request_student_number', true), '') " +
      "AND email = NULLIF(current_setting('app.current_public_student_directory_request_email', true), ''))"
    );

    const withDirectoryScope = (transaction, schoolId, studentNumber, email, operation) =>
      withTransactionLocalTenantContext(
        async callback => callback(transaction),
        schoolId,
        TENANT_CONTEXT_SETTING_NAMES.publicStudentDirectoryRequestSchoolId,
        async schoolTx => withTransactionLocalTenantContext(
          async callback => callback(schoolTx),
          studentNumber,
          TENANT_CONTEXT_SETTING_NAMES.publicStudentDirectoryRequestStudentNumber,
          async studentTx => withTransactionLocalTenantContext(
            async callback => callback(studentTx),
            email,
            TENANT_CONTEXT_SETTING_NAMES.publicStudentDirectoryRequestEmail,
            operation
          )
        )
      );

    const readySchoolRows = await runTransaction(async transaction => {
      await transaction.$executeRawUnsafe("SET TRANSACTION READ ONLY");
      return withDirectoryScope(
        transaction, "school-a", "STU-A", "student-a@example.invalid",
        async scopedTx => {
          await scopedTx.$executeRawUnsafe("SET LOCAL ROLE " + runtimeRole);
          return scopedTx.$queryRawUnsafe(
            "SELECT school_id FROM pg_temp.public_student_directory_school_probe s " +
            "WHERE s.is_active = true AND EXISTS (" +
            "SELECT 1 FROM pg_temp.public_student_directory_teacher_probe t " +
            "WHERE t.school_id = s.school_id AND t.role = 'TEACHER')"
          );
        }
      );
    });
    assert.deepEqual(readySchoolRows, [{ school_id: "school-a" }],
      "The selected school is available only when its scoped School row is active and it has a visible teacher.");

    const noTeacherSchoolRows = await runTransaction(async transaction => {
      await transaction.$executeRawUnsafe("SET TRANSACTION READ ONLY");
      return withDirectoryScope(
        transaction, "school-d", "STU-A", "student-a@example.invalid",
        async scopedTx => {
          await scopedTx.$executeRawUnsafe("SET LOCAL ROLE " + runtimeRole);
          return scopedTx.$queryRawUnsafe(
            "SELECT school_id FROM pg_temp.public_student_directory_school_probe s " +
            "WHERE s.is_active = true AND EXISTS (" +
            "SELECT 1 FROM pg_temp.public_student_directory_teacher_probe t " +
            "WHERE t.school_id = s.school_id AND t.role = 'TEACHER')"
          );
        }
      );
    });
    assert.deepEqual(noTeacherSchoolRows, [],
      "An active school without a teacher must not accept a public student-directory request.");

    const directoryConflictRows = await runTransaction(async transaction => {
      await transaction.$executeRawUnsafe("SET TRANSACTION READ ONLY");
      return withDirectoryScope(
        transaction, "school-a", "STU-A", "student-a@example.invalid",
        async scopedTx => {
          await scopedTx.$executeRawUnsafe("SET LOCAL ROLE " + runtimeRole);
          return scopedTx.$queryRawUnsafe(
            "SELECT kind FROM pg_temp.public_student_directory_conflict_probe ORDER BY kind"
          );
        }
      );
    });
    assert.deepEqual(directoryConflictRows.map(row => row.kind), [
      "account-email", "directory-student-number"
    ], "Conflict checks may see matching Student ID OR email only within the selected school.");

    const pendingRows = await runTransaction(async transaction => {
      await transaction.$executeRawUnsafe("SET TRANSACTION READ ONLY");
      return withDirectoryScope(
        transaction, "school-a", "STU-A", "student-a@example.invalid",
        async scopedTx => {
          await scopedTx.$executeRawUnsafe("SET LOCAL ROLE " + runtimeRole);
          return scopedTx.$queryRawUnsafe(
            "SELECT school_id, student_number FROM pg_temp.public_student_directory_pending_probe"
          );
        }
      );
    });
    assert.deepEqual(pendingRows, [{ school_id: "school-a", student_number: "STU-A" }],
      "Pending request lookup sees only the exact school and Student ID.");

    const ownRequestInsert = await runTransaction(async transaction =>
      withDirectoryScope(
        transaction, "school-a", "STU-A", "student-a@example.invalid",
        async scopedTx => {
          await scopedTx.$executeRawUnsafe("SET LOCAL ROLE " + runtimeRole);
          return scopedTx.$executeRawUnsafe(
            "INSERT INTO pg_temp.public_student_directory_request_insert_probe (school_id, student_number, email, status) VALUES ($1, $2, $3, $4)",
            "school-a", "STU-A", "student-a@example.invalid", "PENDING"
          );
        }
      )
    );
    assert.equal(ownRequestInsert, 1,
      "An exact school/Student ID/email request may be inserted.");

    await assert.rejects(runTransaction(async transaction =>
      withDirectoryScope(
        transaction, "school-a", "STU-A", "student-a@example.invalid",
        async scopedTx => {
          await scopedTx.$executeRawUnsafe("SET LOCAL ROLE " + runtimeRole);
          return scopedTx.$executeRawUnsafe(
            "INSERT INTO pg_temp.public_student_directory_request_insert_probe (school_id, student_number, email, status) VALUES ($1, $2, $3, $4)",
            "school-a", "STU-A", "other@example.invalid", "PENDING"
          );
        }
      )
    ), /row-level security/i);

    const unscopedDirectoryRows = await runTransaction(async transaction => {
      await transaction.$executeRawUnsafe("SET LOCAL ROLE " + runtimeRole);
      const conflicts = await transaction.$queryRawUnsafe(
        "SELECT kind FROM pg_temp.public_student_directory_conflict_probe"
      );
      const pending = await transaction.$queryRawUnsafe(
        "SELECT school_id, student_number FROM pg_temp.public_student_directory_pending_probe"
      );
      const inserted = await transaction.$queryRawUnsafe(
        "SELECT school_id, student_number, email FROM pg_temp.public_student_directory_request_insert_probe"
      );
      return { conflicts, pending, inserted };
    });
    assert.deepEqual(unscopedDirectoryRows, { conflicts: [], pending: [], inserted: [] },
      "Student-directory capabilities must not survive transaction completion.");

    await pool.query(
      "CREATE TEMP TABLE public_registration_school_probe (id text PRIMARY KEY, name text NOT NULL, slug text NOT NULL, is_active boolean NOT NULL) ON COMMIT PRESERVE ROWS"
    );
    await pool.query(
      "INSERT INTO pg_temp.public_registration_school_probe (id, name, slug, is_active) VALUES " +
      "('school-a', 'Existing School', 'exs', true), " +
      "('school-b', 'Other School', 'oth', true), " +
      "('school-slug', 'Other Institute', 'fcu', true)"
    );
    await pool.query(
      "CREATE TEMP TABLE public_registration_user_probe (school_id text NOT NULL, role text NOT NULL, email text NOT NULL, student_number text NULL, faculty_id text NULL) ON COMMIT PRESERVE ROWS"
    );
    await pool.query(
      "INSERT INTO pg_temp.public_registration_user_probe (school_id, role, email, student_number, faculty_id) VALUES " +
      "('school-a', 'TEACHER', 'existing-teacher@example.invalid', NULL, 'FAC-1'), " +
      "('school-a', 'TEACHER', 'school-teacher@example.invalid', NULL, 'FAC-2'), " +
      "('school-b', 'TEACHER', 'other-school-teacher@example.invalid', NULL, 'FAC-1')"
    );
    await pool.query("GRANT SELECT, INSERT ON public_registration_school_probe TO " + runtimeRole);
    await pool.query("GRANT SELECT, INSERT ON public_registration_user_probe TO " + runtimeRole);
    await pool.query("ALTER TABLE public_registration_school_probe ENABLE ROW LEVEL SECURITY");
    await pool.query("ALTER TABLE public_registration_school_probe FORCE ROW LEVEL SECURITY");
    await pool.query("ALTER TABLE public_registration_user_probe ENABLE ROW LEVEL SECURITY");
    await pool.query("ALTER TABLE public_registration_user_probe FORCE ROW LEVEL SECURITY");
    await pool.query(
      "CREATE POLICY public_registration_school_probe_scope ON public_registration_school_probe " +
      "USING (id = NULLIF(current_setting('app.current_public_account_registration_school_id', true), '') " +
      "OR lower(name) = NULLIF(current_setting('app.current_public_account_registration_school_name', true), '-') " +
      "OR lower(slug) = NULLIF(current_setting('app.current_public_account_registration_school_slug', true), '-')) " +
      "WITH CHECK (id = NULLIF(current_setting('app.current_public_account_registration_school_id', true), '') " +
      "AND lower(name) = NULLIF(current_setting('app.current_public_account_registration_school_name', true), '-') " +
      "AND lower(slug) = NULLIF(current_setting('app.current_public_account_registration_school_slug', true), '-'))"
    );
    await pool.query(
      "CREATE POLICY public_registration_user_probe_scope ON public_registration_user_probe " +
      "USING (school_id = NULLIF(current_setting('app.current_public_account_registration_school_id', true), '') " +
      "AND (email = NULLIF(current_setting('app.current_public_account_registration_email', true), '') " +
      "OR (student_number = NULLIF(current_setting('app.current_public_account_registration_student_number', true), '-') " +
      "AND current_setting('app.current_public_account_registration_student_number', true) <> '-') " +
      "OR (faculty_id = NULLIF(current_setting('app.current_public_account_registration_faculty_id', true), '-') " +
      "AND current_setting('app.current_public_account_registration_faculty_id', true) <> '-') " +
      "OR role = 'TEACHER')) " +
      "WITH CHECK (school_id = NULLIF(current_setting('app.current_public_account_registration_school_id', true), '') " +
      "AND role = NULLIF(current_setting('app.current_public_account_registration_role', true), '') " +
      "AND email = NULLIF(current_setting('app.current_public_account_registration_email', true), '') " +
      "AND coalesce(student_number, '-') = NULLIF(current_setting('app.current_public_account_registration_student_number', true), '-') " +
      "AND coalesce(faculty_id, '-') = NULLIF(current_setting('app.current_public_account_registration_faculty_id', true), '-'))"
    );

    const withAccountRegistrationUserScope = (transaction, userId, operation) =>
      withTransactionLocalTenantContext(
        async callback => callback(transaction),
        userId,
        TENANT_CONTEXT_SETTING_NAMES.publicAccountRegistrationUserId,
        operation
      );

    await pool.query(
      "CREATE TEMP TABLE public_registration_enrollment_probe (school_id text NOT NULL, student_number text NOT NULL, student_user_id text NULL) ON COMMIT PRESERVE ROWS"
    );
    await pool.query(
      "INSERT INTO pg_temp.public_registration_enrollment_probe (school_id, student_number, student_user_id) VALUES " +
      "('school-a', 'STU-A', NULL), ('school-b', 'STU-A', NULL)"
    );
    await pool.query("GRANT SELECT, UPDATE ON public_registration_enrollment_probe TO " + runtimeRole);
    await pool.query("ALTER TABLE public_registration_enrollment_probe ENABLE ROW LEVEL SECURITY");
    await pool.query("ALTER TABLE public_registration_enrollment_probe FORCE ROW LEVEL SECURITY");
    await pool.query(
      "CREATE POLICY public_registration_enrollment_probe_scope ON public_registration_enrollment_probe " +
      "USING (school_id = NULLIF(current_setting('app.current_public_account_registration_school_id', true), '') " +
      "AND student_number = NULLIF(current_setting('app.current_public_account_registration_student_number', true), '-') " +
      "AND (student_user_id IS NULL OR student_user_id = NULLIF(current_setting('app.current_public_account_registration_user_id', true), ''))) " +
      "WITH CHECK (school_id = NULLIF(current_setting('app.current_public_account_registration_school_id', true), '') " +
      "AND student_number = NULLIF(current_setting('app.current_public_account_registration_student_number', true), '-') " +
      "AND student_user_id = NULLIF(current_setting('app.current_public_account_registration_user_id', true), ''))"
    );

    const withAccountRegistrationScope = (transaction, scope, operation) =>
      withTransactionLocalTenantContext(
        async callback => callback(transaction),
        scope.schoolId,
        TENANT_CONTEXT_SETTING_NAMES.publicAccountRegistrationSchoolId,
        async schoolTx => withTransactionLocalTenantContext(
          async callback => callback(schoolTx),
          scope.role,
          TENANT_CONTEXT_SETTING_NAMES.publicAccountRegistrationRole,
          async roleTx => withTransactionLocalTenantContext(
            async callback => callback(roleTx),
            scope.email,
            TENANT_CONTEXT_SETTING_NAMES.publicAccountRegistrationEmail,
            async emailTx => withTransactionLocalTenantContext(
              async callback => callback(emailTx),
              scope.studentNumber,
              TENANT_CONTEXT_SETTING_NAMES.publicAccountRegistrationStudentNumber,
              async studentTx => withTransactionLocalTenantContext(
                async callback => callback(studentTx),
                scope.facultyId,
                TENANT_CONTEXT_SETTING_NAMES.publicAccountRegistrationFacultyId,
                async facultyTx => withTransactionLocalTenantContext(
                  async callback => callback(facultyTx),
                  scope.schoolName,
                  TENANT_CONTEXT_SETTING_NAMES.publicAccountRegistrationSchoolName,
                  async nameTx => withTransactionLocalTenantContext(
                    async callback => callback(nameTx),
                    scope.schoolSlug,
                    TENANT_CONTEXT_SETTING_NAMES.publicAccountRegistrationSchoolSlug,
                    operation
                  )
                )
              )
            )
          )
        )
      );

    const teacherFacultyConflict = await runTransaction(async transaction => {
      await transaction.$executeRawUnsafe("SET TRANSACTION READ ONLY");
      return withAccountRegistrationScope(
        transaction,
        {
          schoolId: "school-a",
          role: "TEACHER",
          email: "new-teacher@example.invalid",
          studentNumber: "-",
          facultyId: "FAC-1",
          schoolName: "-",
          schoolSlug: "-"
        },
        async scopedTx => {
          await scopedTx.$executeRawUnsafe("SET LOCAL ROLE " + runtimeRole);
          return scopedTx.$queryRawUnsafe(
            "SELECT school_id, faculty_id FROM pg_temp.public_registration_user_probe WHERE school_id = $1 AND faculty_id = $2",
            "school-a", "FAC-1"
          );
        }
      );
    });
    assert.deepEqual(teacherFacultyConflict, [{ school_id: "school-a", faculty_id: "FAC-1" }],
      "A teacher registration may see the exact same-school Faculty ID conflict but not another school's row.");

    const studentSchoolReadiness = await runTransaction(async transaction => {
      await transaction.$executeRawUnsafe("SET TRANSACTION READ ONLY");
      return withAccountRegistrationScope(
        transaction,
        {
          schoolId: "school-a",
          role: "STUDENT",
          email: "student-a@example.invalid",
          studentNumber: "STU-A",
          facultyId: "-",
          schoolName: "-",
          schoolSlug: "-"
        },
        async scopedTx => {
          await scopedTx.$executeRawUnsafe("SET LOCAL ROLE " + runtimeRole);
          const teachers = await scopedTx.$queryRawUnsafe(
            "SELECT school_id, role FROM pg_temp.public_registration_user_probe WHERE role = 'TEACHER'"
          );
          const selectedSchool = await scopedTx.$queryRawUnsafe(
            "SELECT id FROM pg_temp.public_registration_school_probe WHERE id = $1 AND is_active = true",
            "school-a"
          );
          return { teachers, selectedSchool };
        }
      );
    });
    assert.deepEqual(studentSchoolReadiness.teachers.map(row => row.school_id), ["school-a", "school-a"],
      "Student registration readiness can see teachers only within its selected school.");
    assert.deepEqual(studentSchoolReadiness.selectedSchool, [{ id: "school-a" }],
      "Student registration can resolve only its selected active school.");

    const newSchoolScope = {
      schoolId: "new-school-candidate-123",
      role: "TEACHER",
      email: "new-teacher@example.invalid",
      studentNumber: "-",
      facultyId: "FAC-NEW",
      schoolName: "filamer christian university",
      schoolSlug: "fcu"
    };
    const existingSlugCollision = await runTransaction(async transaction => {
      await transaction.$executeRawUnsafe("SET TRANSACTION READ ONLY");
      return withAccountRegistrationScope(
        transaction,
        newSchoolScope,
        async scopedTx => {
          await scopedTx.$executeRawUnsafe("SET LOCAL ROLE " + runtimeRole);
          return scopedTx.$queryRawUnsafe(
            "SELECT id, slug FROM pg_temp.public_registration_school_probe WHERE slug = $1",
            "fcu"
          );
        }
      );
    });
    assert.deepEqual(existingSlugCollision, [{ id: "school-slug", slug: "fcu" }],
      "A new-school request may see an existing row that collides with its exact proposed slug.");

    const chosenSlug = "fcu-newsch01";
    const createNewSchoolAndTeacher = await runTransaction(async transaction =>
      withAccountRegistrationScope(
        transaction,
        { ...newSchoolScope, schoolSlug: chosenSlug },
        async scopedTx => {
          await scopedTx.$executeRawUnsafe("SET LOCAL ROLE " + runtimeRole);
          const schoolRows = await scopedTx.$executeRawUnsafe(
            "INSERT INTO pg_temp.public_registration_school_probe (id, name, slug, is_active) VALUES ($1, $2, $3, true)",
            "new-school-candidate-123", "Filamer Christian University", chosenSlug
          );
          const userRows = await scopedTx.$executeRawUnsafe(
            "INSERT INTO pg_temp.public_registration_user_probe (school_id, role, email, student_number, faculty_id) VALUES ($1, $2, $3, NULL, $4)",
            "new-school-candidate-123", "TEACHER", "new-teacher@example.invalid", "FAC-NEW"
          );
          return { schoolRows, userRows };
        }
      )
    );
    assert.deepEqual(createNewSchoolAndTeacher, { schoolRows: 1, userRows: 1 },
      "New School and first Teacher inserts pass only for the bound ID/name/slug/role/email/faculty tuple.");

    await assert.rejects(runTransaction(async transaction =>
      withAccountRegistrationScope(
        transaction,
        {
          schoolId: "school-a",
          role: "STUDENT",
          email: "student-a@example.invalid",
          studentNumber: "STU-A",
          facultyId: "-",
          schoolName: "-",
          schoolSlug: "-"
        },
        async scopedTx => {
          await scopedTx.$executeRawUnsafe("SET LOCAL ROLE " + runtimeRole);
          return scopedTx.$executeRawUnsafe(
            "INSERT INTO pg_temp.public_registration_user_probe (school_id, role, email, student_number, faculty_id) VALUES ($1, $2, $3, $4, NULL)",
            "school-a", "STUDENT", "other-email@example.invalid", "STU-A"
          );
        }
      )
    ), /row-level security/i,
    "User creation must reject a Student account whose email differs from the scoped identity.");

    const linkedEnrollment = await runTransaction(async transaction =>
      withAccountRegistrationScope(
        transaction,
        {
          schoolId: "school-a",
          role: "STUDENT",
          email: "student-a@example.invalid",
          studentNumber: "STU-A",
          facultyId: "-",
          schoolName: "-",
          schoolSlug: "-"
        },
        scopedTx => withAccountRegistrationUserScope(
          scopedTx,
          "student-user-new",
          async enrollmentTx => {
            await enrollmentTx.$executeRawUnsafe("SET LOCAL ROLE " + runtimeRole);
            return enrollmentTx.$executeRawUnsafe(
              "UPDATE pg_temp.public_registration_enrollment_probe SET student_user_id = $1 WHERE school_id = $2 AND student_number = $3 AND student_user_id IS NULL",
              "student-user-new", "school-a", "STU-A"
            );
          }
        )
      )
    );
    assert.equal(linkedEnrollment, 1,
      "Student registration may link only the exact school/Student ID to the exact newly created User ID.");

    await assert.rejects(runTransaction(async transaction =>
      withAccountRegistrationScope(
        transaction,
        {
          schoolId: "school-a",
          role: "STUDENT",
          email: "student-a@example.invalid",
          studentNumber: "STU-A",
          facultyId: "-",
          schoolName: "-",
          schoolSlug: "-"
        },
        scopedTx => withAccountRegistrationUserScope(
          scopedTx,
          "student-user-new",
          async enrollmentTx => {
            await enrollmentTx.$executeRawUnsafe("SET LOCAL ROLE " + runtimeRole);
            return enrollmentTx.$executeRawUnsafe(
              "UPDATE pg_temp.public_registration_enrollment_probe SET student_user_id = $1 WHERE school_id = $2 AND student_number = $3",
              "different-user", "school-a", "STU-A"
            );
          }
        )
      )
    ), /row-level security/i,
    "Enrollment linking must reject a User ID that differs from the exact registration principal.");

    const registrationSettingsAfterPoolReuse = await runTransaction(async transaction => {
      await transaction.$executeRawUnsafe("SET LOCAL ROLE " + runtimeRole);
      return transaction.$queryRawUnsafe(
        "SELECT " +
        "current_setting('app.current_public_account_registration_school_id', true) AS school_id, " +
        "current_setting('app.current_public_account_registration_role', true) AS role, " +
        "current_setting('app.current_public_account_registration_email', true) AS email, " +
        "current_setting('app.current_public_account_registration_student_number', true) AS student_number, " +
        "current_setting('app.current_public_account_registration_faculty_id', true) AS faculty_id, " +
        "current_setting('app.current_public_account_registration_school_name', true) AS school_name, " +
        "current_setting('app.current_public_account_registration_school_slug', true) AS school_slug, " +
        "current_setting('app.current_public_account_registration_user_id', true) AS user_id"
      );
    });
    for (const value of Object.values(registrationSettingsAfterPoolReuse[0])) {
      assert.ok(value === null || value === "",
        "All eight account-registration selectors must clear before pooled connection reuse.");
    }

    await pool.query(
      "CREATE TEMP TABLE password_reset_token_probe (token_hash text PRIMARY KEY, user_id text NOT NULL, used boolean NOT NULL DEFAULT false) ON COMMIT PRESERVE ROWS"
    );
    await pool.query(
      "CREATE TEMP TABLE password_reset_user_probe (user_id text PRIMARY KEY, school_id text NOT NULL, label text NOT NULL) ON COMMIT PRESERVE ROWS"
    );
    const resetHashA = "c".repeat(64);
    const resetHashAOther = "d".repeat(64);
    const resetHashB = "e".repeat(64);
    await pool.query(
      "INSERT INTO pg_temp.password_reset_token_probe (token_hash, user_id) VALUES ($1, $2), ($3, $2), ($4, $5)",
      [resetHashA, "reset-user-a", resetHashAOther, resetHashB, "reset-user-b"]
    );
    await pool.query(
      "INSERT INTO pg_temp.password_reset_user_probe (user_id, school_id, label) VALUES ($1, $2, $3), ($4, $5, $6)",
      ["reset-user-a", "school-a", "A", "reset-user-b", "school-b", "B"]
    );
    await pool.query("GRANT SELECT, UPDATE, DELETE ON password_reset_token_probe TO " + runtimeRole);
    await pool.query("GRANT SELECT, UPDATE ON password_reset_user_probe TO " + runtimeRole);
    await pool.query("ALTER TABLE password_reset_token_probe ENABLE ROW LEVEL SECURITY");
    await pool.query("ALTER TABLE password_reset_token_probe FORCE ROW LEVEL SECURITY");
    await pool.query("ALTER TABLE password_reset_user_probe ENABLE ROW LEVEL SECURITY");
    await pool.query("ALTER TABLE password_reset_user_probe FORCE ROW LEVEL SECURITY");
    await pool.query(
      "CREATE POLICY password_reset_token_probe_isolation ON password_reset_token_probe " +
      "USING (token_hash = NULLIF(current_setting('app.current_public_password_reset_token_hash', true), '') " +
      "OR (user_id = NULLIF(current_setting('app.current_public_password_reset_user_id', true), '') " +
      "AND NULLIF(current_setting('app.current_public_password_reset_token_hash', true), '') IS NOT NULL)) " +
      "WITH CHECK (user_id = NULLIF(current_setting('app.current_public_password_reset_user_id', true), '') " +
      "AND NULLIF(current_setting('app.current_public_password_reset_token_hash', true), '') IS NOT NULL)"
    );
    await pool.query(
      "CREATE POLICY password_reset_user_probe_isolation ON password_reset_user_probe " +
      "USING (user_id = NULLIF(current_setting('app.current_public_password_reset_user_id', true), '') " +
      "AND NULLIF(current_setting('app.current_public_password_reset_token_hash', true), '') IS NOT NULL " +
      "AND (NULLIF(current_setting('app.current_public_password_reset_school_id', true), '') IS NULL " +
      "OR school_id = NULLIF(current_setting('app.current_public_password_reset_school_id', true), ''))) " +
      "WITH CHECK (user_id = NULLIF(current_setting('app.current_public_password_reset_user_id', true), '') " +
      "AND NULLIF(current_setting('app.current_public_password_reset_token_hash', true), '') IS NOT NULL " +
      "AND school_id = NULLIF(current_setting('app.current_public_password_reset_school_id', true), ''))"
    );

    const resetCandidateFixture = await runTransaction(async transaction => {
      await transaction.$executeRawUnsafe("SET TRANSACTION READ ONLY");
      return withTransactionLocalTenantContext(
        async callback => callback(transaction),
        resetHashA,
        TENANT_CONTEXT_SETTING_NAMES.publicPasswordResetTokenHash,
        async tokenScopedTx => {
          await tokenScopedTx.$executeRawUnsafe("SET LOCAL ROLE " + runtimeRole);
          const tokenRows = await tokenScopedTx.$queryRawUnsafe(
            "SELECT token_hash, user_id FROM pg_temp.password_reset_token_probe"
          );
          assert.deepEqual(tokenRows, [{ token_hash: resetHashA, user_id: "reset-user-a" }]);
          return withTransactionLocalTenantContext(
            async callback => callback(tokenScopedTx),
            "reset-user-a",
            TENANT_CONTEXT_SETTING_NAMES.publicPasswordResetUserId,
            async userScopedTx => userScopedTx.$queryRawUnsafe(
              "SELECT user_id, school_id FROM pg_temp.password_reset_user_probe"
            )
          );
        }
      );
    });
    assert.deepEqual(resetCandidateFixture, [{ user_id: "reset-user-a", school_id: "school-a" }],
      "A reset token may resolve only its associated user before the school is bound.");

    const resetWriteFixture = await runTransaction(async transaction =>
      withTransactionLocalTenantContext(
        async callback => callback(transaction),
        resetHashA,
        TENANT_CONTEXT_SETTING_NAMES.publicPasswordResetTokenHash,
        async tokenScopedTx => withTransactionLocalTenantContext(
          async callback => callback(tokenScopedTx),
          "reset-user-a",
          TENANT_CONTEXT_SETTING_NAMES.publicPasswordResetUserId,
          async userScopedTx => withTransactionLocalTenantContext(
            async callback => callback(userScopedTx),
            "school-a",
            TENANT_CONTEXT_SETTING_NAMES.publicPasswordResetSchoolId,
            async resetScopedTx => {
              await resetScopedTx.$executeRawUnsafe("SET LOCAL ROLE " + runtimeRole);
              const ownUserUpdate = await resetScopedTx.$executeRawUnsafe(
                "UPDATE pg_temp.password_reset_user_probe SET label = $1 WHERE user_id = $2",
                "reset-completed",
                "reset-user-a"
              );
              const otherUserUpdate = await resetScopedTx.$executeRawUnsafe(
                "UPDATE pg_temp.password_reset_user_probe SET label = $1 WHERE user_id = $2",
                "must-not-update",
                "reset-user-b"
              );
              const claim = await resetScopedTx.$executeRawUnsafe(
                "UPDATE pg_temp.password_reset_token_probe SET used = true WHERE token_hash = $1 AND user_id = $2 AND used = false",
                resetHashA,
                "reset-user-a"
              );
              const siblings = await resetScopedTx.$executeRawUnsafe(
                "DELETE FROM pg_temp.password_reset_token_probe WHERE user_id = $1 AND token_hash <> $2",
                "reset-user-a",
                resetHashA
              );
              return { ownUserUpdate, otherUserUpdate, claim, siblings };
            }
          )
        )
      )
    );
    assert.deepEqual(resetWriteFixture, { ownUserUpdate: 1, otherUserUpdate: 0, claim: 1, siblings: 1 },
      "A reset capability may update only its user/school and invalidate sibling reset tokens for that user.");

    await pool.query(
      "CREATE TEMP TABLE password_recovery_user_probe (user_id text PRIMARY KEY, school_id text NOT NULL, email text NOT NULL, disabled boolean NOT NULL DEFAULT false, verified boolean NOT NULL DEFAULT true) ON COMMIT PRESERVE ROWS"
    );
    await pool.query(
      "CREATE TEMP TABLE password_recovery_token_probe (id text PRIMARY KEY, user_id text NOT NULL, token_hash text NOT NULL UNIQUE) ON COMMIT PRESERVE ROWS"
    );
    await pool.query(
      "INSERT INTO pg_temp.password_recovery_user_probe (user_id, school_id, email) VALUES " +
      "('recovery-user-a', 'school-a', 'a@example.invalid'), " +
      "('recovery-user-b', 'school-b', 'a@example.invalid'), " +
      "('recovery-user-c', 'school-a', 'c@example.invalid')"
    );
    await pool.query(
      "INSERT INTO pg_temp.password_recovery_token_probe (id, user_id, token_hash) VALUES " +
      "('old-token-a', 'recovery-user-a', 'old-a'), " +
      "('old-token-a2', 'recovery-user-a', 'old-a2'), " +
      "('token-b', 'recovery-user-b', 'old-b')"
    );
    await pool.query("GRANT SELECT, UPDATE ON password_recovery_user_probe TO " + runtimeRole);
    await pool.query("GRANT SELECT, INSERT, UPDATE, DELETE ON password_recovery_token_probe TO " + runtimeRole);
    await pool.query("ALTER TABLE password_recovery_user_probe ENABLE ROW LEVEL SECURITY");
    await pool.query("ALTER TABLE password_recovery_user_probe FORCE ROW LEVEL SECURITY");
    await pool.query("ALTER TABLE password_recovery_token_probe ENABLE ROW LEVEL SECURITY");
    await pool.query("ALTER TABLE password_recovery_token_probe FORCE ROW LEVEL SECURITY");
    await pool.query(
      "CREATE POLICY password_recovery_user_probe_isolation ON password_recovery_user_probe " +
      "USING (school_id = NULLIF(current_setting('app.current_public_password_recovery_school_id', true), '') " +
      "AND email = NULLIF(current_setting('app.current_public_password_recovery_email', true), '') " +
      "AND disabled = false AND (verified = true OR verified IS NULL)) " +
      "WITH CHECK (school_id = NULLIF(current_setting('app.current_public_password_recovery_school_id', true), ''))"
    );
    await pool.query(
      "CREATE POLICY password_recovery_token_probe_isolation ON password_recovery_token_probe " +
      "USING (user_id = NULLIF(current_setting('app.current_public_password_recovery_user_id', true), '')) " +
      "WITH CHECK (user_id = NULLIF(current_setting('app.current_public_password_recovery_user_id', true), ''))"
    );

    const recoveryCandidate = await runTransaction(async transaction =>
      withTransactionLocalTenantContext(
        async callback => callback(transaction),
        "school-a",
        TENANT_CONTEXT_SETTING_NAMES.publicPasswordRecoverySchoolId,
        async schoolScopedTx => withTransactionLocalTenantContext(
          async callback => callback(schoolScopedTx),
          "a@example.invalid",
          TENANT_CONTEXT_SETTING_NAMES.publicPasswordRecoveryEmail,
          async emailScopedTx => {
            await emailScopedTx.$executeRawUnsafe("SET LOCAL ROLE " + runtimeRole);
            const matches = await emailScopedTx.$queryRawUnsafe(
              "SELECT user_id, school_id FROM pg_temp.password_recovery_user_probe ORDER BY user_id"
            );
            return matches;
          }
        )
      )
    );
    assert.deepEqual(recoveryCandidate, [{ user_id: "recovery-user-a", school_id: "school-a" }],
      "Recovery lookup must bind both school and normalized email; same email in another school is not visible.");

    const recoveryWrite = await runTransaction(async transaction =>
      withTransactionLocalTenantContext(
        async callback => callback(transaction),
        "school-a",
        TENANT_CONTEXT_SETTING_NAMES.publicPasswordRecoverySchoolId,
        async schoolScopedTx => withTransactionLocalTenantContext(
          async callback => callback(schoolScopedTx),
          "a@example.invalid",
          TENANT_CONTEXT_SETTING_NAMES.publicPasswordRecoveryEmail,
          async emailScopedTx => {
            await emailScopedTx.$executeRawUnsafe("SET LOCAL ROLE " + runtimeRole);
            const [user] = await emailScopedTx.$queryRawUnsafe(
              "SELECT user_id FROM pg_temp.password_recovery_user_probe FOR UPDATE"
            );
            assert.equal(user.user_id, "recovery-user-a");
            return withTransactionLocalTenantContext(
              async callback => callback(emailScopedTx),
              user.user_id,
              TENANT_CONTEXT_SETTING_NAMES.publicPasswordRecoveryUserId,
              async userScopedTx => {
                await userScopedTx.$executeRawUnsafe(
                  "DELETE FROM pg_temp.password_recovery_token_probe WHERE user_id = $1",
                  user.user_id
                );
                await userScopedTx.$executeRawUnsafe(
                  "INSERT INTO pg_temp.password_recovery_token_probe (id, user_id, token_hash) VALUES ($1, $2, $3)",
                  "new-token-a",
                  user.user_id,
                  "new-a"
                );
                const visible = await userScopedTx.$queryRawUnsafe(
                  "SELECT user_id, token_hash FROM pg_temp.password_recovery_token_probe"
                );
                return visible;
              }
            );
          }
        )
      )
    );
    assert.deepEqual(recoveryWrite, [{ user_id: "recovery-user-a", token_hash: "new-a" }],
      "Recovery token replacement must affect only the selected account.");

    const recoveryCleanup = await runTransaction(async transaction =>
      withTransactionLocalTenantContext(
        async callback => callback(transaction),
        "school-a",
        TENANT_CONTEXT_SETTING_NAMES.publicPasswordRecoverySchoolId,
        async schoolScopedTx => withTransactionLocalTenantContext(
          async callback => callback(schoolScopedTx),
          "a@example.invalid",
          TENANT_CONTEXT_SETTING_NAMES.publicPasswordRecoveryEmail,
          async emailScopedTx => withTransactionLocalTenantContext(
            async callback => callback(emailScopedTx),
            "recovery-user-a",
            TENANT_CONTEXT_SETTING_NAMES.publicPasswordRecoveryUserId,
            async userScopedTx => {
              await userScopedTx.$executeRawUnsafe("SET LOCAL ROLE " + runtimeRole);
              return userScopedTx.$executeRawUnsafe(
                "DELETE FROM pg_temp.password_recovery_token_probe WHERE user_id = $1 AND token_hash = $2",
                "recovery-user-a",
                "new-a"
              );
            }
          )
        )
      )
    );
    assert.equal(recoveryCleanup, 1);
    const userBTokens = await pool.query(
      "SELECT user_id, token_hash FROM pg_temp.password_recovery_token_probe"
    );
    assert.deepEqual(userBTokens.rows, [{ user_id: "recovery-user-b", token_hash: "old-b" }],
      "Recovery cleanup must never affect another school's user tokens.");

    await pool.query(
      "CREATE TEMP TABLE class_invitation_probe (subject_id text PRIMARY KEY, invitation_hash text NOT NULL, school_id text NOT NULL, code text NOT NULL, title text NOT NULL, expires_at timestamptz NOT NULL, grade_status text NOT NULL) ON COMMIT PRESERVE ROWS"
    );
    await pool.query(
      "CREATE TEMP TABLE class_invitation_student_probe (user_id text PRIMARY KEY, school_id text NOT NULL, email text NOT NULL, role text NOT NULL, password_hash text NOT NULL, identity_changed_at timestamptz, disabled boolean NOT NULL DEFAULT false, verified boolean NOT NULL DEFAULT false, full_name text NOT NULL, student_number text NOT NULL) ON COMMIT PRESERVE ROWS"
    );
    await pool.query(
      "CREATE TEMP TABLE class_invitation_challenge_probe (id text PRIMARY KEY, binding_hash text NOT NULL, code_hash text NOT NULL, used boolean NOT NULL DEFAULT false, attempts int NOT NULL DEFAULT 0) ON COMMIT PRESERVE ROWS"
    );
    await pool.query(
      "CREATE TEMP TABLE class_invitation_enrollment_probe (user_id text NOT NULL, school_id text NOT NULL, subject_id text NOT NULL, invitation_hash text NOT NULL, PRIMARY KEY (user_id, subject_id)) ON COMMIT PRESERVE ROWS"
    );
    const classInviteHash = "f".repeat(64);
    const classInviteHashOther = "9".repeat(64);
    const classBindingHash = "8".repeat(64);
    const classChallengeId = "7".repeat(48);
    await pool.query(
      "INSERT INTO pg_temp.class_invitation_probe (subject_id, invitation_hash, school_id, code, title, expires_at, grade_status) VALUES " +
      "('subject-class-a', $1, 'school-a', 'ABCD1234EFGH', 'Class A', NOW() + INTERVAL '1 hour', 'DRAFT'), " +
      "('subject-class-b', $2, 'school-b', 'JKLM5678NPQR', 'Class B', NOW() + INTERVAL '1 hour', 'DRAFT')",
      [classInviteHash, classInviteHashOther]
    );
    await pool.query(
      "INSERT INTO pg_temp.class_invitation_student_probe (user_id, school_id, email, role, password_hash, full_name, student_number) VALUES " +
      "('class-user-a', 'school-a', 'student@example.invalid', 'STUDENT', 'password-a', 'Student A', 'A-001'), " +
      "('class-user-b', 'school-b', 'student@example.invalid', 'STUDENT', 'password-b', 'Student B', 'B-001'), " +
      "('class-user-c', 'school-a', 'other@example.invalid', 'STUDENT', 'password-c', 'Student C', 'A-003')"
    );
    await pool.query(
      "INSERT INTO pg_temp.class_invitation_challenge_probe (id, binding_hash, code_hash) VALUES ($1, $2, 'code-hash-a')",
      [classChallengeId, classBindingHash]
    );
    await pool.query("GRANT SELECT ON class_invitation_probe TO " + runtimeRole);
    await pool.query("GRANT SELECT, UPDATE ON class_invitation_student_probe TO " + runtimeRole);
    await pool.query("GRANT SELECT, UPDATE ON class_invitation_challenge_probe TO " + runtimeRole);
    await pool.query("GRANT SELECT, INSERT ON class_invitation_enrollment_probe TO " + runtimeRole);
    await pool.query("ALTER TABLE class_invitation_probe ENABLE ROW LEVEL SECURITY");
    await pool.query("ALTER TABLE class_invitation_probe FORCE ROW LEVEL SECURITY");
    await pool.query("ALTER TABLE class_invitation_student_probe ENABLE ROW LEVEL SECURITY");
    await pool.query("ALTER TABLE class_invitation_student_probe FORCE ROW LEVEL SECURITY");
    await pool.query("ALTER TABLE class_invitation_challenge_probe ENABLE ROW LEVEL SECURITY");
    await pool.query("ALTER TABLE class_invitation_challenge_probe FORCE ROW LEVEL SECURITY");
    await pool.query("ALTER TABLE class_invitation_enrollment_probe ENABLE ROW LEVEL SECURITY");
    await pool.query("ALTER TABLE class_invitation_enrollment_probe FORCE ROW LEVEL SECURITY");
    await pool.query(
      "CREATE POLICY class_invitation_probe_isolation ON class_invitation_probe " +
      "USING (invitation_hash = NULLIF(current_setting('app.current_public_class_invitation_hash', true), ''))"
    );
    await pool.query(
      "CREATE POLICY class_invitation_student_probe_isolation ON class_invitation_student_probe " +
      "USING (school_id = NULLIF(current_setting('app.current_public_class_invitation_school_id', true), '') " +
      "AND email = NULLIF(current_setting('app.current_public_class_invitation_email', true), '') " +
      "AND disabled = false " +
      "AND (NULLIF(current_setting('app.current_public_class_invitation_user_id', true), '') IS NULL " +
      "OR user_id = NULLIF(current_setting('app.current_public_class_invitation_user_id', true), ''))) " +
      "WITH CHECK (school_id = NULLIF(current_setting('app.current_public_class_invitation_school_id', true), '') " +
      "AND user_id = NULLIF(current_setting('app.current_public_class_invitation_user_id', true), ''))"
    );
    await pool.query(
      "CREATE POLICY class_invitation_challenge_probe_isolation ON class_invitation_challenge_probe " +
      "USING (id = NULLIF(current_setting('app.current_public_email_challenge_id', true), '') " +
      "AND binding_hash = NULLIF(current_setting('app.current_public_email_challenge_binding_hash', true), '')) " +
      "WITH CHECK (id = NULLIF(current_setting('app.current_public_email_challenge_id', true), '') " +
      "AND binding_hash = NULLIF(current_setting('app.current_public_email_challenge_binding_hash', true), ''))"
    );
    await pool.query(
      "CREATE POLICY class_invitation_enrollment_probe_isolation ON class_invitation_enrollment_probe " +
      "USING (school_id = NULLIF(current_setting('app.current_public_class_invitation_school_id', true), '') " +
      "AND user_id = NULLIF(current_setting('app.current_public_class_invitation_user_id', true), '') " +
      "AND subject_id = 'subject-class-a' " +
      "AND invitation_hash = NULLIF(current_setting('app.current_public_class_invitation_hash', true), '')) " +
      "WITH CHECK (school_id = NULLIF(current_setting('app.current_public_class_invitation_school_id', true), '') " +
      "AND user_id = NULLIF(current_setting('app.current_public_class_invitation_user_id', true), '') " +
      "AND subject_id = 'subject-class-a' " +
      "AND invitation_hash = NULLIF(current_setting('app.current_public_class_invitation_hash', true), ''))"
    );

    const classInvitationCandidate = await runTransaction(async transaction => {
      await transaction.$executeRawUnsafe("SET TRANSACTION READ ONLY");
      return withTransactionLocalTenantContext(
        async callback => callback(transaction),
        classInviteHash,
        TENANT_CONTEXT_SETTING_NAMES.publicClassInvitationHash,
        async inviteTx => {
          await inviteTx.$executeRawUnsafe("SET LOCAL ROLE " + runtimeRole);
          return inviteTx.$queryRawUnsafe(
            "SELECT subject_id, school_id FROM pg_temp.class_invitation_probe"
          );
        }
      );
    });
    assert.deepEqual(classInvitationCandidate, [{ subject_id: "subject-class-a", school_id: "school-a" }]);

    const classStudentCandidate = await runTransaction(async transaction => {
      await transaction.$executeRawUnsafe("SET TRANSACTION READ ONLY");
      return withTransactionLocalTenantContext(
        async callback => callback(transaction),
        "school-a",
        TENANT_CONTEXT_SETTING_NAMES.publicClassInvitationSchoolId,
        async schoolTx => withTransactionLocalTenantContext(
          async callback => callback(schoolTx),
          "student@example.invalid",
          TENANT_CONTEXT_SETTING_NAMES.publicClassInvitationEmail,
          async emailTx => {
            await emailTx.$executeRawUnsafe("SET LOCAL ROLE " + runtimeRole);
            return emailTx.$queryRawUnsafe(
              "SELECT user_id, school_id FROM pg_temp.class_invitation_student_probe ORDER BY user_id"
            );
          }
        )
      );
    });
    assert.deepEqual(classStudentCandidate, [{ user_id: "class-user-a", school_id: "school-a" }],
      "The same email in another school and another email in this school must not be visible.");

    const classInviteJoined = await runTransaction(async transaction =>
      withTransactionLocalTenantContext(
        async callback => callback(transaction),
        classInviteHash,
        TENANT_CONTEXT_SETTING_NAMES.publicClassInvitationHash,
        async inviteTx => withTransactionLocalTenantContext(
          async callback => callback(inviteTx),
          "school-a",
          TENANT_CONTEXT_SETTING_NAMES.publicClassInvitationSchoolId,
          async schoolTx => withTransactionLocalTenantContext(
            async callback => callback(schoolTx),
            "student@example.invalid",
            TENANT_CONTEXT_SETTING_NAMES.publicClassInvitationEmail,
            async emailTx => withTransactionLocalTenantContext(
              async callback => callback(emailTx),
              "class-user-a",
              TENANT_CONTEXT_SETTING_NAMES.publicClassInvitationUserId,
              async userTx => withTransactionLocalTenantContext(
                async callback => callback(userTx),
                classChallengeId,
                TENANT_CONTEXT_SETTING_NAMES.publicEmailChallengeId,
                async challengeIdTx => withTransactionLocalTenantContext(
                  async callback => callback(challengeIdTx),
                  classBindingHash,
                  TENANT_CONTEXT_SETTING_NAMES.publicEmailChallengeBindingHash,
                  async challengeTx => {
                    await challengeTx.$executeRawUnsafe("SET LOCAL ROLE " + runtimeRole);
                    const studentUpdated = await challengeTx.$executeRawUnsafe(
                      "UPDATE pg_temp.class_invitation_student_probe SET verified = true WHERE user_id = $1 AND password_hash = $2",
                      "class-user-a",
                      "password-a"
                    );
                    const challengeConsumed = await challengeTx.$executeRawUnsafe(
                      "UPDATE pg_temp.class_invitation_challenge_probe SET used = true WHERE id = $1 AND binding_hash = $2 AND used = false",
                      classChallengeId,
                      classBindingHash
                    );
                    const enrollmentCreated = await challengeTx.$executeRawUnsafe(
                      "INSERT INTO pg_temp.class_invitation_enrollment_probe (user_id, school_id, subject_id, invitation_hash) VALUES ($1, $2, $3, $4)",
                      "class-user-a",
                      "school-a",
                      "subject-class-a",
                      classInviteHash
                    );
                    const otherStudentUpdate = await challengeTx.$executeRawUnsafe(
                      "UPDATE pg_temp.class_invitation_student_probe SET verified = true WHERE user_id = $1",
                      "class-user-b"
                    );
                    return { studentUpdated, challengeConsumed, enrollmentCreated, otherStudentUpdate };
                  }
                )
              )
            )
          )
        )
      )
    );
    assert.deepEqual(classInviteJoined, {
      studentUpdated: 1,
      challengeConsumed: 1,
      enrollmentCreated: 1,
      otherStudentUpdate: 0
    });

    const workerContextAfterCommit = await runTransaction(async transaction => {
      const [row] = await transaction.$queryRawUnsafe(
        "SELECT current_setting($1, true) AS outbox_worker, current_setting($2, true) AS billing_worker, current_setting($3, true) AS manager_identity, current_setting($4, true) AS public_login_school, current_setting($5, true) AS invitation_hash, current_setting($6, true) AS password_reset_hash, current_setting($7, true) AS password_reset_user, current_setting($8, true) AS password_reset_school, current_setting($9, true) AS recovery_school, current_setting($10, true) AS recovery_email, current_setting($11, true) AS recovery_user, current_setting($12, true) AS class_invitation_hash, current_setting($13, true) AS class_invitation_school, current_setting($14, true) AS class_invitation_email, current_setting($15, true) AS class_invitation_user, current_setting($16, true) AS email_challenge_id, current_setting($17, true) AS email_challenge_binding",
        TENANT_CONTEXT_SETTING_NAMES.liveQuizOutboxWorker,
        TENANT_CONTEXT_SETTING_NAMES.tenantBillingReminderWorker,
        TENANT_CONTEXT_SETTING_NAMES.tenantManagerIdentity,
        TENANT_CONTEXT_SETTING_NAMES.publicLoginSchool,
        TENANT_CONTEXT_SETTING_NAMES.publicTenantInvitationHash,
        TENANT_CONTEXT_SETTING_NAMES.publicPasswordResetTokenHash,
        TENANT_CONTEXT_SETTING_NAMES.publicPasswordResetUserId,
        TENANT_CONTEXT_SETTING_NAMES.publicPasswordResetSchoolId,
        TENANT_CONTEXT_SETTING_NAMES.publicPasswordRecoverySchoolId,
        TENANT_CONTEXT_SETTING_NAMES.publicPasswordRecoveryEmail,
        TENANT_CONTEXT_SETTING_NAMES.publicPasswordRecoveryUserId,
        TENANT_CONTEXT_SETTING_NAMES.publicClassInvitationHash,
        TENANT_CONTEXT_SETTING_NAMES.publicClassInvitationSchoolId,
        TENANT_CONTEXT_SETTING_NAMES.publicClassInvitationEmail,
        TENANT_CONTEXT_SETTING_NAMES.publicClassInvitationUserId,
        TENANT_CONTEXT_SETTING_NAMES.publicEmailChallengeId,
        TENANT_CONTEXT_SETTING_NAMES.publicEmailChallengeBindingHash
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
    assert.ok(workerContextAfterCommit.password_reset_hash === null || workerContextAfterCommit.password_reset_hash === "",
      "Public password reset token capability must not leak after commit.");
    assert.ok(workerContextAfterCommit.password_reset_user === null || workerContextAfterCommit.password_reset_user === "",
      "Public password reset user capability must not leak after commit.");
    assert.ok(workerContextAfterCommit.password_reset_school === null || workerContextAfterCommit.password_reset_school === "",
      "Public password reset school capability must not leak after commit.");
    assert.ok(workerContextAfterCommit.recovery_school === null || workerContextAfterCommit.recovery_school === "",
      "Public password recovery school selector must not leak after commit.");
    assert.ok(workerContextAfterCommit.recovery_email === null || workerContextAfterCommit.recovery_email === "",
      "Public password recovery email selector must not leak after commit.");
    assert.ok(workerContextAfterCommit.recovery_user === null || workerContextAfterCommit.recovery_user === "",
      "Public password recovery user capability must not leak after commit.");
    assert.ok(workerContextAfterCommit.class_invitation_hash === null || workerContextAfterCommit.class_invitation_hash === "",
      "Public class invitation hash must not leak after commit.");
    assert.ok(workerContextAfterCommit.class_invitation_school === null || workerContextAfterCommit.class_invitation_school === "",
      "Public class invitation school must not leak after commit.");
    assert.ok(workerContextAfterCommit.class_invitation_email === null || workerContextAfterCommit.class_invitation_email === "",
      "Public class invitation email must not leak after commit.");
    assert.ok(workerContextAfterCommit.class_invitation_user === null || workerContextAfterCommit.class_invitation_user === "",
      "Public class invitation user must not leak after commit.");
    assert.ok(workerContextAfterCommit.email_challenge_id === null || workerContextAfterCommit.email_challenge_id === "",
      "Public email challenge ID must not leak after commit.");
    assert.ok(workerContextAfterCommit.email_challenge_binding === null || workerContextAfterCommit.email_challenge_binding === "",
      "Public email challenge binding hash must not leak after commit.");
  } finally {
    await pool.end();
  }
});


test("school principal row locks serialize account and school revocation", {
  skip: process.env.LIVE_QUIZ_POSTGRES_INTEGRATION !== "true"
}, async () => {
  assert.equal(process.env.CI, "true", "This integration test is CI-only.");
  assert.ok(process.env.DATABASE_URL, "DATABASE_URL is required.");
  const databaseUrl = new URL(process.env.DATABASE_URL);
  assert.ok(["127.0.0.1", "localhost"].includes(databaseUrl.hostname),
    "Refusing to run principal-lock tests against a remote database.");
  assert.equal(databaseUrl.pathname.slice(1), "saga_live_quiz_ci");

  const lockPool = new Pool({ connectionString: databaseUrl.toString(), max: 2 });
  const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
  try {
    await lockPool.query("DROP TABLE IF EXISTS public.saga_principal_user_probe");
    await lockPool.query("DROP TABLE IF EXISTS public.saga_principal_school_probe");
    await lockPool.query(
      'CREATE TABLE public.saga_principal_school_probe (school_id text PRIMARY KEY, is_active boolean NOT NULL, subscription_status text NOT NULL, subscription_expires_at timestamptz NULL)'
    );
    await lockPool.query(
      'CREATE TABLE public.saga_principal_user_probe (user_id text PRIMARY KEY, school_id text NOT NULL REFERENCES public.saga_principal_school_probe(school_id), role text NOT NULL, disabled_at timestamptz NULL, email_verified_at timestamptz NULL, session_version integer NOT NULL DEFAULT 0)'
    );
    await lockPool.query(
      "INSERT INTO public.saga_principal_school_probe VALUES ('school-a', true, 'ACTIVE', NULL)"
    );
    await lockPool.query(
      "INSERT INTO public.saga_principal_user_probe VALUES ('teacher-a', 'school-a', 'TEACHER', NULL, NOW())"
    );

    async function assertRevocationWaitsForPrincipal(mutationSql, values = []) {
      const holder = await lockPool.connect();
      const updater = await lockPool.connect();
      try {
        await holder.query("BEGIN");
        const userLock = await holder.query(
          'SELECT user_id FROM public.saga_principal_user_probe WHERE user_id = $1 AND school_id = $2 AND role = $3 AND disabled_at IS NULL AND email_verified_at IS NOT NULL AND session_version = 0 FOR SHARE',
          ["teacher-a", "school-a", "TEACHER"]
        );
        assert.equal(userLock.rowCount, 1);
        const schoolLock = await holder.query(
          'SELECT school_id FROM public.saga_principal_school_probe WHERE school_id = $1 AND is_active = true AND subscription_status = $2 AND (subscription_expires_at IS NULL OR subscription_expires_at > NOW()) FOR SHARE',
          ["school-a", "ACTIVE"]
        );
        assert.equal(schoolLock.rowCount, 1);

        await updater.query("BEGIN");
        const pid = Number((await updater.query("SELECT pg_backend_pid() AS pid")).rows[0].pid);
        const updatePromise = updater.query(mutationSql, values);
        let lockWaitObserved = false;
        for (let attempt = 0; attempt < 50; attempt++) {
          const activity = await holder.query(
            "SELECT wait_event_type FROM pg_stat_activity WHERE pid = $1",
            [pid]
          );
          if (activity.rows[0]?.wait_event_type === "Lock") {
            lockWaitObserved = true;
            break;
          }
          await delay(20);
        }
        assert.equal(lockWaitObserved, true,
          "A concurrent account or school revocation must wait on the principal row lock.");
        await holder.query("COMMIT");
        const updated = await updatePromise;
        assert.equal(updated.rowCount, 1);
        await updater.query("COMMIT");
      } catch (error) {
        await holder.query("ROLLBACK").catch(() => {});
        await updater.query("ROLLBACK").catch(() => {});
        throw error;
      } finally {
        holder.release();
        updater.release();
      }
    }

    await assertRevocationWaitsForPrincipal(
      "UPDATE public.saga_principal_user_probe SET disabled_at = NOW() WHERE user_id = $1",
      ["teacher-a"]
    );
    await lockPool.query("UPDATE public.saga_principal_user_probe SET disabled_at = NULL WHERE user_id = 'teacher-a'");
    await assertRevocationWaitsForPrincipal(
      "UPDATE public.saga_principal_user_probe SET role = $1 WHERE user_id = $2",
      ["STUDENT", "teacher-a"]
    );
    await lockPool.query("UPDATE public.saga_principal_user_probe SET role = 'TEACHER' WHERE user_id = 'teacher-a'");
    await assertRevocationWaitsForPrincipal(
      "UPDATE public.saga_principal_user_probe SET session_version = session_version + 1 WHERE user_id = $1",
      ["teacher-a"]
    );
    await lockPool.query("UPDATE public.saga_principal_user_probe SET session_version = 0 WHERE user_id = 'teacher-a'");
    await assertRevocationWaitsForPrincipal(
      "UPDATE public.saga_principal_school_probe SET is_active = false WHERE school_id = $1",
      ["school-a"]
    );
  } finally {
    await lockPool.query("DROP TABLE IF EXISTS public.saga_principal_user_probe").catch(() => {});
    await lockPool.query("DROP TABLE IF EXISTS public.saga_principal_school_probe").catch(() => {});
    await lockPool.end();
  }
});
