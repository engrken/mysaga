import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const root = path.resolve(import.meta.dirname, "..");
const read = relative => fs.readFileSync(path.join(root, relative), "utf8");

test("JWTs carry and enforce the current account session generation", () => {
  const auth = read("src/lib/auth.ts");
  const schema = read("prisma/schema.prisma");
  const migration = read("prisma/migrations/20261225000200_account_session_revocation/migration.sql");

  assert.match(schema, /sessionVersion\s+Int\s+@default\(0\)/);
  assert.match(auth, /sessionVersion: user\.sessionVersion/);
  assert.match(auth, /sessionVersion: number/);
  assert.match(auth, /candidate\.sessionVersion !== tokenSessionVersion/);
  assert.match(migration, /ADD COLUMN "sessionVersion" INTEGER NOT NULL DEFAULT 0/);
});

test("every account-session issuing flow supplies the persisted session generation", () => {
  const register = read("src/app/api/auth/register/route.ts");
  const demo = read("src/app/api/auth/demo/route.ts");
  const invitation = read("src/app/api/auth/class-invitation/join/route.ts");
  const tenantContext = read("src/lib/tenant-context.ts");
  const google = read("src/lib/google-auth.ts");

  assert.match(register, /emailVerifiedAt:\s*true,\s*sessionVersion:\s*true/);
  assert.match(demo, /emailIdentityChangedAt: true, sessionVersion: true/);
  assert.match(invitation, /sessionVersion: true/);
  assert.match(tenantContext, /sessionVersion: true/);
  assert.match(google, /sessionVersion: completed\.user\.sessionVersion/);
  assert.match(google, /sessionVersion: user\.sessionVersion/);
});

