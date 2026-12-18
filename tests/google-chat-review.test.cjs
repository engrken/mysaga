const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");

const root = path.resolve(__dirname, "..");
const read = relative => fs.readFileSync(path.join(root, relative), "utf8");
const exists = relative => fs.existsSync(path.join(root, relative));

test("teacher Google OAuth requests exactly the three Space-management scopes plus identity", () => {
  const oauth = read("src/lib/google-chat.ts");
  const scopes = read("src/lib/google-chat-scopes.ts");
  const required = [
    "https://www.googleapis.com/auth/chat.spaces.readonly",
    "https://www.googleapis.com/auth/chat.memberships",
    "https://www.googleapis.com/auth/chat.spaces.create"
  ];
  for (const scope of required) assert.ok(scopes.includes(scope));
  assert.doesNotMatch(scopes, /chat\.messages|GOOGLE_CHAT_STUDENT_SCOPES/);
  assert.match(scopes, /GOOGLE_CHAT_ADMIN_SCOPES/);
  assert.match(scopes, /openid/);
  assert.match(scopes, /userinfo\.email/);
  assert.match(oauth, /include_granted_scopes: "false"/);
  assert.match(oauth, /hasGoogleChatScopes\(tokens\.scope, GOOGLE_SCOPES\)/);
  assert.doesNotMatch(oauth, /chat\.messages/);
});

