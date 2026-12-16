import test from "node:test";
import assert from "node:assert/strict";
import { buildQuizStatisticsCore } from "../src/lib/activity-statistics-core.ts";

const objectiveQuestion = (id, answer = 0) => ({
  id,
  type: "MULTIPLE_CHOICE",
  prompt: `Question ${id}`,
  options: ["Correct", "Incorrect"],
  answer,
  points: 1
});

const essayQuestion = {
  id: "essay",
  type: "ESSAY",
  prompt: "Explain your reasoning.",
  options: [],
  answer: 0,
  points: 1
};

const at = value => new Date(`2026-12-16T0${value}:00:00.000Z`);
const attempt = (enrollmentId, answers, points, manualGrades, gradedAt) => ({
  enrollmentId,
  answers,
  points,
  manualGrades,
  gradedAt
});

test("question discrimination uses fully graded totals, not partial automatic subtotals", () => {
  const questions = [objectiveQuestion("q1"), objectiveQuestion("q2"), essayQuestion];
  const attempts = [
    // Complete attempts: item response and final total are positively aligned.
    attempt("student-1", { q1: 0, q2: 0, essay: "response" }, 2, { essay: 0 }, at(1)),
    attempt("student-2", { q1: 1, q2: 1, essay: "response" }, 0, { essay: 0 }, at(2)),
    // Pending written review: points contains only the auto-graded objective subtotal.
    // These rows must not be treated as complete quiz totals for discrimination.
    attempt("student-3", { q1: 1, q2: 0, essay: "pending" }, 1, {}, null),
    attempt("student-4", { q1: 0, q2: 1, essay: "pending" }, 1, {}, null)
  ];

  const stats = buildQuizStatisticsCore("Mixed quiz", questions, attempts, "HIGHEST", 3, (question, row) => {
    if (question.type === "ESSAY") return row.manualGrades?.[question.id];
    const answer = row.answers?.[question.id];
    return answer === undefined ? undefined : answer === question.answer ? question.points : 0;
  });
  assert.equal(stats.attempts, 4);
  assert.equal(stats.gradedAttempts, 2);
  assert.equal(stats.students, 2);
  assert.equal(stats.classAverage, 1);
  assert.equal(stats.distribution.reduce((sum, band) => sum + band.count, 0), 2);

  const q1 = stats.questions.find(question => question.id === "q1");
  assert.ok(q1);
  assert.equal(q1.attempts, 4, "all submitted objective responses remain in the facility sample");
  assert.equal(q1.facilityIndex, 50);
  assert.equal(q1.standardDeviation, 0.5);
  assert.equal(q1.discriminationAttempts, 2);
  assert.ok(Math.abs((q1.discriminationIndex ?? 0) - 1) < 1e-12,
    "the discrimination coefficient is calculated only from the two fully graded attempts");

  const essay = stats.questions.find(question => question.id === "essay");
  assert.ok(essay);
  assert.equal(essay.attempts, 2, "essay responses enter item statistics once a manual mark exists");
  assert.equal(essay.discriminationAttempts, 2);
  assert.equal(essay.discriminationIndex, null, "constant essay marks have no discrimination variance");
});

test("class summary applies the configured grading method to completed attempts only", () => {
  const attempts = [
    attempt("student-1", {}, 1, {}, at(1)),
    attempt("student-1", {}, 3, {}, at(2)),
    attempt("student-1", {}, 2, {}, at(3)),
    attempt("student-1", {}, null, {}, null)
  ];
  const expected = new Map([
    ["FIRST", 1],
    ["LAST", 2],
    ["AVERAGE", 2],
    ["HIGHEST", 3]
  ]);

  for (const [method, average] of expected) {
    const stats = buildQuizStatisticsCore("Retake quiz", [], attempts, method, 4, () => undefined);
    assert.equal(stats.attempts, 4);
    assert.equal(stats.gradedAttempts, 3);
    assert.equal(stats.students, 1);
    assert.equal(stats.classAverage, average);
    assert.equal(stats.distribution.reduce((sum, band) => sum + band.count, 0), 1);
  }
});

test("empty and insufficient discrimination samples return stable empty metrics", () => {
  const stats = buildQuizStatisticsCore("No attempts", [objectiveQuestion("q1")], [], "HIGHEST", 1, (question, row) => { const answer = row.answers?.[question.id]; return answer === undefined ? undefined : answer === question.answer ? question.points : 0; });
  assert.equal(stats.attempts, 0);
  assert.equal(stats.gradedAttempts, 0);
  assert.equal(stats.students, 0);
  assert.equal(stats.classAverage, null);
  assert.equal(stats.distribution.reduce((sum, band) => sum + band.count, 0), 0);
  assert.equal(stats.questions[0].attempts, 0);
  assert.equal(stats.questions[0].discriminationAttempts, 0);
  assert.equal(stats.questions[0].facilityIndex, null);
  assert.equal(stats.questions[0].discriminationIndex, null);

  const oneGraded = buildQuizStatisticsCore("One student", [objectiveQuestion("q1")], [
    attempt("student-1", { q1: 0 }, 1, {}, at(1))
  ], "HIGHEST", 1, (question, row) => { const answer = row.answers?.[question.id]; return answer === undefined ? undefined : answer === question.answer ? question.points : 0; });
  assert.equal(oneGraded.questions[0].discriminationAttempts, 1);
  assert.equal(oneGraded.questions[0].discriminationIndex, null);
});
