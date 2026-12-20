import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { buildLmsStudentQuizInsights } from "../src/lib/lms-student-insights.ts";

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

  assert.match(workspace, /<LmsStudentQuizInsights modules=\{visibleModules\}\s*\/>/);
  assert.match(api, /where: \{ studentId: student\.id \}/);
  assert.match(api, /take: 20/);
  assert.match(api, /scorePercent: \(module\.subject\.isPublished \|\| activity\.practice\) \? attempt\.scorePercent : null/);
  assert.match(component, /Only your results/);
  assert.match(component, /Unreleased scores are excluded/);
  assert.doesNotMatch(component, /correctAnswer|questionSnapshot|studentId|student\.id/);
});
