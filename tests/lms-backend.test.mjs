import test from "node:test";
import assert from "node:assert/strict";
import { createEmptyQuestion, needsManualQuizGrading, scoreQuiz } from "../src/lib/lms-workspace.ts";
import {
  aggregateLmsQuizGradebookPoints,
  aggregateLmsQuizScore,
  assertQuizAttemptAvailable,
  buildStudentQuestionPayload,
  canAnswerQuestionAtIndex,
  createLmsQuizRuntimeSettings,
  gradeLmsQuestion,
  isQuizTimeLimitExpired,
  gradeLmsQuiz,
  makeAttemptChoiceOrders,
  makeAttemptQuestionOrder,
  resolveLmsQuizRuntimeSettings,
  validateQuizQuestion,
  validateQuizSettings
} from "../src/lib/lms-quiz-engine.ts";

const question = (id, questionType, points, configJson) => ({
  id, questionType, points, orderIndex: 0, prompt: "Question " + id, configJson
});

test("single choice and True/False are server graded with configured negative marking", () => {
  const q = question("single", "SINGLE_CHOICE", 4, {
    options: [{ id: "a", label: "A" }, { id: "b", label: "B" }],
    correctOptionIds: ["b"]
  });
  assert.equal(gradeLmsQuestion(q, "b", 0.25).pointsEarned, 4);
  assert.equal(gradeLmsQuestion(q, "a", 0.25).pointsEarned, -1);

  const tf = question("tf", "TRUE_FALSE", 2, {
    options: [{ id: "true", label: "True" }, { id: "false", label: "False" }],
    correctOptionIds: ["true"]
  });
  const validatedTrueFalse = validateQuizQuestion(tf);
  assert.ok("correctOptionIds" in validatedTrueFalse);
  assert.equal(validatedTrueFalse.correctOptionIds[0], "true");
  assert.equal(gradeLmsQuestion(tf, "true", 0).isCorrect, true);
});

test("multiple choice applies fractional points and deducts for extra incorrect selections", () => {
  const q = question("multi", "MULTIPLE_CHOICE", 4, {
    options: ["a", "b", "c"].map(id => ({ id, label: id.toUpperCase() })),
    correctOptionIds: ["a", "b"]
  });
  const result = gradeLmsQuestion(q, ["a", "c"], 0.25);
  assert.equal(result.isCorrect, false);
  assert.equal(result.pointsEarned, 1);
});

test("per-question negative marking overrides the quiz-wide factor", () => {
  const q = question("override", "SINGLE_CHOICE", 4, {
    options: [{ id: "a", label: "A" }, { id: "b", label: "B" }],
    correctOptionIds: ["b"],
    negativeMarking: 1.25
  });
  assert.equal(gradeLmsQuestion(q, "a", 0.5).pointsEarned, -1.25);
  assert.equal(gradeLmsQuestion(q, "b", 0.5).pointsEarned, 4);
});

test("partial-credit setting can switch multi-part items to all-or-nothing scoring", () => {
  const q = question("partial-toggle", "MULTIPLE_CHOICE", 4, {
    options: ["a", "b", "c"].map(id => ({ id, label: id.toUpperCase() })),
    correctOptionIds: ["a", "b"]
  });
  const response = ["a"];
  assert.equal(gradeLmsQuestion(q, response, 0.25, true).pointsEarned, 2);
  assert.equal(gradeLmsQuestion(q, response, 0.25, false).pointsEarned, -1);
});

test("fill blanks and matching award partial points and apply wrong-response deductions", () => {
  const fill = { ...question("fill", "FILL_BLANK", 4, {
    correctAnswers: ["alpha", "beta"]
  }), prompt: "Fill {dash} and {dash}" };
  assert.equal(gradeLmsQuestion(fill, ["ALPHA", "wrong"], 0.125).pointsEarned, 1.5);

  const matching = question("matching", "MATCHING", 4, {
    leftItems: [{ id: "l1", label: "One" }, { id: "l2", label: "Two" }],
    rightItems: [{ id: "r1", label: "A" }, { id: "r2", label: "B" }],
    correctPairs: { l1: "r1", l2: "r2" }
  });
  assert.equal(gradeLmsQuestion(matching, { l1: "r1", l2: "r1" }, 0.125).pointsEarned, 1.5);
});

