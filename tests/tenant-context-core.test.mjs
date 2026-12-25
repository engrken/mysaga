import assert from "node:assert/strict";
import test from "node:test";
import {
  TENANT_CONTEXT_SETTING_NAMES,
  withTransactionLocalTenantContext
} from "../src/lib/tenant-context-core.ts";

function createFakeTransaction(configuredValue = "school-a") {
  const calls = [];
  let currentValue = null;
  const transaction = {
    async $queryRawUnsafe(sql, ...values) {
      calls.push({ sql, values });
      if (sql.includes("set_config")) {
        currentValue = configuredValue;
        return [{ tenant_id: configuredValue }];
      }
      return [{ tenant_id: currentValue }];
    }
  };
  return { transaction, calls };
}

test("rejects empty tenant identifiers before opening a transaction", async () => {
  let opened = false;
  await assert.rejects(
    withTransactionLocalTenantContext(
      async work => {
        opened = true;
        return work(createFakeTransaction().transaction);
      },
      "   ",
      TENANT_CONTEXT_SETTING_NAMES.school,
      async () => "unreachable"
    ),
    /non-empty tenant identifier/
  );
  assert.equal(opened, false);
});

test("binds tenant context and runs the operation on the same transaction client", async () => {
  const fake = createFakeTransaction("school-a");
  let receivedTransaction;
  const result = await withTransactionLocalTenantContext(
    async work => work(fake.transaction),
    " school-a ",
    TENANT_CONTEXT_SETTING_NAMES.school,
    async transaction => {
      receivedTransaction = transaction;
      return "completed";
    }
  );

  assert.equal(result, "completed");
  assert.equal(receivedTransaction, fake.transaction);
  assert.deepEqual(fake.calls, [
    {
      sql: "SELECT set_config($1, $2, true) AS tenant_id",
      values: ["app.current_school_id", "school-a"]
    },
    {
      sql: "SELECT current_setting($1, true) AS tenant_id",
      values: ["app.current_school_id"]
    }
  ]);
  assert.equal(fake.calls.some(call => call.sql.includes("school-a")), false);
});

test("fails closed when PostgreSQL does not confirm the requested tenant", async () => {
  const fake = createFakeTransaction("school-b");
  let operationCalled = false;
  await assert.rejects(
    withTransactionLocalTenantContext(
      async work => work(fake.transaction),
      "school-a",
      TENANT_CONTEXT_SETTING_NAMES.school,
      async () => {
        operationCalled = true;
      }
    ),
    /did not confirm/
  );
  assert.equal(operationCalled, false);
});

test("web session bootstrap resolves the signed school principal inside transaction-local school context", async () => {
  const { readFileSync } = await import("node:fs");
  const source = readFileSync(new URL("../src/lib/auth.ts", import.meta.url), "utf8");
  const sessionStart = source.indexOf("export async function getSession()");
  const sessionEnd = source.indexOf("export async function requireRole", sessionStart);
  assert.ok(sessionStart >= 0 && sessionEnd > sessionStart);
  const session = source.slice(sessionStart, sessionEnd);

  assert.ok(session.includes("withSchoolContextTransaction(schoolId, async tx =>"));
  assert.ok(session.includes("tx.user.findFirst"));
  assert.ok(session.includes("schoolId,"));
  assert.ok(session.includes("role,"));
  assert.ok(session.includes("disabledAt: null"));
  assert.ok(session.includes("candidate.school.isActive"));
  assert.ok(session.includes('candidate.school.subscriptionStatus !== "ACTIVE"'));
  assert.ok(session.includes("candidate.passwordChangedAt"));
  assert.ok(session.includes("candidate.emailVerifiedAt"));
  assert.ok(session.includes("candidate.emailIdentityChangedAt"));
  assert.ok(session.includes("isDemoIdentity(candidate)"));
  assert.ok(!session.includes("prisma.user."));
  assert.ok(!session.includes("prisma.school."));
});

