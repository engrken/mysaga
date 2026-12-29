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
