const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");

const root = path.resolve(__dirname, "..");
const read = relative => fs.readFileSync(path.join(root, relative), "utf8");
const exists = relative => fs.existsSync(path.join(root, relative));

test("Portal Chat client and API are completely decoupled from Google Chat", () => {
  const component = read("src/components/PortalChatInbox.tsx");
  const hub = read("src/components/ClassChatsHub.tsx");
  const route = read("src/app/api/class-chats/route.ts");
  const messages = read("src/app/api/class-chats/[subjectId]/messages/route.ts");
  assert.match(hub, /PortalChatInbox/);
  assert.doesNotMatch(component, /GoogleChat|googleChat|google-chat|google-messages/);
  assert.doesNotMatch(route, /GoogleChat|googleChat|google-chat|google-messages/);
  assert.match(messages, /findClassChatAccess\(subjectId\)/);
  assert.doesNotMatch(messages, /googleChatAccessToken|googleChatRequest|chat\.messages/);
});

test("the active teacher Google OAuth grant contains only Space and membership management", () => {
  const scopes = read("src/lib/google-chat-scopes.ts");
  const oauth = read("src/lib/google-chat.ts");
  assert.match(scopes, /chat\.spaces\.readonly/);
  assert.match(scopes, /chat\.memberships/);
  assert.match(scopes, /chat\.spaces\.create/);
  assert.doesNotMatch(scopes, /messagesCreate|chat\.messages/);
  assert.doesNotMatch(scopes, /GOOGLE_CHAT_STUDENT_SCOPES/);
  assert.match(oauth, /GOOGLE_CHAT_ADMIN_SCOPES/);
  assert.match(oauth, /hasGoogleChatScopes\(tokens\.scope, GOOGLE_SCOPES\)/);
  assert.doesNotMatch(oauth, /chat\.messages/);
});

test("student Google Chat messaging OAuth and send-only Portal endpoints are retired without deleting legacy records", () => {
  const schema = read("prisma/schema.prisma");
  const callback = read("src/app/api/integrations/google/callback/route.ts");
  assert.match(schema, /model GoogleChatStudentConnection \{/);
  assert.doesNotMatch(callback, /google-chat-student-oauth|completeGoogleChatStudentOAuth/);
  for (const file of [
    "src/lib/google-chat-student.ts",
    "src/app/api/student/google-chat/connect/route.ts",
    "src/app/api/student/google-chat/connection/route.ts",
    "src/app/api/class-chats/[subjectId]/google-messages/route.ts",
    "src/components/GoogleChatMessages.tsx",
    "src/components/GoogleChatClassInbox.tsx"
  ]) assert.equal(exists(file), false, file + " should not be an active messaging path");
});

test("the native Portal Chat UI and storage use authenticated class-scoped R2 attachments", () => {
  const component = read("src/components/PortalChatInbox.tsx");
  const route = read("src/app/api/class-chats/[subjectId]/messages/route.ts");
  const upload = read("src/app/api/class-chats/[subjectId]/attachments/upload-url/route.ts");
  const download = read("src/app/api/class-chats/[subjectId]/messages/[messageId]/attachment/route.ts");
  assert.match(component, /attachments\/upload-url/);
  assert.match(component, /method: "PUT"/);
  assert.match(component, /messages/);
  assert.match(route, /HeadObjectCommand/);
  assert.match(route, /fileKey/);
  assert.match(upload, /getSignedUrl/);
  assert.match(download, /GetObjectCommand/);
  assert.match(download, /findClassChatAccess\(subjectId\)/);
});

test("Google Chat remains a separate Space manager and external launch tool", () => {
  const hub = read("src/components/GoogleChatSpacesHub.tsx");
  const controls = read("src/components/GoogleChatControls.tsx");
  const listing = read("src/app/api/google-chat/spaces/route.ts");
  assert.match(hub, /Google Chat/);
  assert.match(hub, /Open in Google Chat/);
  assert.match(hub, /target="_blank"/);
  assert.match(hub, /rel="noopener noreferrer"/);
  assert.match(hub, /<GoogleChatControls/);
  assert.match(controls, /autoProvision/);
  assert.match(controls, /Sync class members/);
  assert.match(controls, /Unlink SAGA Space/);
  assert.match(listing, /schoolId: user\.schoolId/);
  assert.match(listing, /teacherId: user\.id/);
  assert.match(listing, /studentUserId: user\.id/);
});

test("Google Chat unlinking only removes SAGA's local link and keeps remote spaces untouched", () => {
  const route = read("src/app/api/teacher/google-chat/subjects/[subjectId]/space/route.ts");
  const controls = read("src/components/GoogleChatControls.tsx");
  const deletion = route.slice(route.indexOf("export async function DELETE"));
  assert.match(deletion, /googleChatSpace\.deleteMany/);
  assert.match(deletion, /googleChatMembershipSync\.updateMany/);
  assert.doesNotMatch(deletion, /googleChatRequest|method: "DELETE"|spaces\.delete/);
  assert.match(controls, /does not delete the Google Chat Space/);
});

test("privacy and Terms describe the current separation, not the retired message-send flow", () => {
  const privacy = read("src/app/privacy/page.tsx");
  const terms = read("src/app/terms/page.tsx");
  const controls = read("src/components/GoogleChatControls.tsx");
  const guide = read("docs/google-chat-oauth-reviewer-guide.md");
  for (const value of [privacy, terms, controls, guide]) {
    assert.ok(value.includes("chat.spaces.readonly"));
    assert.ok(value.includes("chat.memberships"));
    assert.ok(value.includes("chat.spaces.create"));
  }
  for (const value of [privacy, terms, controls, guide]) {
    assert.doesNotMatch(value, /chat\.messages\.create/);
  }
  assert.match(privacy, /Native Portal Chat/);
  assert.match(privacy, /private Cloudflare R2/);
  assert.match(terms, /Portal Chat access and content/);
  assert.match(guide, /Portal Chat is the native in-app/);
});