test("ordering and image marking are graded against server-only answer keys", () => {
  const ordering = question("order", "ORDERING", 3, {
    items: [{ id: "a", label: "A" }, { id: "b", label: "B" }, { id: "c", label: "C" }],
    correctOrder: ["a", "b", "c"]
  });
  assert.equal(gradeLmsQuestion(ordering, ["a", "c", "b"], 0.125).pointsEarned, 0.25);

  const image = question("image", "IMAGE_MARKING", 4, {
    imageUrl: "https://example.com/diagram.png",
    markers: [{ id: "m1", x: 20, y: 20 }, { id: "m2", x: 80, y: 80 }],
    tolerancePercent: 5
  });
  assert.equal(gradeLmsQuestion(image, [{ x: 20, y: 20 }, { x: 10, y: 90 }], 0.125).pointsEarned, 1.5);
});

test("range slider scoring applies tolerance and a configured wrong-answer deduction", () => {
  const range = question("range", "RANGE_SLIDER", 5, {
    min: 0, max: 100, step: 1, correctValue: 42, tolerance: 2
  });
  assert.equal(gradeLmsQuestion(range, 43, 0.2).pointsEarned, 5);
  assert.equal(gradeLmsQuestion(range, 60, 0.2).pointsEarned, -1);
});

test("configured short answers are auto graded while essays and unconfigured short answers need review", () => {
  const short = question("short", "SHORT_ANSWER", 3, {
    acceptedAnswers: ["sample answer", "alternate answer"]
  });
  const unconfiguredShort = question("manual-short", "SHORT_ANSWER", 2, { acceptedAnswers: ["", "   "] });
  const missingConfigShort = question("missing-config-short", "SHORT_ANSWER", 2, {});
  const essay = question("essay", "ESSAY", 8, { minCharacters: 10, maxCharacters: 1000 });

  const correct = gradeLmsQuestion(short, "  SAMPLE   ANSWER  ", 0.25);
  assert.equal(correct.isCorrect, true);
  assert.equal(correct.pointsEarned, 3);
  assert.equal(correct.needsManualGrading, false);

  const alternate = gradeLmsQuestion(short, "alternate answer", 0);
  assert.equal(alternate.isCorrect, true);
  assert.equal(alternate.pointsEarned, 3);

  const incorrect = gradeLmsQuestion(short, "not accepted", 0.25);
  assert.equal(incorrect.isCorrect, false);
  assert.equal(incorrect.pointsEarned, -0.75);
  assert.equal(incorrect.needsManualGrading, false);

  assert.equal(gradeLmsQuestion(unconfiguredShort, "teacher review please", 0).needsManualGrading, true);
  assert.equal(gradeLmsQuestion(missingConfigShort, "teacher review please", 0).needsManualGrading, true);
  assert.equal(gradeLmsQuestion(essay, "A sufficiently long essay response", 0).pointsEarned, null);

  const grade = gradeLmsQuiz([short, unconfiguredShort, essay], {
    short: "sample answer",
    "manual-short": "teacher review please",
    essay: "A sufficiently long essay response"
  }, 80, 0);
  assert.equal(grade.needsManualGrading, true);
  assert.equal(grade.scorePercent, null);
  assert.equal(grade.isPassed, null);
  assert.equal(grade.manualQuestionCount, 2);
});

test("short-answer teacher preview uses the same manual-review rule as the server", () => {
  const automatic = {
    id: "automatic-preview",
    type: "SHORT_ANSWER",
    prompt: "Enter the accepted term.",
    points: 2,
    acceptedAnswers: ["resistance"]
  };
  const manual = {
    id: "manual-preview",
    type: "SHORT_ANSWER",
    prompt: "Explain the concept.",
    points: 3,
    acceptedAnswers: []
  };
  const essay = {
    id: "essay-preview",
    type: "ESSAY",
    prompt: "Explain in detail.",
    points: 5,
    minCharacters: 10,
    maxCharacters: 1000
  };

  assert.equal(needsManualQuizGrading(automatic), false);
  assert.equal(needsManualQuizGrading(manual), true);
  assert.equal(needsManualQuizGrading(essay), true);

  const score = scoreQuiz([automatic, manual, essay], {
    "automatic-preview": " RESISTANCE ",
    "manual-preview": "a written response",
    "essay-preview": "A sufficiently long essay response"
  });
  assert.equal(score.correctCount, 1);
  assert.equal(score.manualGradeCount, 2);
  assert.equal(score.breakdown[0].earned, 2);
  assert.equal(score.breakdown[1].earned, null);
  assert.equal(score.breakdown[2].earned, null);
});