test("student Google Chat OAuth endpoints are retired; legacy token rows are preserved", () => {
  const schema = read("prisma/schema.prisma");
  const callback = read("src/app/api/integrations/google/callback/route.ts");
  assert.match(schema, /model GoogleChatStudentConnection \{/);
  assert.doesNotMatch(callback, /google-chat-student-oauth|completeGoogleChatStudentOAuth/);
  for (const file of [
    "src/lib/google-chat-student.ts",
    "src/app/api/student/google-chat/connect/route.ts",
    "src/app/api/student/google-chat/connection/route.ts"
  ]) assert.equal(exists(file), false, file + " should be retired");
});

test("teacher Space discovery, inspection and provisioning remain available", () => {
  const listing = read("src/app/api/teacher/google-chat/spaces/route.ts");
  const space = read("src/app/api/teacher/google-chat/subjects/[subjectId]/space/route.ts");
  const controls = read("src/components/GoogleChatControls.tsx");
  assert.match(listing, /GOOGLE_CHAT_SCOPE\.spacesReadonly/);
  assert.match(listing, /schoolId: teacher\.schoolId/);
  assert.match(space, /export async function GET/);
  assert.match(space, /getLiveGoogleChatSpace/);
  assert.match(space, /export async function POST/);
  assert.match(space, /GOOGLE_CHAT_SCOPE\.spacesCreate/);
  assert.match(controls, /Refresh existing Spaces/);
  assert.match(controls, /Create class Space/);
  assert.match(controls, /Link selected Space/);
});

test("enrollment and roster synchronization retain Google Chat membership lifecycle hooks", () => {
  const library = read("src/lib/google-chat.ts");
  const sync = read("src/app/api/teacher/google-chat/subjects/[subjectId]/sync/route.ts");
  const roster = read("src/app/api/teacher/subjects/[subjectId]/route.ts");
  assert.match(library, /GOOGLE_CHAT_SCOPE\.memberships/);
  assert.match(library, /syncGoogleChatEnrollment/);
  assert.match(library, /removeGoogleChatEnrollment/);
  assert.match(sync, /GOOGLE_CHAT_SCOPE\.memberships/);
  assert.match(sync, /result\.reason === "space-deleted"/);
  assert.match(roster, /removeGoogleChatEnrollment\(currentEnrollment\.id, teacher\.schoolId\)/);
});

test("Google Chat directory is tenant-scoped and launches the external Space safely", () => {
  const listing = read("src/app/api/google-chat/spaces/route.ts");
  const hub = read("src/components/GoogleChatSpacesHub.tsx");
  assert.match(listing, /schoolId: user\.schoolId/);
  assert.match(listing, /teacherId: user\.id/);
  assert.match(listing, /studentUserId: user\.id/);
  assert.match(listing, /trustedSpaceUri/);
  assert.match(hub, /Google Chat/);
  assert.match(hub, /Open in Google Chat/);
  assert.match(hub, /target="_blank"/);
  assert.match(hub, /rel="noopener noreferrer"/);
});

test("first-open class selection can provision a Space and start roster synchronization", () => {
  const hub = read("src/components/GoogleChatSpacesHub.tsx");
  const controls = read("src/components/GoogleChatControls.tsx");
  assert.match(hub, /autoProvision/);
  assert.match(hub, /key=\{active\.subjectId\}/);
  assert.match(controls, /initialLoadComplete/);
  assert.match(controls, /autoProvisionStarted/);
  assert.match(controls, /setMessage\("Google Chat Space created and linked to this class\." \+ syncMessage\)/);
  assert.match(controls, /processed/);
  assert.match(controls, /failed/);
  assert.match(controls, /remaining/);
});

test("SAGA Space unlink is local-only and leaves the external Space and members untouched", () => {
  const route = read("src/app/api/teacher/google-chat/subjects/[subjectId]/space/route.ts");
  const controls = read("src/components/GoogleChatControls.tsx");
  const deletion = route.slice(route.indexOf("export async function DELETE"));
  assert.match(deletion, /googleChatSpace\.deleteMany/);
  assert.match(deletion, /googleChatMembershipSync\.updateMany/);
  assert.doesNotMatch(deletion, /googleChatRequest|spaces\.delete/);
  assert.match(controls, /Unlink SAGA Space/);
  assert.match(controls, /does not delete the Google Chat Space/);
});

test("native Portal Chat and Google Chat are separated in the portal navigation", () => {
  const portal = read("src/components/Portal.tsx");
  const mobile = read("src/components/MobileBottomNavigation.tsx");
  assert.match(portal, /Portal Chat/);
  assert.match(portal, /School Announcements/);
  assert.match(portal, /Google Chat/);
  assert.match(mobile, /Portal Chat/);
});

test("privacy, Terms and reviewer guide list only Space-management scopes for Google Chat", () => {
  const values = [
    read("src/app/privacy/page.tsx"),
    read("src/app/terms/page.tsx"),
    read("docs/google-chat-oauth-reviewer-guide.md"),
    read("src/components/GoogleChatControls.tsx")
  ];
  for (const value of values) {
    assert.ok(value.includes("chat.spaces.readonly"));
    assert.ok(value.includes("chat.memberships"));
    assert.ok(value.includes("chat.spaces.create"));
    assert.doesNotMatch(value, /chat\.messages\.create/);
  }
  assert.match(values[0], /Native Portal Chat/);
  assert.match(values[0], /private Cloudflare R2/);
  assert.match(values[1], /Google Chat Space management and Portal Chat/);
  assert.match(values[2], /Portal Chat is the native in-app/);
});

test("reviewer seed still creates an isolated test school and teacher/student roster", () => {
  const seed = read("prisma/seed-google-chat-reviewers.ts");
  assert.match(seed, /SAGA Google OAuth Review Workspace/);
  assert.match(seed, /google\.teacher@sagaportal\.online/);
  assert.match(seed, /google\.student@sagaportal\.online/);
  assert.match(seed, /bcrypt\.hash\(input\.password, 12\)/);
  assert.match(seed, /prisma\.\$transaction/);
  assert.match(seed, /process\.env\.CI === "true"/);
});

test("Git-triggered Vercel deployments remain disabled and production builds do not migrate Neon", () => {
  const config = JSON.parse(read("vercel.json"));
  assert.equal(config.git.deploymentEnabled["**"], false);
  assert.equal(config.git.deploymentEnabled.main, false);
  const pkg = JSON.parse(read("package.json"));
  assert.ok(!pkg.scripts.build.includes("prisma migrate deploy"));
  assert.ok(pkg.scripts["db:migrate"].includes("prisma migrate deploy"));
});

test("Google Chat OAuth returns to the originating SAGA page", () => {
  const oauth = read("src/lib/google-chat.ts");
  const connect = read("src/app/api/teacher/google-chat/connect/route.ts");
  const callback = read("src/app/api/integrations/google/callback/route.ts");
  const controls = read("src/components/GoogleChatControls.tsx");
  assert.match(oauth, /purpose: "google-chat-oauth"/);
  assert.match(connect, /createGoogleOAuthReturnTarget/);
  assert.match(controls, /searchParams\.set\("returnTo", returnTo\)/);
  assert.match(callback, /result\.returnTo/);
});