test("public password reset reads by exact token and writes only to its bound user and school", async () => {
  const { readFileSync } = await import("node:fs");
  const context = readFileSync(new URL("../src/lib/tenant-context.ts", import.meta.url), "utf8");
  const route = readFileSync(new URL("../src/app/api/auth/reset-password/route.ts", import.meta.url), "utf8");
  for (const [name, setting] of [
    ["publicPasswordResetTokenHash", "app.current_public_password_reset_token_hash"],
    ["publicPasswordResetUserId", "app.current_public_password_reset_user_id"],
    ["publicPasswordResetSchoolId", "app.current_public_password_reset_school_id"]
  ]) assert.ok(TENANT_CONTEXT_SETTING_NAMES[name] === setting);

  const readStart = context.indexOf("export async function findPublicPasswordResetCandidate");
  const writeStart = context.indexOf("export function withPublicPasswordResetContextTransaction", readStart);
  const writeEnd = context.indexOf("export type PublicTenantInvitation", writeStart);
  assert.ok(readStart >= 0 && writeStart > readStart && writeEnd > writeStart);
  const readHelper = context.slice(readStart, writeStart);
  const writeHelper = context.slice(writeStart, writeEnd);
  assert.ok(readHelper.includes("SET TRANSACTION READ ONLY"));
  assert.ok(readHelper.includes("passwordResetToken.findFirst"));
  assert.ok(readHelper.includes("tokenHash: normalizedHash"));
  assert.ok(readHelper.includes("TENANT_CONTEXT_SETTING_NAMES.publicPasswordResetUserId"));
  assert.ok(writeHelper.includes("TENANT_CONTEXT_SETTING_NAMES.publicPasswordResetTokenHash"));
  assert.ok(writeHelper.includes("TENANT_CONTEXT_SETTING_NAMES.publicPasswordResetUserId"));
  assert.ok(writeHelper.includes("TENANT_CONTEXT_SETTING_NAMES.publicPasswordResetSchoolId"));
  assert.ok(route.includes("findPublicPasswordResetCandidate(tokenHash)"));
  assert.ok(route.includes("withPublicPasswordResetContextTransaction(reset"));
  assert.ok(route.includes("passwordResetToken.updateMany"));
  assert.ok(route.includes("passwordResetToken.deleteMany"));
  assert.ok(route.includes("tokenHash: reset.tokenHash"));
  assert.ok(!route.includes("prisma."));
});

test("forgot-password issue and mail-failure cleanup use school, email and user context", async () => {
  const { readFileSync } = await import("node:fs");
  const context = readFileSync(new URL("../src/lib/tenant-context.ts", import.meta.url), "utf8");
  const route = readFileSync(new URL("../src/app/api/auth/forgot-password/route.ts", import.meta.url), "utf8");
  assert.equal(TENANT_CONTEXT_SETTING_NAMES.publicPasswordRecoverySchoolId, "app.current_public_password_recovery_school_id");
  assert.equal(TENANT_CONTEXT_SETTING_NAMES.publicPasswordRecoveryEmail, "app.current_public_password_recovery_email");
  assert.equal(TENANT_CONTEXT_SETTING_NAMES.publicPasswordRecoveryUserId, "app.current_public_password_recovery_user_id");
  assert.ok(context.includes("withPublicPasswordRecoveryUserContextTransaction"));
  assert.ok(context.includes("issuePublicPasswordRecoveryToken"));
  assert.ok(context.includes("removePublicPasswordRecoveryToken"));
  const issueStart = context.indexOf("export async function issuePublicPasswordRecoveryToken");
  const removeStart = context.indexOf("export function removePublicPasswordRecoveryToken", issueStart);
  assert.ok(issueStart >= 0 && removeStart > issueStart);
  const issue = context.slice(issueStart, removeStart);
  assert.ok(issue.includes("TENANT_CONTEXT_SETTING_NAMES.publicPasswordRecoverySchoolId"));
  assert.ok(issue.includes("TENANT_CONTEXT_SETTING_NAMES.publicPasswordRecoveryEmail"));
  assert.ok(issue.includes("FOR UPDATE"));
  assert.ok(issue.includes("TENANT_CONTEXT_SETTING_NAMES.publicPasswordRecoveryUserId"));
  assert.ok(issue.includes("passwordResetToken.deleteMany"));
  assert.ok(issue.includes("passwordResetToken.create"));
  assert.ok(route.includes("issuePublicPasswordRecoveryToken({"));
  assert.ok(route.includes("removePublicPasswordRecoveryToken({"));
  assert.ok(!route.includes("prisma."));
});

test("password reset candidate and completion are bound to the exact token, user and school", async () => {
  const { readFileSync } = await import("node:fs");
  const context = readFileSync(new URL("../src/lib/tenant-context.ts", import.meta.url), "utf8");
  const route = readFileSync(new URL("../src/app/api/auth/reset-password/route.ts", import.meta.url), "utf8");
  assert.ok(TENANT_CONTEXT_SETTING_NAMES.publicPasswordResetTokenHash === "app.current_public_password_reset_token_hash");
  assert.ok(TENANT_CONTEXT_SETTING_NAMES.publicPasswordResetUserId === "app.current_public_password_reset_user_id");
  assert.ok(TENANT_CONTEXT_SETTING_NAMES.publicPasswordResetSchoolId === "app.current_public_password_reset_school_id");
  const readStart = context.indexOf("export async function findPublicPasswordResetCandidate");
  const writeStart = context.indexOf("export function withPublicPasswordResetContextTransaction", readStart);
  assert.ok(readStart >= 0 && writeStart > readStart);
  const readHelper = context.slice(readStart, writeStart);
  assert.ok(readHelper.includes("SET TRANSACTION READ ONLY"));
  assert.ok(readHelper.includes("passwordResetToken.findFirst"));
  assert.ok(readHelper.includes("TENANT_CONTEXT_SETTING_NAMES.publicPasswordResetTokenHash"));
  assert.ok(readHelper.includes("TENANT_CONTEXT_SETTING_NAMES.publicPasswordResetUserId"));
  const writeEnd = context.indexOf("export type PublicTenantInvitation", writeStart);
  const writeHelper = context.slice(writeStart, writeEnd);
  assert.ok(writeHelper.includes("TENANT_CONTEXT_SETTING_NAMES.publicPasswordResetTokenHash"));
  assert.ok(writeHelper.includes("TENANT_CONTEXT_SETTING_NAMES.publicPasswordResetUserId"));
  assert.ok(writeHelper.includes("TENANT_CONTEXT_SETTING_NAMES.publicPasswordResetSchoolId"));
  assert.ok(route.includes("findPublicPasswordResetCandidate(tokenHash)"));
  assert.ok(route.includes("withPublicPasswordResetContextTransaction(reset"));
  assert.ok(route.includes("tokenHash: reset.tokenHash"));
  assert.ok(route.includes("schoolId: reset.user.schoolId"));
  assert.ok(route.includes("passwordResetToken.deleteMany"));
  assert.ok(!route.includes("prisma."));
});

