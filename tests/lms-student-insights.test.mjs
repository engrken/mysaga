import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { buildLmsStudentQuizInsights, buildLmsStudentTopicInsights } from "../src/lib/lms-student-insights.ts";

const read = path => readFileSync(new URL(path, import.meta.url), "utf8");

const attempt = (id, attemptNumber, scorePercent, submittedAt, status = "SUBMITTED") => ({
  id, attemptNumber, scorePercent, submittedAt, status
});

const moduleWith = (activities, id = "class-1") => ({
  id: "module-" + id,
  classId: id,
  title: "Module 1",
  subject: { id, code: "ECE 101", title: "Electronics" },
  activities
});

const quiz = (id, attempts, options = {}) => ({
  id: "activity-" + id,
  type: "QUIZ",
  title: "Quiz " + id,
  practice: options.practice ?? false,
  quiz: { id, attempts }
});

test("insights use one latest visible scored result per quiz and report attempt direction", () => {
  const insights = buildLmsStudentQuizInsights([
    moduleWith([
      quiz("quiz-a", [
        attempt("a-1", 1, 65, "2026-12-01T02:00:00.000Z"),
        attempt("a-2", 2, 82, "2026-12-04T02:00:00.000Z")
      ]),
      quiz("quiz-b", [
        attempt("b-1", 1, 90, "2026-12-02T02:00:00.000Z"),
        attempt("b-2", 2, 85, "2026-12-05T02:00:00.000Z")
      ])
    ])
  ]);

  assert.equal(insights.availableQuizCount, 2);
  assert.equal(insights.quizzesWithScores, 2);
  assert.equal(insights.scoredAttemptCount, 4);
  assert.equal(insights.averageLatestScore, 83.5);
  assert.equal(insights.improvingCount, 1);
  assert.equal(insights.decliningCount, 1);
  assert.equal(insights.stableCount, 0);
  assert.equal(insights.recentQuizzes[0].quizId, "quiz-b");
  assert.equal(insights.recentQuizzes[0].scoreChange, -5);
});

test("unsubmitted, manually graded-pending, and hidden scores never enter score averages", () => {
  const insights = buildLmsStudentQuizInsights([
    moduleWith([
      quiz("quiz-a", [
        attempt("a-1", 1, 75, "2026-12-01T02:00:00.000Z"),
        attempt("a-2", 2, 99, "2026-12-02T02:00:00.000Z", "NEEDS_MANUAL_GRADING"),
        attempt("a-3", 3, 100, null, "IN_PROGRESS"),
        attempt("a-4", 4, null, "2026-12-03T02:00:00.000Z")
      ]),
      quiz("quiz-b", [
        attempt("b-1", 1, null, "2026-12-04T02:00:00.000Z")
      ])
    ])
  ]);

  assert.equal(insights.quizzesWithScores, 1);
  assert.equal(insights.scoredAttemptCount, 1);
  assert.equal(insights.averageLatestScore, 75);
  assert.equal(insights.pendingManualGradingCount, 1);
  assert.equal(insights.recentQuizzes[0].latestScore, 75);
});

test("zero is a valid score and practice quizzes are included without mixing hidden scores", () => {
  const insights = buildLmsStudentQuizInsights([
    moduleWith([
      quiz("practice-quiz", [
        attempt("p-1", 1, 0, "2026-12-06T02:00:00.000Z")
      ], { practice: true }),
      quiz("hidden-quiz", [
        attempt("h-1", 1, null, "2026-12-06T03:00:00.000Z")
      ])
    ])
  ]);

  assert.equal(insights.availableQuizCount, 2);
  assert.equal(insights.quizzesWithScores, 1);
  assert.equal(insights.averageLatestScore, 0);
  assert.equal(insights.recentQuizzes[0].practice, true);
});

test("attempts are deduplicated and sorted by attempt number before calculating the trend", () => {
  const insights = buildLmsStudentQuizInsights([
    moduleWith([
      quiz("quiz-a", [
        attempt("a-2", 2, 80, "2026-12-03T02:00:00.000Z"),
        attempt("a-1", 1, 60, "2026-12-01T02:00:00.000Z"),
        attempt("a-2", 2, 80, "2026-12-03T02:00:00.000Z")
      ])
    ])
  ]);

  assert.equal(insights.scoredAttemptCount, 2);
  assert.equal(insights.recentQuizzes[0].scoreChange, 20);
});

