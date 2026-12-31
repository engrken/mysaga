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


test("student Google identity status is read in a revalidated school-principal transaction", () => {
  const route = read("../src/app/api/student/google-identity/route.ts");
  assert.ok(route.includes("withSchoolPrincipalContextTransaction"));
  assert.ok(route.includes("id: student.id"));
  assert.ok(route.includes("schoolId: student.schoolId"));
  assert.ok(route.includes('role: "STUDENT"'));
  assert.ok(route.includes("tx.googleIdentity.findFirst"));
  assert.ok(route.includes("userId: student.id"));
  assert.ok(route.includes("SchoolPrincipalContextError"));
  assert.doesNotMatch(route, /prisma\./);
  assert.match(route, /Cache-Control": "private, no-store, max-age=0"/);
});

test("public Google class-invitation completion uses exact tenant and student transaction contexts", () => {
  const auth = read("../src/lib/google-auth.ts");
  const start = auth.indexOf("async function completeGoogleClassInvitationOAuth");
  const end = auth.indexOf("export async function completeGoogleSignInOAuth", start);
  assert.ok(start >= 0 && end > start, "Class-invitation completion must remain isolated for authorization review.");
  const callback = auth.slice(start, end);
  const context = callback.indexOf("withPublicGoogleClassInvitationContextTransaction(");
  const schoolLock = callback.indexOf('FROM "School"');
  const subjectLock = callback.indexOf('FROM "Subject"');
  const now = callback.indexOf("const now = new Date()", subjectLock);
  const directoryLock = callback.indexOf('FROM "StudentDirectory"');
  const userLock = callback.indexOf('FROM "User"');
  const userContext = callback.indexOf("withPublicClassInvitationUserContextInTransaction(");
  const identityWrite = callback.indexOf("userTx.googleIdentity.upsert(");
  const enrollment = callback.indexOf("enrollVerifiedStudentInTransaction(");
  assert.ok(context >= 0 && schoolLock > context && subjectLock > schoolLock &&
    now > subjectLock && directoryLock > now && userLock > directoryLock &&
    userContext > userLock && identityWrite > userContext && enrollment > identityWrite,
    "Invitation, school, directory, User and user-scoped identity/enrollment operations must stay ordered in one transaction.");
  assert.match(callback, /FOR SHARE/);
  assert.match(callback, /FOR UPDATE/);
  assert.match(callback, /invitationHash: invitation\.inviteHash/);
  assert.match(callback, /schoolId,\s*email,\s*studentNumber/);
  assert.match(callback, /lockedUsers\.length !== 1/);
  assert.doesNotMatch(callback, /prisma\.\$transaction/);
});
