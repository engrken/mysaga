import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";

const root = path.resolve(import.meta.dirname, "..");
const read = relative => fs.readFileSync(path.join(root, relative), "utf8");

test("Class Chat space listing scopes teacher classes, Google connection and URI persistence to the principal", () => {
  const route = read("src/app/api/class-chats/route.ts");
  assert.match(route, /withSchoolPrincipalContextTransaction/);
  assert.match(route, /tx\.subject\.findMany/);
  assert.match(route, /tx\.googleChatConnection\.findUnique/);
  assert.match(route, /tx\.googleChatSpace\.updateMany/);
  assert.match(route, /schoolId: user\.schoolId, teacherId: user\.id/);
  assert.match(route, /trustedSpaceUri/);
  assert.doesNotMatch(route, /\bprisma\./);

  const providerCall = route.indexOf("googleChatRequest<");
  const persistCall = route.indexOf("tx.googleChatSpace.updateMany");
  assert.ok(providerCall > route.indexOf("withSchoolPrincipalContextTransaction"));
  assert.ok(persistCall > providerCall, "Google Chat URI persistence must occur after provider lookup in a new transaction");
  assert.match(route, /Promise\.allSettled/);
});

test("Portal Chat class summaries use teacher ownership and same-school student enrollment inside principal transactions", () => {
  const route = read("src/app/api/portal-chat/route.ts");
  assert.match(route, /withSchoolPrincipalContextTransaction/);
  assert.match(route, /tx\.subject\.findMany/);
  assert.match(route, /teacherId: user\.id/);
  assert.match(route, /enrollments: \{ some: \{ OR: identity \} \}/);
  assert.match(route, /schoolId: user\.schoolId/);
  assert.doesNotMatch(route, /\bprisma\./);
});