test("public invitation preview and registration preflight use a token-hash-only read capability", async () => {
  const { readFileSync } = await import("node:fs");
  const context = readFileSync(new URL("../src/lib/tenant-context.ts", import.meta.url), "utf8");
  const preview = readFileSync(new URL("../src/app/api/auth/invitation/route.ts", import.meta.url), "utf8");
  const registration = readFileSync(new URL("../src/app/api/auth/register/route.ts", import.meta.url), "utf8");
  assert.ok(TENANT_CONTEXT_SETTING_NAMES.publicTenantInvitationHash === "app.current_public_tenant_invitation_hash");
  const start = context.indexOf("export async function findPublicTenantInvitation");
  const end = context.indexOf("export function withPublicLoginSchoolContextTransaction", start);
  assert.ok(start >= 0 && end > start);
  const helper = context.slice(start, end);
  assert.ok(helper.includes("SET TRANSACTION READ ONLY"));
  assert.ok(helper.includes("TENANT_CONTEXT_SETTING_NAMES.publicTenantInvitationHash"));
  assert.ok(helper.includes("where: { tokenHash: normalizedHash }"));
  assert.ok(helper.includes("school: { select: { id: true, name: true, isActive: true } }"));
  assert.ok(preview.includes("findPublicTenantInvitation(tenantInvitationDigest(parsed.data.token))"));
  assert.ok(!preview.includes("prisma."));
  assert.ok(registration.includes("findPublicTenantInvitation(tenantInvitationDigest(invitationToken))"));
  assert.ok(!registration.includes("prisma.tenantInvitation.findUnique"));
});

test("public login candidate lookup is read-only and school-selector scoped", async () => {
  const { readFileSync } = await import("node:fs");
  const context = readFileSync(new URL("../src/lib/tenant-context.ts", import.meta.url), "utf8");
  const route = readFileSync(new URL("../src/app/api/auth/login/route.ts", import.meta.url), "utf8");
  assert.ok(context.includes("findPublicLoginCandidate"));
  assert.ok(context.includes("SET TRANSACTION READ ONLY"));
  assert.ok(context.includes("TENANT_CONTEXT_SETTING_NAMES.publicLoginSchool"));
  assert.ok(context.includes("withPublicLoginSchoolContextTransaction"));
  const publicLoginHelperStart = context.indexOf("export function withPublicLoginSchoolContextTransaction");
  const publicLoginHelperEnd = context.indexOf("export async function findPublicLoginCandidate", publicLoginHelperStart);
  assert.ok(publicLoginHelperStart >= 0 && publicLoginHelperEnd > publicLoginHelperStart);
  const publicLoginWriteHelper = context.slice(publicLoginHelperStart, publicLoginHelperEnd);
  assert.ok(publicLoginWriteHelper.includes("prisma.$transaction"));
  assert.ok(publicLoginWriteHelper.includes("TENANT_CONTEXT_SETTING_NAMES.publicLoginSchool"));
  assert.ok(!publicLoginWriteHelper.includes("SET TRANSACTION READ ONLY"));
  assert.ok(context.includes("TENANT_CONTEXT_SETTING_NAMES.publicLoginSchool"));
  assert.ok(context.includes("schoolId_studentNumber"));
  assert.ok(context.includes("schoolId_email"));
  assert.ok(route.includes("findPublicLoginCandidate(input.data.schoolId, identity)"));
  assert.ok(route.includes("withPublicLoginSchoolContextTransaction(user.schoolId"));
  assert.ok(route.includes("tx.user.updateMany"));
  assert.ok(route.includes("schoolId: user.schoolId"));
  assert.ok(!route.includes("prisma.$transaction"));
  assert.ok(!route.includes("prisma.user.findUnique"));
  assert.ok(!route.includes("prisma.school.findUnique"));
  assert.ok(route.includes("user.school.isActive"));
  assert.ok(route.includes("user.school.subscriptionStatus"));
  assert.ok(!route.includes("prisma.user.findUnique"));
  assert.ok(!route.includes("prisma.school.findUnique"));
  assert.ok(route.includes("bcrypt.compare(input.data.password, user.passwordHash)"));
});

