import test from "node:test";
import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
import { buildLmsQuizItemAnalysis } from "../src/lib/lms-quiz-item-analysis.ts";

const q = (id, prompt, configJson = {}) => ({
  id, questionType: "SINGLE_CHOICE", prompt, points: 2, orderIndex: 0, configJson
});

test("item analysis separates historical question versions from the current editable version", () => {
  const previous = q("q1", "Old wording", {
    options: [{ id: "a", label: "Correct" }, { id: "b", label: "Distractor" }],
    correctOptionIds: ["a"]
  });
  const current = q("q1", "Revised wording", {
    options: [{ id: "a", label: "Corrected choice" }, { id: "c", label: "New distractor" }],
    correctOptionIds: ["c"]
  });
  const attempts = Array.from({ length: 5 }, (_, index) => ({
    id: "attempt-" + index,
    scoreRaw: index < 3 ? 8 : 2,
    scoreMax: 10,
    status: "SUBMITTED",
    questionSnapshot: [previous],
    responses: [{
      questionId: "q1",
      studentAnswerJson: index < 3 ? "a" : "b",
      pointsEarned: index < 3 ? 2 : 0,
      isCorrect: index < 3
    }]
  }));

  const analysis = buildLmsQuizItemAnalysis(attempts, [current], { truncated: true });
  assert.equal(analysis.attemptsAnalyzed, 5);
  assert.equal(analysis.truncated, true);
  assert.equal(analysis.items.length, 2);

  const currentVersion = analysis.items.find(item => item.isCurrent);
  const oldVersion = analysis.items.find(item => !item.isCurrent);
  assert.ok(currentVersion);
  assert.ok(oldVersion);
  assert.equal(currentVersion?.prompt, "Revised wording");
  assert.equal(currentVersion?.attempts, 0);
  assert.equal(oldVersion?.prompt, "Old wording");
  assert.equal(oldVersion?.attempts, 5);
  assert.equal(oldVersion?.facilityIndex, 0.6);
  assert.equal(oldVersion?.correctRate, 0.6);
  assert.equal(oldVersion?.options[0]?.selected, 3);
  assert.equal(oldVersion?.options[1]?.selected, 2);
  assert.equal(oldVersion?.discriminationSample, 5);
  assert.ok((oldVersion?.discriminationIndex ?? 0) > 0);
});

test("pending written responses are separated from scored item samples", () => {
  const written = {
    id: "essay",
    questionType: "ESSAY",
    prompt: "Explain your reasoning.",
    points: 5,
    orderIndex: 1,
    configJson: {}
  };
  const objective = q("objective", "Choose the answer");
  const analysis = buildLmsQuizItemAnalysis([
    {
      id: "pending",
      scoreRaw: 2,
      scoreMax: 7,
      status: "NEEDS_MANUAL_GRADING",
      questionSnapshot: [objective, written],
      responses: [
        { questionId: "objective", studentAnswerJson: "a", pointsEarned: 2, isCorrect: true },
        { questionId: "essay", studentAnswerJson: "My explanation", pointsEarned: null, isCorrect: null }
      ]
    },
    {
      id: "submitted",
      scoreRaw: 2,
      scoreMax: 7,
      status: "SUBMITTED",
      questionSnapshot: [objective, written],
      responses: [
        { questionId: "objective", studentAnswerJson: "b", pointsEarned: 0, isCorrect: false },
        { questionId: "essay", studentAnswerJson: "", pointsEarned: 0, isCorrect: false }
      ]
    }
  ], [objective, written]);

  const objectiveStats = analysis.items.find(item => item.questionId === "objective");
  const essayStats = analysis.items.find(item => item.questionId === "essay");
  assert.equal(objectiveStats?.graded, 2);
  assert.equal(objectiveStats?.pendingManual, 0);
  assert.equal(essayStats?.answered, 1);
  assert.equal(essayStats?.pendingManual, 1);
  assert.equal(essayStats?.graded, 1);
  assert.equal(essayStats?.facilityIndex, 0);
  assert.equal(essayStats?.correctSample, 0);
  assert.equal(essayStats?.correctRate, null);
  assert.equal(essayStats?.discriminationSample, 1);
  assert.equal(essayStats?.discriminationIndex, null);
});

test("unanswered questions count as zero rather than inflating item facility", () => {
  const current = q("q2", "Unanswered item", {
    options: [{ id: "yes", label: "Yes" }, { id: "no", label: "No" }],
    correctOptionIds: ["yes"]
  });
  const result = buildLmsQuizItemAnalysis([
    {
      id: "a1", scoreRaw: 0, scoreMax: 2, status: "SUBMITTED",
      questionSnapshot: [current],
      responses: [{ questionId: "q2", studentAnswerJson: {}, pointsEarned: 0, isCorrect: false }]
    },
    {
      id: "a2", scoreRaw: 0, scoreMax: 2, status: "SUBMITTED",
      questionSnapshot: [current],
      responses: []
    }
  ], [current]);

  assert.equal(result.items[0]?.attempts, 2);
  assert.equal(result.items[0]?.unanswered, 2);
  assert.equal(result.items[0]?.facilityIndex, 0);
});


test("teacher LMS item analysis verifies quiz ownership and reads attempts in one principal transaction", () => {
  const route = readFileSync(new URL("../src/app/api/lms/quizzes/[id]/item-analysis/route.ts", import.meta.url), "utf8");
  assert.match(route, /withSchoolPrincipalContextTransaction/);
  assert.match(route, /tx\.lmsQuiz\.findUnique/);
  assert.match(route, /tx\.subject\.findFirst/);
  assert.match(route, /teacherId: teacher\.id/);
  assert.match(route, /schoolId: teacher\.schoolId/);
  assert.match(route, /tx\.lmsQuizAttempt\.findMany/);
  assert.match(route, /tx\.lmsQuizAttempt\.count/);
  assert.match(route, /take: 501/);
  assert.doesNotMatch(route, /\bprisma\./);
});
