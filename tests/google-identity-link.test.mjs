import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");

test("student identity-only link uses isolated signed state, nonce and PKCE with identity scopes only", () => {
  const auth = read("../src/lib/google-auth.ts");
  const start = auth.indexOf("export async function createGoogleIdentityLinkOAuthUrl");
  const finish = auth.indexOf("export async function completeGoogleIdentityLinkOAuth", start);
  assert.ok(start >= 0 && finish > start);
  const initiation = auth.slice(start, finish);
  assert.match(initiation, /purpose: "google-identity-link"/);
  assert.match(initiation, /IDENTITY_LINK_NONCE_COOKIE/);
  assert.match(initiation, /IDENTITY_LINK_VERIFIER_COOKIE/);
  assert.match(initiation, /scope: "openid email profile"/);
  assert.match(initiation, /code_challenge_method: "S256"/);
  assert.doesNotMatch(initiation, /drive\.file|drive\.readonly|chat\.messages/);
});

test("identity-only callback requires the same active student session and exact verified SAGA email", () => {
  const auth = read("../src/lib/google-auth.ts");
  const start = auth.indexOf("export async function completeGoogleIdentityLinkOAuth");
  assert.ok(start >= 0);
  const linkFlow = auth.slice(start);
  assert.match(linkFlow, /identity\.email_verified !== true/);
  assert.match(linkFlow, /statePayload\.userId/);
  assert.match(linkFlow, /sessionStudent\.id !== statePayload\.userId/);
  assert.match(linkFlow, /sessionStudent\.schoolId !== statePayload\.schoolId/);
  assert.match(linkFlow, /student\.email\.trim\(\)\.toLowerCase\(\) !== email/);
  assert.match(linkFlow, /sessionStudent\.email\.trim\(\)\.toLowerCase\(\) !== email/);
  assert.match(linkFlow, /disabledAt: null/);
  assert.match(linkFlow, /emailVerifiedAt: \{ not: null \}/);
});

test("identity-only link rejects cross-user and already-linked Google identities", () => {
  const auth = read("../src/lib/google-auth.ts");
  const linkFlow = auth.slice(auth.indexOf("export async function completeGoogleIdentityLinkOAuth"));
  assert.match(linkFlow, /schoolId_googleSubject/);
  assert.match(linkFlow, /bySubject\.userId !== student\.id/);
  assert.match(linkFlow, /byUser\.googleSubject !== identity\.sub/);
  assert.match(linkFlow, /identity-conflict/);
  assert.match(linkFlow, /identity-already-linked/);
  assert.match(linkFlow, /tx\.googleIdentity\.upsert/);
});

test("identity-only flow never invokes Drive synchronization, permission grants or Drive API calls", () => {
  const auth = read("../src/lib/google-auth.ts");
  const linkFlow = auth.slice(auth.indexOf("export async function completeGoogleIdentityLinkOAuth"));
  assert.doesNotMatch(linkFlow, /\b(?:syncStudentClassMaterialDrivePermissionsIfDue|syncStudentClassMaterialDrivePermissions|grantGoogleDriveFileReaderAccess|googleDriveRequest)\s*\(/);
});

test("student identity link route and profile panel are authenticated and separate from Drive linking", () => {
  const statusRoute = read("../src/app/api/student/google-identity/route.ts");
  const connectRoute = read("../src/app/api/student/google-identity/connect/route.ts");
  const panel = read("../src/components/student-portal/StudentGoogleIdentityLink.tsx");
  const portal = read("../src/components/Portal.tsx");
  assert.match(statusRoute, /requireRole\("STUDENT"\)/);
  assert.match(statusRoute, /googleIdentity\.findUnique/);
  assert.match(connectRoute, /requireRole\("STUDENT"\)/);
  assert.match(connectRoute, /checkAuthThrottle/);
  assert.match(panel, /Link my Google account/);
  assert.match(panel, /does not connect Google Drive/);
  assert.match(panel, /google-identity\/connect/);
  assert.match(portal, /StudentGoogleIdentityLink/);
});

test("existing Google callback routes identity-only state without changing ordinary sign-in", () => {
  const callback = read("../src/app/api/auth/google/callback/route.ts");
  assert.match(callback, /isGoogleIdentityLinkOAuthState/);
  assert.match(callback, /completeGoogleIdentityLinkOAuth/);
  assert.match(callback, /completeGoogleSignInOAuth/);
  assert.ok(callback.includes("const result = identityLinkState"));
});


test("unlinked regular students receive a session-dismissible Google identity reminder", () => {
  const notice = read("../src/components/student-portal/StudentGoogleIdentityNotice.tsx");
  const portal = read("../src/components/Portal.tsx");
  assert.match(notice, /fetch\("\/api\/student\/google-identity"/);
  assert.match(notice, /if \(!active \|\| !status \|\| status\.linked\) return/);
  assert.match(notice, /sessionStorage\.getItem/);
  assert.match(notice, /sessionStorage\.setItem/);
  assert.match(notice, /Remind me later/);
  assert.match(notice, /Link Google account/);
  assert.match(notice, /api\/student\/google-identity\/connect/);
  assert.match(notice, /does not connect your Google Drive/);
  assert.match(portal, /!teacher && !user\.isDemo && <StudentGoogleIdentityNotice/);
  assert.doesNotMatch(notice, /drive\.file|drive\.readonly|chat\.messages/);
});


test("Google identity linking and status reads use the current school principal without root Prisma", () => {
  const auth = read("../src/lib/google-auth.ts");
  const statusRoute = read("../src/app/api/student/google-identity/route.ts");
  const start = auth.indexOf("export async function completeGoogleIdentityLinkOAuth");
  const linkFlow = auth.slice(start);
  assert.doesNotMatch(auth, /\bprisma\./);
  assert.ok(linkFlow.includes("withSchoolPrincipalContextTransaction"));
  assert.ok(linkFlow.includes("tx.googleIdentity.upsert"));
  assert.ok(linkFlow.includes("tx.auditEvent.create"));
  assert.doesNotMatch(statusRoute, /\bprisma\./);
  assert.ok(statusRoute.includes("withSchoolPrincipalContextTransaction"));
});
