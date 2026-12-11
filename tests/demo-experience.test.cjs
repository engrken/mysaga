const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const root = path.resolve(__dirname, "..");
const read = relative => fs.readFileSync(path.join(root, relative), "utf8");

test("public demo exposes the authentic read-only Teacher and Student portal only", () => {
  const page = read("src/app/demo/page.tsx");
  const chooser = read("src/components/ActualDemoEntry.tsx");
  const landing = read("src/components/LandingPage.tsx");
  const promo = read("src/components/DemoPromo.tsx");
  const legacyPractice = read("src/app/demo/practice/page.tsx");
  assert.ok(page.includes("<ActualDemoEntry />"));
  assert.ok(chooser.includes('fetch("/api/auth/demo"'));
  assert.ok(chooser.includes('"TEACHER"'));
  assert.ok(chooser.includes('"STUDENT"'));
  assert.doesNotMatch(chooser, /"DEAN"|"ADMIN"/);
  assert.match(chooser, /read-only/i);
  assert.match(promo, /Explore the demo/);
  assert.ok(landing.includes("<DemoPromo />"));
  assert.ok(![chooser, promo, landing].some(source => source.includes("/demo/practice")));
  assert.doesNotMatch(chooser + promo + landing, /Full Sandbox|interactive sandbox/i);
  assert.ok(legacyPractice.includes('redirect("/demo")'));
  assert.doesNotMatch(legacyPractice, /ProductionFeatureSimulator/);
});

test("the dormant simulator implementation remains isolated from live services", () => {
  const simulator = read("src/components/ProductionFeatureSimulator.tsx");
  const seed = read("src/lib/demo-simulator.ts");
  for (const feature of [
    "Class Roll", "Learning Management", "Grading Setup", "Assessment Items", "Attendance",
    "Class Record", "Final Grades", "Class Analytics", "Announcements", "Class Chats",
    "Content Canvas", "My Submissions", "Grade What-If Simulator", "School Workspaces"
  ]) assert.ok(simulator.includes(feature), "Missing feature implementation: " + feature);
  assert.doesNotMatch(simulator, /\bfetch\s*\(/);
  assert.doesNotMatch(simulator, /@\/lib\/(auth|prisma)/);
  assert.doesNotMatch(seed, /@\/lib\/(auth|prisma)/);
  assert.doesNotMatch(simulator, /googleapis\.com|chat\.google\.com|drive\.google\.com/);
  assert.doesNotMatch(simulator, /\/api\//);
  assert.match(seed, /example\.test/);
  assert.match(seed, /demo-stu-/);
});

test("Class Chats uses isolated local simulation with composer and threaded replies", () => {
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
