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
  assert.match(route, /withConfirmedRosterAdminTransaction/);
  assert.match(route, /bcrypt\.compare\(currentPassword, actor\.passwordHash\)/);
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
  assert.match(provisionRoute, /PORTAL_ACCOUNT_REQUEST_BODY_LIMIT = 2_048/);
  assert.match(provisionRoute, /readJsonBodyLimited\(request, PORTAL_ACCOUNT_REQUEST_BODY_LIMIT\)/);
  assert.match(provisionRoute, /RequestBodyTooLargeError/);
  assert.match(provisionRoute, /InvalidRequestBodyError/);
  assert.match(provisionRoute, /status: 413/);
  assert.doesNotMatch(provisionRoute, /request\.json\(\)/);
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


test("tenant-manager administrator mutations bound request bodies before parsing", () => {
  const route = read("src/app/api/tenant-management/schools/[schoolId]/administrators/route.ts");
  assert.match(route, /ADMINISTRATOR_REQUEST_BODY_LIMIT = 2_048/);
  assert.match(route, /readJsonBodyLimited\(request, ADMINISTRATOR_REQUEST_BODY_LIMIT\)/);
  assert.match(route, /RequestBodyTooLargeError/);
  assert.match(route, /InvalidRequestBodyError/);
  assert.match(route, /status: 413/);
  assert.doesNotMatch(route, /request\.json\(\)/);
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
  assert.ok(removal.includes("restoredAt: null"));
  assert.ok(removal.includes("emailVerifiedAt: null"));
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
  const removalStudentUserLock = removal.indexOf(`AND "role" = 'STUDENT'`);
  assert.ok(
    removalDirectoryLock >= 0 &&
    removalStateCheck > removalDirectoryLock &&
    removalStudentUserLock > removalStateCheck,
    "Roster removal must lock StudentDirectory, recheck archive state, then read/lock the student User row."
  );
});