test("tenant-manager global uniqueness remains a separate platform-scope exception", async () => {
  const { readFileSync } = await import("node:fs");
  const source = readFileSync(new URL("../src/lib/auth.ts", import.meta.url), "utf8");
  const start = source.indexOf("export async function tenantManagerIdentity");
  const end = source.indexOf("export async function requireTenantManager", start);
  assert.ok(start >= 0 && end > start);
  const manager = source.slice(start, end);
  assert.ok(manager.includes("hasTenantManagerIdentityOwner(configured)"));
  assert.ok(!manager.includes("prisma."));
  const context = readFileSync(new URL("../src/lib/tenant-context.ts", import.meta.url), "utf8");
  assert.ok(context.includes("hasTenantManagerIdentityOwner"));
  assert.ok(context.includes("SET TRANSACTION READ ONLY"));
  assert.ok(context.includes("TENANT_CONTEXT_SETTING_NAMES.tenantManagerIdentity"));
  assert.ok(context.includes("where: { tenantManagerEmail: normalizedEmail }"));
  assert.ok(context.includes("select: { id: true }"));
  const sessionStart = source.indexOf("export async function getSession()");
  const sessionEnd = source.indexOf("export async function requireRole", sessionStart);
  const session = source.slice(sessionStart, sessionEnd);
  assert.ok(session.includes("separate platform-scope"));
});

test("rejects an unsupported context setting", async () => {
  let opened = false;
  await assert.rejects(
    withTransactionLocalTenantContext(
      async work => {
        opened = true;
        return work(createFakeTransaction().transaction);
      },
      "school-a",
      "app.untrusted_setting",
      async () => "unreachable"
    ),
    /Unsupported transaction-local/
  );
  assert.equal(opened, false);
});


test("school principal context revalidates active tenant membership before callbacks", async () => {
  const { readFileSync } = await import("node:fs");
  const source = readFileSync(new URL("../src/lib/tenant-context.ts", import.meta.url), "utf8");
  assert.ok(source.includes("withSchoolPrincipalContextTransaction"));
  assert.ok(source.includes("transaction.user.findFirst"));
  assert.ok(source.includes("disabledAt: null"));
  assert.ok(source.includes('subscriptionStatus !== "ACTIVE"'));
});

test("public class invitation preview, OTP and enrollment use exact invitation and student capabilities", async () => {
  const { readFileSync } = await import("node:fs");
  const context = readFileSync(new URL("../src/lib/tenant-context.ts", import.meta.url), "utf8");
  const route = readFileSync(new URL("../src/app/api/auth/class-invitation/join/route.ts", import.meta.url), "utf8");
  const emailVerification = readFileSync(new URL("../src/lib/email-verification.ts", import.meta.url), "utf8");
  const classInvitationEmail = readFileSync(new URL("../src/lib/class-invitation-email-verification.ts", import.meta.url), "utf8");
  const enrollment = readFileSync(new URL("../src/lib/class-enrollment.ts", import.meta.url), "utf8");
  for (const [name, setting] of [
    ["publicClassInvitationHash", "app.current_public_class_invitation_hash"],
    ["publicClassInvitationSchoolId", "app.current_public_class_invitation_school_id"],
    ["publicClassInvitationEmail", "app.current_public_class_invitation_email"],
    ["publicClassInvitationUserId", "app.current_public_class_invitation_user_id"],
    ["publicEmailChallengeId", "app.current_public_email_challenge_id"],
    ["publicEmailChallengeBindingHash", "app.current_public_email_challenge_binding_hash"]
  ]) assert.equal(TENANT_CONTEXT_SETTING_NAMES[name], setting);

  assert.ok(context.includes("findPublicClassInvitation("));
  assert.ok(context.includes("findPublicClassInvitationStudent("));
  assert.ok(context.includes("withPublicClassInvitationUserContextTransaction<TResult>"));
  assert.ok(context.includes("withPublicEmailChallengeContextInTransaction<TResult>"));
  assert.ok(route.includes("findPublicClassInvitation(invitationHash)"));
  assert.ok(route.includes("findPublicClassInvitationStudent(subject.schoolId, normalizedEmail)"));
  assert.ok(route.includes("withPublicClassInvitationUserContextTransaction(scope"));
  assert.ok(route.includes("withPublicEmailChallengeContextInTransaction("));
  assert.ok(route.includes("enrollVerifiedStudentInTransaction("));
  assert.ok(route.includes("currentSubject"));
  assert.ok(!route.includes("prisma."));
  assert.ok(!route.includes("findActiveInvitation"));
  assert.ok(emailVerification.includes("emailChallengeBindingHash"));
  assert.ok(emailVerification.includes("emailChallengeCodeHash"));
  assert.ok(classInvitationEmail.includes("issueClassInvitationEmailChallenge"));
  assert.ok(classInvitationEmail.includes("withPublicClassInvitationUserContextTransaction"));
  assert.ok(classInvitationEmail.includes("withPublicEmailChallengeContextInTransaction"));
  assert.ok(enrollment.includes("export async function enrollVerifiedStudentInTransaction"));
  const joinEnd = route.indexOf("await syncGoogleChatEnrollment");
  const transactionStart = route.indexOf("withPublicClassInvitationUserContextTransaction(scope");
  assert.ok(joinEnd > transactionStart, "Google Chat synchronization must remain outside the roster transaction.");
});

