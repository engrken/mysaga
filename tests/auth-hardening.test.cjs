const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const root = path.resolve(__dirname, "..");
const read = relative => fs.readFileSync(path.join(root, relative), "utf8");

test("repeated failed sign-ins trigger email OTP step-up for verified accounts", () => {
  const route = read("src/app/api/auth/login/route.ts");
  const limiter = read("src/lib/rate-limit.ts");
  assert.match(route, /login-fail:/);
  assert.match(route, /checkAuthThrottle\([\s\S]*?10,[\s\S]*?"identity"/);
  assert.match(route, /getAuthThrottleState/);
  assert.match(route, /failedLoginThrottle\.attempts >= 10/);
  assert.match(route, /requiresFreshEmailVerification/);
  assert.match(route, /clearAuthThrottle\(failedLoginThrottle\.key\)/);
  assert.match(limiter, /scope === "identity" \? "all-networks"/);
});

test("risk-based OTP does not replace the existing manager or unverified-user OTP checks", () => {
  const route = read("src/app/api/auth/login/route.ts");
  assert.match(route, /!user\.emailVerifiedAt \|\| manager \|\| failedLoginThrottle\.attempts >= 10/);
  assert.match(route, /issueEmailChallenge\(binding, user\.email\)/);
  assert.match(route, /consumeEmailChallenge\(tx, binding, challengeId, code\)/);
  assert.match(route, /sign-in-email:\$\{user\.id\}/);
});

test("failed password attempts are tracked only after resolving a same-school account", () => {
  const route = read("src/app/api/auth/login/route.ts");
  assert.ok(route.indexOf("const user = identity.type") < route.indexOf("login-fail:"));
  assert.match(route, /login-fail:\$\{user\.schoolId\}:\$\{user\.id\}/);
  assert.match(route, /identity\.type !== "STUDENT_ID" \|\| user\.role === "STUDENT"/);
});

test("profile password and email changes reject oversized or malformed JSON before parsing", () => {
  const password = read("src/app/api/profile/password/route.ts");
  const email = read("src/app/api/profile/email-change/route.ts");
  for (const route of [password, email]) {
    assert.match(route, /readJsonBodyLimited\(request, PROFILE_(?:PASSWORD|EMAIL)_CHANGE_BODY_LIMIT\)/);
    assert.match(route, /RequestBodyTooLargeError/);
    assert.match(route, /InvalidRequestBodyError/);
    assert.doesNotMatch(route, /request\.json\(/);
    assert.match(route, /status: 413/);
  }
});


test("profile security OTP issuance is protected by a streamed JSON body cap", () => {
  const route = read("src/app/api/profile/security-otp/route.ts");
  assert.match(route, /readJsonBodyLimited\(request, PROFILE_SECURITY_OTP_BODY_LIMIT\)/);
  assert.match(route, /RequestBodyTooLargeError/);
  assert.match(route, /InvalidRequestBodyError/);
  assert.doesNotMatch(route, /request\.json\(/);
  assert.match(route, /status: 413/);
});


test("failed profile OTP delivery only cleans up the OTP created by that request", () => {
  const route = read("src/app/api/profile/security-otp/route.ts");
  assert.match(route, /const otp = await prisma\.\$transaction/);
  assert.match(route, /return tx\.securityOtp\.create/);
  assert.match(route, /where: \{ id: otp\.id, userId: user\.id, purpose, target, usedAt: null \}/);
});


test("Google class invitation initiation revalidates and reads candidate records in one scoped transaction", () => {
  const route = read("src/app/api/auth/google/class-invitation/route.ts");
  const context = read("src/lib/tenant-context.ts");
  assert.match(route, /findPublicClassInvitation\(inviteHash\)/);
  assert.match(route, /readPublicGoogleClassInvitationInitiationSnapshot\([\s\S]*?inviteHash,[\s\S]*?invitation\.schoolId,[\s\S]*?studentNumber/);
  assert.doesNotMatch(route, /prisma\.(?:subject|studentSchoolRemoval|studentDirectory|user)\./);
  assert.match(context, /export async function readPublicGoogleClassInvitationInitiationSnapshot/);
  assert.match(context, /SET TRANSACTION READ ONLY/);
  assert.match(context, /TENANT_CONTEXT_SETTING_NAMES\.publicClassInvitationHash/);
  assert.match(context, /TENANT_CONTEXT_SETTING_NAMES\.publicClassInvitationSchoolId/);
  assert.match(context, /TENANT_CONTEXT_SETTING_NAMES\.publicClassInvitationStudentNumber/);
  assert.match(context, /schoolId: normalizedSchoolId,[\s\S]*?joinCodeHash: normalizedHash/);
  assert.match(context, /scopedTx\.studentSchoolRemoval\.findFirst/);
  assert.match(context, /scopedTx\.studentDirectory\.findUnique/);
  assert.match(context, /scopedTx\.user\.findFirst/);
  assert.doesNotMatch(context, /prisma\.(?:studentSchoolRemoval|studentDirectory|user)\.(?:findFirst|findUnique)/);
});

test("Google class invitation initiation rejects oversized streamed JSON before parsing", () => {
  const route = read("src/app/api/auth/google/class-invitation/route.ts");
  assert.match(route, /readJsonBodyLimited\(request, GOOGLE_CLASS_INVITATION_BODY_LIMIT\)/);
  assert.match(route, /RequestBodyTooLargeError/);
  assert.match(route, /InvalidRequestBodyError/);
  assert.doesNotMatch(route, /request\.json\(/);
  assert.match(route, /tooLarge \? 413 : 400/);
});

test("Google class invitation snapshot scopes Subject and roster reads by invitation, school and student number", () => {
  const integration = read("tests/tenant-context-postgres.integration.test.mjs");
  const context = read("src/lib/tenant-context.ts");
  assert.match(context, /readPublicGoogleClassInvitationInitiationSnapshot/);
  assert.match(context, /TENANT_CONTEXT_SETTING_NAMES\.publicClassInvitationStudentNumber/);
  assert.match(integration, /class_invitation_removal_snapshot_probe/);
  assert.match(integration, /class_invitation_directory_snapshot_probe/);
  assert.match(integration, /class_invitation_account_snapshot_probe/);
  assert.match(integration, /wrongSchoolClassSnapshot/);
  assert.match(integration, /wrongInvitationHashSnapshot/);
  assert.match(integration, /disabledAccountSnapshot/);
  assert.match(integration, /wrongStudentNumberSnapshot/);
  assert.match(integration, /missingStudentNumberContext/);
  assert.match(integration, /class_invitation_student_number/);
});


test("public Quick Check reads roster data in an exact school and student transaction", () => {
  const route = read("src/app/api/quick-check/route.ts");
  const context = read("src/lib/tenant-context.ts");
  assert.match(route, /readJsonBodyLimited\(request, QUICK_CHECK_BODY_LIMIT\)/);
  assert.match(route, /RequestBodyTooLargeError/);
  assert.match(route, /InvalidRequestBodyError/);
  assert.doesNotMatch(route, /request\.json\(/);
  assert.ok(route.includes("readPublicQuickCheckIdentitySnapshot(schoolId, studentNumber)"));
  assert.doesNotMatch(route, /prisma\.(?:studentSchoolRemoval|studentDirectory|user|enrollment)\./);

  assert.match(context, /export async function readPublicQuickCheckIdentitySnapshot/);
  assert.match(context, /SET TRANSACTION READ ONLY/);
  assert.match(context, /TENANT_CONTEXT_SETTING_NAMES\.publicQuickCheckSchoolId/);
  assert.match(context, /TENANT_CONTEXT_SETTING_NAMES\.publicQuickCheckStudentNumber/);
  assert.match(context, /scopedTx\.studentSchoolRemoval\.findFirst/);
  assert.match(context, /scopedTx\.studentDirectory\.findUnique/);
  assert.match(context, /scopedTx\.user\.findFirst/);
});

test("public Quick Check revalidates identity, consumes the exact challenge and reads grades in one transaction", () => {
  const route = read("src/app/api/quick-check/route.ts");
  const context = read("src/lib/tenant-context.ts");
  const scope = route.indexOf("withPublicQuickCheckContextInTransaction(");
  const identityRecheck = route.indexOf("const currentRemoval = await scopedTx.studentSchoolRemoval.findFirst(");
  const consume = route.indexOf("consumeEmailChallenge(scopedTx, currentBinding, challengeId!, code!)");
  const challengeRecheck = route.indexOf("const consumed = await scopedTx.emailVerificationChallenge.findFirst(");
  const enrollmentRead = route.indexOf("scopedTx.enrollment.findMany(");
  assert.ok(scope >= 0 && identityRecheck > scope && consume > identityRecheck &&
    challengeRecheck > consume && enrollmentRead > challengeRecheck,
    "Fresh identity and exact OTP consumption must precede the grade query in the same transaction.");
  assert.match(route, /emailChallengeBindingHash\(currentBinding\) !== bindingHash/);
  assert.match(route, /usedAt: \{ not: null \}/);
  assert.match(route, /currentAccount\?\.emailIdentityChangedAt/);
  assert.match(route, /Prisma\.TransactionIsolationLevel\.Serializable/);
  assert.match(context, /export function withPublicQuickCheckContextInTransaction/);
  assert.match(context, /TENANT_CONTEXT_SETTING_NAMES\.publicQuickCheckSchoolId/);
  assert.match(context, /TENANT_CONTEXT_SETTING_NAMES\.publicQuickCheckStudentNumber/);
  assert.match(context, /TENANT_CONTEXT_SETTING_NAMES\.publicEmailChallengeId/);
  assert.match(context, /TENANT_CONTEXT_SETTING_NAMES\.publicEmailChallengeBindingHash/);
  assert.doesNotMatch(route, /prisma\.enrollment\./);
});
