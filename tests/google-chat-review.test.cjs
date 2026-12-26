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

test("Google Chat membership sync, removal, deleted-Space cleanup and token refresh use school-scoped DB phases", () => {
  const library = read("src/lib/google-chat.ts");
  const syncStart = library.indexOf("export async function syncGoogleChatEnrollment");
  const syncEnd = library.indexOf("export async function removeGoogleChatEnrollment", syncStart);
  const removeStart = syncEnd;
  const removeEnd = library.indexOf("export async function removeGoogleChatSubjectMembers", removeStart);
  const subjectStart = removeEnd;
  const tokenStart = library.indexOf("export async function googleChatAccessToken");
  const tokenEnd = library.indexOf("export async function googleChatRequest", tokenStart);
  const liveStart = library.indexOf("export async function getLiveGoogleChatSpace");
  const liveEnd = syncStart;

  assert.ok(syncStart >= 0 && syncEnd > syncStart);
  assert.ok(removeStart >= 0 && removeEnd > removeStart);
  assert.ok(subjectStart >= 0 && library.indexOf("\n}", subjectStart) > subjectStart);
  const sync = library.slice(syncStart, syncEnd);
  const removal = library.slice(removeStart, removeEnd);
  const removeSubject = library.slice(subjectStart);
  const tokenRefresh = library.slice(tokenStart, tokenEnd);
  const liveSpace = library.slice(liveStart, liveEnd);

  for (const [name, source] of [
    ["enrollment sync", sync],
    ["enrollment removal", removal],
    ["subject removal", removeSubject],
    ["token refresh", tokenRefresh],
    ["deleted-space cleanup", liveSpace]
  ]) {
    assert.ok(source.includes("withSchoolContextTransaction"), name + " must use school-scoped DB access.");
    assert.equal(source.includes("prisma."), false, name + " must not escape through the root Prisma client.");
  }

  assert.ok(sync.includes("googleChatMembershipSync.upsert"));
  assert.ok(sync.includes("googleChatMembershipSync.update"));
  assert.ok(sync.includes("googleChatRequest"));
  assert.ok(removal.includes("googleChatMembershipSync.findFirst"));
  assert.ok(removal.includes("googleChatMembershipSync.update"));
  assert.ok(removeSubject.includes("googleChatMembershipSync.findMany"));
  assert.ok(tokenRefresh.includes("withSchoolContextTransaction(connection.schoolId"));
  assert.ok(tokenRefresh.includes("transaction.googleChatConnection.update"));
  assert.ok(liveSpace.includes("transaction.googleChatSpace.deleteMany"));
  assert.ok(liveSpace.includes("transaction.googleChatMembershipSync.updateMany"));
  assert.ok(library.includes('import type { Prisma } from "@/generated/prisma/client"'));
  assert.doesNotMatch(library, /from "@\/lib\/prisma"/);
});

test("Google Chat roster and Space provisioning use school-scoped database phases", () => {
  const provisioning = read("src/lib/google-chat-provisioning.ts");
  const rosterStart = provisioning.indexOf("export async function syncGoogleChatSubjectRoster");
  const provisionStart = provisioning.indexOf("export async function provisionGoogleChatSpaceForSubject");
  const studentStart = provisioning.indexOf("export async function syncGoogleChatMembershipsForStudent");
  assert.ok(rosterStart >= 0 && provisionStart > rosterStart && studentStart > provisionStart);

  const roster = provisioning.slice(rosterStart, provisionStart);
  const provision = provisioning.slice(provisionStart, studentStart);
  const studentRetry = provisioning.slice(studentStart);
  for (const [name, source] of [
    ["roster inventory", roster],
    ["new Space provisioning", provision],
    ["student membership retry", studentRetry]
  ]) {
    assert.ok(source.includes("withSchoolContextTransaction"), name + " must use school-scoped DB access.");
    assert.equal(source.includes("prisma."), false, name + " must not access tenant models through root Prisma.");
  }

  assert.ok(roster.includes("transaction.enrollment.count"));
  assert.ok(roster.includes("transaction.enrollment.findMany"));
  assert.ok(provision.includes("transaction.subject.findFirst"));
  assert.ok(provision.includes("transaction.googleChatConnection.findUnique"));
  assert.ok(provision.includes("transaction.googleChatSpace.create"));
  assert.ok(studentRetry.includes("transaction.enrollment.findMany"));

  const apiCreate = provision.indexOf('googleChatRequest<ChatSpace>(token, "spaces"');
  const persist = provision.indexOf("transaction.googleChatSpace.create");
  assert.ok(apiCreate >= 0 && persist > apiCreate,
    "Google Chat Space API creation must finish before the school-scoped DB insert starts.");
});

