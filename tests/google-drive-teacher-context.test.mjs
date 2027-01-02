import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";

const lib = fs.readFileSync(new URL("../src/lib/google-drive.ts", import.meta.url), "utf8");
const route = fs.readFileSync(new URL("../src/app/api/teacher/google-drive/connection/route.ts", import.meta.url), "utf8");

test("teacher Drive connection reads and writes are school scoped", () => {
  assert.doesNotMatch(lib, /\bprisma\./);
  assert.doesNotMatch(route, /\bprisma\./);
  assert.match(route, /withSchoolPrincipalContextTransaction/);
});

test("token refresh stays usable for access removal and cannot overwrite a reconnection", () => {
  const refresh = lib.slice(lib.indexOf("export async function googleDriveAccessToken("));
  assert.match(refresh, /withSchoolContextTransaction\(\s*connection\.schoolId/);
  assert.match(refresh, /encryptedRefreshToken: connection\.encryptedRefreshToken/);
});

test("teacher activity and lesson routes read the Drive connection in school context", () => {
  for (const route of [
    "teacher/activities/route.ts", "teacher/activities/drive-attachment/route.ts",
    "teacher/activities/drive-upload-session/route.ts", "lms/classes/[classId]/activities/route.ts",
    "lms/classes/[classId]/drive-attachment/route.ts", "lms/classes/[classId]/drive-upload-session/route.ts"
  ]) {
    const source = fs.readFileSync(new URL(`../src/app/api/${route}`, import.meta.url), "utf8");
    assert.doesNotMatch(source, /prisma\.googleDriveConnection/, route);
    assert.match(source, /withSchoolContextTransaction\(/, route);
  }
});