test("teacher score writes stay inside one verified school-context transaction", async () => {
  const { readFileSync } = await import("node:fs");
  const source = readFileSync(new URL("../src/app/api/teacher/scores/route.ts", import.meta.url), "utf8");
  assert.ok(source.includes("withSchoolPrincipalContextTransaction"));
  assert.ok(source.includes("tx.score.upsert"));
  assert.ok(source.includes("tx.auditEvent.create"));
  assert.ok(!source.includes("save(prisma)"));
  assert.ok(!source.includes("prisma.$transaction"));
});


test("class chat access resolves tenant membership inside the school context transaction", async () => {
  const { readFileSync } = await import("node:fs");
  const source = readFileSync(new URL("../src/lib/class-chat-access.ts", import.meta.url), "utf8");
  assert.ok(source.includes("withSchoolPrincipalContextTransaction"));
  assert.ok(source.includes("tx.subject.findFirst"));
  assert.ok(!source.includes("prisma.subject"));
});

test("student LMS quiz lookup and enrollment checks share one school context transaction", async () => {
  const { readFileSync } = await import("node:fs");
  const source = readFileSync(new URL("../src/lib/lms-quiz-access.ts", import.meta.url), "utf8");
  assert.ok(source.includes("withSchoolPrincipalContextTransaction"));
  assert.ok(source.includes("tx.lmsQuiz.findUnique"));
  assert.ok(source.includes("tx.enrollment.findMany"));
  assert.ok(!source.includes("prisma.lmsQuiz"));
  assert.ok(!source.includes("prisma.enrollment"));
});


test("LMS quiz attempt reads, starts and answers use verified school transactions", async () => {
  const { readFileSync } = await import("node:fs");
  const source = readFileSync(new URL("../src/app/api/lms/quizzes/[id]/attempt/route.ts", import.meta.url), "utf8");
  assert.ok(source.includes("withSchoolPrincipalContextTransaction"));
  assert.ok(source.includes("tx.$queryRawUnsafe"));
  assert.ok(source.includes("tx.lmsQuizAttempt.create"));
  assert.ok(source.includes("tx.lmsQuizResponse.upsert"));
  assert.ok(!source.includes("prisma."));
});


test("existing school transactions can install principal context without opening a nested transaction", async () => {
  const { readFileSync } = await import("node:fs");
  const source = readFileSync(new URL("../src/lib/tenant-context.ts", import.meta.url), "utf8");
  assert.ok(source.includes("withSchoolPrincipalContextInTransaction"));
  assert.ok(source.includes("async callback => callback(transaction)"));
  assert.ok(source.includes("runWithValidatedSchoolPrincipal(contextualTransaction"));
});

test("student legacy activity reads and writes use the same school context", async () => {
  const { readFileSync } = await import("node:fs");
  const source = readFileSync(new URL("../src/app/api/student/activities/route.ts", import.meta.url), "utf8");
  assert.ok(source.includes("withSchoolPrincipalContextTransaction"));
  assert.ok(source.includes("withSchoolPrincipalContextInTransaction"));
  assert.ok(source.includes("tx.enrollment.findMany"));
  assert.ok(source.includes("tx.classActivity.findMany"));
  assert.ok(source.includes("tx.quizAttempt.create"));
  assert.ok(source.includes("tx.score.upsert"));
  assert.ok(!source.includes("prisma.enrollment"));
  assert.ok(!source.includes("prisma.classActivity"));
});

test("student activity access and quiz attempts fail closed on invalid principal revalidation", async () => {
  const { readFileSync } = await import("node:fs");
  const source = readFileSync(new URL("../src/app/api/student/activities/route.ts", import.meta.url), "utf8");
  assert.ok(source.includes("withStudentSchoolContext"));
  assert.ok(source.includes("withSchoolPrincipalContextInTransaction"));
  assert.ok(source.includes("tx.classActivity.findMany"));
  assert.ok(source.includes("tx.enrollment.findMany"));
  assert.ok(source.includes("if (!access.ok) return error(\"Unauthorized.\", 401)"));
  assert.ok(!source.includes("prisma.enrollment"));
  assert.ok(!source.includes("prisma.classActivity"));
});


