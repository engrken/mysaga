const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");

const root = path.resolve(__dirname, "..");
const read = relative => fs.readFileSync(path.join(root, relative), "utf8");
const exists = relative => fs.existsSync(path.join(root, relative));

const requiredSpaceScopes = [
  "https://www.googleapis.com/auth/chat.spaces.readonly",
  "https://www.googleapis.com/auth/chat.memberships",
  "https://www.googleapis.com/auth/chat.spaces.create"
];

test("teacher Google Chat OAuth requests only Space and membership administration scopes", () => {
  const scopes = read("src/lib/google-chat-scopes.ts");
  const oauth = read("src/lib/google-chat.ts");
  assert.match(scopes, /GOOGLE_CHAT_ADMIN_SCOPES/);
  assert.match(scopes, /GOOGLE_CHAT_IDENTITY_SCOPES/);
  for (const scope of requiredSpaceScopes) assert.ok(scopes.includes(scope));
  const liveScopeContract = scopes.split("export const GOOGLE_CHAT_RETIRED_MESSAGE_SCOPES")[0];
  assert.doesNotMatch(liveScopeContract, /chat\.messages\.create|GOOGLE_CHAT_STUDENT_SCOPES|messagesCreate/);
  assert.match(scopes, /GOOGLE_CHAT_RETIRED_MESSAGE_SCOPES/);
  assert.match(scopes, /hasApprovedGoogleChatScopes/);
  assert.match(oauth, /GOOGLE_CHAT_ADMIN_SCOPES/);
  assert.match(oauth, /include_granted_scopes: "false"/);
  assert.doesNotMatch(oauth, /spaces\.messages|messagesCreate|chat\.messages\.create/);
});

test("Google Chat Space administration retains create, list, link, status, sync, and unlink controls", () => {
  const library = read("src/lib/google-chat.ts");
  const scopes = read("src/lib/google-chat-scopes.ts");
  const list = read("src/app/api/teacher/google-chat/spaces/route.ts");
  const space = read("src/app/api/teacher/google-chat/subjects/[subjectId]/space/route.ts");
  const sync = read("src/app/api/teacher/google-chat/subjects/[subjectId]/sync/route.ts");
  const controls = read("src/components/GoogleChatControls.tsx");
  const connectionStatus = read("src/app/api/teacher/google-chat/connection/route.ts");
  const scopeHelpers = read("src/lib/google-chat-scopes.ts");
  assert.match(scopes, /chat\.spaces\.readonly/);
  assert.match(scopes, /chat\.memberships/);
  assert.match(scopes, /chat\.spaces\.create/);
  assert.match(library, /syncGoogleChatEnrollment/);
  assert.match(library, /removeGoogleChatEnrollment/);
  assert.match(library, /getLiveGoogleChatSpace/);
  assert.match(list, /GOOGLE_CHAT_SCOPE\.spacesReadonly/);
  assert.match(space, /GOOGLE_CHAT_SCOPE\.spacesCreate/);
  assert.match(space, /syncGoogleChatSubjectRoster/);
  assert.match(space, /transaction\.googleChatSpace\.deleteMany|googleChatSpace\.deleteMany/);
  assert.match(sync, /GOOGLE_CHAT_SCOPE\.memberships/);
  assert.match(sync, /missingGoogleAccounts/);
  assert.match(controls, /Create class Space/);
  assert.match(controls, /Refresh existing Spaces/);
  assert.match(controls, /Link selected Space/);
  assert.match(controls, /Sync members/);
  assert.match(controls, /Reconnect Google account/);
  assert.doesNotMatch(controls, /chat\.messages\.create/);
  assert.match(scopeHelpers, /hasApprovedGoogleChatScopes/);
  assert.match(scopeHelpers, /hasOnlyGoogleChatScopes/);
  assert.match(connectionStatus, /scopeCleanupRequired/);
  assert.match(connectionStatus, /retiredMessageScopePresent/);
  assert.match(controls, /Google Account Security Settings/);
  assert.match(controls, /reconnect Google Drive afterward/);
  assert.match(controls, /does not revoke Google/);
  assert.equal(connectionStatus.includes("oauth2.googleapis.com/revoke"), false);
});

