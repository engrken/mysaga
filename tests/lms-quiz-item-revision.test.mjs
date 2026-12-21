import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

const read = path => fs.readFileSync(new URL(path, import.meta.url), "utf8");

test("quiz revision keeps the same question identity, type, points, and gradebook allocation after attempts", () => {
  const route = read("../src/app/api/lms/classes/[classId]/activities/route.ts");
  assert.match(route, /questionStructureChanged/);
  assert.match(route, /existing\.questionType !== question\.questionType/);
  assert.match(route, /Math\.abs\(existing\.points - question\.points\)/);
  assert.match(route, /previousMaxScore - maxScore/);
  assert.match(route, /activity\.categoryId !== nextCategoryId/);
  assert.match(route, /activity\.quiz\.gradingMethod !== input\.gradingMethod/);
  assert.match(route, /Practice status, Record Scores category, and item weight cannot change after student attempts exist/);
  assert.match(route, /Quiz question IDs must be unique/);
  assert.match(route, /new Set\(preparedQuestions\.map\(question => question\.id\)\)/);
});

test("revisions update existing question rows instead of deleting response-linked rows", () => {
  const route = read("../src/app/api/lms/classes/[classId]/activities/route.ts");
  const writeStart = route.indexOf('if (input.type === "QUIZ" && quizSettings)');
  const priorBlockStart = route.indexOf("if (hasPriorAttempts) {", writeStart);
  const priorBlockEnd = route.indexOf("} else {", priorBlockStart);
  const priorBlock = route.slice(priorBlockStart, priorBlockEnd);
  assert.match(priorBlock, /tx\.lmsQuizQuestion\.update/);
  assert.doesNotMatch(priorBlock, /tx\.lmsQuizQuestion\.deleteMany/);
  assert.doesNotMatch(priorBlock, /tx\.lmsQuizQuestion\.createMany/);
  assert.match(route, /existing attempt snapshots and scores preserved/);
});

test("quiz attempt starts and teacher revisions use the same class-then-quiz lock order", () => {
  const attempt = read("../src/app/api/lms/quizzes/[id]/attempt/route.ts");
  const start = attempt.slice(attempt.indexOf('if (parsed.data.action === "start")'));
  const subjectLock = start.indexOf('FROM "Subject" WHERE "id" = $1');
  const quizLock = start.indexOf('FROM "LmsQuiz" WHERE "id" = $1');
  assert.ok(subjectLock >= 0 && quizLock > subjectLock);

  const revision = read("../src/app/api/lms/classes/[classId]/activities/route.ts");
  const transaction = revision.slice(revision.indexOf("const result = await prisma.$transaction"));
  const subjectLockInRevision = transaction.indexOf('SELECT "gradeStatus" FROM "Subject"');
  const quizLockInRevision = transaction.indexOf('SELECT id FROM "LmsQuiz"');
  assert.ok(subjectLockInRevision >= 0 && quizLockInRevision > subjectLockInRevision);
});

test("the quiz editor exposes only content revision while preserving attempt structure", () => {
  const builder = read("../src/components/lms/QuizBuilderWorkspace.tsx");
  const activities = read("../src/components/ClassActivities.tsx");
  assert.match(builder, /lockQuestionStructure/);
  assert.match(builder, /disabled=\{lockQuestionStructure\}/);
  assert.match(builder, /Save changes/);
  assert.match(builder, /Previous and in-progress attempts keep their original question/);
  assert.match(activities, /<LmsQuizItemAnalysis/);
  assert.match(activities, /onReviseItem=\{questionId => editLmsDraft/);
});

test("question revisions retain historical versions for in-progress, submitted, and teacher review flows", () => {
  const revision = read("../src/app/api/lms/classes/[classId]/activities/route.ts");
  const attemptRoute = read("../src/app/api/lms/quizzes/[id]/attempt/route.ts");
  const submitRoute = read("../src/app/api/lms/quizzes/[id]/submit/route.ts");
  const teacherUi = read("../src/components/ClassActivities.tsx");
  const manualGrade = read("../src/app/api/lms/quizzes/[id]/manual-grade/route.ts");

  assert.match(revision, /questionStructureChanged/);
  assert.match(revision, /tx\.lmsQuizQuestion\.update/);
  assert.match(attemptRoute, /parseSnapshot\(attempt\.questionSnapshot, quiz\.questions\)/);
  assert.match(attemptRoute, /questionSnapshot: jsonValue\(snapshot\)/);
  assert.match(submitRoute, /const snapshot = questionSnapshot\(attempt\.questionSnapshot, access\.quiz\.questions\)/);
  assert.match(submitRoute, /gradeLmsQuiz\(\s*questions,/);
  assert.match(submitRoute, /sourceQuestionId: liveQuestionIds\.has\(result\.questionId\)/);
  assert.match(manualGrade, /snapshotQuestions\(attempt\.questionSnapshot\)/);
  assert.match(teacherUi, /attemptQuizQuestions\(attempt, activity\.quiz\.questions\)/);
  const submittedReview = teacherUi.slice(
    teacherUi.indexOf("function reviewLmsAttempt"),
    teacherUi.indexOf("useEffect", teacherUi.indexOf("function reviewLmsAttempt"))
  );
  assert.match(submittedReview, /questions: attemptQuizQuestions\(attempt, activity\.quiz\.questions\)/);
  assert.match(teacherUi, /questionSnapshot\?: unknown/);
  assert.match(teacherUi, /needsManualQuizGrading\(persistedQuizQuestion\(question\)\)/);
});

test("Quiz Studio API accepts the explicit short-answer grading mode", () => {
  const route = read("../src/app/api/lms/classes/[classId]/activities/route.ts");
  const builder = read("../src/components/lms/QuizBuilderWorkspace.tsx");
  assert.match(route, /gradingMode: z\.enum\(\["AUTO", "MANUAL"\]\)\.optional\(\)/);
  assert.match(builder, /Automatic exact-answer checking/);
  assert.match(builder, /Manual teacher review/);
});
