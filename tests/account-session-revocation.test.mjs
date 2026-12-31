import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const root = path.resolve(import.meta.dirname, "..");
const read = relative => fs.readFileSync(path.join(root, relative), "utf8");

test("JWTs carry and enforce the current account session generation", () => {
  const auth = read("src/lib/auth.ts");
  const schema = read("prisma/schema.prisma");
  const migration = read("prisma/migrations/20261228000100_account_session_revocation/migration.sql");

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

  assert.match(register, /emailVerifiedAt: true, sessionVersion: true/);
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
  assert.ok(helper.includes('AND "sessionVersion" = ${principal.sessionVersion}'));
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
  assert.equal((portal.match(/<AccountMenu\b[^>]*isDemo=\{Boolean\(user\.isDemo\)\}/g) || []).length, 2);
  assert.match(menu, /currentPassword/);
  assert.match(menu, /including this one/);
  assert.match(menu, /setRevokeOpen\(false\);\s*setRevokePassword\(""/);
  assert.match(menu, /if \(event.key === "Escape"\)[\s\S]*?setRevokePassword\(""/);
  assert.match(menu, /if \(!rootRef.current\?\.contains\(event.target as Node\)\) \{[\s\S]*?setRevokePassword\(""/);
  assert.match(menu, /\/api\/profile\/sessions\/revoke/);
  assert.match(menu, /router\.replace\("\/login"\)/);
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


test("student and teacher mutations hold the account generation through their database writes", () => {
  const cases = [
    ["src/app/api/student/classes/route.ts", /withSchoolPrincipalContextTransaction/, /enrollVerifiedStudentInTransaction/],
    ["src/app/api/teacher/subjects/route.ts", /withSchoolPrincipalContextTransaction/, /tx\\.subject\\.(create|updateMany)/],
    ["src/app/api/profile/password/route.ts", /withSchoolPrincipalContextTransaction/, /sessionVersion: user\\.sessionVersion/],
    ["src/app/api/lms/quizzes/[id]/submit/route.ts", /withPublishedStudentQuizTransaction/, /tx\\.lmsQuizAttempt/],
    ["src/app/api/lms/lessons/[id]/progress/route.ts", /withSchoolPrincipalContextTransaction/, /tx\\.lmsLessonProgress\\.upsert/],
    ["src/app/api/student/announcements/[announcementId]/read/route.ts", /withSchoolPrincipalContextTransaction/, /tx\\.announcementRead\\.upsert/]
  ];
  for (const [file, context, write] of cases) {
    const route = read(file);
    assert.match(route, context, file + " must bind its write to the session generation");
    assert.match(route, write, file + " must write through the guarded transaction");
  }
});


test("private media authorization exposes only query delegates and binds the current session generation", () => {
  const context = read("src/lib/tenant-context.ts");
  assert.match(context, /type SelectOnlyPrismaDelegate/);
  assert.match(context, /Extract<keyof T, "findFirst" \| "findUnique" \| "findMany" \| "count">/);
  const start = context.indexOf("export function withSchoolSessionReadContextTransaction");
  assert.ok(start >= 0, "A dedicated session-bound school read helper is required.");
  const end = context.indexOf("\n\nexport type PublicStudentQuickCheckScope", start);
  assert.ok(end > start, "The helper boundary must remain explicit.");
  const helper = context.slice(start, end);
  assert.match(helper, /operation: \(transaction: SchoolSessionReadTransaction\)/);
  assert.match(helper, /runWithValidatedSchoolPrincipal/);
  assert.match(helper, /sessionVersion/);
  assert.doesNotMatch(helper, /SET TRANSACTION READ ONLY/);
  const validatorStart = context.indexOf("async function runWithValidatedSchoolPrincipal");
  assert.ok(validatorStart >= 0);
  assert.match(context.slice(validatorStart, start), /FOR SHARE/);

  const routes = [
    "src/app/api/submissions/download/route.ts",
    "src/app/api/lms/lesson-attachments/[id]/download/route.ts",
    "src/app/api/lms/quiz-responses/download/route.ts",
    "src/app/api/activities/materials/download/route.ts",
    "src/app/api/content-images/[id]/route.ts",
    "src/app/api/activities/files/route.ts"
  ];
  for (const file of routes) {
    const source = read(file);
    assert.match(source, /withSchoolSessionReadContextTransaction/);
    assert.match(source, /sessionVersion:\s*user\.sessionVersion/);
    assert.doesNotMatch(source, /\bprisma\./);
  }
});


test("security remediation validator is branch-scoped, manual, read-only and non-mutating", () => {
  const workflow = read(".github/workflows/security-remediation-validation.yml");
  assert.match(workflow, /^on:\s*\n\s+workflow_dispatch:/m);
  assert.match(workflow, /confirmation:[\s\S]*required:\s*true/);
  assert.match(workflow, /github\.ref == 'refs\/heads\/security\/dec-2026-hardening'/);
  assert.match(workflow, /inputs\.confirmation == 'RUN_SAGA_SECURITY_VALIDATION'/);
  assert.match(workflow, /^permissions:\n  contents: read\s*$/m);
  assert.match(workflow, /persist-credentials:\s*false/);
  assert.doesNotMatch(workflow, /^\s{2}push:/m);
  assert.doesNotMatch(workflow, /contents:\s*write|git push/);
  assert.match(workflow, /npm install --package-lock-only[\s\S]*git diff --exit-code -- package-lock\.json/);
});

test("account-wide session revocation takes an exclusive User lock before validating password and incrementing generation", () => {
  const context = read("src/lib/tenant-context.ts");
  const route = read("src/app/api/profile/sessions/revoke/route.ts");
  const helperStart = context.indexOf("export function withSchoolPrincipalContextForUpdateTransaction");
  const helperEnd = context.indexOf("type SelectOnlyPrismaDelegate", helperStart);
  assert.ok(helperStart >= 0 && helperEnd > helperStart, "exclusive principal transaction helper must remain a bounded API");
  const helper = context.slice(helperStart, helperEnd);
  assert.match(helper, /runWithValidatedSchoolPrincipal\(transaction, principal, operation, true\)/);
  const validatorStart = context.indexOf("async function runWithValidatedSchoolPrincipal");
  const validatorEnd = context.indexOf("export function withSchoolPrincipalContextInTransaction", validatorStart);
  const validator = context.slice(validatorStart, validatorEnd);
  assert.match(validator, /lockUserForUpdate/);
  assert.match(validator, /FOR UPDATE/);
  assert.match(validator, /FOR SHARE/);
  assert.match(route, /withSchoolPrincipalContextForUpdateTransaction\(principal/);
  assert.ok(route.indexOf("withSchoolPrincipalContextForUpdateTransaction(principal") <
    route.indexOf("bcrypt.compare(parsed.data.currentPassword"));
  assert.ok(route.indexOf("bcrypt.compare(parsed.data.currentPassword") <
    route.indexOf("sessionVersion: \{ increment: 1 \}"));
  assert.match(route, /transaction\.auditEvent\.create/);
});

test("self-service User-row mutations use the exclusive account principal lock", () => {
  const context = read("src/lib/tenant-context.ts");
  assert.match(
    context,
    /withSchoolPrincipalContextForUpdateTransaction<TResult>\(\s*principal: SchoolTransactionPrincipal & \{ sessionVersion: number \}/
  );
  const routes = [
    ["src/app/api/profile/route.ts", /const updated = await withSchoolPrincipalContextForUpdateTransaction\(/],
    ["src/app/api/profile/media/route.ts", /const previousPath = await withSchoolPrincipalContextForUpdateTransaction\(/],
    ["src/app/api/profile/password/route.ts", /await withSchoolPrincipalContextForUpdateTransaction\(/],
    ["src/app/api/profile/email-change/route.ts", /changed = await withSchoolPrincipalContextForUpdateTransaction\(/]
  ];
  for (const [file, pattern] of routes) {
    assert.match(read(file), pattern, file + " mutates the authenticated User row and must take the exclusive lock");
  }
});

test("password reset and self-service credential changes increment the account session generation", () => {
  const password = read("src/app/api/profile/password/route.ts");
  const email = read("src/app/api/profile/email-change/route.ts");
  const reset = read("src/app/api/auth/reset-password/route.ts");
  assert.match(password, /sessionVersion: \\{ increment: 1 \\}/);
  assert.match(email, /emailIdentityChangedAt: now,\\s*sessionVersion: \\{ increment: 1 \\}/);
  assert.match(email, /sessionVersion: user\\.sessionVersion/);
  assert.match(reset, /passwordChangedAt: now,\\s*sessionVersion: \\{ increment: 1 \\}/);
  assert.match(reset, /withPublicPasswordResetContextTransaction/);
});

test("roster removal, restoration and school-admin entitlement changes advance the target session generation", () => {
  const removals = read("src/app/api/tenant-management/schools/[schoolId]/student-removals/route.ts");
  const administrators = read("src/app/api/tenant-management/schools/[schoolId]/administrators/route.ts");
  assert.match(removals, /"disabledAt", "sessionVersion"/);
  assert.match(removals, /SELECT "id", "sessionVersion"[\s\S]*?FOR UPDATE/);
  assert.match(removals, /sessionVersion: account\.sessionVersion/);
  assert.match(removals, /if \(restoredAccount\.count !== 1\) throw new Error\("REMOVAL_CHANGED"\)/);
  assert.equal([...removals.matchAll(/sessionVersion: \{ increment: 1 \}/g)].length, 2,
    "both student removal and restore must invalidate existing sessions");
  assert.match(administrators, /sessionVersion: true/);
  assert.match(administrators, /sessionVersion: teacher\.sessionVersion/);
  assert.match(administrators, /sessionVersion: \{ increment: 1 \}/);
});


test("teacher grading-template replacement is bound to the signed principal and locked subject snapshot", () => {
  const route = read("src/app/api/teacher/subjects/[subjectId]/route.ts");
  const start = route.indexOf('if (["LECTURE_ONLY", "LABORATORY_ONLY", "LECTURE_LAB", "LECTURE_LAB_60_40"].includes(input.gradingTemplate))');
  const end = route.indexOf('if ("remark" in input)', start);
  assert.ok(start >= 0 && end > start, "grading-template branch must remain independently identifiable");
  const branch = route.slice(start, end);

  assert.match(branch, /withSchoolPrincipalContextTransaction/);
  assert.match(branch, /sessionVersion: teacher\\.sessionVersion/);
  assert.match(branch, /lockSubjectAndReadGradeStatus\\(tx, subjectId, teacher\\.id, teacher\\.schoolId\\)/);
  assert.match(branch, /tx\\.subject\\.findFirst/);
  assert.match(branch, /tx\\.gradeCategory\\.update/);
  assert.match(branch, /tx\\.gradeCategory\\.create/);
  assert.match(branch, /tx\\.assessment\\.update/);
  assert.match(branch, /tx\\.auditEvent\\.create/);
  assert.match(branch, /const visited = new Set<string>\\(\\)/);
  assert.doesNotMatch(branch, /\\bprisma\\s*\\./);
  assert.doesNotMatch(branch, /ownedSubjectForMutation/);

  assert.ok(branch.indexOf("withSchoolPrincipalContextTransaction") < branch.indexOf("lockSubjectAndReadGradeStatus"));
  assert.ok(branch.indexOf("lockSubjectAndReadGradeStatus") < branch.indexOf("tx.subject.findFirst"));
  assert.ok(branch.indexOf("tx.subject.findFirst") < branch.indexOf("tx.gradeCategory.update"));
  assert.ok(branch.indexOf("tx.assessment.update") < branch.indexOf("tx.auditEvent.create"));
});


test("teacher grading-category edits use a generation-bound subject snapshot and transaction client", () => {
  const route = read("src/app/api/teacher/subjects/[subjectId]/route.ts");
  const start = route.indexOf('if ("categories" in input)');
  const end = route.indexOf('return NextResponse.json({ error: "Unsupported update." }', start);
  assert.ok(start >= 0 && end > start, "category-tree branch must remain independently identifiable");
  const branch = route.slice(start, end);

  assert.match(branch, /withSchoolPrincipalContextTransaction/);
  assert.match(branch, /sessionVersion: teacher\\.sessionVersion/);
  assert.match(branch, /lockSubjectAndReadGradeStatus\\(tx, subjectId, teacher\\.id, teacher\\.schoolId\\)/);
  assert.match(branch, /tx\\.subject\\.findFirst/);
  assert.match(branch, /tx\\.gradeCategory\\.update/);
  assert.match(branch, /tx\\.auditEvent\\.create/);
  assert.doesNotMatch(branch, /\\bprisma\\s*\\./);
  assert.doesNotMatch(branch, /ownedSubjectForMutation/);
});

test("teacher assessment bulk edits validate and mutate within one generation-bound subject transaction", () => {
  const route = read("src/app/api/teacher/subjects/[subjectId]/route.ts");
  const start = route.indexOf('if ("assessmentItems" in input)');
  const end = route.indexOf('if ("gradeBands" in input)', start);
  assert.ok(start >= 0 && end > start, "assessment bulk-edit branch must remain independently identifiable");
  const branch = route.slice(start, end);

  assert.match(branch, /withSchoolPrincipalContextTransaction/);
  assert.match(branch, /sessionVersion: teacher\\.sessionVersion/);
  assert.match(branch, /lockSubjectAndReadGradeStatus\\(tx, subjectId, teacher\\.id, teacher\\.schoolId\\)/);
  assert.match(branch, /tx\\.subject\\.findFirst/);
  assert.match(branch, /tx\\.lmsQuiz\\.findUnique/);
  assert.match(branch, /tx\\.assessment\\.update/);
  assert.match(branch, /tx\\.classActivity\\.update/);
  assert.match(branch, /tx\\.lmsActivity\\.update/);
  assert.match(branch, /tx\\.lmsQuizQuestion\\.update/);
  assert.match(branch, /tx\\.auditEvent\\.create/);
  assert.doesNotMatch(branch, /\\bprisma\\s*\\./);
  assert.doesNotMatch(branch, /ownedSubjectForMutation/);
  assert.ok(branch.indexOf("withSchoolPrincipalContextTransaction") < branch.indexOf("lockSubjectAndReadGradeStatus"));
  assert.ok(branch.indexOf("lockSubjectAndReadGradeStatus") < branch.indexOf("tx.subject.findFirst"));
  assert.ok(branch.indexOf("tx.subject.findFirst") < branch.indexOf("tx.assessment.update"));
  assert.ok(branch.indexOf("tx.lmsQuiz.findUnique") < branch.indexOf("tx.lmsQuizQuestion.update"));
});
