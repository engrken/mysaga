const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const root = path.resolve(__dirname, "..");
const read = file => fs.readFileSync(path.join(root, file), "utf8");

test("native historical class chat records remain available under existing retention rules", () => {
  const schema = read("prisma/schema.prisma");
  const migration = read("prisma/migrations/20261206000100_saga_class_messenger/migration.sql");
  assert.match(schema, /model ClassChatMessage \{/);
  assert.match(schema, /model ClassChatReadReceipt \{/);
  assert.match(schema, /@@unique\(\[subjectId, userId\]\)/);
  assert.match(migration, /CREATE TABLE "ClassChatMessage"/);
  assert.match(migration, /CREATE TABLE "ClassChatReadReceipt"/);
  assert.match(migration, /ON DELETE CASCADE/);
});

test("historical class chat access remains limited to the owning teacher or enrolled student", () => {
  const access = read("src/lib/class-chat-access.ts");
  assert.match(access, /user\.isDemo/);
  assert.match(access, /schoolId: user\.schoolId, teacherId: user\.id/);
  assert.match(access, /enrollments:\s*\{/);
  assert.match(access, /studentUserId: user\.id/);
  assert.match(access, /studentNumber:\s*\{ equals: user\.studentNumber\.trim\(\), mode: "insensitive" as const \}/);
});

test("legacy native-message and attachment routes retain their own scoped access checks", () => {
  const route = read("src/app/api/class-chats/[subjectId]/messages/route.ts");
  const upload = read("src/app/api/class-chats/[subjectId]/attachments/upload-url/route.ts");
  const download = read("src/app/api/class-chats/[subjectId]/messages/[messageId]/attachment/route.ts");
  assert.match(route, /findClassChatAccess\(subjectId\)/);
  assert.match(route, /PAGE_SIZE = 50/);
  assert.match(route, /classChatReadReceipt\.upsert/);
  assert.match(upload, /max\(5 \* 1024 \* 1024\)/);
  assert.match(upload, /getSignedUrl/);
  assert.match(download, /findClassChatAccess\(subjectId\)/);
  assert.match(download, /GetObjectCommand/);
});

test("current Class Chats uses a two-column Google Space inbox with teacher-only Space controls", () => {
  const hub = read("src/components/ClassChatsHub.tsx");
  const inbox = read("src/components/GoogleChatClassInbox.tsx");
  const controls = read("src/components/GoogleChatControls.tsx");
  const css = read("src/app/globals.css");
  assert.match(hub, /GoogleChatClassInbox/);
  assert.doesNotMatch(hub, /SAGA Messages|class-chat-source-tabs/);
  assert.match(inbox, /class-chats-messenger google-chat-only-inbox/);
  assert.match(inbox, /class-chat-sidebar/);
  assert.match(inbox, /class-chats-messenger google-chat-only-inbox" \+ \(mobileThreadOpen \? " mobile-thread-open" : ""\)/);
  assert.match(css, /\.class-chats-messenger\.mobile-thread-open \.class-chat-conversation\{display:flex\}/);
  assert.match(inbox, /Search classes/);
  assert.match(inbox, /new URLSearchParams\(\{ academicYear, term \}\)/);
  assert.doesNotMatch(inbox, /isSameAcademicPeriod/);
  assert.match(inbox, /rosterCount} enrolled/);
  assert.match(inbox, /<GoogleChatMessages/);
  assert.match(inbox, /role === "TEACHER" && spaceToolsOpen/);
  assert.doesNotMatch(inbox, /live-updates|synchronizeUnselectedSpaces|setInterval/);
  assert.match(controls, /chat\.spaces\.readonly/);
  assert.match(controls, /chat\.memberships/);
  assert.match(controls, /chat\.messages\.create/);
  assert.match(controls, /chat\.spaces\.create/);
  assert.match(css, /\.google-chat-only-inbox/);
  assert.match(css, /\.class-chat-tools-backdrop/);
});

test("Class Chats composer creates messages only and points users to Google Chat for conversations", () => {
  const component = read("src/components/GoogleChatMessages.tsx");
  const route = read("src/app/api/class-chats/[subjectId]/google-messages/route.ts");
  assert.match(component, /sendMessage/);
  assert.match(component, /google-chat-composer/);
  assert.match(component, /Open the full conversation in Google Chat|Open Google Chat/);
  assert.match(component, /Conversation history opens in Google Chat/);
  assert.match(route, /export async function POST/);
  assert.doesNotMatch(route, /export async function (GET|PATCH|DELETE)/);
  assert.doesNotMatch(component, /loadOlder|loadThreadReplies|addReaction|removeReaction|saveEdit|deleteMessage/);
});

test("Privacy Notice and Terms document the exact send-only Class Chats feature", () => {
  const privacy = read("src/app/privacy/page.tsx");
  const terms = read("src/app/terms/page.tsx");
  assert.match(privacy, /chat\.messages\.create/);
  assert.match(privacy, /does not request permission to read message history/);
  assert.match(privacy, /does not read message contents/);
  assert.match(privacy, /Historical SAGA-native class conversation records/);
  assert.match(terms, /chat\.messages\.create/);
  assert.match(terms, /does not show message history/);
  assert.match(terms, /directly in Google Chat/);
  assert.match(terms, /Historical SAGA-native messages/);
});

test("Class Chats API scopes both teacher and student queries to the selected academic period", () => {
  const route = read("src/app/api/class-chats/route.ts");
  assert.match(route, /searchParams\.get\("academicYear"\)/);
  assert.match(route, /searchParams\.get\("term"\)/);
  assert.match(route, /academicPeriodPrismaFilter/);
  assert.match(route, /teacherId: user\.id, \.\.\.periodFilter/);
  assert.match(route, /schoolId: user\.schoolId,\s*\.\.\.periodFilter/);
  assert.match(route, /status: 400/);
});
