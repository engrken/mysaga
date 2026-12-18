const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");

const root = path.resolve(__dirname, "..");
const read = relative => fs.readFileSync(path.join(root, relative), "utf8");
const requestedChatScopes = [
  "https://www.googleapis.com/auth/chat.spaces.readonly",
  "https://www.googleapis.com/auth/chat.memberships",
  "https://www.googleapis.com/auth/chat.messages.create",
  "https://www.googleapis.com/auth/chat.spaces.create"
];

test("teacher OAuth uses only the approved Chat scopes and identity scopes", () => {
  const oauth = read("src/lib/google-chat.ts");
  const scopes = read("src/lib/google-chat-scopes.ts");
  assert.ok(oauth.includes("GOOGLE_CHAT_ADMIN_SCOPES"));
  assert.ok(oauth.includes("GOOGLE_CHAT_IDENTITY_SCOPES"));
  for (const scope of requestedChatScopes) assert.ok(scopes.includes(scope));
  assert.ok(scopes.includes("openid"));
  assert.ok(scopes.includes("https://www.googleapis.com/auth/userinfo.email"));
  assert.ok(oauth.includes('include_granted_scopes: "false"'));
  assert.ok(!oauth.includes('https://www.googleapis.com/auth/chat.messages"'));
});

test("student OAuth is separate and limited to identity plus message creation", () => {
  const student = read("src/lib/google-chat-student.ts");
  const connection = read("src/app/api/student/google-chat/connection/route.ts");
  assert.ok(student.includes("GOOGLE_CHAT_STUDENT_SCOPES"));
  assert.ok(student.includes("CHAT_MESSAGES_CREATE_SCOPE"));
  assert.ok(student.includes("googleEmail !== student.email.trim().toLowerCase()"));
  assert.ok(connection.includes("GOOGLE_CHAT_STUDENT_SCOPES"));
  assert.ok(!student.includes('https://www.googleapis.com/auth/chat.messages"'));
  assert.ok(!student.includes("chat.spaces.create"));
  assert.ok(!student.includes("chat.memberships"));
});

test("chat.spaces.readonly lists actual Spaces for the teacher selector", () => {
  const route = read("src/app/api/teacher/google-chat/spaces/route.ts");
  const controls = read("src/components/GoogleChatControls.tsx");
  assert.ok(route.includes("GOOGLE_CHAT_SCOPE.spacesReadonly"));
  assert.ok(route.includes("spaces?"));
  assert.ok(controls.includes("Refresh existing Spaces"));
  assert.ok(controls.includes("Link selected Space"));
});

test("chat.spaces.create creates and links a dedicated class Space", () => {
  const route = read("src/app/api/teacher/google-chat/subjects/[subjectId]/space/route.ts");
  const controls = read("src/components/GoogleChatControls.tsx");
  assert.ok(route.includes("GOOGLE_CHAT_SCOPE.spacesCreate"));
  assert.ok(route.includes('method: "POST"'));
  assert.ok(controls.includes("Create class Space"));
});

test("chat.memberships adds verified class members and removes tracked members", () => {
  const library = read("src/lib/google-chat.ts");
  const route = read("src/app/api/teacher/google-chat/subjects/[subjectId]/sync/route.ts");
  const roster = read("src/app/api/teacher/subjects/[subjectId]/route.ts");
  assert.ok(library.includes("GOOGLE_CHAT_SCOPE.memberships"));
  assert.ok(route.includes("GOOGLE_CHAT_SCOPE.memberships"));
  assert.ok(library.includes("${spaceName}/members"));
  assert.ok(library.includes('method: "DELETE"'));
  assert.ok(roster.includes("removeGoogleChatEnrollment(currentEnrollment.id, teacher.schoolId)"));
});

test("SAGA class announcements stay separate from Google Chat message creation", () => {
  const controls = read("src/components/GoogleChatControls.tsx");
  const privacy = read("src/app/privacy/page.tsx");
  const terms = read("src/app/terms/page.tsx");
  const announcementRoute = path.join(root, "src/app/api/teacher/google-chat/subjects/[subjectId]/announcements/route.ts");
  assert.ok(!controls.includes("sendAnnouncement"));
  assert.equal(fs.existsSync(announcementRoute), false);
  assert.ok(privacy.includes("second announcement composer"));
  assert.ok(terms.includes("second announcement composer"));
});

