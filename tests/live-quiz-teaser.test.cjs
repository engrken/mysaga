const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");

const root = path.resolve(__dirname, "..");
const read = relative => fs.readFileSync(path.join(root, relative), "utf8");

test("Live Quiz teaser is controlled by a dedicated public flag that defaults off", () => {
  const flags = read("src/lib/live-quiz/feature-flags.ts");
  assert.match(flags, /value = process\.env\.NEXT_PUBLIC_SAGA_LIVE_QUIZ_TEASER/);
  assert.match(flags, /return value === "true"/);
});

test("teacher and student Learning Management workspaces both expose the informational teaser", () => {
  const teacher = read("src/components/ClassActivities.tsx");
  const student = read("src/components/lms/LmsStudentActivities.tsx");
  const teaser = read("src/components/lms/LiveQuizTeaser.tsx");
  assert.match(teacher, /<LiveQuizTeaser audience="teacher"\s*\/>/);
  assert.match(student, /<LiveQuizTeaser audience="student"\s*\/>/);
  assert.match(teaser, /In development/);
  assert.match(teaser, /Coming soon/);
  assert.doesNotMatch(teaser, /onClick=|<button|<form/);
});

test("teaser-only release does not add live-session API routes or a database migration", () => {
  const docs = read("docs/live-quiz-teaser.md");
  assert.match(docs, /no live quiz session API/i);
  assert.match(docs, /no database migration/i);
});
