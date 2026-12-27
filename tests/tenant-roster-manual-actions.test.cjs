const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");

const root = path.resolve(__dirname, "..");
const read = relative => fs.readFileSync(path.join(root, relative), "utf8");

test("imported class-only entries can be registered in the official Student Directory", () => {
  const component = read("src/components/TenantRoster.tsx");
  const route = read("src/app/api/tenant-management/schools/[schoolId]/[roster]/route.ts");
  assert.match(component, /entry\.status === "CLASS_ONLY" \? "Register" : "Edit"/);
  assert.match(component, /Register student in Student Directory/);
  assert.match(component, /student must still complete normal registration and email verification/);
  assert.match(route, /const manager = await requireSchoolAdmin\(schoolId\)/);
  assert.match(route, /if \(input\.kind === "CLASS_ONLY"\)/);
  assert.match(route, /created student directory record from class roster/);
  assert.match(route, /tx\.studentDirectory\.create/);
  assert.match(route, /subject: \{ schoolId \}/);
});

test("manual verification requires a manager password and explicit school-record attestation", () => {
  const component = read("src/components/TenantRoster.tsx");
  const route = read("src/app/api/tenant-management/schools/[schoolId]/[roster]/route.ts");
  assert.match(component, /Verify manually/);
  assert.match(component, /I confirm that I checked the student's identity/);
  assert.match(component, /currentPassword: verificationPassword/);
  assert.match(component, /confirmedSchoolRecord: true/);
  assert.match(route, /kind: z\.literal\("VERIFY_MANUALLY"\)/);
  assert.match(route, /confirmedSchoolRecord: z\.literal\(true\)/);
  assert.match(route, /bcrypt\.compare\(input\.currentPassword, credentials\.passwordHash\)/);
  assert.match(route, /role: "STUDENT", updatedAt: new Date\(input\.updatedAt\)/);
  assert.match(route, /emailVerifiedAt: now, emailIdentityChangedAt: now/);
  assert.match(route, /manually verified student email after school-record confirmation/);
  assert.match(route, /SAGA_MANUAL_STUDENT_VERIFICATION_NOTICE_FAILED/);
  assert.match(route, /roster !== "students"/);
  assert.match(route, /passwordResetToken\.deleteMany/);
  assert.match(route, /emailChangeToken\.deleteMany/);
});

test("manual verification is separate from registration and cannot create a new account", () => {
  const component = read("src/components/TenantRoster.tsx");
  const route = read("src/app/api/tenant-management/schools/[schoolId]/[roster]/route.ts");
  assert.match(component, /does not create an account for a class-only or directory-only record/);
  assert.match(route, /if \(input\.kind === "VERIFY_MANUALLY"\) \{[\s\S]*?tx\.user\.findUnique/);
  assert.match(route, /if \(input\.kind === "CLASS_ONLY"\)[\s\S]*?tx\.studentDirectory\.create/);
});

test("tenant managers can create a student portal account and send a secure activation link", () => {
  const action = read("src/components/CreatePortalAccountAction.tsx");
  const roster = read("src/components/TenantRoster.tsx");
  const rosterRoute = read("src/app/api/tenant-management/schools/[schoolId]/[roster]/route.ts");
  const provisionRoute = read("src/app/api/tenant-management/schools/[schoolId]/portal-account/route.ts");
  const resetRoute = read("src/app/api/auth/reset-password/route.ts");
  const resetPage = read("src/app/reset-password/page.tsx");

  assert.match(roster, /CreatePortalAccountAction/);
  assert.match(roster, /mode="create"/);
  assert.match(roster, /mode="resend"/);
  assert.match(rosterRoute, /pendingActivation/);
  assert.match(rosterRoute, /PENDING_STUDENT_ACTIVATION/);
  assert.match(action, /Create Portal Account/);
  assert.match(action, /currentPassword: password/);
  assert.match(action, /confirmedSchoolRecord: true/);
  assert.match(provisionRoute, /requireSchoolAdmin/);
  assert.match(provisionRoute, /bcrypt\.compare/);
  assert.match(provisionRoute, /emailDeliveryConfigured/);
  assert.match(provisionRoute, /temporaryPasswordHash/);
  assert.match(provisionRoute, /emailIdentityChangedAt: now/);
  assert.match(provisionRoute, /tx\.\$executeRaw/);
  assert.match(provisionRoute, /upper\(btrim\(e\."studentNumber"\)\)/);
  assert.match(provisionRoute, /tx\.passwordResetToken\.create/);
  assert.match(provisionRoute, /created student portal account and issued activation link/);
  assert.match(provisionRoute, /24 \* 60 \* 60 \* 1000/);
  assert.match(resetRoute, /acknowledgedPrivacyNotice/);
  assert.match(resetRoute, /acknowledgedTerms/);
  assert.match(resetRoute, /privacyNoticeAcceptedAt: now/);
  assert.match(resetRoute, /emailVerifiedAt: now/);
  assert.match(resetPage, /Terms of Service/);
  assert.match(resetPage, /Privacy Notice/);
  assert.match(resetPage, /Activate student account/);
});


test("school-level student removal is reversible, audited, and preserves academic history", () => {
  const schema = read("prisma/schema.prisma");
  const auth = read("src/lib/auth.ts");
  const login = read("src/app/api/auth/login/route.ts");
  const google = read("src/lib/google-auth.ts");
  const roster = read("src/app/api/tenant-management/schools/[schoolId]/[roster]/route.ts");
  const action = read("src/components/StudentSchoolRemovalAction.tsx");
  const removal = read("src/app/api/tenant-management/schools/[schoolId]/student-removals/route.ts");
  const teacherRoute = read("src/app/api/teacher/subjects/[subjectId]/route.ts");
  assert.match(schema, /model StudentSchoolRemoval/);
  assert.match(schema, /disabledAt\s+DateTime\?/);
  const sessionStart = auth.indexOf("export async function getSession()");
  const sessionEnd = auth.indexOf("export async function requireRole", sessionStart);
  const session = auth.slice(sessionStart, sessionEnd);
  assert.match(session, /withSchoolContextTransaction/);
  assert.match(session, /tx\.user\.findFirst/);
  assert.match(session, /disabledAt: null/);
  assert.match(login, /user\.disabledAt/);
  assert.match(google, /account-disabled/);
  assert.match(roster, /'ARCHIVED' AS "status"/);
  assert.match(roster, /restoredRequiresOtp/);
  assert.match(action, /Remove from School/);
  assert.match(action, /Restore student/);
  assert.match(action, /Existing class records, scores, submissions, and grade history will remain intact/);
  assert.match(removal, /export async function POST/);
  assert.match(removal, /export async function PATCH/);
  assert.match(removal, /studentSchoolRemoval\.upsert/);
  assert.match(removal, /restoredAt:null/);
  assert.match(removal, /emailVerifiedAt:null/);
  assert.match(removal, /passwordResetToken\.deleteMany/);
  assert.match(removal, /manually removed student from active school roster/);
  assert.match(roster, /RESTORE_REQUIRES_EMAIL_OTP/);
  assert.match(teacherRoute, /subject\.gradeStatus !== "DRAFT"/);
  assert.doesNotMatch(removal, /enrollment\.delete\(/);

  // Public registration and roster archival serialize on the same directory row.
  const registration = read("src/app/api/auth/register/route.ts");
  const registrationTxStart = registration.indexOf("const user = await prisma.$transaction");
  const registrationTxEnd = registration.indexOf("if (!user)", registrationTxStart);
  const registrationTx = registration.slice(registrationTxStart, registrationTxEnd);
  const registrationDirectoryLock = registrationTx.indexOf('FROM "StudentDirectory"');
  const registrationRemovalCheck = registrationTx.indexOf("tx.studentSchoolRemoval.findFirst");
  assert.ok(registrationDirectoryLock >= 0 && registrationRemovalCheck > registrationDirectoryLock);
  assert.match(registrationTx, /studentNumber: normalizedStudentNumber!, restoredAt: null/);
  assert.match(registration, /error\.message === "STUDENT_REMOVED"[\s\S]*?status: 409/);

  const removalDirectoryLock = removal.indexOf('FROM "StudentDirectory"');
  const removalStateCheck = removal.indexOf("studentSchoolRemoval.findUnique");
  const removalUserLock = removal.indexOf('FROM "User"');
  assert.ok(removalDirectoryLock >= 0 && removalStateCheck > removalDirectoryLock && removalUserLock > removalStateCheck,
    "Roster removal must lock StudentDirectory, recheck archive state, then read/lock the User row.");
});


test("a manually verified student can sign in despite a stale pre-verification OTP challenge", () => {
  const login = read("src/app/api/auth/login/route.ts");
  assert.match(login, /const requiresFreshEmailVerification = !user\.emailVerifiedAt \|\| manager \|\| failedLoginThrottle\.attempts >= 10;/);
  assert.match(login, /if \(requiresFreshEmailVerification && Boolean\(challengeId\) !== Boolean\(code\)\)/);
  assert.match(login, /if \(requiresFreshEmailVerification\) \{/);
  assert.doesNotMatch(login, /!user\.emailVerifiedAt \|\| manager \|\| challengeId/);
  assert.match(login, /await createSession\(user, manager\)/);
});



test("student portal provisioning revalidates and locks the administrator before account writes", () => {
  const route = read("src/app/api/tenant-management/schools/[schoolId]/portal-account/route.ts");

  assert.match(route, /readJsonBodyLimited\(request, 2_048\)/);
  assert.match(route, /RequestBodyTooLargeError/);
  assert.match(route, /InvalidRequestBodyError/);
  assert.doesNotMatch(route, /request\.json\(\)/);
  assert.match(route, /withSchoolPrincipalContextTransaction/);
  assert.match(route, /SchoolPrincipalContextError/);
  assert.match(route, /SCHOOL_ADMIN_ACCESS_REVOKED/);

  const provisionStart = route.indexOf("const provision = async (tx:");
  const provisionEnd = route.indexOf("const result = manager.isTenantManager", provisionStart);
  assert.ok(provisionStart >= 0 && provisionEnd > provisionStart);
  const provision = route.slice(provisionStart, provisionEnd);

  const localAdminLookup = provision.indexOf("isSchoolAdmin: true");
  const passwordCheck = provision.indexOf("bcrypt.compare(parsed.data.currentPassword");
  const schoolLookup = provision.indexOf("const school = await tx.school.findFirst");
  const accountWrite = provision.indexOf("tx.user.create");
  const activationTokenWrite = provision.indexOf("tx.passwordResetToken.create");
  const enrollmentLink = provision.indexOf("UPDATE \"Enrollment\" e");
  const auditWrite = provision.indexOf("tx.auditEvent.create");

  assert.ok(localAdminLookup >= 0, "ordinary school-admin role must be rechecked inside the provisioning transaction");
  assert.ok(passwordCheck > localAdminLookup, "password confirmation must follow actor authorization in the transaction");
  assert.ok(schoolLookup > passwordCheck, "school/student work must not start before password confirmation");
  assert.ok(accountWrite > schoolLookup, "account creation must follow school and directory validation");
  assert.ok(activationTokenWrite > accountWrite, "activation token creation must follow account creation");
  assert.ok(enrollmentLink > activationTokenWrite, "enrollment linking must share the provisioning transaction");
  assert.ok(auditWrite > enrollmentLink, "the provisioning audit event must share the transaction");

  assert.match(provision, /tenantManagerIdentityValid/);
  assert.match(provision, /TENANT_MANAGER_ACCESS_REVOKED/);
  assert.match(provision, /FROM "User"[\s\S]*?FOR SHARE/);
  assert.match(route, /manager\.isTenantManager\s*\?\s*await prisma\.\$transaction\(provision\)/);
  assert.match(route, /:\s*await withSchoolPrincipalContextTransaction/);
  assert.doesNotMatch(route, /const credentials = await prisma\.user\.findUnique/);
});