test("Class Chat message endpoint is a scope-checked create-only POST", () => {
  const route = read("src/app/api/class-chats/[subjectId]/google-messages/route.ts");
  assert.ok(route.includes("export async function POST"));
  assert.ok(route.includes("GOOGLE_CHAT_SCOPE.messagesCreate"));
  assert.ok(route.includes("GOOGLE_CHAT_SCOPE.memberships"));
  assert.ok(route.includes("hasGoogleChatScopes"));
  assert.ok(route.includes("state !== \"JOINED\""));
  assert.ok(!route.includes("export async function GET"));
  assert.ok(!route.includes("export async function PATCH"));
  assert.ok(!route.includes("export async function DELETE"));
  assert.ok(!route.includes("spaceEvents"));
  assert.ok(!route.includes("reactions"));
  assert.ok(!route.includes("updateMask"));
});

test("Privacy Notice and Terms describe the actual approved send-only experience", () => {
  const privacy = read("src/app/privacy/page.tsx");
  const privacyVersion = read("src/lib/privacy-notice.ts");
  const terms = read("src/app/terms/page.tsx");
  const guide = read("docs/google-chat-oauth-reviewer-guide.md");
  const controls = read("src/components/GoogleChatControls.tsx");
  for (const scope of requestedChatScopes) {
    const shortName = scope.split("/").pop();
    assert.ok(privacy.includes(shortName));
    assert.ok(terms.includes(shortName));
    assert.ok(guide.includes(scope));
    assert.ok(controls.includes(shortName));
  }
  assert.ok(privacy.includes("does not request permission to read message history"));
  assert.ok(privacy.includes("spaces.messages.list"));
  assert.ok(privacy.includes("spaces.spaceEvents.list"));
  assert.ok(terms.includes("does not show message history"));
  assert.ok(terms.includes("directly in Google Chat"));
  assert.ok(guide.includes("does **not** read message history"));
  assert.ok(privacy.includes("SAGA_PRIVACY_NOTICE_VERSION"));
  assert.ok(privacyVersion.includes('SAGA_PRIVACY_NOTICE_VERSION = "2.17"'));
  assert.ok(terms.includes("Version 2026-12-17.1"));
});

test("new Terms version is synchronized across registration and student activation", () => {
  const terms = read("src/app/terms/page.tsx");
  const registerApi = read("src/app/api/auth/register/route.ts");
  const registerPage = read("src/app/register/page.tsx");
  const activationApi = read("src/app/api/auth/reset-password/route.ts");
  const activationPage = read("src/app/reset-password/page.tsx");
  for (const source of [terms, registerApi, registerPage, activationApi, activationPage]) {
    assert.ok(source.includes("2026-12-17.1"));
  }
  assert.ok(activationApi.includes('const TERMS_VERSION = "2026-12-17.1"'));
});

test("reviewer seed creates an isolated, pre-verified teacher/student test workspace safely", () => {
  const seed = read("prisma/seed-google-chat-reviewers.ts");
  const login = read("src/app/api/auth/login/route.ts");
  assert.ok(seed.includes("SAGA Google OAuth Review Workspace"));
  assert.ok(seed.includes('email: "google.teacher@sagaportal.online"'));
  assert.ok(seed.includes('email: "google.student@sagaportal.online"'));
  assert.ok(seed.includes("bcrypt.hash(input.password, 12)"));
  assert.ok(seed.includes("tenantManagerEmail: null"));
  assert.ok(seed.includes("isSchoolAdmin: false"));
  assert.ok(seed.includes("prisma.$transaction"));
  assert.ok(seed.includes('endsWith(".neon.tech")'));
  assert.ok(seed.includes('process.env.CI === "true"'));
  assert.ok(login.includes("failedLoginThrottle.attempts >= 10"));
});

test("consumer Google credentials can create a Chat Space without externalUserAllowed", () => {
  const route = read("src/app/api/teacher/google-chat/subjects/[subjectId]/space/route.ts");
  assert.ok(route.includes("credential used in the request can't be used to create a space"));
  assert.ok(route.includes("consumerAccountDefaultSharing"));
  assert.ok(route.includes('body: JSON.stringify({ spaceType: "SPACE", displayName })'));
  assert.ok(route.includes("space.externalUserAllowed === true"));
});

test("Git-triggered Vercel deployments remain disabled for every branch", () => {
  const config = JSON.parse(read("vercel.json"));
  assert.equal(config.git.deploymentEnabled["**"], false);
  assert.equal(config.git.deploymentEnabled.main, false);
  assert.equal(config.git.deploymentEnabled["qa-preview"], false);
});

