const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const root = path.resolve(__dirname, "..");
const read = file => fs.readFileSync(path.join(root, file), "utf8");

test("native class chat records are related to a single subject and authenticated author", () => {
  const schema = read("prisma/schema.prisma");
  const migration = read("prisma/migrations/20261206000100_saga_class_messenger/migration.sql");
  assert.match(schema, /model ClassChatMessage \{/);
  assert.match(schema, /model ClassChatReadReceipt \{/);
  assert.match(schema, /@@unique\(\[subjectId, userId\]\)/);
  assert.match(migration, /CREATE TABLE "ClassChatMessage"/);
  assert.match(migration, /CREATE TABLE "ClassChatReadReceipt"/);
  assert.match(migration, /ON DELETE CASCADE/);
});

test("class chat access is limited to the owning teacher or an enrolled same-school student", () => {
  const access = read("src/lib/class-chat-access.ts");
  assert.match(access, /user\.isDemo/);
  assert.match(access, /schoolId: user\.schoolId, teacherId: user\.id/);
  assert.match(access, /enrollments:\s*\{/);
  assert.match(access, /studentUserId: user\.id/);
  assert.match(access, /studentNumber:\s*\{ equals: user\.studentNumber\.trim\(\), mode: "insensitive" as const \}/);
});

test("message API bounds history and validates class-specific private attachments", () => {
  const route = read("src/app/api/class-chats/[subjectId]/messages/route.ts");
  const upload = read("src/app/api/class-chats/[subjectId]/attachments/upload-url/route.ts");
  const download = read("src/app/api/class-chats/[subjectId]/messages/[messageId]/attachment/route.ts");
  assert.match(route, /findClassChatAccess\(subjectId\)/);
  assert.match(route, /PAGE_SIZE = 50/);
  assert.match(route, /cursor, skip: 1/);
  assert.match(route, /nextCursor/);
  assert.match(route, /classChatReadReceipt\.upsert/);
  assert.match(route, /HeadObjectCommand/);
  assert.match(route, /class-chat-messages\/\$\{subjectId\}\/\$\{access\.user\.id\}\//);
  assert.match(upload, /max\(5 \* 1024 \* 1024\)/);
  assert.match(upload, /getSignedUrl/);
  assert.match(download, /findClassChatAccess\(subjectId\)/);
  assert.match(download, /GetObjectCommand/);
  assert.match(download, /expiresIn: 180/);
});

test("Class Chats uses a Google Chat-only two-column inbox and teacher Space controls", () => {
  const hub = read("src/components/ClassChatsHub.tsx");
  const inbox = read("src/components/GoogleChatClassInbox.tsx");
  const api = read("src/app/api/class-chats/route.ts");
  const roster = read("src/components/Portal.tsx");
  const demo = read("src/components/DemoClassChats.tsx");
  const controls = read("src/components/GoogleChatControls.tsx");
  const css = read("src/app/globals.css");
  assert.match(hub, /GoogleChatClassInbox/);
  assert.doesNotMatch(hub, /SAGA Messages|class-chat-source-tabs/);
  assert.match(inbox, /class-chats-messenger google-chat-only-inbox/);
  assert.match(inbox, /class-chat-sidebar/);
  assert.match(inbox, /Search classes/);
  assert.match(inbox, /<GoogleChatMessages/);
  assert.match(inbox, /onManageSpace/);
  assert.match(inbox, /role === "TEACHER" && spaceToolsOpen/);
  assert.doesNotMatch(inbox, /SAGA Messages|class-chat-source-tabs|classChatMessage/);
  assert.doesNotMatch(roster, /GoogleChatControls subjectId=\{detail\.id\}/);
  assert.doesNotMatch(roster, /DemoGoogleChatControls/);
  assert.match(demo, /Manage sample Google Chat Space/);
  assert.match(controls, /onSpaceChanged\?\.\(\)/);
  assert.match(api, /prisma\.subject\.findMany/);
  assert.match(api, /spaceLinked: Boolean\(space\)/);
  assert.doesNotMatch(api, /addChatSummaries|ClassChatMessage|lastMessageSender|unreadCount/);
  assert.match(css, /grid-template-columns:minmax\(250px,19\.5rem\) minmax\(0,1fr\)/);
  assert.match(css, /\.google-chat-only-inbox/);
  assert.match(css, /\.class-chat-tools-backdrop/);
  assert.match(css, /\.class-chat-tools-dialog-content/);
  assert.match(inbox, /role="dialog"/);
  assert.match(inbox, /aria-modal="true"/);
  assert.match(inbox, /Escape/);
  assert.match(inbox, /focusable/);
});

test("Google Chat conversation loads paginated history and checks live events automatically", () => {
  const component = read("src/components/GoogleChatMessages.tsx");
  const route = read("src/app/api/class-chats/[subjectId]/google-messages/route.ts");
  const inbox = read("src/components/GoogleChatClassInbox.tsx");
  assert.match(component, /loadInitial/);
  assert.match(component, /loadOlder/);
  assert.match(component, /nextPageToken/);
  assert.match(component, /prependScrollHeightRef/);
  assert.match(component, /pollEvents/);
  assert.match(component, /window\.setTimeout[\s\S]*5000/);
  assert.match(component, /document\.visibilityState !== "visible"/);
  assert.match(component, /eventPageTokenRef/);
  assert.match(component, /followLatestRef/);
  assert.match(route, /eventsSince/);
  assert.match(route, /spaceEvents/);
  assert.match(route, /messageBatchCreatedEventData/);
  assert.match(inbox, /window\.setTimeout[\s\S]*30_000/);
});
test("Privacy Notice identifies Google Chat as the current Class Chats conversation source", () => {
  const privacy = read("src/app/privacy/page.tsx");
  assert.match(privacy, /current Class Chats interface uses the linked Google Chat Space as its/);
  assert.match(privacy, /sole conversation source/);
  assert.match(privacy, /Historical SAGA-native message records/);
  assert.match(privacy, /not synchronized with Google Chat/);
  assert.match(privacy, /chat\.messages/);
});

test("legacy SAGA message routes remain membership-scoped while active inbox uses Google pagination", () => {
  const legacy = read("src/app/api/class-chats/[subjectId]/messages/route.ts");
  const google = read("src/app/api/class-chats/[subjectId]/google-messages/route.ts");
  const component = read("src/components/GoogleChatMessages.tsx");
  assert.match(legacy, /PAGE_SIZE = 50/);
  assert.match(legacy, /findClassChatAccess\(subjectId\)/);
  assert.match(legacy, /classChatReadReceipt\.upsert/);
  assert.match(google, /pageSize: "100"/);
  assert.match(google, /message.threadReply !== true/);
  assert.match(google, /pageToken/);
  assert.match(component, /loadOlder/);
  assert.match(component, /prependScrollHeightRef/);
  assert.doesNotMatch(component, /api\/class-chats\/.*\/messages(?!\/)/);
});

test("Class Chat server limits uploads to safe document and image types and rate limits abuse", () => {
  const files = read("src/lib/class-chat-files.ts");
  const messages = read("src/app/api/class-chats/[subjectId]/messages/route.ts");
  const upload = read("src/app/api/class-chats/[subjectId]/attachments/upload-url/route.ts");
  const discard = read("src/app/api/class-chats/[subjectId]/attachments/discard/route.ts");
  assert.match(files, /allowedMimeTypes/);
  assert.match(files, /resolveClassChatMimeType/);
  assert.doesNotMatch(files, /image\/svg\+xml|text\/html/);
  assert.match(messages, /checkAuthThrottle/);
  assert.match(messages, /class-chat-send/);
  assert.match(upload, /checkAuthThrottle/);
  assert.match(upload, /resolveClassChatMimeType/);
  assert.match(messages, /resolveClassChatMimeType\(attachment\.fileName, attachment\.mimeType\)/);
  assert.match(discard, /findClassChatAccess/);
  assert.match(discard, /linkedMessage/);
  assert.match(discard, /DeleteObjectCommand/);
});

test("Class Chats polls every linked class Space without persisting Google Chat messages", () => {
  const route = read("src/app/api/class-chats/route.ts");
  const live = read("src/app/api/class-chats/live-updates/route.ts");
  const inbox = read("src/components/GoogleChatClassInbox.tsx");
  assert.match(route, /prisma\.subject\.findMany/);
  assert.match(route, /spaceLinked: Boolean\(space\)/);
  assert.doesNotMatch(route, /ClassChatMessage|ClassChatReadReceipt|addChatSummaries/);
  assert.match(live, /subjectIds: z\.array/);
  assert.match(live, /spaceEvents/);
  assert.match(live, /membership\.state !== "JOINED"/);
  assert.match(live, /studentNumber/);
  assert.match(live, /endTime=/);
  assert.match(live, /cursor\?\.pageToken && !cursor\.endTime/);
  assert.match(live, /mapInBatches\(linkedSubjects, 6/);
  assert.match(inbox, /synchronizeUnselectedSpaces/);
  assert.match(inbox, /activeSubjectIdRef\.current/);
  assert.match(inbox, /schedule\(5000\)/);
  assert.match(inbox, /lastMessagePreview/);
  assert.match(inbox, /unreadCount/);
  assert.doesNotMatch(live, /prisma\.[a-zA-Z]*Message\.(create|upsert)/);
  assert.doesNotMatch(inbox, /SAGA Messages/);
});

test("Google Chat thread groups messages by sender and date with accessible responsive bubbles", () => {
  const component = read("src/components/GoogleChatMessages.tsx");
  const css = read("src/app/globals.css");
  assert.match(component, /dateDivider/);
  assert.match(component, /groupedWith/);
  assert.match(component, /<textarea/);
  assert.match(component, /event\.shiftKey/);
  assert.match(component, /aria-live="polite"/);
  assert.match(component, /google-chat-message-row/);
  assert.match(component, /google-chat-sender-avatar/);
  assert.match(css, /\.google-chat-message-row\.is-grouped/);
  assert.match(css, /\.google-chat-message-row\.is-outgoing/);
  assert.match(css, /:focus-visible/);
});

test("Google Chat composer stays visible, expands for multiline text, and exposes quick actions", () => {
  const component = read("src/components/GoogleChatMessages.tsx");
  const css = read("src/app/globals.css");
  assert.match(component, /aria-label="Send a Google Chat message"/);
  assert.match(component, /Write a message/);
  assert.match(component, /google-chat-emoji-picker/);
  assert.match(component, /google-chat-composer-tool/);
  assert.match(component, /Open Google Chat to attach files or record media/);
  assert.match(component, /google-chat-send-button/);
  assert.match(css, /\.google-chat-composer\{/);
  assert.match(css, /max-height:132px/);
  assert.match(css, /\.google-chat-send-button:disabled/);
  assert.match(css, /safe-area-inset-bottom/);
  assert.match(css, /\.google-chat-only-inbox/);
});