test("empty responses are skipped and do not receive a negative-marking penalty", () => {
  const q = question("skip", "SINGLE_CHOICE", 4, {
    options: [{ id: "a", label: "A" }, { id: "b", label: "B" }],
    correctOptionIds: ["a"]
  });
  const result = gradeLmsQuestion(q, "", 1);
  assert.equal(result.skipped, true);
  assert.equal(result.pointsEarned, 0);
  const blanks = question("blank-skip", "FILL_BLANK", 3, { correctAnswers: ["one", "two"] });
  const emptyBlanks = gradeLmsQuestion({ ...blanks, prompt: "Value {dash} and {dash}" }, ["", ""], 1);
  assert.equal(emptyBlanks.skipped, true);
  assert.equal(emptyBlanks.pointsEarned, 0);
});

test("student payload omits answer keys and only includes explanation for instant feedback mode", () => {
  const q = question("secure", "IMAGE_MARKING", 2, {
    imageUrl: "https://example.com/diagram.png",
    markers: [{ id: "target", x: 10, y: 20 }],
    tolerancePercent: 5,
    explanation: "Look for the terminal."
  });
  const normal = buildStudentQuestionPayload(q, undefined, false);
  assert.equal("markers" in normal.config, false);
  assert.equal("explanation" in normal.config, false);

  const instant = buildStudentQuestionPayload(q, undefined, true);
  assert.equal("markers" in instant.config, false);
  assert.equal(instant.config.explanation, "Look for the terminal.");
});

test("attempt selection and choice order include only the configured question pool", () => {
  const questions = Array.from({ length: 8 }, (_, index) => question("q" + index, "SINGLE_CHOICE", 1, {
    options: [{ id: "a", label: "A" }, { id: "b", label: "B" }],
    correctOptionIds: ["a"]
  }));
  const order = makeAttemptQuestionOrder(questions, { randomize: true, questionPoolSize: 4 });
  assert.equal(order.length, 4);
  assert.equal(new Set(order).size, 4);
  assert.ok(order.every(id => questions.some(item => item.id === id)));

  const choiceOrders = makeAttemptChoiceOrders(questions, order, true);
  for (const id of order) {
    assert.deepEqual(new Set(choiceOrders[id]), new Set(["a", "b"]));
  }
});

test("quiz settings reject unsafe attempt limits, thresholds, and negative marking values", () => {
  assert.throws(() => validateQuizSettings({
    timeLimitMinutes: 10, maxAttempts: 0, passThresholdPercent: 80,
    negativeMarkingFactor: 0, questionPoolSize: null
  }));
  assert.throws(() => validateQuizSettings({
    timeLimitMinutes: 10, maxAttempts: 1, passThresholdPercent: 120,
    negativeMarkingFactor: 0, questionPoolSize: null
  }));
  assert.throws(() => validateQuizSettings({
    timeLimitMinutes: 10, maxAttempts: 1, passThresholdPercent: 80,
    negativeMarkingFactor: 1.5, questionPoolSize: null
  }));
});

test("attempt cap blocks any attempt after the configured maximum", () => {
  assert.doesNotThrow(() => assertQuizAttemptAvailable(0, 1));
  assert.doesNotThrow(() => assertQuizAttemptAvailable(2, 3));
  assert.throws(() => assertQuizAttemptAvailable(1, 1), /used all allowed attempts/);
});

test("server timeout is derived from the stored start timestamp", () => {
  const startedAt = new Date("2026-11-29T10:00:00.000Z");
  assert.equal(isQuizTimeLimitExpired(startedAt, 10, new Date("2026-11-29T10:09:59.000Z")), false);
  assert.equal(isQuizTimeLimitExpired(startedAt, 10, new Date("2026-11-29T10:10:01.000Z")), true);
  assert.equal(isQuizTimeLimitExpired(startedAt, null, new Date("2026-11-29T12:00:00.000Z")), false);
});

test("non-backtracking navigation permits only the current and next question", () => {
  assert.equal(canAnswerQuestionAtIndex(0, 0, true), true);
  assert.equal(canAnswerQuestionAtIndex(1, 0, true), true);
  assert.equal(canAnswerQuestionAtIndex(2, 0, true), false);
  assert.equal(canAnswerQuestionAtIndex(0, 1, true), false);
  assert.equal(canAnswerQuestionAtIndex(0, 4, false), true);
});

