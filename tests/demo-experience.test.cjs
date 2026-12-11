const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const root = path.resolve(__dirname, "..");
const read = relative => fs.readFileSync(path.join(root, relative), "utf8");

test("public demo separates authentic read-only portal from editable fictional sandbox", () => {
  const page = read("src/app/demo/page.tsx");
  const chooser = read("src/components/ActualDemoEntry.tsx");
  const practice = read("src/app/demo/practice/page.tsx");
  const landing = read("src/components/LandingPage.tsx");
  const promo = read("src/components/DemoPromo.tsx");
  assert.match(page, /<ActualDemoEntry\s*\/>/);
  assert.match(practice, /<ProductionFeatureSimulator\s*\/>/);
  assert.match(chooser, /api\/auth\/demo/);
  assert.match(chooser, /"TEACHER"/);
  assert.match(chooser, /"STUDENT"/);
  assert.doesNotMatch(chooser, /"DEAN"/);
  assert.doesNotMatch(chooser, /"ADMIN"/);
  assert.match(chooser, /read-only/i);
  assert.match(chooser, /full interactive sandbox/i);
  assert.match(promo, /Full Sandbox/);
  assert.match(landing, /<DemoPromo\s*\/>/);
});

test("editable simulator covers Production-aligned class, LMS, grading, and tenant workflows", () => {
  const simulator = read("src/components/ProductionFeatureSimulator.tsx");
  const seed = read("src/lib/demo-simulator.ts");
  for (const feature of [
    "Class Roll", "Learning Management", "Grading Setup", "Assessment Items", "Attendance",
    "Class Record", "Final Grades", "Class Analytics", "Announcements", "Class Chats",
    "Content Canvas", "My Submissions", "Grade What-If Simulator", "School Workspaces"
  ]) assert.ok(simulator.includes(feature), "Missing demo feature: " + feature);
  assert.match(simulator, /calculateGradeBreakdown/);
  assert.match(simulator, /findEquivalentBand/);
  assert.match(simulator, /categoryAllocationError/);
  assert.match(simulator, /linkedLearningItemId/);
  assert.match(simulator, /Deletion blocked/);
  assert.match(simulator, /onPaste/);
  assert.match(simulator, /onDrop/);
  assert.match(simulator, /application\/pdf/);
  assert.match(simulator, /DOCX preview placeholder/);
  assert.match(simulator, /Create Portal Account/);
  assert.match(simulator, /Reset Demo/);
  assert.match(seed, /example\.test/);
  assert.match(seed, /demo-stu-/);
  assert.match(seed, /demo-ece/);
  assert.match(seed, /Lecture/);
  assert.match(seed, /Laboratory/);
});

test("editable simulator does not call live APIs, Prisma, Google, storage, or billing services", () => {
  const simulator = read("src/components/ProductionFeatureSimulator.tsx");
  const seed = read("src/lib/demo-simulator.ts");
  assert.doesNotMatch(simulator, /\bfetch\s*\(/);
  assert.doesNotMatch(simulator, /@\/lib\/(auth|prisma)/);
  assert.doesNotMatch(seed, /@\/lib\/(auth|prisma)/);
  assert.doesNotMatch(simulator, /googleapis\.com|chat\.google\.com|drive\.google\.com/);
  assert.doesNotMatch(simulator, /\/api\//);
  assert.match(simulator, /URL\.createObjectURL/);
  assert.match(simulator, /not uploaded to R2/);
  assert.match(simulator, /No Production or external service writes/);
});

test("Content Canvas image and document previews are browser local", () => {
  const simulator = read("src/components/ProductionFeatureSimulator.tsx");
  assert.match(simulator, /clipboardData\.items/);
  assert.match(simulator, /dataTransfer\.files/);
  assert.match(simulator, /application\/pdf/);
  assert.match(simulator, /not uploaded to storage or Drive/);
});

test("Class Chats uses the isolated local simulation with composer and threaded replies", () => {
  const simulator = read("src/components/ProductionFeatureSimulator.tsx");
  const hub = read("src/components/ClassChatsHub.tsx");
  const chat = read("src/components/DemoClassChats.tsx");
  assert.match(simulator, /DemoClassChatsHub/);
  assert.match(hub, /return isDemo/);
  assert.match(chat, /sessionStorage/);
  assert.match(chat, /Send sample message/);
  assert.match(chat, /Reply in thread/);
  assert.doesNotMatch(chat, /\bfetch\s*\(/);
  assert.doesNotMatch(chat, /googleapis\.com|chat\.google\.com/);
});

test("practice route describes its fictional browser-local scope", () => {
  const route = read("src/app/demo/practice/page.tsx");
  assert.match(route, /fictional classes/);
  assert.match(route, /browser-local simulated workflows/);
  assert.match(route, /ProductionFeatureSimulator/);
});
