const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const root = path.resolve(__dirname, "..");
const read = file => fs.readFileSync(path.join(root, file), "utf8");
const exists = file => fs.existsSync(path.join(root, file));

test("native Portal Chat records and tenant-scoped access model remain separate from Google Chat", () => {
  const schema = read("prisma/schema.prisma");
  const migration = read("prisma/migrations/20261206000100_saga_class_messenger/migration.sql");
  const access = read("src/lib/class-chat-access.ts");
  assert.match(schema, /model ClassChatMessage \{/);
  assert.match(schema, /model ClassChatReadReceipt \{/);
  assert.match(schema, /@@unique\(\[subjectId, userId\]\)/);
  assert.match(migration, /CREATE TABLE "ClassChatMessage"/);
  assert.match(migration, /CREATE TABLE "ClassChatReadReceipt"/);
  assert.match(access, /schoolId: user\.schoolId, teacherId: user\.id/);
  assert.match(access, /enrollments:\s*\{/);
  assert.match(access, /studentUserId: user\.id/);
  assert.match(access, /studentNumber:/);
});

test("Portal Chat class index is native, tenant-scoped and independent of Google Chat", () => {
  const route = read("src/app/api/portal-chat/route.ts");
  assert.match(route, /getSession\(\)/);
  assert.match(route, /schoolId: user\.schoolId, teacherId: user\.id/);
  assert.match(route, /enrollments: \{ some: \{ OR: identity \} \}/);
  assert.match(route, /academicPeriodPrismaFilter/);
  assert.match(route, /classChatMessages/);
  assert.match(route, /classChatReadReceipts/);
  assert.doesNotMatch(route, /googleChat|google-chat|googleChatRequest/i);
});

test("Portal Chat UI uses native class messages, pagination and private R2 attachment routes", () => {
  const hub = read("src/components/ClassChatsHub.tsx");
  const portalChat = read("src/components/PortalChatHub.tsx");
  assert.match(hub, /PortalChatHub/);
  assert.doesNotMatch(hub, /GoogleChatClassInbox|GoogleChatMessages/);
  assert.match(portalChat, /\/api\/class-chats\/.*\/messages/);
  assert.match(portalChat, /<FeedbackDialog open=\{Boolean\(error\)\}/);
  assert.match(portalChat, /before=/);
  assert.match(portalChat, /attachments\/upload-url/);
  assert.match(portalChat, /attachments\/discard/);
  assert.match(portalChat, /currentUserId/);
  assert.match(portalChat, /hasMore/);
  assert.match(portalChat, /setClasses\(current => current\.map\(item =>/);
  assert.match(portalChat, /hasUnread: false/);
  assert.match(portalChat, /async function refreshConversation\(subjectId: string\)/);
  assert.match(portalChat, /await loadMessages\(subjectId\);[\s\S]*?await loadClasses\(\);/);
  assert.match(portalChat, /onClick=\{\(\) => void refreshConversation\(activeClass\.subjectId\)\}/);
  assert.match(portalChat, /conversationHeadingRef\.current\?\.focus/);
  assert.match(portalChat, /activeClassButtonRef\.current\.focus/);
  assert.match(portalChat, /<h3 ref=\{conversationHeadingRef\} tabIndex=\{-1\}>/);
  assert.match(portalChat, /activeClassButtonRef\.current = event\.currentTarget/);
  assert.doesNotMatch(portalChat, /setInterval/);
  assert.match(portalChat, /class-chat-mobile-back/);
  assert.match(portalChat, /image\/|video\/|audio\//);
  assert.doesNotMatch(portalChat, /googleChat|GoogleChat|google-messages/i);
});

test("Portal Chat message and attachment APIs revalidate class access in each data transaction", () => {
  const route = read("src/app/api/class-chats/[subjectId]/messages/route.ts");
  const upload = read("src/app/api/class-chats/[subjectId]/attachments/upload-url/route.ts");
  const discard = read("src/app/api/class-chats/[subjectId]/attachments/discard/route.ts");
  const download = read("src/app/api/class-chats/[subjectId]/messages/[messageId]/attachment/route.ts");
  const index = read("src/app/api/class-chats/route.ts");
  const access = read("src/lib/class-chat-access.ts");

  assert.ok(access.includes("withClassChatAccessTransaction"));
  assert.ok(access.includes("withSchoolPrincipalContextTransaction"));
  assert.ok(route.includes("findClassChatAccess(subjectId)"));
  assert.ok(route.includes("withClassChatAccessTransaction(subjectId, async (tx, current)"));
  assert.ok(route.includes("PAGE_SIZE = 50"));
  assert.ok(route.includes("classChatReadReceipt.upsert"));
  assert.ok(route.includes("checkAuthThrottle"));
  assert.ok(route.includes("HeadObjectCommand"));
  assert.ok(route.includes("DeleteObjectCommand"));
  assert.ok(route.indexOf("HeadObjectCommand") < route.indexOf("withClassChatAccessTransaction(subjectId, async (tx, current)"));
  assert.ok(!route.includes("prisma."));

  assert.ok(upload.includes("findClassChatAccess(subjectId)"));
  assert.ok(upload.includes("max(5 * 1024 * 1024)"));
  assert.ok(upload.includes("getSignedUrl"));
  assert.ok(upload.includes("ContentLength: prepared.data.fileSize"));
  assert.ok(upload.includes('signableHeaders: new Set(["content-type", "content-disposition", "content-length"])'));
  assert.ok(upload.includes("expiresIn: 5 * 60"));

  assert.ok(discard.includes("withClassChatAccessTransaction(subjectId"));
  assert.ok(discard.includes("linked: Boolean"));
  assert.ok(discard.includes("DeleteObjectCommand"));
  assert.ok(!discard.includes("prisma."));

  assert.ok(download.includes("withClassChatAccessTransaction(subjectId"));
  assert.ok(download.includes("GetObjectCommand"));
  assert.ok(download.includes("expiresIn: 180"));
  assert.ok(download.includes("inlineSafe"));
  assert.ok(!download.includes("prisma."));

  assert.ok(index.includes("withSchoolPrincipalContextTransaction"));
  assert.ok(index.includes("tx.subject.findMany"));
  assert.ok(index.includes("tx.enrollment.findMany"));
  assert.ok(index.includes("tx.googleChatConnection.findUnique"));
  assert.ok(index.includes("tx.googleChatSpace.updateMany"));
  assert.ok(index.includes("googleChatAccessToken"));
  assert.ok(index.includes("googleChatRequest"));
  assert.ok(!index.includes("prisma."));
});

test("Portal Chat and Google Chat are separate navigation destinations", () => {
  const portal = read("src/components/Portal.tsx");
  const googleHub = read("src/components/GoogleChatHub.tsx");
  const css = read("src/app/globals.css");
  assert.match(portal, /navigatePage\("chats"\)/);
  assert.match(portal, /navigatePage\("google-chat"\)/);
  assert.match(portal, />Portal Chat</);
  assert.match(portal, />Google Chat</);
  assert.match(googleHub, /Open in Google Chat/);
  assert.match(googleHub, /target="_blank"/);
  assert.match(googleHub, /rel="noopener noreferrer"/);
  assert.match(css, /portal-chat-messenger/);
  assert.match(css, /\.portal-chat-messenger\.mobile-thread-open/);
  assert.match(css, /min-height:min\(480px,calc\(100dvh - 255px\)\)/);
  assert.match(css, /min-height:min\(430px,calc\(100dvh - 235px\)\)/);
  assert.match(css, /school-announcement-grid/);
  assert.match(css, /min-width:0/);
});

test("old Google Chat messaging UI, API and student-specific message OAuth have been removed", () => {
  const schema = read("prisma/schema.prisma");
  const callback = read("src/app/api/integrations/google/callback/route.ts");
  const google = read("src/lib/google-chat.ts");
  const scopes = read("src/lib/google-chat-scopes.ts");
  assert.doesNotMatch(schema, /GoogleChatStudentConnection/);
  assert.doesNotMatch(callback, /google-chat-student-oauth|GoogleChatStudent/);
  const liveScopeContract = scopes.split("export const GOOGLE_CHAT_RETIRED_MESSAGE_SCOPES")[0];
  assert.doesNotMatch(liveScopeContract, /chat\.messages\.create|GOOGLE_CHAT_STUDENT_SCOPES|messagesCreate/);
  assert.match(scopes, /GOOGLE_CHAT_RETIRED_MESSAGE_SCOPES/);
  assert.doesNotMatch(google, /spaces\.messages|chat\.messages\.create|messagesCreate/);
  assert.equal(exists("src/lib/google-chat-student.ts"), false);
  assert.equal(exists("src/app/api/student/google-chat/connect/route.ts"), false);
  assert.equal(exists("src/app/api/student/google-chat/connection/route.ts"), false);
  assert.equal(exists("src/components/GoogleChatMessages.tsx"), false);
  assert.equal(exists("src/components/GoogleChatClassInbox.tsx"), false);
  assert.equal(exists("src/app/api/class-chats/[subjectId]/google-messages/route.ts"), false);
});