test("student removal and restoration revalidate administrators and bound request bodies", () => {
  const removal = read("src/app/api/tenant-management/schools/[schoolId]/student-removals/route.ts");

  assert.match(removal, /STUDENT_REMOVAL_REQUEST_BODY_LIMIT = 8 \* 1024/);
  assert.match(removal, /readJsonBodyLimited\(request, STUDENT_REMOVAL_REQUEST_BODY_LIMIT\)/);
  assert.match(removal, /RequestBodyTooLargeError/);
  assert.match(removal, /status: 413/);
  assert.match(removal, /InvalidRequestBodyError/);
  assert.doesNotMatch(removal, /request\.json\(\)/);

  assert.match(removal, /withConfirmedAdminTransaction/);
  assert.equal((removal.match(/withConfirmedAdminTransaction\(/g) || []).length, 2);
  assert.match(removal, /withSchoolPrincipalContextTransaction/);
  assert.match(removal, /isSchoolAdmin: true/);
  assert.match(removal, /bcrypt\.compare\(currentPassword, passwordHash\)/);
  assert.match(removal, /configuredTenantManagerEmail\(\)/);
  assert.match(removal, /FOR SHARE/);
  assert.match(removal, /SCHOOL_ADMIN_ACCESS_REVOKED/);
  assert.match(removal, /TENANT_MANAGER_ACCESS_REVOKED/);
  assert.match(removal, /SchoolPrincipalContextError/);
  assert.doesNotMatch(removal, /prisma\.user\.findUnique/);

  const archiveTransaction = removal.indexOf("const result = await withConfirmedAdminTransaction(");
  const throttleClear = removal.indexOf("await clearAuthThrottle(throttle.key)", archiveTransaction);
  const driveCleanup = removal.indexOf("const cleanup = await reconcileGoogleDrivePermissionEntitlements", archiveTransaction);
  assert.ok(archiveTransaction >= 0 && throttleClear > archiveTransaction && driveCleanup > throttleClear,
    "Drive entitlement reconciliation must remain post-commit, after successful administrator/password verification.");
});


test("a manually verified student can sign in despite a stale pre-verification OTP challenge", () => {
  const login = read("src/app/api/auth/login/route.ts");
  assert.match(login, /const requiresFreshEmailVerification = !user\.emailVerifiedAt \|\| manager \|\| failedLoginThrottle\.attempts >= 10;/);
  assert.match(login, /if \(requiresFreshEmailVerification && Boolean\(challengeId\) !== Boolean\(code\)\)/);
  assert.match(login, /if \(requiresFreshEmailVerification\) \{/);
  assert.doesNotMatch(login, /!user\.emailVerifiedAt \|\| manager \|\| challengeId/);
  assert.match(login, /await createSession\(user, manager\)/);
});


test("tenant roster PATCH bounds requests and revalidates the administrator in the mutation transaction", () => {
  const route = read("src/app/api/tenant-management/schools/[schoolId]/[roster]/route.ts");

  assert.match(route, /ROSTER_MUTATION_BODY_LIMIT = 2_048/);
  assert.match(route, /readJsonBodyLimited\(request, ROSTER_MUTATION_BODY_LIMIT\)/);
  assert.match(route, /RequestBodyTooLargeError/);
  assert.match(route, /InvalidRequestBodyError/);
  assert.match(route, /status: 413/);
  assert.doesNotMatch(route, /request\.json\(\)/);

  assert.match(route, /withConfirmedRosterAdminTransaction/);
  assert.match(route, /withSchoolPrincipalContextTransaction/);
  assert.match(route, /isSchoolAdmin: true/);
  assert.match(route, /SCHOOL_ADMIN_ACCESS_REVOKED/);
  assert.match(route, /TENANT_MANAGER_ACCESS_REVOKED/);
  assert.match(route, /configuredTenantManagerEmail\(\)/);
  assert.match(route, /FOR SHARE/);
  assert.match(route, /bcrypt\.compare\(currentPassword, actor\.passwordHash\)/);
  assert.doesNotMatch(route, /const credentials = await prisma\.user\.findUnique/);

  const transactionStart = route.indexOf("const result = await withConfirmedRosterAdminTransaction(");
  const studentAdvisoryLock = route.indexOf("pg_advisory_xact_lock", transactionStart);
  const classOnlyBranch = route.indexOf('if (input.kind === "CLASS_ONLY")', transactionStart);
  const directoryBranch = route.indexOf('if (input.kind === "DIRECTORY")', transactionStart);
  const throttleClear = route.indexOf("await clearAuthThrottle(throttle.key)", transactionStart);
  const staleResult = route.indexOf("if (!result)", transactionStart);
  assert.ok(
    transactionStart >= 0 &&
    studentAdvisoryLock > transactionStart &&
    classOnlyBranch > studentAdvisoryLock &&
    directoryBranch > studentAdvisoryLock &&
    throttleClear > transactionStart &&
    staleResult > throttleClear,
    "Student mutations and authentication-throttle clearing must occur after transactional authorization and commit."
  );
  const classOnlyDirectoryLock = route.indexOf('FROM "StudentDirectory"', classOnlyBranch);
  const classOnlyRemovalLock = route.indexOf('FROM "StudentSchoolRemoval"', classOnlyDirectoryLock);
  const classOnlyUserLock = route.indexOf('FROM "User"', classOnlyRemovalLock);
  const classOnlyCreate = route.indexOf("tx.studentDirectory.create", classOnlyUserLock);
  assert.ok(classOnlyDirectoryLock > classOnlyBranch && classOnlyRemovalLock > classOnlyDirectoryLock &&
    classOnlyUserLock > classOnlyRemovalLock && classOnlyCreate > classOnlyUserLock,
    "Class-only registration must lock StudentDirectory, StudentSchoolRemoval, then User before creating the directory record.");

  const directoryTargetLock = route.indexOf('FROM "StudentDirectory"', directoryBranch);
  const directoryRemovalLock = route.indexOf('FROM "StudentSchoolRemoval"', directoryTargetLock);
  const directoryUserLock = route.indexOf('FROM "User"', directoryRemovalLock);
  const directoryUpdate = route.indexOf("tx.studentDirectory.update", directoryUserLock);
  assert.ok(directoryTargetLock > directoryBranch && directoryRemovalLock > directoryTargetLock &&
    directoryUserLock > directoryRemovalLock && directoryUpdate > directoryUserLock,
    "Directory edits must keep the same directory/removal/User lock order.");

  const manualBranch = route.indexOf('if (input.kind === "VERIFY_MANUALLY")', transactionStart);
  const manualDirectoryLock = route.indexOf('FROM "StudentDirectory"', manualBranch);
  const manualRemovalLock = route.indexOf('FROM "StudentSchoolRemoval"', manualDirectoryLock);
  const manualUserUpdate = route.indexOf("tx.user.updateMany", manualRemovalLock);
  assert.ok(manualDirectoryLock > manualBranch && manualRemovalLock > manualDirectoryLock && manualUserUpdate > manualRemovalLock,
    "Manual verification must lock directory/removal rows before changing the student User.");

  const accountBranch = route.indexOf("const account = await tx.user.findUnique", directoryBranch);
  const accountDirectoryLock = route.indexOf('FROM "StudentDirectory"', accountBranch);
  const accountRemovalLock = route.indexOf('FROM "StudentSchoolRemoval"', accountDirectoryLock);
  const accountUserUpdate = route.indexOf("tx.user.updateMany", accountRemovalLock);
  assert.ok(accountBranch > directoryBranch && accountDirectoryLock > accountBranch &&
    accountRemovalLock > accountDirectoryLock && accountUserUpdate > accountRemovalLock,
    "Student account edits must lock directory/removal rows before changing the User.");

  assert.ok(route.includes("\"student-directory-import:\" + schoolId"));
  assert.match(route, /STUDENT_ARCHIVED/);
  assert.match(route, /tx\.auditEvent\.create/);
});

test("tenant roster GET reads all roster data in a revalidated school transaction", () => {
  const route = read("src/app/api/tenant-management/schools/[schoolId]/[roster]/route.ts");
  const start = route.indexOf("export async function GET");
  const end = route.indexOf("const changeDetails", start);
  assert.ok(start >= 0 && end > start, "GET handler should end before the roster mutation schema.");
  const getRoute = route.slice(start, end);

  assert.ok(getRoute.includes("requireSchoolAdmin(schoolId)"));
  assert.ok(getRoute.includes("withRosterReadAdminTransaction"));
  assert.ok(!getRoute.includes("prisma."));
  assert.ok(!getRoute.includes("tenantManagerIdentity"));

  assert.ok(route.includes("withSchoolPrincipalContextTransaction"));
  assert.ok(route.includes("isSchoolAdmin: true"));
  assert.ok(route.includes("TENANT_MANAGER_ACCESS_REVOKED"));
  assert.ok(route.includes("configuredTenantManagerEmail()"));
  assert.ok(route.includes("FOR SHARE"));
  assert.ok(route.includes("function rosterReadAuthorizationFailure"));
  assert.ok(route.includes("function isProtectedRosterTenantManager"));

  assert.ok(getRoute.includes("transaction.user.findMany"));
  assert.ok(getRoute.includes("transaction.$queryRaw"));
  assert.ok(getRoute.includes("isProtectedRosterTenantManager(transaction, account)"));
  assert.ok(getRoute.includes("filterOptions"));
  assert.ok(getRoute.includes("students: sortedRows.slice"));
  assert.ok(getRoute.includes("teachers, hasMore: accounts.length > pageSize"));
  assert.ok(getRoute.includes("sortRosterBySurname"));
});

test("school administrator changes are body-bounded and serialized against a locked teacher row", () => {
  const route = read("src/app/api/tenant-management/schools/[schoolId]/administrators/route.ts");

  assert.match(route, /readJsonBodyLimited\(request, ADMINISTRATOR_REQUEST_BODY_LIMIT\)/);
  assert.match(route, /RequestBodyTooLargeError/);
  assert.match(route, /status: 413/);
  assert.match(route, /InvalidRequestBodyError/);
  assert.doesNotMatch(route, /request\.json\(\)/);
  assert.doesNotMatch(route, /prisma\.user\./);

  const transactionStart = route.indexOf("const changed = await prisma.$transaction");
  const transactionEnd = route.indexOf("\n  });", transactionStart);
  assert.ok(transactionStart >= 0 && transactionEnd > transactionStart);
  const transaction = route.slice(transactionStart, transactionEnd);

  const schoolLock = transaction.indexOf("pg_advisory_xact_lock");
  const teacherLock = transaction.indexOf("FOR UPDATE");
  const adminCount = transaction.indexOf("tx.user.count");
  const privilegeWrite = transaction.indexOf("tx.user.updateMany");
  const auditWrite = transaction.indexOf("tx.auditEvent.create");

  assert.ok(schoolLock >= 0, "school-level admin mutations must serialize before counting");
  assert.ok(teacherLock > schoolLock, "the exact teacher row must be locked after the school mutex");
  assert.match(transaction, /"id" = \$\{parsed\.data\.userId\}[\s\S]*?"schoolId" = \$\{schoolId\}[\s\S]*?"role" = 'TEACHER'[\s\S]*?FOR UPDATE/);
  assert.match(transaction, /configuredTenantManagerEmail\(\)/);
  assert.match(transaction, /tenantManagerEmail: configuredEmail/);
  assert.ok(adminCount > teacherLock, "last-admin count must run after the target row is locked");
  assert.ok(privilegeWrite > adminCount, "the privilege update must follow the count guard");
  assert.ok(auditWrite > privilegeWrite, "the audit event must be written in the same transaction after the update");
  assert.match(transaction, /email: teacher\.email,[\s\S]*?tenantManagerEmail: teacher\.tenantManagerEmail/);

});

test("student portal provisioning revalidates and locks the administrator before account writes", () => {
  const route = read("src/app/api/tenant-management/schools/[schoolId]/portal-account/route.ts");

  assert.match(route, /readJsonBodyLimited\(request, PORTAL_ACCOUNT_REQUEST_BODY_LIMIT\)/);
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

  assert.match(provision, /managerIdentityValid/);
  assert.match(provision, /TENANT_MANAGER_ACCESS_REVOKED/);
  assert.match(provision, /FROM "User"[\s\S]*?FOR SHARE/);
  assert.match(route, /manager\.isTenantManager\s*\?\s*await prisma\.\$transaction\(provision\)/);
  assert.match(route, /:\s*await withSchoolPrincipalContextTransaction/);
  assert.doesNotMatch(route, /const credentials = await prisma\.user\.findUnique/);
});

test("a confirmed password releases the attempt throttle even when provisioning then fails", () => {
  const route = read("src/app/api/tenant-management/schools/[schoolId]/portal-account/route.ts");
  assert.ok(route.indexOf("passwordConfirmed = true") > route.indexOf('throw new Error("INVALID_CURRENT_PASSWORD")'));
  assert.match(route, /\} catch \(error\) \{\s*await releaseThrottle\(\);/);
});
