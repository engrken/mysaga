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
