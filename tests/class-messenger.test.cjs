const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const root = path.resolve(__dirname, "..");
const read = file => fs.readFileSync(path.join(root, file), "utf8");

test("native class chat schema supports message metadata, private attachments and per-user read receipts", () => {
  const schema = read("prisma/schema.prisma");
  const migration = read("prisma/migrations/20261206000100_saga_class_messenger/migration.sql");
  assert.match(schema, /model ClassChatMessage {/);
  assert.match(schema, /model ClassChatReadReceipt {/);
  assert.match(schema, /fileKey\s+String\?/);
  assert.match(schema, /fileName\s+String\?/);
  assert.match(schema, /fileSize\s+BigInt\?/);
  assert.match(schema, /mimeType\s+String\?/);
  assert.match(schema, /@@unique\(\[subjectId, userId\]\)/);
  assert.match(migration, /CREATE TABLE "ClassChatMessage"/);
  assert.match(migration, /CREATE TABLE "ClassChatReadReceipt"/);
});

test("Portal Chat access is restricted to an owning same-school teacher or enrolled same-school student", () => {
  const access = read("src/lib/class-chat-access.ts");
  assert.match(access, /user\.isDemo/);
  assert.match(access, /schoolId: user\.schoolId, teacherId: user\.id/);
  assert.match(access, /enrollments:\s*\{/);
  assert.match(access, /studentUserId: user\.id/);
  assert.match(access, /studentNumber:\s*\{ equals: user\.studentNumber\.trim\(\), mode: "insensitive" as const \}/);
});

test("native Portal Chat message and attachment endpoints enforce access and private R2 delivery", () => {
  const route = read("src/app/api/class-chats/[subjectId]/messages/route.ts");
  const upload = read("src/app/api/class-chats/[subjectId]/attachments/upload-url/route.ts");
  const discard = read("src/app/api/class-chats/[subjectId]/attachments/discard/route.ts");
  const download = read("src/app/api/class-chats/[subjectId]/messages/[messageId]/attachment/route.ts");
  assert.match(route, /findClassChatAccess\(subjectId\)/);
  assert.match(route, /PAGE_SIZE = 50/);
  assert.match(route, /classChatReadReceipt\.upsert/);
  assert.match(route, /class-chat-messages\/\$\{subjectId\}\/\$\{access\.user\.id\}/);
  assert.match(route, /HeadObjectCommand/);
  assert.match(upload, /max\(5 \* 1024 \* 1024\)/);
  assert.match(upload, /getSignedUrl/);
  assert.match(discard, /findClassChatAccess\(subjectId\)/);
  assert.match(download, /findClassChatAccess\(subjectId\)/);
  assert.match(download, /GetObjectCommand/);
});

test("Portal Chat UI is native and does not call Google Chat", () => {
  const hub = read("src/components/ClassChatsHub.tsx");
  const inbox = read("src/components/PortalChatInbox.tsx");
  const list = read("src/app/api/class-chats/route.ts");
  const css = read("src/app/globals.css");
  assert.match(hub, /PortalChatInbox/);
  assert.doesNotMatch(hub, /GoogleChatClassInbox/);
  assert.match(inbox, /Portal Chat/);
  assert.match(inbox, /\/api\/class-chats/);
  assert.match(inbox, /class-chats-messenger/);
  assert.match(inbox, /mobile-thread-open/);
  assert.match(inbox, /target="_blank" rel="noopener noreferrer"/);
  assert.doesNotMatch(inbox, /google-chat|googleChat|google-messages|GoogleChat/);
  assert.doesNotMatch(list, /googleChat|google-chat|googleChatAccessToken|googleChatRequest/);
  assert.match(list, /teacherId: user\.id/);
  assert.match(list, /schoolId: user\.schoolId/);
  assert.match(css, /\.class-chats-messenger\.mobile-thread-open \.class-chat-conversation\{display:flex\}/);
});

test("retired send-only Google Chat components and API paths are no longer present", () => {
  for (const file of [
    "src/components/GoogleChatMessages.tsx",
    "src/components/GoogleChatClassInbox.tsx",
    "src/app/api/class-chats/[subjectId]/google-messages/route.ts"
  ]) assert.equal(fs.existsSync(path.join(root, file)), false, file + " should be removed");
});

test("class announcements retain their own instructor workflow, separate from Portal Chat", () => {
  const portal = read("src/components/Portal.tsx");
  const announcements = read("src/components/SagaAnnouncements.tsx");
  assert.match(portal, /TeacherClassAnnouncements/);
  assert.match(announcements, /AnnouncementMarkdown/);
  assert.match(announcements, /Pin this announcement at the top of the class feed/);
  assert.doesNotMatch(announcements, /GoogleChat/);
});
