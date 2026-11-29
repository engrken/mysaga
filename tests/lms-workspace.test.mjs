import test from "node:test";
import assert from "node:assert/strict";
import {
  createEmptyQuestion,
  drawQuestionPool,
  estimateReadMinutes,
  scoreQuiz
} from "../src/lib/lms-workspace.ts";

test("question factory gives True/False questions a valid default answer", () => {
  const question = createEmptyQuestion("TRUE_FALSE");
  assert.equal(question.type, "TRUE_FALSE");
  assert.deepEqual(question.correctOptionIds, ["true"]);
});

test("question pool selection clamps the requested count and returns unique items", () => {
  const pool = ["a", "b", "c", "d"];
  const selection = drawQuestionPool(pool, 2, () => 0.25);
  assert.equal(selection.length, 2);
  assert.equal(new Set(selection).size, 2);
  assert.equal(drawQuestionPool(pool, 20).length, 4);
});

test("single choice questions score full points only for the correct option", () => {
  const question = {
    id: "single", type: "SINGLE_CHOICE", prompt: "Pick one", points: 5,
    options: [{ id: "a", label: "A" }, { id: "b", label: "B" }],
    correctOptionIds: ["b"]
  };
  const score = scoreQuiz([question], { single: "b" }, 80);
  assert.equal(score.earnedPoints, 5);
  assert.equal(score.percentage, 100);
  assert.equal(score.passed, true);
  assert.equal(score.correctCount, 1);
});

test("multiple choice scoring supports fractional credit and wrong-choice deductions", () => {
  const question = {
    id: "multi", type: "MULTIPLE_CHOICE", prompt: "Select both", points: 4, negativeMarking: 0.5,
    options: [{ id: "a", label: "A" }, { id: "b", label: "B" }, { id: "c", label: "C" }],
    correctOptionIds: ["a", "b"]
  };
  const score = scoreQuiz([question], { multi: ["a", "c"] }, 80, true);
  assert.equal(score.earnedPoints, 1.5);
  assert.equal(score.incorrectCount, 1);
});

test("matching and fill-blank questions award fractional points", () => {
  const matching = {
    id: "match", type: "MATCHING", prompt: "Pair terms", points: 4,
    leftItems: [{ id: "l1", label: "One" }, { id: "l2", label: "Two" }],
    rightItems: [{ id: "r1", label: "A" }, { id: "r2", label: "B" }],
    correctPairs: { l1: "r1", l2: "r2" }
  };
  const blanks = {
    id: "blank", type: "FILL_BLANK", prompt: "{dash} and {dash}", points: 4,
    correctAnswers: ["alpha", "beta"]
  };
  const score = scoreQuiz(
    [matching, blanks],
    { match: { l1: "r1", l2: "r1" }, blank: ["alpha", "wrong"] },
    80,
    true
  );
  assert.equal(score.breakdown[0].earned, 2);
  assert.equal(score.breakdown[1].earned, 2);
  assert.equal(score.earnedPoints, 4);
});

test("essay questions stay pending for submitted text but do not mark blank essays pending", () => {
  const question = {
    id: "essay", type: "ESSAY", prompt: "Explain", points: 10, maxCharacters: 1000
  };
  const blank = scoreQuiz([question], {}, 80);
  const submitted = scoreQuiz([question], { essay: "A response" }, 80);
  assert.equal(blank.manualGradeCount, 0);
  assert.equal(blank.skippedCount, 1);
  assert.equal(submitted.manualGradeCount, 1);
  assert.equal(submitted.breakdown[0].earned, null);
});

test("default negative marking is applied when a question has no override", () => {
  const question = {
    id: "single", type: "SINGLE_CHOICE", prompt: "Pick one", points: 2,
    options: [{ id: "a", label: "A" }, { id: "b", label: "B" }],
    correctOptionIds: ["b"]
  };
  const score = scoreQuiz([question], { single: "a" }, 80, true, 0.75);
  assert.equal(score.earnedPoints, -0.75);
  assert.equal(score.percentage, 0);
});

test("lesson reading-time estimator ignores markup and rounds up", () => {
  const body = "<h1>Lesson</h1><p>" + Array.from({ length: 221 }, () => "word").join(" ") + "</p>";
  assert.equal(estimateReadMinutes(body), 2);
  assert.equal(estimateReadMinutes("<p></p>"), 1);
});
