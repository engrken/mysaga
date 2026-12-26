const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");

const root = path.resolve(__dirname, "..");
const read = relative => fs.readFileSync(path.join(root, relative), "utf8");

test("essay quiz responses support bounded attachment metadata without a database schema change", () => {
  const engine = read("src/lib/lms-quiz-engine.ts");
  const workspace = read("src/lib/lms-workspace.ts");
  assert.match(engine, /export type LmsEssayResponse/);
  assert.ok(engine.includes("attachmentValues.length > 5"), "essay attachment count must be capped at five");
  assert.match(engine, /fileSize > 3 \* 1024 \* 1024/);
  assert.match(engine, /fileKey\.startsWith\("quiz-responses\//);
  assert.match(workspace, /export type QuizResponseAttachment/);
  assert.match(workspace, /export type EssayQuizAnswer/);
});

test("student quiz upload endpoint checks active attempt, published quiz, essay question, and private storage limits", () => {
  const route = read("src/app/api/lms/quizzes/[id]/response-upload-url/route.ts");
  assert.match(route, /requireRole\("STUDENT"\)/);
  assert.match(route, /student\.isDemo/);
  assert.match(route, /withSchoolPrincipalContextTransaction/);
  assert.match(route, /findPublishedStudentQuizInTransaction/);
  assert.match(route, /tx\.lmsQuizAttempt\.findFirst/);
  assert.match(route, /access\.subject\.gradeStatus/);
  assert.doesNotMatch(route, /\bprisma\./);
  assert.match(route, /SchoolPrincipalContextError/);
  const authorizationComplete = route.indexOf('if (prepared.kind === "response")');
  const providerStart = route.indexOf('telemetry.measureStage("provider"');
  assert.ok(authorizationComplete > 0 && providerStart > authorizationComplete, "R2 signing must remain post-commit");
  assert.match(route, /status: "IN_PROGRESS"/);
  assert.match(route, /questionType !== "ESSAY"/);
  assert.match(route, /MAX_FILE_SIZE = 3 \* 1024 \* 1024/);
  assert.match(route, /PutObjectCommand/);
  assert.match(route, /expiresIn: 15 \* 60/);
});

test("saved quiz responses verify object ownership and actual object metadata before persistence", () => {
  const route = read("src/app/api/lms/quizzes/[id]/attempt/route.ts");
  assert.match(route, /HeadObjectCommand/);
  assert.match(route, /quiz-responses\//);
  assert.match(route, /stored\.ContentLength !== file\.fileSize/);
  assert.match(route, /stored\.ContentType !== file\.mimeType/);
  assert.match(route, /totalBytes > 10 \* 1024 \* 1024/);
});

test("quiz response downloads are private and require the file to exist in the authorized response JSON", () => {
  const route = read("src/app/api/lms/quiz-responses/download/route.ts");
  assert.match(route, /getSession\(\)/);
  assert.match(route, /withSchoolPrincipalContextTransaction/);
  assert.match(route, /tx\.lmsQuizAttempt\.findFirst/);
  assert.match(route, /isDemo: user\.isDemo/);
  assert.match(route, /SchoolPrincipalContextError/);
  assert.ok(route.indexOf('if (prepared.kind === "response")') < route.indexOf("getSignedUrl("), "R2 signing must remain after transaction authorization");
  assert.doesNotMatch(route, /\bprisma\./);
  assert.match(route, /user\.role === "STUDENT" \? \{ studentId: user\.id \}/);
  assert.match(route, /teacherId: user\.id/);
  assert.match(route, /attachments\.find/);
  assert.match(route, /getSignedUrl/);

  assert.match(route, /Cache-Control.*private, no-store/);
});

test("student quiz UI uploads only on live attempts and includes the returned attachment in autosaved essay responses", () => {
  const template = read("src/components/lms/QuizStudentTemplate.tsx");
  const activity = read("src/components/lms/LmsStudentActivities.tsx");
  assert.match(template, /onUploadAttachment/);
  assert.match(template, /type="file" multiple/);
  assert.match(template, /up to five files/i);
  assert.match(template, /onUploadAttachment\(question\.id, file\)/);
  assert.match(activity, /response-upload-url/);
  assert.match(activity, /method: "PUT"/);
  assert.match(activity, /onUploadAttachment: uploadResponseAttachment/);
});

test("teacher manual grading shows attachment download links through the authenticated endpoint", () => {
  const component = read("src/components/ClassActivities.tsx");
  assert.match(component, /function responseAttachments/);
  assert.match(component, /api\/lms\/quiz-responses\/download/);
  assert.match(component, /Download securely/);
});

test("public student demo includes an isolated local-only file-selection exercise", () => {
  const demo = read("src/components/DemoWorkspace.tsx");
  assert.match(demo, /id: "activities", label: "Activities & submissions"/);
  assert.match(demo, /demoEssayFiles/);
  assert.match(demo, /No file was uploaded to SAGA storage/);
  assert.match(demo, /Submit demo response/);
  assert.match(demo, /local demo mode only/);
});
