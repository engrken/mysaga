import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const route = readFileSync("src/app/api/profile/media/route.ts", "utf8");
const body = readFileSync("src/lib/request-body.ts", "utf8");

test("profile media upload bounds multipart bytes before parsing", () => {
  assert.match(route, /readFormDataBodyLimited\(request, MAX_REQUEST_BYTES\)/);
  assert.match(route, /MAX_REQUEST_BYTES = MAX_BYTES \+ 64 \* 1024/);
  assert.match(body, /export async function readFormDataBodyLimited/);
  assert.match(body, /totalBytes > maxBytes/);
  assert.match(body, /headers\.delete\("content-length"\)/);
  assert.ok(body.indexOf("totalBytes > maxBytes") < body.indexOf("}).formData()"));
});

test("profile media upload is same-origin and session-generation scoped", () => {
  assert.match(route, /isCrossOriginMutation\(request\)/);
  assert.match(route, /user\.isDemo/);
  assert.match(route, /withSchoolPrincipalContextTransaction/);
  assert.match(route, /sessionVersion: user\.sessionVersion/);
  assert.doesNotMatch(route, /from ["']@\/lib\/prisma["']/);
  assert.match(route, /await del\(previousPath\)/);
});

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const route = readFileSync("src/app/api/media/route.ts", "utf8");

test("private media delivery requires the exact currently assigned tenant media path", () => {
  assert.match(route, /withSchoolSessionReadContextTransaction/);
  assert.match(route, /sessionVersion: user\.sessionVersion/);
  assert.match(route, /current\?\.profileImagePath === pathname/);
  assert.match(route, /current\?\.logoPath === pathname \|\| current\?\.departmentLogoPath === pathname/);
  assert.match(route, /pathname\.length > 512/);
  assert.match(route, /pathname\.includes\("\.\."\)/);
  assert.match(route, /Content-Security-Policy/);
  assert.match(route, /private, no-store/);
});


test("student Drive attachment verification is bounded, same-origin and session scoped", () => {
  const route = readFileSync("src/app/api/submissions/drive-attachment/route.ts", "utf8");
  assert.match(route, /isCrossOriginMutation\(request\)/);
  assert.match(route, /readJsonBodyLimited\(request, 4 \* 1024\)/);
  assert.match(route, /withSchoolSessionReadContextTransaction/);
  assert.match(route, /sessionVersion: student\.sessionVersion/);
  assert.match(route, /tx\.classActivity\.findFirst/);
  assert.match(route, /tx\.googleDriveStudentConnection\.findUnique/);
  assert.doesNotMatch(route, /\bprisma\s*\./);
});

test("teacher Drive attachment verification is bounded, same-origin and session scoped", () => {
  const route = readFileSync("src/app/api/teacher/activities/drive-attachment/route.ts", "utf8");
  assert.match(route, /isCrossOriginMutation\(request\)/);
  assert.match(route, /readJsonBodyLimited\(request, 4 \* 1024\)/);
  assert.match(route, /withSchoolSessionReadContextTransaction/);
  assert.match(route, /sessionVersion: teacher\.sessionVersion/);
  assert.match(route, /tx\.subject\.findFirst/);
  assert.match(route, /tx\.googleDriveConnection\.findUnique/);
  assert.doesNotMatch(route, /\bprisma\s*\./);
});