test("new class creation best-effort provisions a class Space and never blocks SAGA class creation", () => {
  const route = read("src/app/api/teacher/subjects/route.ts");
  const provisioning = read("src/lib/google-chat-provisioning.ts");
  assert.match(route, /provisionGoogleChatSpaceForSubject/);
  assert.match(route, /catch \{[\s\S]*?provider-unavailable/);
  assert.match(route, /status: 201/);
  assert.match(provisioning, /GOOGLE_CHAT_ADMIN_SCOPES/);
  assert.match(provisioning, /googleChatSpace\.create/);
  assert.match(provisioning, /syncGoogleChatSubjectRoster/);
  assert.match(provisioning, /missingVerifiedAccounts/);
  assert.match(provisioning, /missingGoogleAccounts/);
});

test("Google Chat invitations use only same-school verified linked Google identities", () => {
  const library = read("src/lib/google-chat.ts");
  const provisioning = read("src/lib/google-chat-provisioning.ts");
  const identityLink = read("src/lib/google-auth.ts");
  assert.match(library, /googleIdentity:\s*\{\s*select:\s*\{\s*schoolId:\s*true,\s*googleSubject:\s*true,\s*googleEmail:\s*true,\s*emailVerifiedAt:\s*true\s*\}\s*\}/);
  assert.match(library, /missing-google-identity/);
  assert.match(library, /identity\.schoolId !== schoolId/);
  assert.match(library, /identity\.googleEmail\.trim\(\)\.toLowerCase\(\)/);
  assert.match(provisioning, /emailVerifiedAt: \{ not: null \}/);
  assert.match(provisioning, /googleIdentity: \{ is: \{ schoolId \} \}/);
  assert.match(identityLink, /syncGoogleChatMembershipsForStudent/);
  assert.match(provisioning, /take: 30/);
  assert.match(provisioning, /offset \+= 5/);
});

test("Google Chat hub provides a trusted external launch and separate teacher controls", () => {
  const hub = read("src/components/GoogleChatHub.tsx");
  const classChats = read("src/components/ClassChatsHub.tsx");
  assert.match(hub, /Open in Google Chat/);
  assert.match(hub, /target="_blank"/);
  assert.match(hub, /rel="noopener noreferrer"/);
  assert.match(hub, /url\.protocol !== "https:"/);
  assert.match(hub, /chat\.google\.com/);
  assert.match(hub, /role === "TEACHER"/);
  assert.match(hub, /<GoogleChatControls/);
  assert.match(classChats, /PortalChatHub/);
  assert.doesNotMatch(classChats, /GoogleChatMessages|GoogleChatClassInbox/);
});

test("student Chat OAuth and in-app Google message sending have no remaining routes or schema", () => {
  const schema = read("prisma/schema.prisma");
  const callback = read("src/app/api/integrations/google/callback/route.ts");
  assert.doesNotMatch(schema, /GoogleChatStudentConnection/);
  assert.doesNotMatch(callback, /google-chat-student-oauth|GoogleChatStudent/);
  assert.equal(exists("src/lib/google-chat-student.ts"), false);
  assert.equal(exists("src/app/api/student/google-chat/connect/route.ts"), false);
  assert.equal(exists("src/app/api/student/google-chat/connection/route.ts"), false);
  assert.equal(exists("src/app/api/class-chats/[subjectId]/google-messages/route.ts"), false);
  assert.equal(exists("src/components/GoogleChatMessages.tsx"), false);
});

test("Vercel Git-triggered deployments remain disabled for every branch", () => {
  const config = JSON.parse(read("vercel.json"));
  assert.equal(config.git.deploymentEnabled["**"], false);
  assert.equal(config.git.deploymentEnabled.main, false);
  assert.equal(config.git.deploymentEnabled["qa-preview"], false);
});
