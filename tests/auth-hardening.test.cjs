const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const root = path.resolve(__dirname, "..");
const read = relative => fs.readFileSync(path.join(root, relative), "utf8");

test("repeated failed sign-ins trigger email OTP step-up for verified accounts", () => {
  const route = read("src/app/api/auth/login/route.ts");
  const limiter = read("src/lib/rate-limit.ts");
  assert.match(route, /login-fail:/);
  assert.match(route, /checkAuthThrottle\([\s\S]*?10,[\s\S]*?"identity"/);
  assert.match(route, /getAuthThrottleState/);
  assert.match(route, /failedLoginThrottle\.attempts >= 10/);
  assert.match(route, /requiresFreshEmailVerification/);
  assert.match(route, /clearAuthThrottle\(failedLoginThrottle\.key\)/);
  assert.match(limiter, /scope === "identity" \? "all-networks"/);
});

test("risk-based OTP does not replace the existing manager or unverified-user OTP checks", () => {
  const route = read("src/app/api/auth/login/route.ts");
  assert.match(route, /!user\.emailVerifiedAt \|\| manager \|\| failedLoginThrottle\.attempts >= 10/);
  assert.match(route, /issueEmailChallenge\(binding, user\.email\)/);
  assert.match(route, /consumeEmailChallenge\(challengeTx, binding, challengeId, code\)/);
  assert.match(route, /sign-in-email:\$\{user\.id\}/);
});

test("failed password attempts are tracked only after resolving a same-school account", () => {
  const route = read("src/app/api/auth/login/route.ts");
  assert.ok(route.indexOf("const user = identity.type") < route.indexOf("login-fail:"));
  assert.match(route, /login-fail:\$\{user\.schoolId\}:\$\{user\.id\}/);
  assert.match(route, /identity\.type !== "STUDENT_ID" \|\| user\.role === "STUDENT"/);
});


test("login OTP consumption is bound to the exact challenge inside the school login transaction", () => {
  const route = read("src/app/api/auth/login/route.ts");
  assert.match(route, /emailChallengeBindingHash\(binding\)/);
  assert.match(route, /withPublicLoginSchoolContextTransaction\(user\.schoolId/);
  assert.match(route, /withPublicEmailChallengeContextInTransaction\(tx/);
  assert.match(route, /consumeEmailChallenge\(challengeTx, binding, challengeId, code\)/);
  assert.doesNotMatch(route, /\bprisma\./);
});

test("profile email change reads and updates the account under the school principal transaction", () => {
  const route = read("src/app/api/profile/email-change/route.ts");
  assert.match(route, /withSchoolPrincipalContextTransaction/);
  assert.match(route, /withPublicEmailChallengeContextInTransaction/);
  assert.match(route, /consumeEmailChallenge\(challengeTx, binding/);
  assert.match(route, /tx\.passwordResetToken\.deleteMany/);
  assert.match(route, /tx\.emailChangeToken\.deleteMany/);
  assert.doesNotMatch(route, /\bprisma\./);
});
