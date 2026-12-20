import test from "node:test";
import assert from "node:assert/strict";
import {
  createEmptyQuestion,
  drawQuestionPool,
  estimateReadMinutes,
  scoreQuiz,
  needsManualQuizGrading,
  validateActivityTotalPoints,
  validateLessonDraft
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

test("quiz total-score validation applies only to quizzes", () => {
  assert.deepEqual(validateActivityTotalPoints("QUIZ", [{ points: 2 }, { points: 3 }]), {
    valid: true, totalPoints: 5
  });
  assert.deepEqual(validateActivityTotalPoints("QUIZ", [{ points: 0 }, { points: 0 }]), {
    valid: false, totalPoints: 0
  });
  assert.deepEqual(validateActivityTotalPoints("LESSON", []), {
    valid: true, totalPoints: null
  });
  assert.deepEqual(validateActivityTotalPoints("LESSON", [{ points: 0 }]), {
    valid: true, totalPoints: null
  });
});

test("lesson validation checks lesson content and attachment metadata without quiz score rules", () => {
  assert.equal(validateLessonDraft("Lesson 1", "<p>Read this lesson.</p>"), null);
  assert.equal(validateLessonDraft(" ", "<p>Lesson body</p>"), "Enter a lesson title before saving.");
  assert.equal(validateLessonDraft("Lesson 1", "<p></p>"), "Add lesson content or media before saving or publishing.");
  assert.equal(validateLessonDraft("Lesson 1", "<p></p>", [], true), null);
  assert.equal(validateLessonDraft("Lesson 1", "<script>bad()</script><p></p>"), "Add lesson content or media before saving or publishing.");
  assert.equal(validateLessonDraft("Lesson 1", "<p>Body</p>", [{
    id: "drive-file", name: "notes.pdf", url: "https://drive.google.com/file/d/example",
    fileType: "application/pdf", sizeBytes: 10, extension: "pdf"
  }]), null);
  assert.equal(validateLessonDraft("Lesson 1", "<p>Body</p>", [{
    id: "bad-file", name: "notes.pdf", url: "javascript:alert(1)",
    fileType: "application/pdf", sizeBytes: 10, extension: "pdf"
  }]), "Check the selected lesson attachment details before saving.");
  assert.equal(validateLessonDraft("Lesson 1", "<p>Body</p>", [{
    id: "r2-file", name: "notes.pdf", url: "", fileKey: "lms-lessons/class/teacher-file",
    storageProvider: "CLOUDFLARE_R2", fileType: "application/pdf", sizeBytes: 10, extension: "pdf"
  }]), null);
});

test("short-answer preview follows the explicit automatic or manual grading mode", () => {
  const automatic = {
    id: "auto", type: "SHORT_ANSWER", prompt: "State Ohm's law", points: 3,
    acceptedAnswers: ["Ohm's law", "V = I R"], gradingMode: "AUTO"
  };
  const manual = {
    id: "manual", type: "SHORT_ANSWER", prompt: "Explain the concept", points: 3,
    acceptedAnswers: ["Ohm's law"], gradingMode: "MANUAL"
  };
  const invalidAutomatic = {
    id: "invalid-auto", type: "SHORT_ANSWER", prompt: "Answer", points: 2,
    acceptedAnswers: [""], gradingMode: "AUTO"
  };

  assert.equal(needsManualQuizGrading(automatic), false);
  assert.equal(needsManualQuizGrading(manual), true);
  assert.equal(needsManualQuizGrading(invalidAutomatic), true);

  const autoScore = scoreQuiz([automatic], { auto: "  OHM'S   LAW " }, 80);
  assert.equal(autoScore.earnedPoints, 3);
  assert.equal(autoScore.correctCount, 1);
  assert.equal(autoScore.manualGradeCount, 0);

  const manualScore = scoreQuiz([manual], { manual: "Ohm's law" }, 80);
  assert.equal(manualScore.earnedPoints, 0);
  assert.equal(manualScore.manualGradeCount, 1);
  assert.equal(manualScore.breakdown[0].earned, null);
});
