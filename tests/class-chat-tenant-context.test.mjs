import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";

const root = path.resolve(import.meta.dirname, "..");
const read = relative => fs.readFileSync(path.join(root, relative), "utf8");

test("Class Chat membership is reusable inside an existing school-principal transaction", () => {
  const access = read("src/lib/class-chat-access.ts");
  assert.match(access, /export async function findClassChatSubjectInTransaction/);
  assert.match(access, /schoolId: user\.schoolId, teacherId: user\.id/);
  assert.match(access, /enrollments:\s*\{\s*some:/);
  assert.match(access, /studentUserId: user\.id/);
  assert.match(access, /studentNumber: \{ equals: user\.studentNumber\.trim\(\), mode: "insensitive" as const \}/);
  assert.match(access, /withSchoolPrincipalContextTransaction/);
  assert.doesNotMatch(access, /\bprisma\./);
});

test("Class Chat message reads and sends recheck membership in the same transaction", () => {
  const route = read("src/app/api/class-chats/[subjectId]/messages/route.ts");
  assert.match(route, /withSchoolPrincipalContextTransaction/);
  assert.match(route, /findClassChatSubjectInTransaction\(tx, access\.user, subjectId\)/);
  assert.match(route, /tx\.classChatMessage\.findMany/);
  assert.match(route, /tx\.classChatMessage\.create/);
  assert.match(route, /tx\.classChatReadReceipt\.upsert/);
  assert.doesNotMatch(route, /\bprisma\./);

  const post = route.slice(route.indexOf("export async function POST"));
  assert.ok(
    post.indexOf("HeadObjectCommand") < post.indexOf("withSchoolPrincipalContextTransaction"),
    "R2 attachment metadata verification must happen before the database transaction"
  );
  assert.match(post, /findClassChatSubjectInTransaction\(tx, access\.user, subjectId\)/);
});

test("Class Chat pending attachment discard checks message linkage in a principal transaction", () => {
  const route = read("src/app/api/class-chats/[subjectId]/attachments/discard/route.ts");
  assert.match(route, /withSchoolPrincipalContextTransaction/);
  assert.match(route, /findClassChatSubjectInTransaction\(tx, access\.user, subjectId\)/);
  assert.match(route, /tx\.classChatMessage\.findFirst/);
  assert.match(route, /kind: "linked"/);
  assert.doesNotMatch(route, /\bprisma\./);
  assert.ok(route.indexOf("new DeleteObjectCommand") > route.indexOf("withSchoolPrincipalContextTransaction"));
});

test("Class Chat attachment download verifies class membership and message metadata before R2 signing", () => {
  const route = read("src/app/api/class-chats/[subjectId]/messages/[messageId]/attachment/route.ts");
  assert.match(route, /withSchoolPrincipalContextTransaction/);
  assert.match(route, /findClassChatSubjectInTransaction\(tx, access\.user, subjectId\)/);
  assert.match(route, /tx\.classChatMessage\.findFirst/);
  assert.match(route, /class-chat-messages/);
  assert.match(route, /SchoolPrincipalContextError/);
  assert.doesNotMatch(route, /\bprisma\./);
  assert.ok(route.indexOf("getSignedUrl(") > route.indexOf("withSchoolPrincipalContextTransaction"));
});

test("Class Chat upload URL preflight remains principal-scoped and signs only after access validation", () => {
  const route = read("src/app/api/class-chats/[subjectId]/attachments/upload-url/route.ts");
  assert.match(route, /findClassChatAccess/);
  assert.doesNotMatch(route, /\bprisma\./);
  assert.ok(route.indexOf("getSignedUrl(") > route.indexOf("findClassChatAccess"));
});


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
