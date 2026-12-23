const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const root = path.resolve(__dirname, "..");
const read = file => fs.readFileSync(path.join(root, file), "utf8");
const exists = file => fs.existsSync(path.join(root, file));

test("Portal Chat has tenant-scoped class-only relationships for messages and interactions", () => {
  const schema = read("prisma/schema.prisma");
  const migration = read("prisma/migrations/20261223000200_portal_chat_upgrade_foundation/migration.sql");
  const access = read("src/lib/class-chat-access.ts");
  assert.match(schema, /model ClassChatMessage \{/);
  assert.match(schema, /model ClassChatMessageReaction \{/);
  assert.match(schema, /model ClassChatMessagePin \{/);
  assert.match(schema, /replyToMessageId\s+String\?/);
  assert.match(schema, /@@unique\(\[schoolId, subjectId, id\]\)/);
  assert.match(migration, /Portal Chat migration preflight failed/);
  assert.match(migration, /REFERENCES "Subject"\("schoolId", "id"\)/);
  assert.match(migration, /REFERENCES "User"\("schoolId", "id"\)/);
  assert.match(migration, /ClassChatMessageReaction_message_fkey/);
  assert.match(migration, /ClassChatMessagePin_message_fkey/);
  assert.match(access, /schoolId: user\.schoolId, teacherId: user\.id/);
  assert.match(access, /studentUserId: user\.id/);
  assert.match(access, /studentNumber:/);
});

test("Portal Chat class index is limited to teacher-owned classes or a student's same-school enrollment", () => {
  const route = read("src/app/api/portal-chat/route.ts");
  assert.match(route, /getSession\(\)/);
  assert.match(route, /schoolId: user\.schoolId, teacherId: user\.id/);
  assert.match(route, /enrollments: \{ some: \{ OR: identity \} \}/);
  assert.match(route, /academicPeriodPrismaFilter/);
  assert.match(route, /classChatMessages/);
  assert.match(route, /classChatReadReceipts/);
  assert.doesNotMatch(route, /directMessage|privateMessage|oneToOne/i);
});

test("Portal Chat messages are text-only, paginated and support same-class replies/read receipts", () => {
  const route = read("src/app/api/class-chats/[subjectId]/messages/route.ts");
  assert.match(route, /findClassChatAccess\(subjectId\)/);
  assert.match(route, /inputSchema/);
  assert.match(route, /\.strict\(\)/);
  assert.match(route, /replyToMessageId/);
  assert.match(route, /schoolId: access\.subject\.schoolId/);
  assert.match(route, /classChatReadReceipt\.upsert/);
  assert.match(route, /PAGE_SIZE = 50/);
  assert.match(route, /reactions:/);
  assert.match(route, /isPinned: Boolean/);
  assert.doesNotMatch(route, /fileKey|R2|upload-url|DeleteObjectCommand|GetObjectCommand|PutObjectCommand/i);
});

test("group reactions and teacher pins resolve messages only through the authorized class", () => {
  const reactions = read("src/app/api/class-chats/[subjectId]/messages/[messageId]/reactions/route.ts");
  const pins = read("src/app/api/class-chats/[subjectId]/messages/[messageId]/pin/route.ts");
  assert.match(reactions, /findClassChatAccess\(subjectId\)/);
  assert.match(reactions, /schoolId: access\.subject\.schoolId/);
  assert.match(reactions, /userId: access\.user\.id/);
  assert.match(reactions, /z\.enum/);
  assert.match(pins, /findClassChatAccess\(subjectId\)/);
  assert.match(pins, /access\.user\.role !== "TEACHER"/);
  assert.match(pins, /pinnedById: access\.user\.id/);
});

test("Portal Chat UI supports emojis, replies, reactions and teacher pins without attachment controls", () => {
  const hub = read("src/components/PortalChatHub.tsx");
  assert.match(hub, /Choose an emoji/);
  assert.match(hub, /replyToMessageId/);
  assert.match(hub, /Replying to/);
  assert.match(hub, /toggleReaction/);
  assert.match(hub, /togglePin/);
  assert.match(hub, /class-chat-mobile-back/);
  assert.doesNotMatch(hub, /type="file"|attachments\/|attachmentHref|uploadAttachment|class-chat-attachment|next\/image/i);
  assert.match(hub, /Text and emojis only/);
});

test("mobile message gestures open reactions on long press and reply on right swipe", () => {
  const hub = read("src/components/PortalChatHub.tsx");
  const css = read("src/app/globals.css");
  assert.match(hub, /MESSAGE_LONG_PRESS_MS = 520/);
  assert.match(hub, /MESSAGE_SWIPE_REPLY_PX = 68/);
  assert.match(hub, /handleMessagePointerDown/);
  assert.match(hub, /setReactionPickerFor\(message\.id\)/);
  assert.match(hub, /finishMessagePointerGesture/);
  assert.match(hub, /if \(shouldReply\) beginReply\(message\)/);
  assert.match(hub, /Press and hold a message to react · Swipe right to reply/);
  assert.match(hub, /onPointerCancel=\{cancelMessagePointerGesture\}/);
  assert.match(css, /touch-action:pan-y/);
  assert.match(css, /portal-chat-swipe-offset/);
  assert.match(css, /@media \(pointer: coarse\)/);
  // Keep the explicit controls as desktop and accessible alternatives.
  assert.match(hub, /onClick=\{\(\) => beginReply\(message\)\}/);
  assert.match(hub, /onClick=\{\(\) => setReactionPickerFor/);
});

test("Portal Chat has no active attachment routes or private-message routes", () => {
  for (const file of [
    "src/app/api/class-chats/[subjectId]/attachments/upload-url/route.ts",
    "src/app/api/class-chats/[subjectId]/attachments/discard/route.ts",
    "src/app/api/class-chats/[subjectId]/messages/[messageId]/attachment/route.ts",
    "src/lib/class-chat-files.ts",
    "tests/class-chat-files.test.mjs"
  ]) assert.equal(exists(file), false, file + " must be removed");
  assert.equal(exists("src/app/api/direct-messages/route.ts"), false);
  assert.equal(exists("src/app/api/private-chat/route.ts"), false);
});

test("Portal Chat and Google Chat remain separate navigation destinations", () => {
  const portal = read("src/components/Portal.tsx");
  const hub = read("src/components/ClassChatsHub.tsx");
  const googleHub = read("src/components/GoogleChatHub.tsx");
  const controls = read("src/components/GoogleChatControls.tsx");
  assert.match(portal, /navigatePage\("chats"\)/);
  assert.match(portal, /navigatePage\("google-chat"\)/);
  assert.match(hub, /PortalChatHub/);
  assert.match(googleHub, /Open in Google Chat/);
  assert.match(googleHub, /target="_blank"/);
  assert.match(controls, /chat\.spaces\.create/);
  assert.doesNotMatch(controls, /chat\.messages\.create|sendMessage/);
});
