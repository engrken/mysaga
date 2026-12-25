import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = path => readFileSync(new URL(path, import.meta.url), "utf8");

test("Google login uses short-lived signed state, nonce, and PKCE", () => {
  const auth = read("../src/lib/google-auth.ts");
  assert.match(auth, /purpose: "google-login"/);
  assert.match(auth, /setExpirationTime\("10m"\)/);
  assert.match(auth, /code_challenge_method: "S256"/);
  assert.match(auth, /nonce,/);
  assert.match(auth, /httpOnly: true/);
  assert.match(auth, /sameSite: "lax"/);
  assert.match(auth, /nonceCookie !== statePayload\.nonce/);
  assert.match(auth, /code_verifier: verifierCookie/);
});

test("Google identity is signature-, audience-, issuer-, nonce-, and verified-email-checked", () => {
  const auth = read("../src/lib/google-auth.ts");
  for (const token of ["createRemoteJWKSet", "jwtVerify", "algorithms: [\"RS256\"]", "audience: clientId", "identity.nonce !== nonceCookie", "identity.email_verified !== true"]) {
    assert.ok(auth.includes(token), `Expected verification guard: ${token}`);
  }
});

test("Google login is school-scoped and only accepts existing active teacher/student accounts", () => {
  const auth = read("../src/lib/google-auth.ts");
  assert.match(auth, /schoolId: statePayload\.schoolId/);
  assert.match(auth, /email: \{ equals: email, mode: "insensitive" \}/);
  assert.match(auth, /\["TEACHER", "STUDENT"\]/);
  assert.match(auth, /subscriptionStatus !== "ACTIVE"/);
  assert.match(auth, /if \(!user\.emailVerifiedAt\)/);
  assert.match(auth, /email-not-verified/);
  assert.match(auth, /createSession\(/);
});

test("Google login is a login-only flow and does not request Drive or Chat scopes", () => {
  const auth = read("../src/lib/google-auth.ts");
  assert.match(auth, /scope: "openid email profile"/);
  assert.doesNotMatch(auth, /googleChatConnection|GOOGLE_SERVICE_SCOPES|drive\.file|chat\.messages/);
});

test("login page exposes Google sign-in only after selecting a school", () => {
  const page = read("../src/app/login/page.tsx");
  assert.match(page, /Continue with Google/);
  assert.match(page, /disabled=\{!schoolId \|\| busy\}/);
  assert.match(page, /new URL\("\/api\/auth\/google", window\.location\.origin\)/);
  assert.match(page, /target\.searchParams\.set\("schoolId", schoolId\)/);
});

test("class invitation Google OAuth binds invite hash and Student ID to signed PKCE state", () => {
  const auth = read("../src/lib/google-auth.ts");
  const route = read("../src/app/api/auth/google/class-invitation/route.ts");
  const callback = read("../src/app/api/auth/google/callback/route.ts");
  assert.ok(auth.includes("classInvitation: {"));
  assert.ok(auth.includes("inviteHash: classInvitation.inviteHash"));
  assert.ok(auth.includes("studentNumber: classInvitation.studentNumber.trim().toUpperCase()"));
  assert.ok(auth.includes("privacyAcknowledged: classInvitation.privacyAcknowledged"));
  assert.ok(auth.includes("termsAcknowledged: classInvitation.termsAcknowledged"));
  assert.ok(auth.includes("statePayload.classInvitation"));
  assert.ok(auth.includes("completeGoogleClassInvitationOAuth"));
  assert.ok(route.includes("privacyAcknowledged: z.literal(true)"));
  assert.ok(route.includes("termsAcknowledged: z.literal(true)"));
  assert.ok(auth.includes("invitation.privacyAcknowledged !== true"));
  assert.ok(auth.includes("invitation.termsAcknowledged !== true"));
  assert.ok(callback.includes("student-directory-mismatch"));
  assert.ok(auth.includes('scope: "openid email profile"'));
  assert.doesNotMatch(auth, /drive\.file|chat\.messages/);
});

test("first verified Google sign-in links a stable tenant-scoped subject to the existing SAGA account", () => {
  const auth = read("../src/lib/google-auth.ts");
  const schema = read("../prisma/schema.prisma");
  assert.match(schema, /model GoogleIdentity/);
  assert.match(schema, /@@unique\(\[schoolId, googleSubject\]\)/);
  assert.match(auth, /schoolId_googleSubject/);
  assert.match(auth, /email: \{ equals: email, mode: "insensitive" \}/);
  assert.match(auth, /where: \{ userId: user\.id \}/);
  assert.match(auth, /googleSubject: identity\.sub!/);
  assert.match(auth, /identity\.sub/);
  assert.match(auth, /identity-already-linked/);
  assert.match(auth, /identity-conflict/);
  assert.match(auth, /syncStudentClassMaterialDrivePermissions/);
});


test("Google login and Google-first invitation use bounded read-only bootstrap and exact principal writes", () => {
  const auth = read("../src/lib/google-auth.ts");
  const inviteRoute = read("../src/app/api/auth/google/class-invitation/route.ts");
  const context = read("../src/lib/tenant-context.ts");
  const core = read("../src/lib/tenant-context-core.ts");
  assert.doesNotMatch(auth, /\\bprisma\\./);
  assert.ok(auth.includes("emailChallengeBindingHash"));
  assert.ok(auth.includes("findPublicGoogleLoginCandidate"));
  assert.ok(auth.includes("withSchoolPrincipalContextTransaction"));
  assert.ok(auth.includes("withPublicClassInvitationRegistrationContextTransaction"));
  assert.ok(auth.includes("withPublicClassInvitationUserContextInTransaction"));
  assert.doesNotMatch(inviteRoute, /\\bprisma\\./);
  assert.ok(inviteRoute.includes("findPublicClassInvitation(inviteHash)"));
  assert.ok(inviteRoute.includes("findPublicClassInvitationStudentNumberCandidate"));
  assert.ok(context.includes("SET TRANSACTION READ ONLY"));
  assert.ok(context.includes("TENANT_CONTEXT_SETTING_NAMES.publicGoogleLoginBindingHash"));
  assert.ok(context.includes("TENANT_CONTEXT_SETTING_NAMES.publicClassInvitationStudentNumber"));
  assert.ok(core.includes("app.current_public_google_login_binding_hash"));
  assert.ok(core.includes("app.current_public_class_invitation_student_number"));
});