test("assignment submission preflight and final write use school context while object I/O stays outside", async () => {
  const { readFileSync } = await import("node:fs");
  const source = readFileSync(new URL("../src/app/api/submissions/route.ts", import.meta.url), "utf8");
  assert.ok(source.includes("tx.googleDriveStudentConnection.findUnique"));
  assert.ok(source.includes("tx.classActivity.findFirst"));
  assert.ok(source.includes("tx.enrollment.findMany"));
  assert.ok(source.includes("withSchoolPrincipalContextInTransaction(tx"));
  assert.ok(source.includes("tx.activitySubmission.upsert"));
  assert.ok(source.includes("tx.activitySubmissionFile.createMany"));
  assert.ok(!source.includes("prisma.googleDriveStudentConnection"));
  assert.ok(!source.includes("prisma.classActivity"));
  assert.ok(!source.includes("prisma.enrollment"));
  assert.ok(source.indexOf("getR2Client().send(new HeadObjectCommand") <
    source.indexOf("withSchoolPrincipalContextInTransaction(tx"));
  assert.ok(source.indexOf("await getR2Client().send(new DeleteObjectCommand") >
    source.indexOf("if (!saved)"));
});


test("Live Quiz student join, leave, answers and heartbeat use verified school transactions", async () => {
  const { readFileSync } = await import("node:fs");
  const paths = [
    "../src/app/api/lms/live-quiz/join/route.ts",
    "../src/app/api/lms/live-quiz/sessions/[sessionId]/leave/route.ts",
    "../src/app/api/lms/live-quiz/sessions/[sessionId]/answers/route.ts",
    "../src/app/api/lms/live-quiz/sessions/[sessionId]/heartbeat/route.ts"
  ];
  for (const path of paths) {
    const source = readFileSync(new URL(path, import.meta.url), "utf8");
    assert.ok(source.includes("withSchoolPrincipalContextTransaction"));
    assert.ok(source.includes('role: "STUDENT"'));
    assert.ok(source.includes("SchoolPrincipalContextError"));
    assert.ok(!source.includes("prisma."));
  }
});

test("Live Quiz host control and session create/recovery use verified school transactions", async () => {
  const { readFileSync } = await import("node:fs");
  const control = readFileSync(new URL("../src/app/api/lms/live-quiz/sessions/[sessionId]/control/route.ts", import.meta.url), "utf8");
  const sessions = readFileSync(new URL("../src/app/api/lms/quizzes/[id]/live-sessions/route.ts", import.meta.url), "utf8");
  assert.ok(control.includes("withSchoolPrincipalContextTransaction"));
  assert.ok(control.includes('role: "TEACHER"'));
  assert.ok(!control.includes("prisma."));
  assert.ok(sessions.includes("withSchoolPrincipalContextTransaction"));
  assert.ok(sessions.includes("tx.lmsQuiz.findUnique"));
  assert.ok(sessions.includes("tx.lmsQuiz.findFirst"));
  assert.ok(sessions.includes("tx.lmsLiveQuizSession.findFirst"));
  assert.ok(sessions.includes('role: "TEACHER"'));
  assert.ok(!sessions.includes("prisma."));
});

test("Live Quiz outbox worker marker is fixed and transaction-local", async () => {
  assert.equal(
    TENANT_CONTEXT_SETTING_NAMES.liveQuizOutboxWorker,
    "app.current_live_quiz_outbox_worker"
  );
  const fake = createFakeTransaction("live-quiz-outbox-cron-v1");
  let received;
  await withTransactionLocalTenantContext(
    async work => work(fake.transaction),
    "live-quiz-outbox-cron-v1",
    TENANT_CONTEXT_SETTING_NAMES.liveQuizOutboxWorker,
    async transaction => { received = transaction; }
  );
  assert.equal(received, fake.transaction);
  assert.deepEqual(fake.calls, [
    {
      sql: "SELECT set_config($1, $2, true) AS tenant_id",
      values: ["app.current_live_quiz_outbox_worker", "live-quiz-outbox-cron-v1"]
    },
    {
      sql: "SELECT current_setting($1, true) AS tenant_id",
      values: ["app.current_live_quiz_outbox_worker"]
    }
  ]);

  const { readFileSync } = await import("node:fs");
  const context = readFileSync(new URL("../src/lib/tenant-context.ts", import.meta.url), "utf8");
  assert.match(context, /withLiveQuizOutboxWorkerContextTransaction/);
  assert.match(context, /"live-quiz-outbox-cron-v1"/);
  assert.match(context, /TENANT_CONTEXT_SETTING_NAMES\.liveQuizOutboxWorker/);
});

