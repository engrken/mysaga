import test from "node:test";
import assert from "node:assert/strict";
import {
  formatLmsQuizCorrectAnswer,
  formatLmsQuizStudentAnswer
} from "../src/lib/lms-quiz-review.ts";

const q = (questionType, configJson, id = questionType) => ({
  id, questionType, prompt: "Question prompt", points: 2, orderIndex: 0, configJson
});

test("choice and text answers are formatted from the attempt question snapshot", () => {
  const single = q("SINGLE_CHOICE", {
    options: [{ id: "a", label: "Alpha" }, { id: "b", label: "Beta" }],
    correctOptionIds: ["b"]
  });
  assert.equal(formatLmsQuizStudentAnswer(single, "a"), "Alpha");
  assert.equal(formatLmsQuizCorrectAnswer(single), "Beta");

  const multiple = q("MULTIPLE_CHOICE", {
    options: [{ id: "a", label: "Alpha" }, { id: "b", label: "Beta" }],
    correctOptionIds: ["a", "b"]
  });
  assert.equal(formatLmsQuizStudentAnswer(multiple, ["b", "a"]), "Beta, Alpha");
  assert.equal(formatLmsQuizCorrectAnswer(multiple), "Alpha, Beta");

  const fill = q("FILL_BLANK", { correctAnswers: ["voltage", "current"] });
  assert.equal(formatLmsQuizStudentAnswer(fill, ["Voltage", "Current"]), "Voltage · Current");
  assert.equal(formatLmsQuizCorrectAnswer(fill), "voltage · current");

  const short = q("SHORT_ANSWER", { acceptedAnswers: ["Ohm's law", "V = IR"] });
  assert.equal(formatLmsQuizStudentAnswer(short, "Ohm's law"), "Ohm's law");
  assert.equal(formatLmsQuizCorrectAnswer(short), "Ohm's law / V = IR");
});

test("essay review displays attachment names but never exposes private file keys", () => {
  const essay = q("ESSAY", { explanation: "Use a clear derivation." });
  const answer = {
    text: "The explanation is attached.",
    attachments: [{ fileKey: "private/object/key", fileName: "solution.pdf", fileSize: 1024, mimeType: "application/pdf" }]
  };
  const formatted = formatLmsQuizStudentAnswer(essay, answer);
  assert.match(formatted, /The explanation is attached/);
  assert.match(formatted, /solution\.pdf/);
  assert.doesNotMatch(formatted, /private\/object\/key/);
  assert.equal(formatLmsQuizCorrectAnswer(essay), "Requires teacher review");
});

test("matching and ordering answers use snapshot labels rather than raw IDs", () => {
  const matching = q("MATCHING", {
    leftItems: [{ id: "l1", label: "Copper" }, { id: "l2", label: "Glass" }],
    rightItems: [{ id: "r1", label: "Conductor" }, { id: "r2", label: "Insulator" }],
    correctPairs: { l1: "r1", l2: "r2" }
  });
  assert.equal(formatLmsQuizStudentAnswer(matching, { l1: "r2", l2: "r1" }), "Copper → Insulator; Glass → Conductor");
  assert.equal(formatLmsQuizCorrectAnswer(matching), "Copper → Conductor; Glass → Insulator");

  const ordering = q("ORDERING", {
    items: [{ id: "a", label: "First" }, { id: "b", label: "Second" }, { id: "c", label: "Third" }],
    correctOrder: ["b", "a", "c"]
  });
  assert.equal(formatLmsQuizStudentAnswer(ordering, ["a", "b", "c"]), "First → Second → Third");
  assert.equal(formatLmsQuizCorrectAnswer(ordering), "Second → First → Third");
});

test("image marking and range slider keys are readable and unanswered responses are safe", () => {
  const image = q("IMAGE_MARKING", {
    markers: [{ id: "m1", x: 22.5, y: 70, label: "Anode" }, { id: "m2", x: 85, y: 15 }]
  });
  assert.equal(formatLmsQuizStudentAnswer(image, [{ x: 22, y: 70 }]), "Marker 1 (22.0%, 70.0%)");
  assert.equal(formatLmsQuizCorrectAnswer(image), "Anode (22.5%, 70.0%); Target 2 (85.0%, 15.0%)");

  const range = q("RANGE_SLIDER", { correctValue: 42, tolerance: 1.5 });
  assert.equal(formatLmsQuizStudentAnswer(range, 44), "44");
  assert.equal(formatLmsQuizCorrectAnswer(range), "42 (±1.5)");

  assert.equal(formatLmsQuizStudentAnswer(range, null), "No answer");
});
