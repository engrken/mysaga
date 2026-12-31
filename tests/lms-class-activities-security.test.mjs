import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const route = readFileSync(
  new URL("../src/app/api/lms/classes/[classId]/activities/route.ts", import.meta.url),
  "utf8"
);

function method(name, nextName) {
  const start = route.indexOf("export async function " + name + "(");
  const end = nextName
    ? route.indexOf("export async function " + nextName + "(", start)
    : route.length;
  assert.ok(start >= 0 && end > start, name + " handler must exist");
  return route.slice(start, end);
}

test("LMS class activity route has no root Prisma client access", () => {
  assert.doesNotMatch(route, /\bprisma\s*\./);
  assert.doesNotMatch(route, /from ["']@\/lib\/prisma["']/);
});

test("LMS class activity GET is a session-generation-bound read-only query", () => {
  const get = method("GET", "POST");
  assert.match(get, /withSchoolSessionReadContextTransaction/);
  assert.match(get, /sessionVersion:\s*teacher\.sessionVersion/);
  assert.match(get, /tx\.subject\.findFirst/);
  assert.match(get, /tx\.lmsModule\.findMany/);
  assert.match(get, /SchoolPrincipalContextError/);
});

test("LMS class activity POST bounds ingress and repeats tenant/prerequisite validation under the write lock", () => {
  const post = method("POST", "PUT");
  assert.match(post, /isCrossOriginMutation\(request\)/);
  assert.match(post, /readJsonBodyLimited\(request,\s*MAX_LMS_ACTIVITY_REQUEST_BYTES\)/);
  assert.match(post, /MAX_LMS_ACTIVITY_REQUEST_BYTES\s*=\s*2\s*\*\s*1024\s*\*\s*1024/);
  assert.match(post, /withSchoolSessionReadContextTransaction\(principal/);
  assert.match(post, /tx\.googleDriveConnection\.findUnique/);
  assert.match(post, /verifyLessonAttachments\([^;]+preflight\.driveConnection/);
  assert.match(post, /withSchoolPrincipalContextTransaction\(principal/);
  assert.match(post, /FOR UPDATE/);
  assert.match(post, /tx\.lmsLesson\.findFirst/);
  assert.match(post, /tx\.auditEvent\.create/);
  const finalWriteStart = post.lastIndexOf("const result = await withSchoolPrincipalContextTransaction(principal");
  const finalWrite = post.slice(finalWriteStart);
  assert.ok(finalWriteStart >= 0);
  assert.match(finalWrite, /FOR UPDATE/);
  assert.match(finalWrite, /tx\.lmsLesson\.findFirst/);
  assert.ok(
    finalWrite.indexOf("FOR UPDATE") < finalWrite.indexOf("tx.lmsLesson.findFirst"),
    "the final prerequisite check must follow the locked subject read"
  );
  assert.match(post, /withSchoolSessionReadContextTransaction\(principal, async tx => \{[\s\S]*?tx\.lmsActivity\.findFirst/);
});

test("LMS class activity provider verification receives a tenant-scoped Drive connection", () => {
  const signatureStart = route.indexOf("async function verifyLessonAttachments(");
  const signatureEnd = route.indexOf(") {", signatureStart);
  assert.ok(signatureStart >= 0 && signatureEnd > signatureStart);
  const signature = route.slice(signatureStart, signatureEnd);
  assert.match(signature, /driveConnection:\s*Parameters<typeof googleDriveAccessToken>\[0\]\s*\|\s*null/);
  const verifier = route.slice(signatureStart, route.indexOf("export async function GET", signatureStart));
  assert.doesNotMatch(verifier, /\bprisma\s*\./);
  assert.match(verifier, /getGoogleDriveFile\(driveConnection,/);
});

test("LMS class activity PUT/PATCH/DELETE use bounded same-origin ingress and principal transactions", () => {
  const put = method("PUT", "PATCH");
  const patch = method("PATCH", "DELETE");
  const del = method("DELETE", null);

  assert.match(put, /isCrossOriginMutation\(request\)/);
  assert.match(put, /readJsonBodyLimited\(request\.clone\(\),\s*MAX_LMS_ACTIVITY_REQUEST_BYTES\)/);
  assert.match(put, /return POST\(request, context\)/);

  for (const [name, handler] of [["PATCH", patch], ["DELETE", del]]) {
    assert.match(handler, /isCrossOriginMutation\(request\)/, name + " must reject cross-origin mutation");
    assert.match(handler, /readJsonBodyLimited\(request,\s*4096\)/, name + " must bound its request body");
    assert.match(handler, /withSchoolPrincipalContextTransaction\(principal/);
    assert.match(handler, /sessionVersion:\s*teacher\.sessionVersion/);
    assert.match(handler, /FOR UPDATE/);
    assert.match(handler, /SchoolPrincipalContextError/);
  }
});


test("LMS Google Drive refresh persists through the live school principal and exact connection generation", () => {
  const drive = readFileSync(
    new URL("../src/lib/google-drive.ts", import.meta.url),
    "utf8"
  );
  const post = method("POST", "PUT");

  assert.match(drive, /persistTokenUpdate\?: GoogleDriveTokenPersistence/);
  assert.match(drive, /await persistTokenUpdate\\(connection, tokenUpdate\\)/);
  assert.match(drive, /getGoogleDriveFile\\([\\s\\S]*?persistTokenUpdate\\)/);
  assert.match(post, /withSchoolPrincipalContextTransaction\\(principal, tx =>\\s*tx\\.googleDriveConnection\\.updateMany/);
  for (const condition of [
    "schoolId: teacher.schoolId",
    "teacherId: teacher.id",
    "encryptedRefreshToken: connection.encryptedRefreshToken",
    "encryptedAccessToken: connection.encryptedAccessToken",
    "accessTokenExpiresAt: connection.accessTokenExpiresAt",
    "if (persisted.count !== 1)"
  ]) assert.ok(post.includes(condition), "Drive token refresh must enforce " + condition);
});
