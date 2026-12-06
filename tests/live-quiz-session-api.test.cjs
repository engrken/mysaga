const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");

const root = path.resolve(__dirname, "..");
const read = relative => fs.readFileSync(path.join(root, relative), "utf8");

test("teacher session creation is runtime-gated, teacher-owned, and tenant-scoped", () => {
  const route = read("src/app/api/lms/quizzes/[id]/live-sessions/route.ts");
  assert.match(route, /requireRole\("TEACHER"\)/);
  assert.match(route, /isLiveQuizRuntimeEnabled\(\)/);
  assert.match(route, /subject\.schoolId !== teacher\.schoolId/);
  assert.match(route, /subject\.teacherId !== teacher\.id/);
  assert.match(route, /digestLiveQuizJoinCode/);
  assert.match(route, /joinCodeHash/);
  assert.match(route, /eventType: "SESSION_CREATED"/);
  assert.doesNotMatch(route, /lmsQuizAttempt\.create|lmsQuizResponse\.create|assessment\.update/);
});

test("teacher PIN creation snapshots the question bank privately and returns only a one-time code", () => {
  const route = read("src/app/api/lms/quizzes/[id]/live-sessions/route.ts");
  assert.match(route, /questionSnapshot: jsonValue\(input\.questionSnapshot\)/);
  assert.match(route, /joinCode: created\.joinCode/);
  assert.match(route, /The database stores only the HMAC digest/);
  assert.match(route, /activeSessions >= 3/);
});

test("student PIN join is rate-limited and verifies school plus class enrollment", () => {
  const route = read("src/app/api/lms/live-quiz/join/route.ts");
  assert.match(route, /requireRole\("STUDENT"\)/);
  assert.match(route, /checkAuthThrottle/);
  assert.match(route, /schoolId: student\.schoolId/);
  assert.match(route, /activityEnrollmentIdentity\(student\)/);
  assert.match(route, /PARTICIPANT_JOINED/);
  assert.match(route, /PARTICIPANT_RECONNECTED/);
});

test("student join serializes only the LMS-safe question projection, never the private snapshot", () => {
  const route = read("src/app/api/lms/live-quiz/join/route.ts");
  assert.match(route, /buildStudentQuestionPayload\(question, undefined, false\)/);
  assert.doesNotMatch(route, /questionSnapshot:\s*session\.questionSnapshot/);
  assert.doesNotMatch(route, /return reply\(session\.questionSnapshot/);
  assert.match(route, /SAGA Live Quiz sessions are not enabled in this environment/);
});

test("Live Quiz runtime remains independently disabled in the example environment", () => {
  const env = read(".env.example");
  assert.match(env, /^SAGA_LIVE_QUIZ_ENABLED=false$/m);
  assert.match(env, /^NEXT_PUBLIC_SAGA_LIVE_QUIZ_TEASER=false$/m);
});
