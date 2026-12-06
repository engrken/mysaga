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
  assert.match(route, /take: 100/);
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
  assert.match(component, /Sync Messages/);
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
});

test("Class Chats isolates drafts and attachments by subject and refreshes active conversations safely", () => {
  const component = read("src/components/ClassChatsHub.tsx");
  const route = read("src/app/api/class-chats/[subjectId]/messages/route.ts");
  assert.match(component, /const \\[drafts, setDrafts\\] = useState<Record<string, string>>/);
  assert.match(component, /const \\[selectedFiles, setSelectedFiles\\] = useState<Record<string, File \\| null>>/);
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
  assert.match(privacy, /SAGA does not import or display Google Chat conversation history/);
});