test("tenant billing reminder worker marker is fixed and transaction-local", async () => {
  assert.equal(
    TENANT_CONTEXT_SETTING_NAMES.tenantBillingReminderWorker,
    "app.current_tenant_billing_reminder_worker"
  );
  const fake = createFakeTransaction("tenant-billing-reminder-cron-v1");
  await withTransactionLocalTenantContext(
    async work => work(fake.transaction),
    "tenant-billing-reminder-cron-v1",
    TENANT_CONTEXT_SETTING_NAMES.tenantBillingReminderWorker,
    async transaction => assert.equal(transaction, fake.transaction)
  );
  assert.deepEqual(fake.calls, [
    {
      sql: "SELECT set_config($1, $2, true) AS tenant_id",
      values: ["app.current_tenant_billing_reminder_worker", "tenant-billing-reminder-cron-v1"]
    },
    {
      sql: "SELECT current_setting($1, true) AS tenant_id",
      values: ["app.current_tenant_billing_reminder_worker"]
    }
  ]);

  const { readFileSync } = await import("node:fs");
  const context = readFileSync(new URL("../src/lib/tenant-context.ts", import.meta.url), "utf8");
  assert.match(context, /withTenantBillingReminderWorkerContextTransaction/);
  assert.match(context, /"tenant-billing-reminder-cron-v1"/);
  assert.match(context, /TENANT_CONTEXT_SETTING_NAMES\.tenantBillingReminderWorker/);
});


test("public registration scope is a separate exact HMAC binding", async () => {
  const bindingHash = "a".repeat(64);
  assert.equal(TENANT_CONTEXT_SETTING_NAMES.publicRegistrationBindingHash, "app.current_public_registration_binding_hash");
  const fake = createFakeTransaction(bindingHash);
  await withTransactionLocalTenantContext(async work => work(fake.transaction), bindingHash,
    TENANT_CONTEXT_SETTING_NAMES.publicRegistrationBindingHash,
    async transaction => assert.equal(transaction, fake.transaction));
  assert.deepEqual(fake.calls, [
    { sql: "SELECT set_config($1, $2, true) AS tenant_id", values: ["app.current_public_registration_binding_hash", bindingHash] },
    { sql: "SELECT current_setting($1, true) AS tenant_id", values: ["app.current_public_registration_binding_hash"] }
  ]);
  const { readFileSync } = await import("node:fs");
  const context = readFileSync(new URL("../src/lib/tenant-context.ts", import.meta.url), "utf8");
  assert.ok(context.includes("withPublicRegistrationReadOnlyContextTransaction"));
  assert.ok(context.includes("withPublicTenantInvitationContextInTransaction"));
});

test("public registration route scopes OTP and account operations", async () => {
  const { readFileSync } = await import("node:fs");
  const route = readFileSync(new URL("../src/app/api/auth/register/route.ts", import.meta.url), "utf8");
  const issuer = readFileSync(new URL("../src/lib/public-registration-email-verification.ts", import.meta.url), "utf8");
  assert.ok(route.includes("withPublicRegistrationReadOnlyContextTransaction"));
  assert.ok(route.includes("const removedAtCommit = await tx.studentSchoolRemoval.findFirst"));
  assert.ok(route.includes('message === "STUDENT_REMOVED"'));
  assert.ok(route.includes("withPublicRegistrationContextTransaction(registrationBindingHash"));
  assert.ok(route.includes("withPublicEmailChallengeContextInTransaction"));
  assert.ok(route.includes("withPublicTenantInvitationContextInTransaction"));
  assert.ok(route.includes("withSchoolPrincipalContextTransaction"));
  assert.ok(route.includes("enrollVerifiedStudentInTransaction"));
  assert.ok(!route.includes("prisma."));
  assert.ok(issuer.includes("withPublicRegistrationContextTransaction"));
  assert.ok(issuer.includes("withPublicEmailChallengeContextInTransaction"));
  assert.ok(!issuer.includes("prisma."));
});




test("public Google login binding is exact, keyed and transaction-local", async () => {
  const bindingHash = "b".repeat(64);
  assert.equal(
    TENANT_CONTEXT_SETTING_NAMES.publicGoogleLoginBindingHash,
    "app.current_public_google_login_binding_hash"
  );
  const fake = createFakeTransaction(bindingHash);
  await withTransactionLocalTenantContext(
    async work => work(fake.transaction),
    bindingHash,
    TENANT_CONTEXT_SETTING_NAMES.publicGoogleLoginBindingHash,
    async transaction => assert.equal(transaction, fake.transaction)
  );
  assert.deepEqual(fake.calls, [
    {
      sql: "SELECT set_config($1, $2, true) AS tenant_id",
      values: ["app.current_public_google_login_binding_hash", bindingHash]
    },
    {
      sql: "SELECT current_setting($1, true) AS tenant_id",
      values: ["app.current_public_google_login_binding_hash"]
    }
  ]);

  const { readFileSync } = await import("node:fs");
  const core = readFileSync(new URL("../src/lib/tenant-context-core.ts", import.meta.url), "utf8");
  const context = readFileSync(new URL("../src/lib/tenant-context.ts", import.meta.url), "utf8");
  const auth = readFileSync(new URL("../src/lib/google-auth.ts", import.meta.url), "utf8");
  const inviteRoute = readFileSync(new URL("../src/app/api/auth/google/class-invitation/route.ts", import.meta.url), "utf8");
  assert.ok(core.includes("app.current_public_class_invitation_student_number"));
  assert.ok(context.includes("findPublicGoogleLoginCandidate"));
  assert.ok(context.includes("findPublicClassInvitationStudentNumberCandidate"));
  assert.ok(context.includes("withPublicClassInvitationRegistrationContextTransaction"));
  assert.ok(context.includes("withPublicClassInvitationUserContextInTransaction"));
  assert.ok(context.includes("SET TRANSACTION READ ONLY"));
  assert.ok(auth.includes("withPublicClassInvitationRegistrationContextTransaction"));
  assert.ok(auth.includes("withSchoolPrincipalContextTransaction"));
  assert.ok(!auth.includes("prisma."));
  assert.ok(!inviteRoute.includes("prisma."));
});