test("teacher Google Chat Space verification, replacement and manual sync use the locked teacher principal", () => {
  const routes = [
    "src/app/api/teacher/google-chat/subjects/[subjectId]/space/route.ts",
    "src/app/api/teacher/google-chat/subjects/[subjectId]/sync/route.ts"
  ];
  for (const file of routes) {
    const source = read(file);
    assert.ok(source.includes("withSchoolPrincipalContextTransaction"), file);
    assert.ok(source.includes("sessionVersion: teacher.sessionVersion"), file);
    for (const model of ["subject", "googleChatConnection", "googleChatSpace", "googleChatMembershipSync", "enrollment"]) {
      assert.equal(source.includes(`prisma.${model}.`), false,
        file + " must not issue root-Prisma tenant model queries for " + model + ".");
    }
    assert.ok(source.includes("withTeacherContext"), file);
  }

  const space = read(routes[0]);
  const sync = read(routes[1]);
  assert.ok(space.includes("transaction.googleChatSpace.deleteMany"));
  assert.ok(space.includes("transaction.googleChatMembershipSync.updateMany"));
  assert.ok(space.includes("transaction.googleChatSpace.create"));
  assert.ok(sync.includes("transaction.enrollment.findMany"));
  assert.ok(sync.includes("transaction.enrollment.count"));
  assert.ok(sync.includes("googleChatAccessToken(connection)"));
  assert.ok(sync.includes("getLiveGoogleChatSpace"));
});

test("Google Chat Space listing and class-chat directory use locked tenant principals", () => {
  const routes = [
    "src/app/api/teacher/google-chat/spaces/route.ts",
    "src/app/api/class-chats/route.ts"
  ];
  for (const file of routes) {
    const source = read(file);
    assert.ok(source.includes("withSchoolPrincipalContextTransaction"), file);
    assert.ok(source.includes("sessionVersion: teacher.sessionVersion") || source.includes("sessionVersion: user.sessionVersion"), file);
    for (const model of ["googleChatConnection", "googleChatSpace", "subject", "enrollment"]) {
      assert.equal(source.includes(`prisma.${model}.`), false,
        file + " must not access " + model + " through root Prisma.");
    }
  }

  const classes = read(routes[1]);
  assert.ok(classes.includes("transaction.subject.findMany"));
  assert.ok(classes.includes("transaction.enrollment.findMany"));
  assert.ok(classes.includes("transaction.googleChatSpace.update"));
  assert.ok(classes.includes("googleChatAccessToken(connection)"));
  assert.ok(classes.includes("googleChatRequest"));
});

test("teacher Google Chat connection status and disconnect use the locked session generation", () => {
  const source = read("src/app/api/teacher/google-chat/connection/route.ts");
  assert.ok(source.includes("withSchoolPrincipalContextTransaction"));
  assert.ok(source.includes("sessionVersion: teacher.sessionVersion"));
  assert.ok(source.includes("transaction.googleChatConnection.findUnique"));
  assert.ok(source.includes("transaction.googleChatConnection.deleteMany"));
  assert.equal(source.includes("prisma.googleChatConnection."), false);
});
