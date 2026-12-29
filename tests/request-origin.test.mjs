import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { isCrossOriginMutation } from "../src/lib/request-origin.ts";

const url = "https://my.sagaportal.online/api/teacher/scores";

test("allows same-origin browser mutations", () => {
  const request = new Request(url, {
    method: "POST",
    headers: { origin: "https://my.sagaportal.online", "sec-fetch-site": "same-origin" },
  });
  assert.equal(isCrossOriginMutation(request), false);
});

test("rejects a same-site sibling-subdomain mutation", () => {
  const request = new Request(url, {
    method: "POST",
    headers: { origin: "https://untrusted.sagaportal.online", "sec-fetch-site": "same-site" },
  });
  assert.equal(isCrossOriginMutation(request), true);
});

test("rejects cross-site and same-site Fetch Metadata when Origin is absent", () => {
  for (const site of ["cross-site", "same-site"]) {
    const request = new Request(url, { method: "POST", headers: { "sec-fetch-site": site } });
    assert.equal(isCrossOriginMutation(request), true);
  }
});

test("allows non-browser service calls without browser metadata and ignores safe methods", () => {
  assert.equal(isCrossOriginMutation(new Request(url, { method: "POST" })), false);
  assert.equal(isCrossOriginMutation(new Request(url, {
    method: "GET", headers: { origin: "https://untrusted.sagaportal.online" },
  })), false);
});

test("Next.js API proxy applies the origin check and retains the demo guard", () => {
  const proxy = readFileSync(new URL("../src/proxy.ts", import.meta.url), "utf8");
  assert.match(proxy, /isCrossOriginMutation\(request\)/);
  assert.match(proxy, /payload\.demo === true/);
  assert.match(proxy, /matcher: \["\/api\/:path\*"\]/);
});

test("sensitive JSON routes use explicit streamed byte caps", () => {
  const routes = [
    ["../src/app/api/auth/login/route.ts", /readJsonBodyLimited\(request, 16 \* 1024\)/],
    ["../src/app/api/auth/register/route.ts", /readJsonBodyLimited\(request, 16 \* 1024\)/],
    ["../src/app/api/auth/forgot-password/route.ts", /readJsonBodyLimited\(request, 4 \* 1024\)/],
    ["../src/app/api/auth/reset-password/route.ts", /readJsonBodyLimited\(request, 4 \* 1024\)/],
    ["../src/app/api/quick-check/route.ts", /readJsonBodyLimited\(request, 4 \* 1024\)/],
    ["../src/app/api/profile/email-change/route.ts", /readJsonBodyLimited\(request, MAX_REQUEST_BYTES\)/],
    ["../src/app/api/profile/security-otp/route.ts", /readJsonBodyLimited\(request, MAX_REQUEST_BYTES\)/],
    ["../src/app/api/auth/class-invitation/route.ts", /readJsonBodyLimited\(request, 2048\)/],
    ["../src/app/api/auth/class-invitation/join/route.ts", /readJsonBodyLimited\(request, 4096\)/],
    ["../src/app/api/auth/student-registration-name/route.ts", /readJsonBodyLimited\(request, 2048\)/],
    ["../src/app/api/auth/student-directory-request/route.ts", /readJsonBodyLimited\(request, 4096\)/],
    ["../src/app/api/profile/email-change/route.ts", /readJsonBodyLimited\(request, MAX_REQUEST_BYTES\)/],
    ["../src/app/api/profile/security-otp/route.ts", /readJsonBodyLimited\(request, MAX_REQUEST_BYTES\)/],
    ["../src/app/api/lms/live-quiz/sessions/[sessionId]/answers/route.ts", /readJsonBodyLimited\(request, 16 \* 1024\)/],
    ["../src/app/api/lms/quizzes/[id]/submit/route.ts", /readJsonBodyLimited\(request, 4 \* 1024\)/],
    ["../src/app/api/teacher/subjects/[subjectId]/bulk-scores/route.ts", /readJsonBodyLimited\(request, 2 \* 1024 \* 1024\)/],
  ];
  for (const [path, pattern] of routes) {
    const source = readFileSync(new URL(path, import.meta.url), "utf8");
    assert.match(source, pattern, path);
  }
});


test("public quick-check keeps OTP consumption and grade reads in one school identity transaction", () => {
  const route = readFileSync(new URL("../src/app/api/quick-check/route.ts", import.meta.url), "utf8");
  assert.match(route, /readJsonBodyLimited\(request, 4 \* 1024\)/);
  assert.match(route, /withPublicStudentQuickCheckContextTransaction/);
  assert.match(route, /withPublicEmailChallengeContextInTransaction/);
  assert.match(route, /emailChallengeBindingHash\(binding\)/);
  assert.match(route, /challengeTx => consumeEmailChallenge/);
  assert.match(route, /tx\.enrollment\.findMany/);
  assert.doesNotMatch(route, /prisma\.(studentSchoolRemoval|studentDirectory|user|enrollment)\./);
});