test("email challenge context binds one opaque ID and one keyed binding in a single transaction", async () => {
  const { readFileSync } = await import("node:fs");
  const context = readFileSync(new URL("../src/lib/tenant-context.ts", import.meta.url), "utf8");
  const start = context.indexOf("export function withPublicEmailChallengeContextInTransaction");
  const end = context.indexOf("export function withPublicEmailChallengeContextTransaction", start);
  assert.ok(start >= 0 && end > start);
  const scoped = context.slice(start, end);
  assert.ok(scoped.includes("TENANT_CONTEXT_SETTING_NAMES.publicEmailChallengeId"));
  assert.ok(scoped.includes("TENANT_CONTEXT_SETTING_NAMES.publicEmailChallengeBindingHash"));
  assert.ok(scoped.includes("withTransactionLocalTenantContext"));
  const wrapperStart = end;
  const wrapperEnd = context.indexOf("export type PublicPasswordRecoveryScope", wrapperStart);
  const wrapper = context.slice(wrapperStart, wrapperEnd);
  assert.ok(wrapper.includes("prisma.$transaction"));
  assert.ok(wrapper.includes("withPublicEmailChallengeContextInTransaction"));
});


test("public student identity scopes are purpose-bound and distinguish school, Student ID and email", async () => {
  for (const [setting, value] of [
    ["publicStudentIdentityPurpose", "directory-request"],
    ["publicStudentIdentitySchoolId", "school-1"],
    ["publicStudentIdentityStudentNumber", "ECE-001"],
    ["publicStudentIdentityEmail", "student@example.test"]
  ]) {
    assert.equal(TENANT_CONTEXT_SETTING_NAMES[setting], {
      publicStudentIdentityPurpose: "app.current_public_student_identity_purpose",
      publicStudentIdentitySchoolId: "app.current_public_student_identity_school_id",
      publicStudentIdentityStudentNumber: "app.current_public_student_identity_student_number",
      publicStudentIdentityEmail: "app.current_public_student_identity_email"
    }[setting]);
    const fake = createFakeTransaction(value);
    await withTransactionLocalTenantContext(
      async work => work(fake.transaction),
      value,
      TENANT_CONTEXT_SETTING_NAMES[setting],
      async transaction => assert.equal(transaction, fake.transaction)
    );
    assert.equal(fake.calls.length, 2);
    assert.equal(fake.calls[0].values[1], value);
  }

  const { readFileSync } = await import("node:fs");
  const core = readFileSync(new URL("../src/lib/tenant-context-core.ts", import.meta.url), "utf8");
  const context = readFileSync(new URL("../src/lib/tenant-context.ts", import.meta.url), "utf8");
  assert.ok(core.includes("app.current_public_student_identity_purpose"));
  assert.ok(core.includes("app.current_public_student_identity_school_id"));
  assert.ok(core.includes("app.current_public_student_identity_student_number"));
  assert.ok(core.includes("app.current_public_student_identity_email"));
  assert.ok(context.includes('purpose !== "directory-request" && purpose !== "quick-check"'));
  assert.ok(context.includes("findPublicStudentDirectoryRequestCandidate"));
  assert.ok(context.includes("findPublicQuickCheckCandidate"));
  assert.ok(context.includes("withPublicStudentIdentityReadOnlyContextTransaction"));
});

test("public Quick Check uses exact Student ID/email context for both verification and published-grade reads", async () => {
  const { readFileSync } = await import("node:fs");
  const route = readFileSync(new URL("../src/app/api/quick-check/route.ts", import.meta.url), "utf8");
  const context = readFileSync(new URL("../src/lib/tenant-context.ts", import.meta.url), "utf8");
  assert.ok(route.includes("findPublicQuickCheckCandidate"));
  assert.ok(route.includes('purpose: "quick-check"'));
  assert.ok(route.includes("withPublicStudentIdentityContextTransaction"));
  assert.ok(route.includes("withPublicEmailChallengeContextInTransaction"));
  assert.ok(route.includes("consumeEmailChallenge(challengeTx, currentBinding, challengeId, code)"));
  assert.ok(route.includes("tx.enrollment.findMany"));
  assert.ok(route.includes("removedAtVerification"));
  assert.doesNotMatch(route, /\bprisma\./);
  assert.ok(context.includes("SET TRANSACTION READ ONLY"));
});