test("revocation is bounded, same-origin, password-confirmed and school-principal scoped", () => {
  const route = read("src/app/api/profile/sessions/revoke/route.ts");

  assert.match(route, /isCrossOriginMutation\(request\)/);
  assert.match(route, /readJsonBodyLimited\(request, MAX_REQUEST_BYTES\)/);
  assert.match(route, /bcrypt\.compare\(parsed\.data\.currentPassword, account\.passwordHash\)/);
  assert.match(route, /withSchoolPrincipalContextTransaction\(principal/);
  assert.match(route, /withSchoolPrincipalForUpdateContextTransaction\(principal/);
  assert.match(route, /passwordHash: account\.passwordHash/);
  assert.match(route, /sessionVersion: account\.sessionVersion/);
  assert.match(route, /sessionVersion: \{ increment: 1 \}/);
  assert.match(route, /transaction\.auditEvent\.create/);
  assert.match(route, /await clearSession\(\)/);
  assert.doesNotMatch(route, /prisma\.user\.(update|updateMany)/);
});


test("Engineering HQ delegated grants are tenant-scoped and revoked with the account session generation", () => {
  const route = read("src/app/api/teacher/hq-schedule/route.ts");

  assert.match(route, /sessionVersion:\s*identity\.sessionVersion/);
  assert.match(route, /sessionVersion:\s*teacher\.sessionVersion/);
  assert.match(route, /teacher\.passwordChangedAt !== undefined/);
  assert.match(route, /teacher\.emailIdentityChangedAt !== undefined/);
  assert.match(route, /disabledAt: null/);
  assert.match(route, /emailVerifiedAt: \{ not: null \}/);
  assert.match(route, /current\.school\.isActive/);
  assert.match(route, /current\.school\.subscriptionStatus !== "ACTIVE"/);
  assert.match(route, /current\.school\.subscriptionExpiresAt/);
  assert.match(route, /withSchoolPrincipalContextTransaction/);
  assert.match(route, /withGrantTransaction/);
  assert.match(route, /readRequestBodyBytesLimited\(request, 175000\)/);
  assert.match(route, /readRequestBodyBytesLimited\(request, 4096\)/);
  assert.match(route, /contentType !== "application\/json"/);
  assert.doesNotMatch(route, /prisma\./);
});

test("pending Google OAuth states are bound to the initiating account generation", () => {
  const helper = read("src/lib/google-oauth-principal.ts");
  assert.ok(helper.includes("withSchoolPrincipalContextTransaction"));
  assert.ok(helper.includes('AND u."sessionVersion" = ${principal.sessionVersion}'));
  assert.ok(helper.includes("FOR SHARE"));
  assert.ok(helper.includes('INNER JOIN "School"'));
  assert.ok(helper.includes('school."isActive"'));
  assert.ok(helper.includes('school."subscriptionStatus"'));
  assert.ok(helper.includes('school."subscriptionExpiresAt"'));
  assert.ok(helper.includes("transaction.$queryRaw"));

  const cases = [
    ["src/lib/google-drive.ts", "googleDriveConnection"],
    ["src/lib/google-chat.ts", "googleChatConnection"],
    ["src/lib/google-drive-student.ts", "googleDriveStudentConnection"],
  ];
  for (const [path, connection] of cases) {
    const source = read(path);
    assert.ok(source.includes("sessionVersion: user.sessionVersion") || source.includes("sessionVersion: student.sessionVersion"));
    assert.ok(source.includes("typeof payload.sessionVersion !== \"number\""));
    assert.ok(source.includes("withGoogleOAuthPrincipalTransaction(principal"));
    assert.ok(source.includes("transaction." + connection + ".upsert"));
    assert.ok(!source.includes("prisma." + connection + ".upsert"));
  }

  assert.ok(read("src/app/api/teacher/google-drive/connect/route.ts").includes("sessionVersion: teacher.sessionVersion"));
  assert.ok(read("src/app/api/teacher/google-chat/connect/route.ts").includes("sessionVersion: teacher.sessionVersion"));
  assert.ok(read("src/app/api/student/google-drive/connect/route.ts").includes("sessionVersion: student.sessionVersion"));
});

test("student Google identity-link state is invalidated by account session revocation", () => {
  const source = read("src/lib/google-auth.ts");
  const start = source.indexOf("export async function createGoogleIdentityLinkOAuthUrl");
  const end = source.indexOf("// Identity linking must not trigger Drive ACL grants;", start);
  const flow = source.slice(start, end);

  assert.match(flow, /sessionVersion: student\.sessionVersion/);
  assert.match(flow, /typeof statePayload\.sessionVersion !== "number"/);
  assert.match(flow, /sessionStudent\.sessionVersion !== principal\.sessionVersion/);
  assert.match(flow, /withGoogleOAuthPrincipalTransaction\(principal, async transaction/);
  assert.match(flow, /transaction\.googleIdentity\.upsert/);
  assert.match(flow, /transaction\.auditEvent\.create/);
  assert.doesNotMatch(flow, /prisma\.\$transaction|prisma\.user\.findFirst/);
});

test("account session validation workflow remains manual-only", () => {
  const workflow = read(".github/workflows/account-session-auth-validation.yml");
  assert.match(workflow, /^on:\s*\n\s+workflow_dispatch:/m);
  assert.doesNotMatch(workflow, /^\s+pull_request:/m);
});

test("account menu clearly warns and confirms before signing out every device", () => {
  const menu = read("src/components/AccountMenu.tsx");
  assert.match(menu, /Sign out all devices/);
  assert.match(menu, /!isDemo && <>/);
  const portal = read("src/components/Portal.tsx");
  assert.equal((portal.match(/<AccountMenu\b[^>]*isDemo=\{user\.isDemo\}/g) || []).length, 2);
  assert.match(menu, /currentPassword/);
  assert.match(menu, /including this one/);
  assert.match(menu, /setRevokeOpen\(false\);\s*setRevokePassword\(""/);
  assert.match(menu, /if \(event.key === "Escape"\)[\s\S]*?setRevokePassword\(""/);
  assert.match(menu, /if \(!rootRef.current\?\.contains\(event.target as Node\)\) \{[\s\S]*?setRevokePassword\(""/);
  assert.match(menu, /\/api\/profile\/sessions\/revoke/);
  assert.match(menu, /router\.replace\("\/login"\)/);
});


test("Google-first class invitation uses a dedicated four-selector pre-session scope and exact generated User ID", () => {
  const context = read("src/lib/tenant-context.ts");
  const core = read("src/lib/tenant-context-core.ts");
  const google = read("src/lib/google-auth.ts");
  assert.ok(core.includes('publicClassInvitationStudentNumber: "app.current_public_class_invitation_student_number"'));
  assert.ok(context.includes("withPublicGoogleClassInvitationContextTransaction"));
  assert.ok(context.includes("TENANT_CONTEXT_SETTING_NAMES.publicClassInvitationStudentNumber"));
  assert.ok(context.includes("withPublicClassInvitationUserContextInTransaction"));
  assert.ok(google.includes("withPublicGoogleClassInvitationContextTransaction({"));
  assert.ok(google.includes("invitationHash: invitation.inviteHash,"));
  assert.ok(google.includes("studentNumber"));
  assert.ok(google.includes("const candidateUserId = matchingUsers[0]?.id ?? randomUUID()"));
  assert.ok(google.includes("withPublicClassInvitationUserContextInTransaction(tx, candidateUserId"));
  assert.ok(google.includes('FROM "User"'));
  assert.ok(google.includes("FOR UPDATE"));
  assert.ok(google.includes('FROM "School"'));
  assert.ok(google.includes('FROM "Subject"'));
  assert.ok(google.includes('FROM "StudentDirectory"'));
  assert.ok(google.includes("sessionVersion: completed.user.sessionVersion"));
});

test("tenant-scoped protected operations carry the authenticated account session generation", () => {
  const cases = [
    ["src/app/api/lms/live-quiz/join/route.ts", /sessionVersion:\s*student\.sessionVersion/],
    ["src/app/api/lms/live-quiz/sessions/[sessionId]/answers/route.ts", /sessionVersion:\s*student\.sessionVersion/],
    ["src/app/api/lms/live-quiz/sessions/[sessionId]/control/route.ts", /sessionVersion:\s*teacher\.sessionVersion/],
    ["src/app/api/lms/live-quiz/sessions/[sessionId]/events/route.ts", /sessionVersion:\s*(?:teacher|student)!?\.sessionVersion/],
    ["src/app/api/lms/live-quiz/sessions/[sessionId]/feedback/route.ts", /sessionVersion:\s*(?:actor|teacher)\.sessionVersion/],
    ["src/app/api/lms/live-quiz/sessions/[sessionId]/heartbeat/route.ts", /sessionVersion:\s*student\.sessionVersion/],
    ["src/app/api/lms/live-quiz/sessions/[sessionId]/leaderboard/route.ts", /sessionVersion:\s*(?:teacher|student)!?\.sessionVersion/],
    ["src/app/api/lms/live-quiz/sessions/[sessionId]/leave/route.ts", /sessionVersion:\s*student\.sessionVersion/],
    ["src/app/api/lms/quizzes/[id]/attempt/route.ts", /sessionVersion:\s*student\.sessionVersion/],
    ["src/app/api/lms/quizzes/[id]/live-sessions/route.ts", /sessionVersion:\s*(?:teacher|input)\.sessionVersion/],
    ["src/app/api/student/activities/route.ts", /sessionVersion:\s*student\.sessionVersion/],
    ["src/app/api/submissions/route.ts", /sessionVersion:\s*student\.sessionVersion/],
    ["src/app/api/teacher/scores/route.ts", /sessionVersion:\s*teacher\.sessionVersion/],
    ["src/lib/class-chat-access.ts", /sessionVersion:\s*user\.sessionVersion/],
    ["src/lib/lms-quiz-access.ts", /sessionVersion:\s*student\.sessionVersion/],
    ["src/app/api/profile/sessions/revoke/route.ts", /sessionVersion:\s*user\.sessionVersion/],
    ["src/app/api/teacher/hq-schedule/route.ts", /sessionVersion:\s*teacher\.sessionVersion/],
    ["src/lib/google-oauth-principal.ts", /sessionVersion:\s*principal\.sessionVersion/],
  ];
  for (const [file, pattern] of cases) {
    assert.match(read(file), pattern, file + " must derive principal generation from the authenticated server session");
  }
  const context = read("src/lib/tenant-context.ts");
  assert.ok(context.includes('"sessionVersion" = ${principal.sessionVersion}'));
  assert.match(context, /FOR SHARE/);
});

test("public quick-check reads the exact student identity and grades in read-only transactions", () => {
  const route = read("src/app/api/quick-check/route.ts");
  const tenantContext = read("src/lib/tenant-context.ts");
  const core = read("src/lib/tenant-context-core.ts");

  assert.ok(route.includes("withPublicQuickCheckStudentContextTransaction"));
  assert.match(route, /prisma\.\$transaction\([\s\S]*?consumeEmailChallenge\(tx,\s*identity\.binding,\s*challengeId,\s*code\)/);
  assert.doesNotMatch(route, /withPublicEmailChallengeContextInTransaction/);
  assert.ok(route.includes("tx.enrollment.findMany"));
  for (const model of ["studentSchoolRemoval", "studentDirectory", "user", "enrollment"]) {
    assert.equal(route.includes(`prisma.${model}.`), false,
      "Quick-check must not use root Prisma for " + model + " reads.");
  }
  assert.ok(tenantContext.includes('SET TRANSACTION READ ONLY'));
  assert.ok(tenantContext.includes('publicQuickCheckSchoolId'));
  assert.ok(tenantContext.includes('publicQuickCheckStudentNumber'));
  assert.ok(tenantContext.includes('publicQuickCheckEmail'));
  for (const setting of [
    "app.current_public_quick_check_school_id",
    "app.current_public_quick_check_student_number",
    "app.current_public_quick_check_email"
  ]) assert.ok(core.includes(setting));
});

test("public account registration uses scoped read and write contexts for both tenant modes", () => {
  const route = read("src/app/api/auth/register/route.ts");
  const helper = read("src/lib/tenant-context.ts");
  const core = read("src/lib/tenant-context-core.ts");

  assert.ok(route.includes("withPublicAccountRegistrationReadContextTransaction"));
  assert.ok(route.includes("withPublicAccountRegistrationContextInTransaction"));
  assert.ok(route.includes("withPublicTenantInvitationContextInTransaction"));
  assert.ok(route.includes("withPublicEmailChallengeContextInTransaction"));
  assert.ok(route.includes("accountTx.school.create"));
  assert.ok(route.includes("accountTx.user.create"));
  assert.ok(route.includes("withPublicAccountRegistrationUserContextInTransaction"));
  assert.ok(route.includes("registrationUserTx.enrollment.updateMany"));
  assert.ok(helper.includes("publicAccountRegistrationUserId"));
  assert.ok(route.includes("sessionVersion: user.sessionVersion"));
  assert.ok(helper.includes("SET TRANSACTION READ ONLY"));
  for (const marker of [
    "app.current_public_account_registration_school_id",
    "app.current_public_account_registration_role",
    "app.current_public_account_registration_email",
    "app.current_public_account_registration_student_number",
    "app.current_public_account_registration_faculty_id",
    "app.current_public_account_registration_school_name",
    "app.current_public_account_registration_school_slug"
  ]) assert.ok(core.includes(marker));
});

test("student registration scopes its Enrollment link to the exact newly created User ID", () => {
  const route = read("src/app/api/auth/register/route.ts");
  const helper = read("src/lib/tenant-context.ts");
  const core = read("src/lib/tenant-context-core.ts");
  assert.ok(route.includes("withPublicAccountRegistrationUserContextInTransaction"));
  assert.ok(route.includes("registrationUserTx.enrollment.updateMany"));
  assert.ok(helper.includes("publicAccountRegistrationUserId"));
  assert.ok(core.includes("app.current_public_account_registration_user_id"));
});



test("account mutations acquire an exclusive User-row lock before changing identity or session generation", () => {
  const helper = read("src/lib/tenant-context.ts");
  assert.match(helper, /userLock: "SHARE" \| "UPDATE" = "SHARE"/);
  assert.match(helper, /if \(userLock === "UPDATE"\)[\s\S]*?FOR UPDATE/);
  assert.match(helper, /withSchoolPrincipalForUpdateContextTransaction/);

  for (const file of [
    "src/app/api/profile/password/route.ts",
    "src/app/api/profile/email-change/route.ts",
    "src/app/api/profile/sessions/revoke/route.ts"
  ]) {
    assert.match(read(file), /withSchoolPrincipalForUpdateContextTransaction/);
  }
});


test("profile password changes use the locked tenant principal and revoke all prior session generations", () => {
  const route = read("src/app/api/profile/password/route.ts");
  assert.ok(route.includes("withSchoolPrincipalContextTransaction(principal"));
  assert.ok(route.includes("withSchoolPrincipalForUpdateContextTransaction(principal"));
  assert.ok(route.includes("sessionVersion: user.sessionVersion"));
  assert.ok(route.includes("sessionVersion: { increment: 1 }"));
  assert.ok(route.includes("transaction.securityOtp.updateMany"));
  assert.ok(route.includes("transaction.passwordResetToken.deleteMany"));
  assert.ok(route.includes("transaction.auditEvent.create"));
  assert.ok(!route.includes("prisma."));
});

test("password-change OTP creation and failure cleanup are tenant scoped and exact-row bounded", () => {
  const route = read("src/app/api/profile/security-otp/route.ts");
  assert.ok(route.includes("withSchoolPrincipalContextTransaction(principal"));
  assert.ok(route.includes("withSchoolContextTransaction(user.schoolId"));
  assert.ok(route.includes("id: otp.id, userId: user.id, purpose, target, usedAt: null"));
  assert.ok(route.includes("emailIdentityChangedAt: account.emailIdentityChangedAt"));
  assert.ok(!route.includes("prisma."));
});
