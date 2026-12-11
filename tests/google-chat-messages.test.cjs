const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");

const root = path.resolve(__dirname, "..");
const read = relative => fs.readFileSync(path.join(root, relative), "utf8");

test("teacher Chat OAuth requests only the four approved scopes plus identity", () => {
  const scopes = read("src/lib/google-chat-scopes.ts");
  const oauth = read("src/lib/google-chat.ts");
  for (const scope of [
    "chat.spaces.readonly",
    "chat.memberships",
    "chat.messages.create",
    "chat.spaces.create"
  ]) assert.ok(scopes.includes("https://www.googleapis.com/auth/" + scope));
  assert.match(scopes, /GOOGLE_CHAT_ADMIN_SCOPES/);
  assert.match(oauth, /GOOGLE_CHAT_IDENTITY_SCOPES/);
  assert.match(oauth, /GOOGLE_CHAT_ADMIN_SCOPES/);
  assert.match(oauth, /hasGoogleChatScopes\(tokens\.scope, GOOGLE_SCOPES\)/);
  assert.doesNotMatch(oauth, /auth\/chat\.messages["']/);
});

test("student Chat OAuth is limited to identity and message creation", () => {
  const scopes = read("src/lib/google-chat-scopes.ts");
  const oauth = read("src/lib/google-chat-student.ts");
  const connection = read("src/app/api/student/google-chat/connection/route.ts");
  assert.match(scopes, /GOOGLE_CHAT_STUDENT_SCOPES[\s\S]*messagesCreate/);
  assert.match(oauth, /GOOGLE_CHAT_STUDENT_SCOPES\.join\(" "\)/);
  assert.match(oauth, /hasGoogleChatScopes\(tokens\.scope, GOOGLE_CHAT_STUDENT_SCOPES\)/);
  assert.match(oauth, /CHAT_MESSAGES_CREATE_SCOPE/);
  assert.match(oauth, /googleEmail !== student\.email\.trim\(\)\.toLowerCase\(\)/);
  assert.match(connection, /GOOGLE_CHAT_STUDENT_SCOPES/);
  assert.doesNotMatch(oauth, /auth\/chat\.messages["']/);
});

test("Class Chat message API exposes only a scope-checked POST message-create operation", () => {
  const route = read("src/app/api/class-chats/[subjectId]/google-messages/route.ts");
  assert.match(route, /export async function POST/);
  assert.match(route, /GOOGLE_CHAT_SCOPE\.messagesCreate/);
  assert.match(route, /GOOGLE_CHAT_SCOPE\.memberships/);
  assert.match(route, /hasGoogleChatScopes/);
  assert.match(route, /method: "POST"/);
  assert.match(route, /\/messages/);
  assert.match(route, /state !== "JOINED"/);
  assert.match(route, /googleChatStudentAccessToken/);
  assert.match(route, /studentConnectionRequired: true/);
  assert.doesNotMatch(route, /export async function (GET|PATCH|DELETE)/);
  assert.doesNotMatch(route, /spaceEvents|reactions|updateMask|method: "PATCH"|method: "DELETE"/);
  assert.doesNotMatch(route, /messages\?/);
});

test("embedded Class Chats is send-only and directs reading/replies to Google Chat", () => {
  const component = read("src/components/GoogleChatMessages.tsx");
  assert.match(component, /sendMessage/);
  assert.match(component, /chat\.messages.create|message-creation permission/);
  assert.match(component, /Open the full conversation in Google Chat|Open Google Chat/);
  assert.match(component, /studentGoogleChat/);
  assert.match(component, /studentConnection/);
  assert.match(component, /google-chat-composer/);
  assert.match(component, /disconnectStudentGoogleAccount/);
  assert.match(component, /method: "DELETE"/);
  assert.match(component, /Disconnect Google Chat/);
  assert.doesNotMatch(component, /loadOlder|loadThreadReplies|reactionsOpen|saveEdit|deleteMessage|addReaction|removeReaction/);
  assert.doesNotMatch(component, /eventsSince|spaceEvents|spaces\.messages\.list|reactionsFor/);
});

test("Class Chats does not poll linked Spaces for message events or previews", () => {
  const inbox = read("src/components/GoogleChatClassInbox.tsx");
  const liveRoute = "src/app/api/class-chats/live-updates/route.ts";
  assert.match(inbox, /new URLSearchParams\(\{ academicYear, term \}\)/);\n  assert.match(inbox, /fetch\("\/api\/class-chats\?" \+ query\.toString\(\)/);
  assert.match(inbox, /<GoogleChatMessages/);
  assert.match(inbox, /Open Google Chat to read conversations/);
  assert.doesNotMatch(inbox, /live-updates|synchronizeUnselectedSpaces|setInterval|lastMessagePreview|unreadCount/);
  assert.doesNotMatch(inbox, /google-chat-live-indicator/);
  assert.match(inbox, /aria-label="Google Chat class message composer"/);
  assert.equal(fs.existsSync(path.join(root, liveRoute)), false);
  assert.match(inbox, /Open Google Chat to read conversations/);
});

test("Google Chat UI and legal disclosures list the same approved permission boundaries", () => {
  const controls = read("src/components/GoogleChatControls.tsx");
  const privacy = read("src/app/privacy/page.tsx");
  const terms = read("src/app/terms/page.tsx");
  const guide = read("docs/google-chat-oauth-reviewer-guide.md");
  for (const value of [controls, privacy, terms, guide]) {
    assert.ok(value.includes("chat.spaces.readonly"));
    assert.ok(value.includes("chat.memberships"));
    assert.ok(value.includes("chat.messages.create"));
    assert.ok(value.includes("chat.spaces.create"));
  }
  assert.match(privacy, /does not request permission to read message history/);
  assert.match(terms, /does not show message history/);
  assert.match(guide, /does \*\*not\*\* read message history/);
  assert.doesNotMatch(controls, /<code>chat\.messages<\/code>/);
});
