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

test("Class Chats presents the two-pane thread with unread search, refresh, and optimistic send", () => {
  const component = read("src/components/ClassChatsHub.tsx");
  const api = read("src/app/api/class-chats/route.ts");
  const roster = read("src/components/Portal.tsx");
  const demo = read("src/components/DemoClassChats.tsx");
  const controls = read("src/components/GoogleChatControls.tsx");
  const css = read("src/app/globals.css");
  assert.match(component, /class-chats-messenger/);
  assert.match(component, /class-chat-sidebar/);
  assert.match(component, /class-chat-unread/);
  assert.match(component, /Refresh conversation/);
  assert.match(component, /Manage Space/);
  assert.match(component, /GoogleChatControls key=\{activeClass\.subjectId\}/);
  assert.match(component, /role === "TEACHER" && spaceToolsOpen/);
  assert.doesNotMatch(roster, /GoogleChatControls subjectId=\{detail\.id\}/);
  assert.doesNotMatch(roster, /DemoGoogleChatControls/);
  assert.match(demo, /Manage sample Google Chat Space/);
  assert.match(demo, /setState=\{setState\}/);
  assert.match(controls, /onSpaceChanged\?\.\(\)/);
  assert.match(api, /prisma\.subject\.findMany/);
  assert.match(api, /spaceLinked: Boolean\(space\)/);
  assert.match(api, /if \(uniqueClasses\.has\(record\.subject\.id\)\) continue;/);
  assert.match(component, /Open in Google Chat/);
  assert.match(component, /onKeyDown=\{handleComposerKeyDown\}/);
  assert.match(component, /optimistic: true/);
  assert.match(component, /uploadData\.uploadUrl/);
  assert.match(css, /grid-template-columns:20rem minmax\(0,1fr\)/);
  assert.match(css, /border-left:4px solid #2563eb/);
  assert.match(css, /class-chat-message-row\.instructor/);
  assert.match(css, /class-chat-message-row\.student/);
  assert.match(css, /@media\(max-width:760px\)/);
  assert.match(css, /class-chat-tools-panel/);
  assert.match(component, /createPortal/);
  assert.match(component, /role="dialog"/);
  assert.match(component, /aria-modal="true"/);
  assert.match(component, /Escape/);
  assert.match(component, /focusable/);
  assert.match(component, /SAGA messages are separate from the linked Google Chat Space/);
  assert.match(controls, /class-chat-google-account-row/);
  assert.match(controls, /class-chat-google-space-row/);
  assert.match(controls, /class-chat-announcement-composer/);
  assert.match(css, /class-chat-tools-backdrop/);
  assert.match(css, /class-chat-tools-dialog-content/);
  assert.match(css, /height:clamp\(430px,calc\(100dvh - 330px\),760px\)/);
});

test("Class Chats isolates drafts and attachments by subject and refreshes active conversations safely", () => {
  const component = read("src/components/ClassChatsHub.tsx");
  const route = read("src/app/api/class-chats/[subjectId]/messages/route.ts");
  assert.match(component, /const \[drafts, setDrafts\] = useState<Record<string, string>>/);
  assert.match(component, /const \[selectedFiles, setSelectedFiles\] = useState<Record<string, File \| null>>/);
  assert.match(component, /activeSubjectIdRef\.current = item\.subjectId/);
  assert.match(component, /setSendingSubjectIds/);
  assert.match(component, /window\.setInterval[\s\S]*12_000/);
  assert.match(component, /document\.visibilityState !== "visible"/);
  assert.match(component, /shouldAutoScrollRef/);
  assert.match(route, /const readBoundary = new Date\(\)/);
  assert.match(route, /lastReadAt: readBoundary/);
});
test("privacy notice separates SAGA-hosted class conversations from Google Chat history", () => {
  const privacy = read("src/app/privacy/page.tsx");
  assert.match(privacy, /SAGA also provides a separate class conversation inside the portal/);
  assert.match(privacy, /private Cloudflare R2 storage/);
  assert.ok(privacy.includes("Google Chat messages are displayed in the separate external") && privacy.includes("feed and are not copied into SAGA-native message records."));
  assert.match(privacy, /SAGA Class Chats/);
  assert.match(privacy, /up to 5 MB/);
});

test("Class Chats paginates older messages without advancing the read receipt", () => {
  const route = read("src/app/api/class-chats/[subjectId]/messages/route.ts");
  const component = read("src/components/ClassChatsHub.tsx");
  assert.match(route, /PAGE_SIZE = 50/);
  assert.match(route, /searchParams\.get\("before"\)/);
  assert.match(route, /cursor, skip: 1/);
  assert.match(route, /if \(!cursor\)/);
  assert.match(route, /hasMore/);
  assert.match(route, /nextCursor/);
  assert.match(component, /loadOlderMessages/);
  assert.match(component, /pendingScrollHeightRef\.current = threadListRef\.current\.scrollHeight/);
  assert.match(component, /activeSubjectIdRef\.current !== subjectId/);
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

test("Class Chat class summaries batch latest-message and unread-count queries", () => {
  const route = read("src/app/api/class-chats/route.ts");
  assert.match(route, /Prisma\.sql/);
  assert.match(route, /DISTINCT ON \(message\."subjectId"\)/);
  assert.match(route, /GROUP BY "subjectId"/);
  assert.match(route, /lastMessageSender/);
  assert.doesNotMatch(route, /classes\.map\(async item/);
});

test("Class Chats Phase 3 improves message readability, multiline composing, and accessibility", () => {
  const component = read("src/components/ClassChatsHub.tsx");
  const css = read("src/app/globals.css");
  assert.match(component, /class-chat-date-separator/);
  assert.match(component, /isGroupedChatMessage/);
  assert.match(component, /<textarea/);
  assert.match(component, /event\.shiftKey/);
  assert.match(component, /aria-live="polite"/);
  assert.doesNotMatch(component, /class-chat-thread"[^>]*aria-live/);
  assert.match(component, /lastMessageSender/);
  assert.match(css, /class-chat-load-older/);
  assert.match(css, /class-chat-message-row\.grouped/);
  assert.match(css, /:focus-visible/);
});

test("Class Chats keeps the message composer discoverable and the class list navigable", () => {
  const component = read("src/components/ClassChatsHub.tsx");
  const css = read("src/app/globals.css");
  assert.match(component, /class-chat-start-message/);
  assert.match(component, /composerInputRef\.current\?\.focus\(\)/);
  assert.match(component, /placeholder=\{messages\.length === 0/);
  assert.match(component, /aria-label="Send a message to this class"/);
  assert.match(css, /height:clamp\(500px,calc\(100dvh - 270px\),820px\)/);
  assert.match(css, /class-chat-space-list::-webkit-scrollbar/);
  assert.match(css, /class-chat-composer\{[\s\S]*flex:0 0 auto/);
  assert.match(css, /class-chat-start-message:focus-visible/);
});
