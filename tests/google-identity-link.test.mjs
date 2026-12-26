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
  assert.ok(linkFlow.includes("identity.email_verified !== true"));
  assert.ok(linkFlow.includes("sessionStudent.id !== principal.id"));
  assert.ok(linkFlow.includes("sessionStudent.schoolId !== principal.schoolId"));
  assert.ok(linkFlow.includes("identity.email.trim().toLowerCase() !== preflight.email.trim().toLowerCase()"));
  assert.ok(linkFlow.includes("identity.email.trim().toLowerCase() !== sessionStudent.email.trim().toLowerCase()"));
  assert.ok(linkFlow.includes("student.email.trim().toLowerCase() !== email"));
  assert.ok(linkFlow.includes("disabledAt: null"));
  assert.ok(linkFlow.includes("emailVerifiedAt: { not: null }"));
  assert.ok(linkFlow.includes("sessionVersion: principal.sessionVersion"));
});

test("identity-only link rejects cross-user and already-linked Google identities", () => {
  const auth = read("../src/lib/google-auth.ts");
  const linkFlow = auth.slice(auth.indexOf("export async function completeGoogleIdentityLinkOAuth"));
  assert.ok(linkFlow.includes("schoolId_googleSubject"));
  assert.ok(linkFlow.includes("bySubject.userId !== student.id"));
  assert.ok(linkFlow.includes("byUser.googleSubject !== identityData.googleSubject"));
  assert.ok(linkFlow.includes("identity-conflict"));
  assert.ok(linkFlow.includes("identity-already-linked"));
  assert.ok(linkFlow.includes("transaction.googleIdentity.upsert"));
  assert.ok(linkFlow.includes("transaction.auditEvent.create"));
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