test("production build does not connect to Neon to apply schema migrations", () => {
  const pkg = JSON.parse(read("package.json"));
  assert.ok(!pkg.scripts.build.includes("prisma migrate deploy"));
  assert.ok(pkg.scripts["db:migrate"].includes("prisma migrate deploy"));
});

test("Google Chat OAuth returns users to the originating SAGA page", () => {
  const oauth = read("src/lib/google-chat.ts");
  const connect = read("src/app/api/teacher/google-chat/connect/route.ts");
  const callback = read("src/app/api/integrations/google/callback/route.ts");
  const controls = read("src/components/GoogleChatControls.tsx");
  assert.ok(oauth.includes('purpose: "google-chat-oauth"'));
  assert.ok(connect.includes("createGoogleOAuthReturnTarget"));
  assert.ok(controls.includes('searchParams.set("returnTo", returnTo)'));
  assert.ok(callback.includes("result.returnTo"));
});

test("deleted Google Chat Spaces are reconciled using the approved Space scope", () => {
  const library = read("src/lib/google-chat.ts");
  const route = read("src/app/api/teacher/google-chat/subjects/[subjectId]/space/route.ts");
  const controls = read("src/components/GoogleChatControls.tsx");
  assert.ok(library.includes("export async function getLiveGoogleChatSpace"));
  assert.ok(library.includes("input.spaceName"));
  assert.ok(library.includes("status !== 404 && status !== 410"));
  assert.ok(library.includes("transaction.googleChatSpace.deleteMany"));
  assert.ok(route.includes("getLiveGoogleChatSpace("));
  assert.ok(route.includes("deleted: true"));
  assert.ok(!controls.includes("setInterval(checkSpace"));
  assert.ok(!controls.includes('addEventListener("focus", checkSpace)'));
});

test("member sync reconciles a deleted Space instead of leaving failed invitations pending", () => {
  const sync = read("src/app/api/teacher/google-chat/subjects/[subjectId]/sync/route.ts");
  const library = read("src/lib/google-chat.ts");
  const controls = read("src/components/GoogleChatControls.tsx");
  assert.ok(sync.includes("getLiveGoogleChatSpace("));
  assert.ok(sync.includes("spaceDeleted: true"));
  assert.ok(sync.includes('result.reason === "space-deleted"'));
  assert.ok(library.includes('reason: "space-deleted"'));
  assert.ok(controls.includes("if (data.spaceDeleted)"));
});

test("replacing an inaccessible Google Chat Space requires confirmation and unlinks only SAGA", () => {
  const route = read("src/app/api/teacher/google-chat/subjects/[subjectId]/space/route.ts");
  const post = route.slice(route.indexOf("export async function POST"));
  const controls = read("src/components/GoogleChatControls.tsx");
  assert.ok(post.includes("replacementConfirmationRequired: true"));
  assert.ok(post.includes("replaceInaccessibleSpace"));
  assert.ok(post.includes("transaction.googleChatSpace.deleteMany"));
  assert.ok(controls.includes("window.confirm("));
  assert.ok(controls.includes("does NOT delete the old Google Chat Space"));
  assert.ok(controls.includes("Replace inaccessible Space"));
});


test("Google Chat class cleanup reports only memberships actually deleted for safe compensation", () => {
  const library = read("src/lib/google-chat.ts");
  const remove = library.slice(
    library.indexOf("export async function removeGoogleChatEnrollment"),
    library.indexOf("export async function removeGoogleChatSubjectMembers")
  );
  const subject = library.slice(library.indexOf("export async function removeGoogleChatSubjectMembers"));
  assert.match(remove, /let removedByProvider = false;[\s\S]*?await googleChatRequest<unknown>\(token, membershipName, \{ method: "DELETE" \}\);[\s\S]*?removedByProvider = true/);
  assert.match(remove, /catch \(error\)[\s\S]*?return \{ ok: false as const, removed: removedByProvider, error: message \}/);
  assert.match(remove, /status === 404 \|\| status === 410[\s\S]*?removed: false/);
  assert.match(subject, /const removedEnrollmentIds: string\[\] = \[\]/);
  assert.match(subject, /if \(result\.removed\) removedEnrollmentIds\.push\(record\.enrollmentId\)/);
  assert.match(subject, /if \(!result\.ok\) return \{ ok: false as const, error: result\.error, removedEnrollmentIds \}/);
});
