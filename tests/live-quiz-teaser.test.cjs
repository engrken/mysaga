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

test("all eligible teachers and students see role-specific Live Quiz guidance", () => {
  const teacher = read("src/components/ClassActivities.tsx");
  const student = read("src/components/lms/LmsStudentActivities.tsx");
  const teaser = read("src/components/lms/LiveQuizTeaser.tsx");
  assert.match(teacher, /<LiveQuizTeaser audience="teacher"\s*\/>/);
  assert.match(student, /<LiveQuizTeaser audience="student"\s*\/>/);
  assert.match(teaser, /Available/);
  assert.match(teaser, /Only students enrolled in your class and school can join/);
  assert.match(teaser, /Enter your teacher's six-digit PIN below to join your class session/);
  assert.doesNotMatch(teaser, /In development|Coming soon/);
  assert.doesNotMatch(teaser, /onClick=|<button|<form/);
});

test("Live Quiz controls require both server and public UI activation switches", () => {
  const flags = read("src/lib/live-quiz/feature-flags.ts");
  const teaser = read("src/components/lms/LiveQuizTeaser.tsx");
  const host = read("src/app/api/lms/quizzes/[id]/live-sessions/route.ts");
  const join = read("src/app/api/lms/live-quiz/join/route.ts");
  assert.match(flags, /SAGA_LIVE_QUIZ_ENABLED/);
  assert.match(teaser, /NEXT_PUBLIC_SAGA_LIVE_QUIZ_UI_ENABLED/);
  assert.match(host, /isLiveQuizRuntimeEnabled\(\)/);
  assert.match(join, /isLiveQuizRuntimeEnabled\(\)/);
});
