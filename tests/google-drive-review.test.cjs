const test = require("node:test");
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { resolve } = require("node:path");

const read = path => readFileSync(resolve(__dirname, path), "utf8");

test("Google login uses short-lived signed state, nonce, and PKCE", () => {
  const auth = read("../src/lib/google-auth.ts");
  assert.match(auth, /purpose: "google-login"/);
  assert.match(auth, /setExpirationTime\("10m"\)/);
  assert.match(auth, /code_challenge_method: "S256"/);
  assert.match(auth, /nonce,/);
  assert.match(auth, /httpOnly: true/);
  assert.match(auth, /sameSite: "lax"/);
  assert.match(auth, /nonceCookie !== statePayload\.nonce/);
  assert.match(auth, /code_verifier: verifierCookie/);
});

test("Google identity is signature-, audience-, issuer-, nonce-, and verified-email-checked", () => {
  const auth = read("../src/lib/google-auth.ts");
  for (const token of ["createRemoteJWKSet", "jwtVerify", "algorithms: [\"RS256\"]", "audience: clientId", "identity.nonce !== nonceCookie", "identity.email_verified !== true"]) {
    assert.ok(auth.includes(token), `Expected verification guard: ${token}`);
  }
});

test("Google login is school-scoped and only accepts existing active teacher/student accounts", () => {
  const auth = read("../src/lib/google-auth.ts");
  assert.match(auth, /schoolId: statePayload\.schoolId/);
  assert.match(auth, /email: \{ equals: email, mode: "insensitive" \}/);
  assert.match(auth, /\["TEACHER", "STUDENT"\]/);
  assert.match(auth, /subscriptionStatus !== "ACTIVE"/);
  assert.match(auth, /if \(!user\.emailVerifiedAt\)/);
  assert.match(auth, /email-not-verified/);
  assert.match(auth, /createSession\(/);
});

test("Google login is a login-only flow and does not request Drive or Chat scopes", () => {
  const auth = read("../src/lib/google-auth.ts");
  assert.match(auth, /scope: "openid email profile"/);
  assert.doesNotMatch(auth, /googleChatConnection|GOOGLE_SERVICE_SCOPES|drive\.file|chat\.messages/);
});

test("login page exposes Google sign-in only after selecting a school", () => {
  const page = read("../src/app/login/page.tsx");
  assert.match(page, /Continue with Google/);
  assert.match(page, /disabled=\{!schoolId \|\| busy\}/);
  assert.match(page, /new URL\("\/api\/auth\/google", window\.location\.origin\)/);
  assert.match(page, /target\.searchParams\.set\("schoolId", schoolId\)/);
});

test("class invitation Google OAuth binds invite hash and Student ID to signed PKCE state", () => {
  const auth = read("../src/lib/google-auth.ts");
  const route = read("../src/app/api/auth/google/class-invitation/route.ts");
  const callback = read("../src/app/api/auth/google/callback/route.ts");
  assert.ok(auth.includes("classInvitation: {"));
  assert.ok(auth.includes("inviteHash: classInvitation.inviteHash"));
  assert.ok(auth.includes("studentNumber: classInvitation.studentNumber.trim().toUpperCase()"));
  assert.ok(auth.includes("privacyAcknowledged: classInvitation.privacyAcknowledged"));
  assert.ok(auth.includes("termsAcknowledged: classInvitation.termsAcknowledged"));
  assert.ok(auth.includes("statePayload.classInvitation"));
  assert.ok(auth.includes("completeGoogleClassInvitationOAuth"));
  assert.ok(route.includes("privacyAcknowledged: z.literal(true)"));
  assert.ok(route.includes("termsAcknowledged: z.literal(true)"));
  assert.ok(auth.includes("invitation.privacyAcknowledged !== true"));
  assert.ok(auth.includes("invitation.termsAcknowledged !== true"));
  assert.ok(callback.includes("student-directory-mismatch"));
  assert.ok(auth.includes('scope: "openid email profile"'));
  assert.doesNotMatch(auth, /drive\.file|chat\.messages/);
});

test("first verified Google sign-in links a stable tenant-scoped subject to the existing SAGA account", () => {
  const auth = read("../src/lib/google-auth.ts");
  const schema = read("../prisma/schema.prisma");
  assert.match(schema, /model GoogleIdentity/);
  assert.match(schema, /@@unique\(\[schoolId, googleSubject\]\)/);
  assert.match(auth, /schoolId_googleSubject/);
  assert.match(auth, /email: \{ equals: email, mode: "insensitive" \}/);
  assert.match(auth, /where: \{ userId: user\.id \}/);
  assert.match(auth, /googleSubject: identity\.sub!/);
  assert.match(auth, /identity\.sub/);
  assert.match(auth, /identity-already-linked/);
  assert.match(auth, /identity-conflict/);
  assert.match(auth, /syncStudentClassMaterialDrivePermissions/);
});


test("student Google Drive synchronization is cooldown-limited and concurrency-claimed", () => {
  const schema = read("../prisma/schema.prisma");
  const migration = read("../prisma/migrations/20261215000000_private_google_drive_access/migration.sql");
  const auth = read("../src/lib/google-auth.ts");
  assert.ok(schema.includes("lastDrivePermissionSyncAt DateTime?"));
  assert.ok(migration.includes('ADD COLUMN "lastDrivePermissionSyncAt" TIMESTAMP(3)'));
  assert.ok(auth.includes("DRIVE_PERMISSION_SYNC_COOLDOWN_MS = 15 * 60 * 1000"));
  assert.ok(auth.includes("googleIdentity.updateMany("));
  assert.ok(auth.includes("lastDrivePermissionSyncAt: { lt: cutoff }"));
  assert.ok(auth.includes("syncStudentClassMaterialDrivePermissionsIfDue("));
});


test("published class and LMS material batches resolve the roster once for all Drive files", () => {
  const permissions = read("../src/lib/google-drive-permissions.ts");
  const teacherApi = read("../src/app/api/teacher/activities/route.ts");
  const lmsApi = read("../src/app/api/lms/classes/[classId]/activities/route.ts");
  assert.ok(permissions.includes("files: Array<{"));
  assert.ok(permissions.includes("for (const file of files)"));
  assert.ok(permissions.includes("prisma.enrollment.findMany("));
  assert.ok(teacherApi.includes("files: published.attachments.flatMap("));
  assert.ok(lmsApi.includes("files: driveFiles.flatMap("));
  assert.equal(teacherApi.split("grantClassMaterialDriveAccess(").length - 1, 1);
  assert.equal(lmsApi.split("grantClassMaterialDriveAccess(").length - 1, 1);
});

test("scheduled class-material Drive permissions wait until availableAt", () => {
  const permissions = read("../src/lib/google-drive-permissions.ts");
  const teacherApi = read("../src/app/api/teacher/activities/route.ts");
  const studentSync = permissions.slice(permissions.indexOf("export async function syncStudentClassMaterialDrivePermissions("));
  const classActivitySync = studentSync.slice(0, studentSync.indexOf("lmsModules:"));
  const publishGrant = teacherApi.slice(teacherApi.indexOf("const publishAccessActivityId"));

  assert.match(classActivitySync, /status: "OPEN",[\s\S]*?AND: \[[\s\S]*?availableAt: null[\s\S]*?availableAt: \{ lte: now \}/);
  assert.match(publishGrant, /status: "OPEN",[\s\S]*?AND: \[[\s\S]*?availableAt: null[\s\S]*?availableAt: \{ lte: accessNow \}/);
  assert.match(studentSync, /availableAt: \{ lte: now \}/);
});


test("teacher roster student linking reads Google identity inside the locked enrollment transaction", () => {
  const route = read("../src/app/api/teacher/subjects/[subjectId]/route.ts");
  const lookup = route.indexOf("const linkedStudent = number ? await tx.user.findFirst");
  const update = route.indexOf("const result = await tx.enrollment.updateMany", lookup);
  assert.ok(lookup >= 0);
  assert.ok(update > lookup);
  assert.ok(route.indexOf("lockDraftSubject(tx, subjectId, teacher.id, teacher.schoolId)", lookup) < lookup);
  assert.doesNotMatch(route, /const matchingStudent = number \? await prisma\.user\.findFirst/);
  assert.ok(route.includes("matchingStudent.googleIdentity.schoolId === teacher.schoolId"));
  assert.ok(route.includes("matchingStudent.googleIdentity.emailVerifiedAt"));
});

test("Google identity and Drive cooldown database operations are principal-scoped", () => {
  const auth = read("../src/lib/google-auth.ts");
  const statusRoute = read("../src/app/api/student/google-identity/route.ts");
  const context = read("../src/lib/tenant-context.ts");
  assert.doesNotMatch(auth, /\bprisma\./);
  assert.doesNotMatch(statusRoute, /\bprisma\./);
  assert.ok(auth.includes("withSchoolPrincipalContextTransaction"));
  assert.ok(auth.includes("findPublicGoogleLoginCandidate"));
  assert.ok(context.includes("publicGoogleLoginBindingHash"));
});
