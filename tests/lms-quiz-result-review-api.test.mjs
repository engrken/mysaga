import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

const read = path => fs.readFileSync(new URL(path, import.meta.url), "utf8");

test("student result review checks student, enrollment, submitted state, and teacher release policy", () => {
  const route = read("../src/app/api/lms/quizzes/[id]/results/[attemptId]/route.ts");
  assert.match(route, /requireRole\("STUDENT"\)/);
  assert.match(route, /findPublishedStudentQuiz\(quizId, student, \{ allowPastDue: true \}\)/);
  assert.match(route, /studentId: student\.id/);
  assert.match(route, /enrollmentId: access\.enrollment\.id/);
  assert.match(route, /submittedAt: \{ not: null \}/);
  assert.match(route, /attempt\.status === "NEEDS_MANUAL_GRADING"/);
  assert.match(route, /attempt\.status !== "SUBMITTED"/);
  assert.match(route, /if \(!access\.quiz\.releaseAnswers\)/);
  assert.ok(route.indexOf("if (!access.quiz.releaseAnswers)") < route.indexOf("correctAnswer: formatLmsQuizCorrectAnswer"));
  assert.match(route, /questionSnapshot/);
  assert.match(route, /media: \(\(\) =>/);
  assert.match(route, /imageUrl: question\.questionType === "IMAGE_MARKING"/);
  assert.match(route, /attempt\.status === "SUBMITTED" && \(access\.subject\.isPublished \|\| access\.activity\.practice\)/);
});

test("initial student quiz payload never contains explanations or answer keys", () => {
  const attempt = read("../src/app/api/lms/quizzes/[id]/attempt/route.ts");
  assert.match(attempt, /buildStudentQuestionPayload\(question, choices\[question\.id\], false\)/);
  assert.match(attempt, /instantFeedback: reveal \?/);
  assert.doesNotMatch(attempt, /releaseAnswers: settings/);
  assert.match(attempt, /explanation: config\.explanation/);
  const payloadStart = attempt.indexOf("function studentAttemptPayload");
  const payloadEnd = attempt.indexOf("export async function GET", payloadStart);
  const payload = attempt.slice(payloadStart, payloadEnd);
  assert.doesNotMatch(payload, /settings\.feedbackMode === "INSTANT"/);
});

test("Quiz Studio exposes a persistent answer-key release switch that defaults off", () => {
  const schema = read("../prisma/schema.prisma");
  const migration = read("../prisma/migrations/20261220000200_lms_quiz_answer_review_release/migration.sql");
  const builder = read("../src/components/lms/QuizBuilderWorkspace.tsx");
  const api = read("../src/app/api/lms/classes/[classId]/activities/route.ts");
  const attempt = read("../src/app/api/lms/quizzes/[id]/attempt/route.ts");
  const workspace = read("../src/lib/lms-workspace.ts");

  assert.match(schema, /releaseAnswers\s+Boolean\s+@default\(false\)/);
  assert.match(migration, /ADD COLUMN "releaseAnswers" BOOLEAN NOT NULL DEFAULT false/);
  assert.match(builder, /settings\.releaseAnswers/);
  assert.match(builder, /Release correct answers and explanations after submission/);
  assert.match(builder, /turn this on after grading to release review later/);
  assert.match(api, /releaseAnswers: z\.boolean\(\)\.default\(false\)/);
  assert.match(api, /releaseAnswers: input\.quiz!\.settings\.releaseAnswers/);
  assert.doesNotMatch(attempt, /releaseAnswers: settings\.releaseAnswers/);
  assert.match(workspace, /releaseAnswers: false/);
});

test("students can reopen a submitted result from the activity list after its deadline", () => {
  const studentUi = read("../src/components/lms/LmsStudentActivities.tsx");
  const access = read("../src/lib/lms-quiz-access.ts");
  const resultUi = read("../src/components/lms/LmsQuizResultReview.tsx");
  assert.match(studentUi, /Review attempt/);
  assert.match(studentUi, /openQuizResult\(activity, attempt\)/);
  assert.match(studentUi, /attempts\.filter\(attempt => attempt\.submittedAt\)\.map/);
  assert.match(studentUi, /\/results\//);
  assert.match(access, /allowPastDue\?: boolean/);
  assert.match(access, /!options\.allowPastDue/);
  const teacherUi = read("../src/components/ClassActivities.tsx");
  const releaseApi = read("../src/app/api/lms/quizzes/[id]/answer-release/route.ts");
  assert.match(teacherUi, /Release answer keys/);
  assert.match(teacherUi, /setLmsQuizAnswerRelease\(activity/);
  assert.match(releaseApi, /requireRole\("TEACHER"\)/);
  assert.match(releaseApi, /teacherId: teacher\.id/);
  assert.match(releaseApi, /schoolId: teacher\.schoolId/);
  assert.match(releaseApi, /releaseAnswers: parsed\.data\.releaseAnswers/);
  assert.doesNotMatch(releaseApi, /gradeStatus/);
  assert.match(teacherUi, /disabled=\{featureReadOnly \|\| busy\}/);
  assert.match(resultUi, /Correct answer/);
  assert.match(resultUi, /Your answer/);
  assert.match(resultUi, /Teacher feedback/);
});

test("manual review and immediate submission do not leak provisional or unreleased scores", () => {
  const route = read("../src/app/api/lms/quizzes/[id]/results/[attemptId]/route.ts");
  const submit = read("../src/app/api/lms/quizzes/[id]/submit/route.ts");
  const manual = read("../src/app/api/lms/quizzes/[id]/manual-grade/route.ts");
  assert.match(route, /resultPending: attempt\.status === "NEEDS_MANUAL_GRADING"/);
  assert.match(route, /reviewAvailable: false/);
  assert.match(route, /const scoreVisible = attempt\.status === "SUBMITTED"/);
  assert.match(submit, /const scoreVisible = updated\.status === "SUBMITTED"/);
  assert.match(submit, /scoreRaw: scoreVisible \? updated\.scoreRaw : null/);
  assert.match(submit, /scorePercent: scoreVisible \? updated\.scorePercent : null/);
  assert.match(manual, /status: "SUBMITTED"/);
});


test("teacher answer release setting uses the verified school-principal transaction", () => {
  const route = read("../src/app/api/lms/quizzes/[id]/answer-release/route.ts");
  assert.match(route, /withSchoolPrincipalContextTransaction\(principal, async tx/);
  assert.match(route, /tx\.lmsQuiz\.findUnique/);
  assert.match(route, /tx\.subject\.findFirst/);
  assert.match(route, /teacherId: teacher\.id/);
  assert.match(route, /schoolId: teacher\.schoolId/);
  assert.match(route, /tx\.lmsQuiz\.update/);
  assert.match(route, /SchoolPrincipalContextError/);
  assert.doesNotMatch(route, /\bprisma\./);
});

test("teacher manual grading validates school context before locking an owned quiz attempt", () => {
  const route = read("../src/app/api/lms/quizzes/[id]/manual-grade/route.ts");
  assert.match(route, /withSchoolPrincipalContextTransaction\(principal, async tx/);
  assert.match(route, /INNER JOIN "LmsQuiz" AS quiz/);
  assert.match(route, /INNER JOIN "LmsActivity" AS activity/);
  assert.match(route, /INNER JOIN "LmsModule" AS courseModule/);
  assert.match(route, /INNER JOIN "Subject" AS subject/);
  assert.match(route, /subject\."teacherId" = \$\{teacher\.id\}/);
  assert.match(route, /subject\."schoolId" = \$\{teacher\.schoolId\}/);
  assert.match(route, /FOR UPDATE OF attempt/);
  assert.ok(route.indexOf("withSchoolPrincipalContextTransaction") < route.indexOf("FOR UPDATE OF attempt"));
  assert.match(route, /tx\.lmsQuizResponse\.update/);
  assert.match(route, /tx\.lmsQuizAttempt\.update/);
  assert.match(route, /tx\.score\.upsert/);
  assert.match(route, /tx\.auditEvent\.create/);
  assert.match(route, /SchoolPrincipalContextError/);
  assert.doesNotMatch(route, /\bprisma\./);
});