test("empty result sets remain safe and keep available quiz count", () => {
  const insights = buildLmsStudentQuizInsights([
    moduleWith([quiz("quiz-a", [])])
  ]);

  assert.equal(insights.availableQuizCount, 1);
  assert.equal(insights.quizzesWithScores, 0);
  assert.equal(insights.averageLatestScore, null);
  assert.equal(insights.pendingManualGradingCount, 0);
  assert.deepEqual(insights.recentQuizzes, []);
});

test("student insight UI is integrated without adding a second data request", () => {
  const workspace = read("../src/components/lms/LmsStudentActivities.tsx");
  const api = read("../src/app/api/student/lms/activities/route.ts");
  const component = read("../src/components/lms/LmsStudentQuizInsights.tsx");

  assert.match(workspace, /<LmsStudentQuizInsights modules=\{visibleModules\} topicInsights=\{learningTopicInsights\} \/>/);
  assert.match(api, /where: \{ studentId: student\.id \}/);
  assert.match(api, /take: 20/);
  assert.match(api, /scorePercent: \(module\.subject\.isPublished \|\| activity\.practice\) \? attempt\.scorePercent : null/);
  assert.match(component, /Only your results/);
  assert.match(component, /Unreleased scores are excluded/);
  assert.doesNotMatch(component, /correctAnswer|questionSnapshot|studentId|student\.id/);
});

test("topic insights merge equivalent labels, weight by question points, and aggregate objectives", () => {
  const insights = buildLmsStudentTopicInsights([
    {
      topic: "Ohm's law",
      objective: "Calculate current",
      pointsEarned: 4,
      pointsPossible: 4,
      attemptId: "attempt-1",
      quizId: "quiz-1",
      moduleTitle: "DC Circuits",
      classCode: "ECE 101"
    },
    {
      topic: " ohm's   law ",
      objective: "Calculate current",
      pointsEarned: 1,
      pointsPossible: 4,
      attemptId: "attempt-2",
      quizId: "quiz-1",
      moduleTitle: "DC Circuits",
      classCode: "ECE 101"
    },
    {
      topic: "Ohm's law",
      objective: "Explain resistance",
      pointsEarned: 2,
      pointsPossible: 2,
      attemptId: "attempt-2",
      quizId: "quiz-2",
      moduleTitle: "Basic Components",
      classCode: "ECE 102"
    }
  ]);

  assert.equal(insights.length, 1);
  assert.equal(insights[0].topic, "Ohm's law");
  assert.equal(insights[0].scorePercent, 70);
  assert.equal(insights[0].observationCount, 3);
  assert.equal(insights[0].attemptCount, 2);
  assert.equal(insights[0].quizCount, 2);
  assert.equal(insights[0].evidence, "DEVELOPING");
  assert.equal(insights[0].objectives.length, 2);
  assert.deepEqual(insights[0].moduleReferences, ["ECE 101 · DC Circuits", "ECE 102 · Basic Components"]);
});

test("topic insights avoid overclaiming with one response and clamp negative marking at zero", () => {
  const insights = buildLmsStudentTopicInsights([
    {
      topic: "Kirchhoff's laws",
      objective: null,
      pointsEarned: -1,
      pointsPossible: 2,
      attemptId: "attempt-1",
      quizId: "quiz-1",
      moduleTitle: "Network Analysis",
      classCode: "ECE 201"
    }
  ]);

  assert.equal(insights[0].scorePercent, 0);
  assert.equal(insights[0].evidence, "LIMITED");
  assert.equal(insights[0].observationCount, 1);
  assert.deepEqual(insights[0].objectives, []);
});

test("topic insight aggregator ignores malformed or untagged marks", () => {
  const insights = buildLmsStudentTopicInsights([
    {
      topic: " ",
      objective: "Missing topic",
      pointsEarned: 2,
      pointsPossible: 2,
      attemptId: "attempt-1",
      quizId: "quiz-1",
      moduleTitle: "Module",
      classCode: "ECE 1"
    },
    {
      topic: "Valid",
      objective: null,
      pointsEarned: 2,
      pointsPossible: 0,
      attemptId: "attempt-1",
      quizId: "quiz-1",
      moduleTitle: "Module",
      classCode: "ECE 1"
    },
    {
      topic: "Valid",
      objective: null,
      pointsEarned: 2,
      pointsPossible: 2,
      attemptId: "",
      quizId: "quiz-1",
      moduleTitle: "Module",
      classCode: "ECE 1"
    }
  ]);

  assert.deepEqual(insights, []);
});

