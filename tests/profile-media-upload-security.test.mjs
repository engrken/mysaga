import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const profileUploadRoute = readFileSync("src/app/api/profile/media/route.ts", "utf8");
const mediaRoute = readFileSync("src/app/api/media/route.ts", "utf8");
const body = readFileSync("src/lib/request-body.ts", "utf8");

test("profile media upload bounds multipart bytes before parsing", () => {
  assert.match(profileUploadRoute, /readFormDataBodyLimited\(request, MAX_REQUEST_BYTES\)/);
  assert.match(profileUploadRoute, /MAX_REQUEST_BYTES = MAX_BYTES \+ 64 \* 1024/);
  assert.match(body, /export async function readFormDataBodyLimited/);
  assert.match(body, /totalBytes > maxBytes/);
  assert.ok(body.includes(String.raw`if (!/^\d+$/.test(declaredLength))`));
  assert.match(body, /headers\.delete\("content-length"\)/);
  assert.ok(body.indexOf("totalBytes > maxBytes") < body.indexOf("}).formData()"));
});

test("profile media upload is same-origin and session-generation scoped", () => {
  assert.match(profileUploadRoute, /isCrossOriginMutation\(request\)/);
  assert.match(profileUploadRoute, /user\.isDemo/);
  assert.match(profileUploadRoute, /withSchoolPrincipalContextForUpdateTransaction/);
  assert.match(profileUploadRoute, /sessionVersion: user\.sessionVersion/);
  assert.doesNotMatch(profileUploadRoute, /from ["']@\/lib\/prisma["']/);
  assert.match(profileUploadRoute, /await del\(previousPath\)/);
});

test("private media delivery requires the exact currently assigned tenant media path", () => {
  assert.match(mediaRoute, /withSchoolSessionReadContextTransaction/);
  assert.match(mediaRoute, /sessionVersion: user\.sessionVersion/);
  assert.match(mediaRoute, /current\?\.profileImagePath === pathname/);
  assert.match(mediaRoute, /current\?\.logoPath === pathname \|\| current\?\.departmentLogoPath === pathname/);
  assert.match(mediaRoute, /pathname\.length > 512/);
  assert.match(mediaRoute, /pathname\.includes\("\.\."\)/);
  assert.match(mediaRoute, /Content-Security-Policy/);
  assert.match(mediaRoute, /private, no-store/);
});

test("student Drive attachment verification is bounded, same-origin and session scoped", () => {
  const route = readFileSync("src/app/api/submissions/drive-attachment/route.ts", "utf8");
  assert.match(route, /isCrossOriginMutation\(request\)/);
  assert.match(route, /readJsonBodyLimited\(request, 4 \* 1024\)/);
  assert.match(route, /withSchoolSessionReadContextTransaction/);
  assert.match(route, /sessionVersion: student\.sessionVersion/);
  assert.match(route, /tx\.classActivity\.findFirst/);
  assert.match(route, /tx\.googleDriveStudentConnection\.findUnique/);
  assert.doesNotMatch(route, /\bprisma\s*\./);
});

test("teacher Drive attachment verification is bounded, same-origin and session scoped", () => {
  const route = readFileSync("src/app/api/teacher/activities/drive-attachment/route.ts", "utf8");
  assert.match(route, /isCrossOriginMutation\(request\)/);
  assert.match(route, /readJsonBodyLimited\(request, 4 \* 1024\)/);
  assert.match(route, /withSchoolSessionReadContextTransaction/);
  assert.match(route, /sessionVersion: teacher\.sessionVersion/);
  assert.match(route, /tx\.subject\.findFirst/);
  assert.match(route, /tx\.googleDriveConnection\.findUnique/);
  assert.doesNotMatch(route, /\bprisma\s*\./);
});


test("assignment submission mutation rejects cross-origin requests before body parsing", () => {
  const route = readFileSync("src/app/api/submissions/route.ts", "utf8");
  assert.match(route, /isCrossOriginMutation\(request\)/);
  assert.ok(route.indexOf("isCrossOriginMutation(request)") < route.indexOf("readJsonBodyLimited(request, MAX_SUBMISSION_REQUEST_BYTES)"));
});


test("teacher activity mutations reject cross-origin requests and bound POST/DELETE bodies", () => {
  const route = readFileSync("src/app/api/teacher/activities/route.ts", "utf8");
  assert.match(route, /isCrossOriginMutation\(request\)/);
  assert.match(route, /readJsonBodyLimited\(request, MAX_ACTIVITY_REQUEST_BYTES\)/);
  assert.match(route, /MAX_ACTIVITY_REQUEST_BYTES = 1024 \* 1024/);
  assert.match(route, /readJsonBodyLimited\(request, MAX_ACTIVITY_DELETE_REQUEST_BYTES\)/);
  assert.match(route, /MAX_ACTIVITY_DELETE_REQUEST_BYTES = 2048/);
  assert.doesNotMatch(route, /request\.json\(\)/);
});

test("profile PATCH and LMS quiz submission reject cross-origin mutations before parsing", () => {
  const profile = readFileSync("src/app/api/profile/route.ts", "utf8");
  const quiz = readFileSync("src/app/api/lms/quizzes/[id]/submit/route.ts", "utf8");
  assert.match(profile, /isCrossOriginMutation\(request\)/);
  assert.match(profile, /readJsonBodyLimited\(request, MAX_PROFILE_REQUEST_BYTES\)/);
  assert.match(quiz, /isCrossOriginMutation\(request\)/);
  assert.match(quiz, /readJsonBodyLimited\(request, 4 \* 1024\)/);
  assert.ok(profile.indexOf("isCrossOriginMutation(request)") < profile.indexOf("readJsonBodyLimited(request, MAX_PROFILE_REQUEST_BYTES)"));
  assert.ok(quiz.indexOf("isCrossOriginMutation(request)") < quiz.indexOf("readJsonBodyLimited(request, 4 * 1024)"));
});


test("teacher activity route binds reads and writes to the signed tenant session", () => {
  const route = readFileSync("src/app/api/teacher/activities/route.ts", "utf8");
  assert.match(route, /withSchoolSessionReadContextTransaction\(/);
  assert.match(route, /withSchoolPrincipalContextTransaction\(/);
  assert.match(route, /sessionVersion: teacher\.sessionVersion/);
  assert.match(route, /tx\.bankQuestion\.updateMany/);
  assert.match(route, /tx\.bankQuestion\.create/);
  assert.match(route, /tx\.googleDriveConnection\.findUnique/);
  assert.doesNotMatch(route, /await\s+prisma\./);
  assert.match(route, /withSchoolPrincipalContextTransaction\([\s\S]*?async tx => \{[\s\S]*?tx\.classActivity\.delete/);
});

test("tenant session read transaction exposes only read methods needed by teacher activities", () => {
  const tenant = readFileSync("src/lib/tenant-context.ts", "utf8");
  assert.match(tenant, /Extract<keyof T, "findFirst" \| "findUnique" \| "findMany" \| "count" \| "groupBy">/);
  assert.match(tenant, /readonly quizAttempt: SelectOnlyPrismaDelegate/);
  assert.match(tenant, /readonly bankQuestion: SelectOnlyPrismaDelegate/);
  assert.match(tenant, /readonly score: SelectOnlyPrismaDelegate/);
});


test("teacher subject route uses scoped reads and preserves demo write rejection", () => {
  const route = readFileSync("src/app/api/teacher/subjects/route.ts", "utf8");
  assert.match(route, /withSchoolSessionReadContextTransaction\(/);
  assert.equal((route.match(/withSchoolPrincipalContextTransaction\(/g) || []).length, 2);
  assert.equal((route.match(/isDemo: teacher\.isDemo/g) || []).length, 3);
  assert.doesNotMatch(route, /isDemo:\s*false/);
  assert.doesNotMatch(route, /\bprisma\./);
});


test("teacher Drive resumable upload session is same-origin, bounded and tenant-session scoped", () => {
  const route = readFileSync("src/app/api/teacher/activities/drive-upload-session/route.ts", "utf8");
  assert.match(route, /isCrossOriginMutation\(request\)/);
  assert.match(route, /readJsonBodyLimited\(request, MAX_DRIVE_UPLOAD_SESSION_REQUEST_BYTES\)/);
  assert.match(route, /MAX_DRIVE_UPLOAD_SESSION_REQUEST_BYTES = 4 \* 1024/);
  assert.match(route, /withSchoolSessionReadContextTransaction\(/);
  assert.match(route, /tx\.googleDriveConnection\.findUnique/);
  assert.match(route, /sessionVersion: teacher\.sessionVersion/);
  assert.doesNotMatch(route, /request\.json\(\)/);
  assert.doesNotMatch(route, /\bprisma\./);
});


test("teacher announcement mutations enforce origin, bounded body and tenant transaction", () => {
  const route = readFileSync("src/app/api/teacher/announcements/[announcementId]/route.ts", "utf8");
  assert.equal((route.match(/isCrossOriginMutation\(request\)/g) || []).length, 2);
  assert.match(route, /readJsonBodyLimited\(request, MAX_ANNOUNCEMENT_REQUEST_BYTES\)/);
  assert.match(route, /MAX_ANNOUNCEMENT_REQUEST_BYTES = 16 \* 1024/);
  assert.equal((route.match(/withSchoolPrincipalContextTransaction\(/g) || []).length, 2);
  assert.match(route, /sessionVersion: teacher\.sessionVersion/);
  assert.doesNotMatch(route, /request\.json\(\)/);
  assert.doesNotMatch(route, /\bprisma\./);
});


test("teacher subject announcement reads and creates use tenant-scoped transactions", () => {
  const route = readFileSync("src/app/api/teacher/subjects/[subjectId]/announcements/route.ts", "utf8");
  assert.match(route, /withSchoolSessionReadContextTransaction\(/);
  assert.match(route, /withSchoolPrincipalContextTransaction\(/);
  assert.match(route, /isCrossOriginMutation\(request\)/);
  assert.match(route, /readJsonBodyLimited\(request, MAX_SUBJECT_ANNOUNCEMENT_REQUEST_BYTES\)/);
  assert.match(route, /MAX_SUBJECT_ANNOUNCEMENT_REQUEST_BYTES = 16 \* 1024/);
  assert.match(route, /sessionVersion: teacher\.sessionVersion/);
  assert.doesNotMatch(route, /request\.json\(\)/);
  assert.doesNotMatch(route, /\bprisma\./);
});


test("teacher attendance reads and mutations are session-generation scoped, bounded and same-origin", () => {
  const route = readFileSync("src/app/api/teacher/subjects/[subjectId]/attendance/route.ts", "utf8");
  assert.match(route, /withSchoolSessionReadContextTransaction\(/);
  assert.equal((route.match(/withSchoolPrincipalContextTransaction\(/g) || []).length, 2);
  assert.match(route, /sessionVersion: teacher\.sessionVersion/);
  assert.equal((route.match(/isCrossOriginMutation\(request\)/g) || []).length, 2);
  assert.match(route, /readJsonBodyLimited\(request, maxBytes\)/);
  assert.match(route, /SESSION_BODY_LIMIT = 4 \* 1024/);
  assert.match(route, /MARKS_BODY_LIMIT = 16 \* 1024/);
  assert.doesNotMatch(route, /request\.json\(\)/);
  assert.doesNotMatch(route, /from ["']@\/lib\/prisma["']/);
  assert.doesNotMatch(route, /\bprisma\s*\./);
  assert.match(route, /tx\.\$queryRaw[\s\S]*?FOR UPDATE/);
  assert.match(route, /tx\.\$executeRaw\(Prisma\.sql/);
  assert.match(route, /tx\.auditEvent\.createMany/);
  assert.match(route, /tx\.studentDirectory\.findMany/);
  const postStart = route.indexOf("export async function POST");
  const putStart = route.indexOf("export async function PUT");
  assert.ok(route.indexOf("FOR UPDATE", postStart) < route.indexOf("tx.subject.findFirst", postStart));
  assert.ok(route.indexOf("FOR UPDATE", putStart) < route.indexOf("tx.subject.findFirst", putStart));
});

test("tenant session read transaction exposes only attendance lookup delegates", () => {
  const tenant = readFileSync("src/lib/tenant-context.ts", "utf8");
  assert.match(tenant, /readonly category: SelectOnlyPrismaDelegate/);
  assert.match(tenant, /readonly gradeBand: SelectOnlyPrismaDelegate/);
  assert.match(tenant, /readonly assessment: SelectOnlyPrismaDelegate/);
  assert.match(tenant, /readonly studentDirectory: SelectOnlyPrismaDelegate/);
});


test("teacher bulk score import is same-origin, bounded and generation-locked", () => {
  const route = readFileSync("src/app/api/teacher/subjects/[subjectId]/bulk-scores/route.ts", "utf8");
  assert.match(route, /isCrossOriginMutation\(request\)/);
  assert.match(route, /MAX_SCORE_IMPORT_BYTES = 2 \* 1024 \* 1024/);
  assert.match(route, /readJsonBodyLimited\(request, MAX_SCORE_IMPORT_BYTES\)/);
  assert.match(route, /withSchoolPrincipalContextTransaction\(/);
  assert.match(route, /sessionVersion: teacher\.sessionVersion/);
  assert.match(route, /isDemo: teacher\.isDemo/);
  assert.match(route, /FOR UPDATE/);
  assert.match(route, /tx\.\$executeRaw\(Prisma\.sql/);
  assert.match(route, /tx\.auditEvent\.create/);
  assert.doesNotMatch(route, /request\.json\(\)/);
  assert.doesNotMatch(route, /from ["']@\/lib\/prisma["']/);
  assert.doesNotMatch(route, /\bprisma\s*\./);
  const lock = route.indexOf("FOR UPDATE");
  const subjectRead = route.indexOf("tx.subject.findFirst");
  assert.ok(lock >= 0 && lock < subjectRead);
});

test("teacher grade history is a session-generation scoped read", () => {
  const route = readFileSync("src/app/api/teacher/subjects/[subjectId]/grade-history/route.ts", "utf8");
  assert.match(route, /withSchoolSessionReadContextTransaction\(/);
  assert.match(route, /sessionVersion: teacher\.sessionVersion/);
  assert.match(route, /tx\.enrollment\.findFirst/);
  assert.doesNotMatch(route, /from ["']@\/lib\/prisma["']/);
  assert.doesNotMatch(route, /\bprisma\s*\./);
});


test("teacher ISO export is same-origin, streamed-bounded and tenant-session scoped", () => {
  const route = readFileSync("src/app/api/teacher/subjects/[subjectId]/iso-export/route.ts", "utf8");
  assert.match(route, /isCrossOriginMutation\(request\)/);
  assert.match(route, /readJsonBodyLimited\(request, 600_000\)/);
  assert.match(route, /withSchoolSessionReadContextTransaction\(/);
  assert.match(route, /sessionVersion: teacher\.sessionVersion/);
  assert.match(route, /tx\.subject\.findFirst/);
  assert.match(route, /tx\.studentDirectory\.findMany/);
  assert.doesNotMatch(route, /request\.json\(\)/);
  assert.doesNotMatch(route, /from ["']@\/lib\/prisma["']/);
  assert.doesNotMatch(route, /\bprisma\s*\./);
});


test("teacher gradebook GET reads use the generation-bound school transaction", () => {
  const route = readFileSync("src/app/api/teacher/subjects/[subjectId]/route.ts", "utf8");
  const start = route.indexOf("export async function GET");
  const end = route.indexOf("const categoryValuesSchema", start);
  const get = route.slice(start, end);
  assert.match(get, /withSchoolSessionReadContextTransaction\(/);
  assert.match(get, /sessionVersion: teacher\.sessionVersion/);
  assert.match(get, /tx\.subject\.findFirst/);
  assert.match(get, /tx\.studentDirectory\.findMany/);
  assert.doesNotMatch(get, /\bprisma\s*\./);
});


test("teacher subject PATCH and POST reject cross-origin and bound JSON bodies", () => {
  const route = readFileSync("src/app/api/teacher/subjects/[subjectId]/route.ts", "utf8");
  for (const method of ["PATCH", "POST"]) {
    const start = route.indexOf("export async function " + method);
    const end = route.indexOf("\nexport async function ", start + 20);
    const section = route.slice(start, end < 0 ? undefined : end);
    assert.match(section, /isCrossOriginMutation\(request\)/);
    assert.match(section, /readSubjectMutationBody\(request\)/);
    assert.doesNotMatch(section, /request\.json\(\)/);
  }
  assert.match(route, /SUBJECT_MUTATION_BODY_LIMIT = 512 \* 1024/);
  assert.match(route, /readJsonBodyLimited\(request, SUBJECT_MUTATION_BODY_LIMIT\)/);
});


test("teacher score mutation rejects cross-origin requests before parsing", () => {
  const route = readFileSync("src/app/api/teacher/scores/route.ts", "utf8");
  assert.match(route, /isCrossOriginMutation\(request\)/);
  assert.match(route, /readJsonBodyLimited\(request, 2048\)/);
  assert.match(route, /withSchoolPrincipalContextTransaction\(/);
  assert.match(route, /sessionVersion: teacher\.sessionVersion/);
  assert.ok(route.indexOf("isCrossOriginMutation(request)") < route.indexOf("readJsonBodyLimited(request, 2048)"));
  assert.doesNotMatch(route, /\bprisma\s*\./);
});


test("teacher subject identity, grade-sheet and visibility mutations use scoped principal transactions", () => {
  const route = readFileSync("src/app/api/teacher/subjects/[subjectId]/route.ts", "utf8");
  const patchStart = route.indexOf("export async function PATCH");
  const postStart = route.indexOf("export async function POST");
  const patch = route.slice(patchStart, postStart);
  const identityStart = patch.indexOf('if ("updateSubject" in input)');
  const componentsStart = patch.indexOf('if ("saveGradeSheetComponents" in input)');
  const visibilityStart = patch.indexOf('if ("setStudentVisibility" in input)');
  const gradeChangeStart = patch.indexOf('if ("gradeChange" in input)');
  assert.ok(identityStart >= 0 && componentsStart > identityStart && visibilityStart > componentsStart && gradeChangeStart > visibilityStart);

  for (const section of [
    patch.slice(identityStart, componentsStart),
    patch.slice(componentsStart, visibilityStart),
    patch.slice(visibilityStart, gradeChangeStart)
  ]) {
    assert.match(section, /withSchoolPrincipalContextTransaction\(/);
    assert.match(section, /sessionVersion: teacher\.sessionVersion/);
    assert.match(section, /isDemo: teacher\.isDemo/);
    assert.match(section, /tx\.auditEvent\.create/);
    assert.doesNotMatch(section, /\bprisma\./);
  }
  assert.match(patch.slice(identityStart, componentsStart), /FROM "School" WHERE id = .* FOR UPDATE/);
  assert.match(patch.slice(identityStart, componentsStart), /tx\.subject\.findFirst/);
  assert.match(patch.slice(componentsStart, visibilityStart), /tx\.subject\.findFirst/);
  assert.match(patch.slice(visibilityStart, gradeChangeStart), /tx\.subject\.findFirst/);
});


test("teacher category creation validates and writes under the locked principal transaction", () => {
  const route = readFileSync("src/app/api/teacher/subjects/[subjectId]/route.ts", "utf8");
  const start = route.indexOf("export async function POST");
  const studentsStart = route.indexOf('if ("students" in input)', start);
  const post = route.slice(start);
  const categoryStart = post.indexOf('if ("category" in input)');
  const categoryEnd = post.indexOf('const subject = await prisma.subject.findFirst', categoryStart);
  const category = post.slice(categoryStart, categoryEnd);
  assert.ok(categoryStart >= 0 && categoryEnd > categoryStart);
  assert.match(category, /withSchoolPrincipalContextTransaction\(/);
  assert.match(category, /sessionVersion: teacher\.sessionVersion/);
  assert.match(category, /isDemo: teacher\.isDemo/);
  assert.match(category, /FOR UPDATE/);
  assert.match(category, /tx\.subject\.findFirst/);
  assert.match(category, /tx\.gradeCategory\.create/);
  assert.match(category, /tx\.gradeCategory\.update/);
  assert.match(category, /tx\.auditEvent\.create/);
  assert.doesNotMatch(category, /\bprisma\./);
  assert.ok(studentsStart > start);
  assert.ok(post.indexOf("const subject = await prisma.subject.findFirst") > categoryStart);
});


test("teacher roster import uses school and subject locks with atomic tenant-scoped writes", () => {
  const route = readFileSync("src/app/api/teacher/subjects/[subjectId]/route.ts", "utf8");
  const start = route.indexOf("export async function POST");
  const rosterStart = route.indexOf('if ("students" in input)', start);
  const rosterEnd = route.indexOf("const subject = await prisma.subject.findFirst", rosterStart);
  const roster = route.slice(rosterStart, rosterEnd);
  assert.ok(rosterStart >= 0 && rosterEnd > rosterStart);
  assert.match(roster, /withSchoolPrincipalContextTransaction\(/);
  assert.match(roster, /sessionVersion: teacher\.sessionVersion/);
  assert.match(roster, /isDemo: teacher\.isDemo/);
  assert.match(roster, /FROM "School" WHERE id = .* FOR UPDATE/);
  assert.match(roster, /FROM "Subject" WHERE id = .* FOR UPDATE/);
  assert.match(roster, /tx\.school\.findUnique/);
  assert.match(roster, /tx\.enrollment\.count/);
  assert.match(roster, /tx\.enrollment\.createManyAndReturn/);
  assert.match(roster, /tx\.auditEvent\.create/);
  assert.match(roster, /withSchoolSessionReadContextTransaction\(/);
  assert.match(roster, /tx\.studentDirectory\.findMany/);
  assert.doesNotMatch(roster, /\bprisma\./);
});


test("teacher assessment creation validates and writes from a locked tenant snapshot", () => {
  const route = readFileSync("src/app/api/teacher/subjects/[subjectId]/route.ts", "utf8");
  const start = route.indexOf("export async function POST");
  const post = route.slice(start);
  assert.match(post, /withSchoolPrincipalContextTransaction\(/);
  assert.match(post, /sessionVersion: teacher\.sessionVersion/);
  assert.match(post, /isDemo: teacher\.isDemo/);
  assert.match(post, /tx\.subject\.findFirst/);
  assert.match(post, /tx\.assessment\.create/);
  assert.match(post, /tx\.score\.createMany/);
  assert.match(post, /tx\.auditEvent\.create/);
  assert.match(post, /FOR UPDATE/);
  assert.doesNotMatch(post, /\bprisma\./);
  assert.doesNotMatch(post, /request\.json\(\)/);
});


test("teacher submitted-grade correction uses a locked tenant snapshot and atomic audit history", () => {
  const route = readFileSync("src/app/api/teacher/subjects/[subjectId]/route.ts", "utf8");
  const patchStart = route.indexOf("export async function PATCH");
  const gradeStart = route.indexOf('if ("gradeChange" in input)', patchStart);
  const recallStart = route.indexOf('if ("recallGrades" in input)', gradeStart);
  const grade = route.slice(gradeStart, recallStart);
  assert.ok(gradeStart >= 0 && recallStart > gradeStart);
  assert.match(grade, /withSchoolPrincipalContextTransaction\(/);
  assert.match(grade, /sessionVersion: teacher\.sessionVersion/);
  assert.match(grade, /isDemo: teacher\.isDemo/);
  assert.match(grade, /FOR UPDATE/);
  assert.match(grade, /tx\.subject\.findFirst/);
  assert.match(grade, /tx\.enrollment\.findFirst/);
  assert.match(grade, /tx\.enrollment\.updateMany/);
  assert.match(grade, /tx\.gradeChangeHistory\.create/);
  assert.match(grade, /tx\.gradeVerificationEmailDelivery\.updateMany/);
  assert.match(grade, /tx\.auditEvent\.create/);
  assert.doesNotMatch(grade, /\bprisma\./);
});


test("teacher grade recall uses the session-generation-bound principal transaction", () => {
  const route = readFileSync("src/app/api/teacher/subjects/[subjectId]/route.ts", "utf8");
  const patchStart = route.indexOf("export async function PATCH");
  const recallStart = route.indexOf('if ("recallGrades" in input)', patchStart);
  const deleteStart = route.indexOf('if ("deleteSubject" in input)', recallStart);
  const recall = route.slice(recallStart, deleteStart);
  assert.ok(recallStart >= 0 && deleteStart > recallStart);
  assert.match(recall, /withSchoolPrincipalContextTransaction\(/);
  assert.match(recall, /sessionVersion: teacher\.sessionVersion/);
  assert.match(recall, /isDemo: teacher\.isDemo/);
  assert.match(recall, /lockSubjectAndReadGradeStatus\(tx/);
  assert.match(recall, /tx\.subject\.update/);
  assert.match(recall, /tx\.auditEvent\.create/);
  assert.doesNotMatch(recall, /\bprisma\./);
});


test("teacher subject deletion reads scoped metadata and deletes under principal lock after provider cleanup", () => {
  const route = readFileSync("src/app/api/teacher/subjects/[subjectId]/route.ts", "utf8");
  const patchStart = route.indexOf("export async function PATCH");
  const deleteStart = route.indexOf('if ("deleteSubject" in input)', patchStart);
  const submitStart = route.indexOf('if ("submitGrades" in input)', deleteStart);
  const deletion = route.slice(deleteStart, submitStart);
  assert.ok(deleteStart >= 0 && submitStart > deleteStart);
  assert.match(deletion, /withSchoolSessionReadContextTransaction\(/);
  assert.match(deletion, /withSchoolPrincipalContextTransaction\(/);
  assert.match(deletion, /sessionVersion: teacher\.sessionVersion/);
  assert.match(deletion, /reconcileGoogleDrivePermissionEntitlements/);
  assert.match(deletion, /removeGoogleChatSubjectMembers/);
  assert.match(deletion, /lockDraftSubject\(tx/);
  assert.match(deletion, /tx\.subject\.deleteMany/);
  assert.match(deletion, /tx\.auditEvent\.create/);
  assert.doesNotMatch(deletion, /\bprisma\./);
  assert.ok(deletion.indexOf("reconcileGoogleDrivePermissionEntitlements") < deletion.indexOf("tx.subject.deleteMany"));
});


test("teacher grade submission validates the locked gradebook and pending-work snapshot", () => {
  const route = readFileSync("src/app/api/teacher/subjects/[subjectId]/route.ts", "utf8");
  const patchStart = route.indexOf("export async function PATCH");
  const submitStart = route.indexOf('if ("submitGrades" in input)', patchStart);
  const verifyStart = route.indexOf('if ("verifyGrades" in input)', submitStart);
  const submit = route.slice(submitStart, verifyStart);
  assert.ok(submitStart >= 0 && verifyStart > submitStart);
  assert.match(submit, /withSchoolPrincipalContextTransaction\(/);
  assert.match(submit, /sessionVersion: teacher\.sessionVersion/);
  assert.match(submit, /isDemo: teacher\.isDemo/);
  assert.match(submit, /FOR UPDATE/);
  assert.match(submit, /tx\.subject\.findFirst/);
  assert.match(submit, /tx\.classActivity\.count/);
  assert.match(submit, /tx\.activitySubmission\.count/);
  assert.match(submit, /tx\.quizAttempt\.count/);
  assert.match(submit, /tx\.lmsQuizAttempt\.count/);
  assert.match(submit, /tx\.subject\.updateMany/);
  assert.match(submit, /tx\.auditEvent\.create/);
  assert.doesNotMatch(submit, /\bprisma\./);
});


test("teacher Registrar verification and email outbox creation share a locked tenant transaction", () => {
  const route = readFileSync("src/app/api/teacher/subjects/[subjectId]/route.ts", "utf8");
  const patchStart = route.indexOf("export async function PATCH");
  const verifyStart = route.indexOf('if ("verifyGrades" in input)', patchStart);
  const draftGate = route.indexOf('if (subject.gradeStatus !== "DRAFT")', verifyStart);
  const verify = route.slice(verifyStart, draftGate);
  assert.ok(verifyStart >= 0 && draftGate > verifyStart);
  assert.match(verify, /withSchoolPrincipalContextTransaction\(/);
  assert.match(verify, /sessionVersion: teacher\.sessionVersion/);
  assert.match(verify, /isDemo: teacher\.isDemo/);
  assert.match(verify, /FOR UPDATE/);
  assert.match(verify, /tx\.subject\.findFirst/);
  assert.match(verify, /tx\.subject\.updateMany/);
  assert.match(verify, /tx\.gradeVerificationEmailDelivery\.createMany/);
  assert.match(verify, /tx\.auditEvent\.create/);
  assert.match(verify, /emailVerifiedGradeNotifications/);
  assert.doesNotMatch(verify, /\bprisma\./);
});


test("teacher enrollment update validates and writes inside the locked tenant transaction", () => {
  const route = readFileSync("src/app/api/teacher/subjects/[subjectId]/route.ts", "utf8");
  const patchStart = route.indexOf("export async function PATCH");
  const updateStart = route.indexOf('if ("updateEnrollment" in input)', patchStart);
  const deleteStart = route.indexOf('if ("deleteEnrollmentId" in input)', updateStart);
  const update = route.slice(updateStart, deleteStart);
  assert.ok(updateStart >= 0 && deleteStart > updateStart);
  assert.match(update, /withSchoolPrincipalContextTransaction\(/);
  assert.match(update, /sessionVersion: teacher\.sessionVersion/);
  assert.match(update, /isDemo: teacher\.isDemo/);
  assert.match(update, /FOR UPDATE/);
  assert.match(update, /tx\.subject\.findFirst/);
  assert.match(update, /tx\.user\.findFirst/);
  assert.match(update, /tx\.enrollment\.updateMany/);
  assert.match(update, /tx\.auditEvent\.create/);
  assert.match(update, /withSchoolSessionReadContextTransaction\(/);
  assert.match(update, /reconcileGoogleDrivePermissionEntitlements/);
  assert.match(update, /syncStudentClassMaterialDrivePermissions/);
  assert.doesNotMatch(update, /\bprisma\./);
});


test("teacher roster removal holds the scoped principal transaction across Chat removal and compensates failure", () => {
  const route = readFileSync("src/app/api/teacher/subjects/[subjectId]/route.ts", "utf8");
  const patchStart = route.indexOf("export async function PATCH");
  const removeStart = route.indexOf('if ("deleteEnrollmentId" in input)', patchStart);
  const copyStart = route.indexOf('if ("copyGradingFromSubjectId" in input)', removeStart);
  const removal = route.slice(removeStart, copyStart);
  assert.ok(removeStart >= 0 && copyStart > removeStart);
  assert.match(removal, /withSchoolPrincipalContextTransaction\(/);
  assert.match(removal, /sessionVersion: teacher\.sessionVersion/);
  assert.match(removal, /isDemo: teacher\.isDemo/);
  assert.match(removal, /lockDraftSubject\(tx/);
  assert.match(removal, /tx\.enrollment\.findFirst/);
  assert.match(removal, /removeGoogleChatEnrollment/);
  assert.match(removal, /tx\.enrollment\.deleteMany/);
  assert.match(removal, /tx\.auditEvent\.create/);
  assert.match(removal, /restoreGoogleChatMembership/);
  assert.match(removal, /reconcileGoogleDrivePermissionEntitlements/);
  assert.doesNotMatch(removal, /\bprisma\./);
});


test("teacher grading setup copy locks both tenant subjects and copies atomically", () => {
  const route = readFileSync("src/app/api/teacher/subjects/[subjectId]/route.ts", "utf8");
  const patchStart = route.indexOf("export async function PATCH");
  const copyStart = route.indexOf('if ("copyGradingFromSubjectId" in input)', patchStart);
  const templateStart = route.indexOf('if (["LECTURE_ONLY"', copyStart);
  const copy = route.slice(copyStart, templateStart);
  assert.ok(copyStart >= 0 && templateStart > copyStart);
  assert.match(copy, /withSchoolPrincipalContextTransaction\(/);
  assert.match(copy, /sessionVersion: teacher\.sessionVersion/);
  assert.match(copy, /isDemo: teacher\.isDemo/);
  assert.match(copy, /ORDER BY id FOR UPDATE/);
  assert.match(copy, /tx\.subject\.findFirst/);
  assert.match(copy, /tx\.gradeCategory\.deleteMany/);
  assert.match(copy, /tx\.gradeCategory\.create/);
  assert.match(copy, /tx\.gradeBand\.deleteMany/);
  assert.match(copy, /tx\.gradeBand\.create/);
  assert.match(copy, /tx\.auditEvent\.create/);
  assert.doesNotMatch(copy, /\bprisma\./);
});


test("teacher student remark update uses a locked generation-bound principal transaction", () => {
  const route = readFileSync("src/app/api/teacher/subjects/[subjectId]/route.ts", "utf8");
  const patchStart = route.indexOf("export async function PATCH");
  const remarkStart = route.indexOf('if ("remark" in input)', patchStart);
  const deleteCategoryStart = route.indexOf('if ("deleteCategoryId" in input)', remarkStart);
  const remark = route.slice(remarkStart, deleteCategoryStart);
  assert.ok(remarkStart >= 0 && deleteCategoryStart > remarkStart);
  assert.match(remark, /withSchoolPrincipalContextTransaction\(/);
  assert.match(remark, /sessionVersion: teacher\.sessionVersion/);
  assert.match(remark, /isDemo: teacher\.isDemo/);
  assert.match(remark, /lockDraftSubject\(tx/);
  assert.match(remark, /tx\.enrollment\.findFirst/);
  assert.match(remark, /tx\.enrollment\.update/);
  assert.match(remark, /tx\.auditEvent\.create/);
  assert.doesNotMatch(remark, /\bprisma\./);
});


test("teacher category deletion checks child and assessment references in the principal transaction", () => {
  const route = readFileSync("src/app/api/teacher/subjects/[subjectId]/route.ts", "utf8");
  const patchStart = route.indexOf("export async function PATCH");
  const deleteCategoryStart = route.indexOf('if ("deleteCategoryId" in input)', patchStart);
  const deleteAssessmentStart = route.indexOf('if ("deleteAssessmentId" in input)', deleteCategoryStart);
  const deletion = route.slice(deleteCategoryStart, deleteAssessmentStart);
  assert.ok(deleteCategoryStart >= 0 && deleteAssessmentStart > deleteCategoryStart);
  assert.match(deletion, /withSchoolPrincipalContextTransaction\(/);
  assert.match(deletion, /sessionVersion: teacher\.sessionVersion/);
  assert.match(deletion, /lockDraftSubject\(tx/);
  assert.match(deletion, /tx\.gradeCategory\.findFirst/);
  assert.match(deletion, /assessments: \{ select: \{ id: true \} \}/);
  assert.match(deletion, /children: \{ select: \{ id: true \} \}/);
  assert.match(deletion, /tx\.gradeCategory\.delete/);
  assert.match(deletion, /tx\.auditEvent\.create/);
  assert.doesNotMatch(deletion, /\bprisma\./);
});


test("teacher assessment deletion checks LMS linkage inside the principal transaction", () => {
  const route = readFileSync("src/app/api/teacher/subjects/[subjectId]/route.ts", "utf8");
  const patchStart = route.indexOf("export async function PATCH");
  const deleteStart = route.indexOf('if ("deleteAssessmentId" in input)', patchStart);
  const itemsStart = route.indexOf('if ("assessmentItems" in input)', deleteStart);
  const deletion = route.slice(deleteStart, itemsStart);
  assert.ok(deleteStart >= 0 && itemsStart > deleteStart);
  assert.match(deletion, /withSchoolPrincipalContextTransaction\(/);
  assert.match(deletion, /sessionVersion: teacher\.sessionVersion/);
  assert.match(deletion, /lockDraftSubject\(tx/);
  assert.match(deletion, /tx\.assessment\.findFirst/);
  assert.match(deletion, /activity: \{ select: \{ id: true \} \}/);
  assert.match(deletion, /lmsActivity: \{ select: \{ id: true \} \}/);
  assert.match(deletion, /tx\.assessment\.deleteMany/);
  assert.match(deletion, /tx\.auditEvent\.create/);
  assert.doesNotMatch(deletion, /\bprisma\./);
});


test("teacher grade-band updates validate ownership and persist under the principal transaction", () => {
  const route = readFileSync("src/app/api/teacher/subjects/[subjectId]/route.ts", "utf8");
  const patchStart = route.indexOf("export async function PATCH");
  const bandsStart = route.indexOf('if ("gradeBands" in input)', patchStart);
  const categoriesStart = route.indexOf('if ("categories" in input)', bandsStart);
  const bands = route.slice(bandsStart, categoriesStart);
  assert.ok(bandsStart >= 0 && categoriesStart > bandsStart);
  assert.match(bands, /withSchoolPrincipalContextTransaction\(/);
  assert.match(bands, /sessionVersion: teacher\.sessionVersion/);
  assert.match(bands, /lockDraftSubject\(tx/);
  assert.match(bands, /tx\.subject\.findFirst/);
  assert.match(bands, /currentIds\.has\(band\.id\)/);
  assert.match(bands, /tx\.gradeBand\.update/);
  assert.match(bands, /tx\.gradeBand\.create/);
  assert.match(bands, /tx\.gradeBand\.deleteMany/);
  assert.match(bands, /tx\.auditEvent\.create/);
  assert.doesNotMatch(bands, /\bprisma\./);
});


test("legacy gradebook snapshots are loaded only inside the three operations that still need them", () => {
  const route = readFileSync("src/app/api/teacher/subjects/[subjectId]/route.ts", "utf8");
  const patchStart = route.indexOf("export async function PATCH");
  const postStart = route.indexOf("export async function POST");
  const patch = route.slice(patchStart, postStart);
  assert.equal((patch.match(/const subject = await ownedSubjectForMutation\(subjectId, teacher\.id, teacher\.schoolId\)/g) || []).length, 3);
  const templateStart = patch.indexOf('if (["LECTURE_ONLY"');
  const remarkStart = patch.indexOf('if ("remark" in input)');
  const assessmentItemsStart = patch.indexOf('if ("assessmentItems" in input)');
  const gradeBandsStart = patch.indexOf('if ("gradeBands" in input)');
  const categoriesStart = patch.indexOf('if ("categories" in input)');
  assert.ok(patch.indexOf("const subject = await ownedSubjectForMutation", templateStart) > templateStart);
  assert.ok(patch.indexOf("const subject = await ownedSubjectForMutation", assessmentItemsStart) > assessmentItemsStart);
  assert.ok(patch.indexOf("const subject = await ownedSubjectForMutation", categoriesStart) > categoriesStart);
  assert.ok(remarkStart > templateStart);
  assert.ok(gradeBandsStart > assessmentItemsStart);
});