test("attempt runtime settings remain immutable when quiz settings change", () => {
  const original = createLmsQuizRuntimeSettings({
    timeLimitMinutes: 20,
    hideTimer: true,
    displayMode: "SINGLE",
    preventBacktracking: true,
    randomizeQuestions: true,
    shuffleChoices: true,
    questionPoolSize: 8,
    feedbackMode: "INSTANT",
    passThresholdPercent: 85,
    partialCredit: false,
    maxAttempts: 2,
    negativeMarkingFactor: 0.25
  });
  const editedQuizFallback = createLmsQuizRuntimeSettings({
    ...original,
    timeLimitMinutes: 45,
    feedbackMode: "DEFAULT",
    partialCredit: true,
    negativeMarkingFactor: 0
  });
  const restored = resolveLmsQuizRuntimeSettings(original, editedQuizFallback);
  assert.equal(restored.timeLimitMinutes, 20);
  assert.equal(restored.feedbackMode, "INSTANT");
  assert.equal(restored.partialCredit, false);
  assert.equal(restored.negativeMarkingFactor, 0.25);
});


test("gradebook raw points normalize variable quiz pools while preserving negative marking", () => {
  const attempts = [
    { scoreRaw: 8, scoreMax: 10 },
    { scoreRaw: 12, scoreMax: 20 },
    { scoreRaw: -2, scoreMax: 10 }
  ];
  assert.equal(aggregateLmsQuizGradebookPoints(attempts, "FIRST", 20), 16);
  assert.equal(aggregateLmsQuizGradebookPoints(attempts, "LAST", 20), -4);
  assert.equal(aggregateLmsQuizGradebookPoints(attempts, "HIGHEST", 20), 16);
  assert.equal(aggregateLmsQuizGradebookPoints(attempts, "AVERAGE", 20), 8);
  assert.equal(aggregateLmsQuizGradebookPoints([], "HIGHEST", 20), 0);
  assert.throws(() => aggregateLmsQuizGradebookPoints(
    [{ scoreRaw: null, scoreMax: null }], "HIGHEST", 20
  ));
  assert.throws(() => aggregateLmsQuizGradebookPoints([], "HIGHEST", 0));
});

test("quiz attempt aggregation follows SAGA First, Last, Average, and Highest policies", () => {
  const scores = [7.5, 9, 8.25];
  assert.equal(aggregateLmsQuizScore(scores, "FIRST"), 7.5);
  assert.equal(aggregateLmsQuizScore(scores, "LAST"), 8.25);
  assert.equal(aggregateLmsQuizScore(scores, "AVERAGE"), 8.25);
  assert.equal(aggregateLmsQuizScore(scores, "HIGHEST"), 9);
  assert.equal(aggregateLmsQuizScore([], "HIGHEST"), 0);
  assert.equal(aggregateLmsQuizScore([1.005, 2.005], "AVERAGE"), 1.51);
});


test("question-pool attempt scores normalize against the fixed SAGA assessment maximum", () => {
  const attempts = [
    { scoreRaw: 5, scoreMax: 10 },
    { scoreRaw: 6, scoreMax: 10 }
  ];
  assert.equal(aggregateLmsQuizGradebookPoints(attempts, "FIRST", 20), 10);
  assert.equal(aggregateLmsQuizGradebookPoints(attempts, "LAST", 20), 12);
  assert.equal(aggregateLmsQuizGradebookPoints(attempts, "AVERAGE", 20), 11);
  assert.equal(aggregateLmsQuizGradebookPoints(attempts, "HIGHEST", 20), 12);
  assert.equal(aggregateLmsQuizGradebookPoints([], "HIGHEST", 20), 0);
  assert.throws(() => aggregateLmsQuizGradebookPoints(attempts, "HIGHEST", 0));
});


test("new Quiz Studio questions receive unique IDs across separate quiz drafts", () => {
  const first = createEmptyQuestion("SINGLE_CHOICE", 1);
  const second = createEmptyQuestion("SINGLE_CHOICE", 1);
  const third = createEmptyQuestion("ESSAY", 1);
  assert.ok(first.id.startsWith("question-"));
  assert.ok(second.id.startsWith("question-"));
  assert.notEqual(first.id, second.id);
  assert.notEqual(first.id, third.id);
  assert.notEqual(second.id, third.id);
});