test("teacher topic metadata persists in question config and historical student insights use private attempt snapshots", () => {
  const builder = read("../src/components/lms/QuizBuilderWorkspace.tsx");
  const types = read("../src/lib/lms-workspace.ts");
  const editorApi = read("../src/app/api/lms/classes/[classId]/activities/route.ts");
  const studentApi = read("../src/app/api/student/lms/activities/route.ts");
  const studentUi = read("../src/components/lms/LmsStudentQuizInsights.tsx");
  const studentWorkspace = read("../src/components/lms/LmsStudentActivities.tsx");

  assert.ok(types.includes("learningTopic?: string;"));
  assert.ok(types.includes("learningObjective?: string;"));
  assert.ok(builder.includes("Learning topic"));
  assert.ok(builder.includes("Learning objective"));
  assert.ok(builder.includes("learningTopic: question.learningTopic"));
  assert.ok(editorApi.includes("learningTopic: z.string().trim().max(100).optional()"));
  assert.ok(editorApi.includes("learningObjective: z.string().trim().max(240).optional()"));
  assert.ok(editorApi.includes("...(learningTopic ? { learningTopic } : {})"));
  assert.ok(editorApi.includes("...(learningObjective ? { learningObjective } : {})"));

  assert.ok(studentApi.includes("where: { studentId: student.id }"));
  assert.ok(studentApi.includes("questionSnapshot: true"));
  assert.ok(studentApi.includes("responses: { select: { questionId: true, pointsEarned: true } }"));
  assert.ok(studentApi.includes('attempt.status !== "SUBMITTED"'));
  assert.ok(studentApi.includes("attempt.scorePercent === null"));
  assert.ok(studentApi.includes("buildLmsStudentTopicInsights(topicObservations)"));

  const attemptsMapStart = studentApi.indexOf("attempts: activity.quiz.attempts.map");
  const attemptsMapEnd = studentApi.indexOf("        }))", attemptsMapStart);
  const safeAttemptMapping = studentApi.slice(attemptsMapStart, attemptsMapEnd);
  assert.ok(!safeAttemptMapping.includes("...attempt"));
  assert.ok(!safeAttemptMapping.includes("questionSnapshot"));
  assert.ok(!safeAttemptMapping.includes("responses"));

  assert.ok(studentWorkspace.includes("topicInsights={learningTopicInsights}"));
  assert.ok(studentUi.includes("Learning topics and objectives"));
  assert.ok(studentUi.includes("Needs practice"));
  assert.ok(studentUi.includes("Limited evidence"));
  assert.ok(studentUi.includes("Review the lessons and worked examples in these modules"));
  assert.ok(!studentUi.includes("studentAnswerJson"));
  assert.ok(!studentUi.includes("correctAnswer"));
  assert.ok(!studentUi.includes("questionSnapshot"));
});
test("topic evidence labels require two question marks and use documented score bands", () => {
  const make = (topic, pointsEarned, attemptId) => ({
    topic,
    objective: null,
    pointsEarned,
    pointsPossible: 10,
    attemptId,
    quizId: "quiz-" + topic,
    moduleTitle: "Module",
    classCode: "ECE"
  });
  const insights = buildLmsStudentTopicInsights([
    make("Limited", 10, "l-1"),
    make("Needs practice", 5, "n-1"),
    make("Needs practice", 6, "n-2"),
    make("Developing", 6, "d-1"),
    make("Developing", 7, "d-2"),
    make("Strong", 9, "s-1"),
    make("Strong", 10, "s-2")
  ]);
  const byTopic = new Map(insights.map(item => [item.topic, item.evidence]));
  assert.equal(byTopic.get("Limited"), "LIMITED");
  assert.equal(byTopic.get("Needs practice"), "NEEDS_PRACTICE");
  assert.equal(byTopic.get("Developing"), "DEVELOPING");
  assert.equal(byTopic.get("Strong"), "STRONG");
});

