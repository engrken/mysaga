const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");

const root = path.resolve(__dirname, "..");
const read = relative => fs.readFileSync(path.join(root, relative), "utf8");
const exists = relative => fs.existsSync(path.join(root, relative));

test("Portal Chat reads and writes SAGA-native messages, not Google Chat messages", () => {
  const hub = read("src/components/PortalChatHub.tsx");
  const api = read("src/app/api/portal-chat/route.ts");
  const messages = read("src/app/api/class-chats/[subjectId]/messages/route.ts");
  assert.match(hub, /\/api\/portal-chat/);
  assert.match(hub, /\/api\/class-chats\/.*\/messages/);
  assert.match(hub, /fetch\(.*method: "POST"/s);
  assert.match(api, /getSession\(\)/);
  assert.match(api, /teacherId: user\.id/);
  assert.match(api, /enrollments: \{ some:/);
  assert.match(messages, /classChatMessage\.create/);
  assert.match(messages, /classChatReadReceipt\.upsert/);
  assert.doesNotMatch(hub + api + messages, /googleChatRequest|chat\.googleapis\.com|google-messages/);
});

test("Portal Chat attachments stay private in R2 and allow small media previews", () => {
  const upload = read("src/app/api/class-chats/[subjectId]/attachments/upload-url/route.ts");
  const discard = read("src/app/api/class-chats/[subjectId]/attachments/discard/route.ts");
  const download = read("src/app/api/class-chats/[subjectId]/messages/[messageId]/attachment/route.ts");
  const files = read("src/lib/class-chat-files.ts");
  const r2 = read("src/lib/r2.ts");
  assert.match(upload, /getR2Client/);
  assert.match(upload, /max\(5 \* 1024 \* 1024\)/);
  assert.match(upload, /getSignedUrl/);
  assert.match(discard, /DeleteObjectCommand/);
  assert.match(download, /findClassChatAccess/);
  assert.match(download, /expiresIn: 180/);
  assert.match(download, /inlineSafe/);
  for (const mime of ["image/png","image/jpeg","video/mp4","video/webm","audio/mpeg","audio/mp4","audio/wav","audio/ogg"]) assert.ok(files.includes(mime));
  for (const env of ["R2_BUCKET_NAME","R2_ENDPOINT","R2_ACCESS_KEY_ID","R2_SECRET_ACCESS_KEY"]) assert.ok(r2.includes(env));
});

test("Portal Chat and Google Chat are split into distinct destinations with no message composer in Google Chat", () => {
  const portal = read("src/components/Portal.tsx");
  const classHub = read("src/components/ClassChatsHub.tsx");
  const googleHub = read("src/components/GoogleChatHub.tsx");
  const controls = read("src/components/GoogleChatControls.tsx");
  assert.match(portal, /"google-chat"/);
  assert.match(portal, /"school-announcements"/);
  assert.match(portal, /Portal Chat/);
  assert.match(portal, /Google Chat/);
  assert.match(classHub, /PortalChatHub/);
  assert.match(googleHub, /Open in Google Chat/);
  assert.match(googleHub, /target="_blank"/);
  assert.match(googleHub, /rel="noopener noreferrer"/);
  assert.match(controls, /chat\.spaces\.create/);
  assert.doesNotMatch(controls, /chat\.messages\.create|sendMessage/);
});

test("retired Google message creation code has been detached", () => {
  const scopes = read("src/lib/google-chat-scopes.ts");
  const reviewerGuide = read("docs/google-chat-oauth-reviewer-guide.md");
  const google = read("src/lib/google-chat.ts");
  const callback = read("src/app/api/integrations/google/callback/route.ts");
  const liveScopeContract = scopes.split("export const GOOGLE_CHAT_RETIRED_MESSAGE_SCOPES")[0];
  assert.doesNotMatch(liveScopeContract, /chat\.messages\.create|messagesCreate|GOOGLE_CHAT_STUDENT_SCOPES/);
  assert.match(reviewerGuide, /Google Chat Space administration.*Teachers only/);
  assert.match(reviewerGuide, /Students do \*\*not\*\* authorize a separate Google Chat connection/);
  assert.match(reviewerGuide, /SAGA does not read or send messages through the Google Chat API/);
  assert.match(reviewerGuide, /native internal class-messaging feature/);
  assert.doesNotMatch(reviewerGuide, /Google Chat message creation.*Students only/);
  assert.doesNotMatch(google, /spaces\.messages|messagesCreate|chat\.messages\.create/);
  assert.doesNotMatch(callback, /google-chat-student-oauth|GoogleChatStudent/);
  assert.equal(exists("src/components/GoogleChatMessages.tsx"), false);
  assert.equal(exists("src/app/api/class-chats/[subjectId]/google-messages/route.ts"), false);
  assert.equal(exists("src/lib/google-chat-student.ts"), false);
});

test("public demo cannot fetch or display live Google Chat class Spaces", () => {
  const route = read("src/app/api/class-chats/route.ts");
  const portal = read("src/components/Portal.tsx");
  const hub = read("src/components/GoogleChatHub.tsx");
  assert.match(route, /if \(!isCommunicationsUatEnabledForUser\(user\)\) return NextResponse\.json\(\{ error: "Not found\." \}, \{ status: 404, headers: cacheHeaders \}\)/);
  assert.match(route, /import \{ isCommunicationsUatEnabledForUser \} from "@\/lib\/communications-uat"/);
  assert.match(portal, /GoogleChatHub/);
  assert.match(portal, /isDemo=\{user\.isDemo\}/);
  assert.match(hub, /if \(!periodReady \|\| isDemo\)/);
  assert.match(hub, /public demo does not connect to Google Chat or display live class Spaces/i);
});

test("Google Chat class membership sync reports students missing a linked Google identity", () => {
  const provision = read("src/lib/google-chat-provisioning.ts");
  const route = read("src/app/api/teacher/google-chat/subjects/[subjectId]/sync/route.ts");
  const controls = read("src/components/GoogleChatControls.tsx");
  assert.match(provision, /missingGoogleAccounts/);
  assert.match(route, /missingGoogleAccounts/);
  assert.match(controls, /students need to link Google/);
});

test("legal and assistant guidance describe native SAGA Portal Chat and Google Chat Space administration accurately", () => {
  const terms = read("src/app/terms/page.tsx");
  const privacy = read("src/app/privacy/page.tsx");
  const assistant = read("src/lib/virtual-assistant.ts");
  const scopes = read("src/lib/google-chat-scopes.ts");
  assert.match(terms, /SAGA Portal Chat is the internal class\s+messaging feature/);
  assert.doesNotMatch(terms, /Google Chat is a separate conversation tool for ordinary class messages/);
  assert.match(terms, /Messages\s+are stored as SAGA class records/);
  assert.ok(terms.includes("SAGA does not use Google Chat APIs\n          to read or send conversation messages"));
  assert.match(privacy, /Portal Chat records/);
  assert.match(privacy, /private Cloudflare R2/);
  assert.match(privacy, /SAGA does not request/);
  assert.ok(privacy.includes("SAGA does not copy that external conversation"));
  assert.ok(privacy.includes("Portal Chat messages are not synchronized"));
  assert.doesNotMatch(privacy, /Google Chat messages, attached cards, reactions/);
  assert.match(assistant, /Portal Chat is stored by SAGA/);
  assert.match(assistant, /Messages in the external Google Chat Space are not copied into Portal Chat/);
  const liveScopeContract = scopes.split("export const GOOGLE_CHAT_RETIRED_MESSAGE_SCOPES")[0];
  assert.doesNotMatch(liveScopeContract, /chat\.messages\.create|GOOGLE_CHAT_STUDENT_SCOPES|messagesCreate/);
});

test("legacy teacher Google Chat message scope is detected and blocked from Space management", () => {
  const scopeModule = read("src/lib/google-chat-scopes.ts");
  const connection = read("src/app/api/teacher/google-chat/connection/route.ts");
  const callback = read("src/lib/google-chat.ts");
  const classIndex = read("src/app/api/class-chats/route.ts");
  const spaces = read("src/app/api/teacher/google-chat/spaces/route.ts");
  const sync = read("src/app/api/teacher/google-chat/subjects/[subjectId]/sync/route.ts");
  const controls = read("src/components/GoogleChatControls.tsx");
  assert.match(scopeModule, /GOOGLE_CHAT_RETIRED_MESSAGE_SCOPES/);
  assert.match(scopeModule, /hasApprovedGoogleChatScopes/);
  assert.match(connection, /scopeCleanupRequired/);
  assert.match(connection, /retiredMessageScopePresent/);
  assert.ok(callback.includes("!hasOnlyGoogleChatScopes(tokens.scope)"));
  assert.ok(callback.includes("!tokens.refresh_token && !hasApprovedGoogleChatScopes(existingConnection.scopes)"));
  assert.match(classIndex, /hasApprovedGoogleChatScopes/);
  assert.match(spaces, /hasApprovedGoogleChatScopes/);
  assert.match(sync, /hasApprovedGoogleChatScopes/);
  assert.match(controls, /Google Account Security Settings/);
  assert.match(controls, /reconnect Google Drive afterward/);
  assert.equal(controls.includes("oauth2.googleapis.com/revoke"), false);
});

test("legacy teacher Google Chat message scope is detected and blocks over-scoped Space operations", () => {
  const scopes = read("src/lib/google-chat-scopes.ts");
  const connection = read("src/app/api/teacher/google-chat/connection/route.ts");
  const callback = read("src/lib/google-chat.ts");
  const classIndex = read("src/app/api/class-chats/route.ts");
  const spaceList = read("src/app/api/teacher/google-chat/spaces/route.ts");
  const spaceRoute = read("src/app/api/teacher/google-chat/subjects/[subjectId]/space/route.ts");
  const syncRoute = read("src/app/api/teacher/google-chat/subjects/[subjectId]/sync/route.ts");
  const provisioning = read("src/lib/google-chat-provisioning.ts");
  const controls = read("src/components/GoogleChatControls.tsx");
  assert.match(scopes, /GOOGLE_CHAT_RETIRED_MESSAGE_SCOPES/);
  assert.match(scopes, /hasOnlyGoogleChatScopes/);
  assert.match(scopes, /hasApprovedGoogleChatScopes/);
  assert.match(connection, /scopeCleanupRequired/);
  assert.match(connection, /retiredMessageScopePresent/);
  assert.ok(callback.includes("!hasOnlyGoogleChatScopes(tokens.scope)"));
  assert.ok(callback.includes("!tokens.refresh_token && !hasApprovedGoogleChatScopes(existingConnection.scopes)"));
  assert.match(classIndex, /hasApprovedGoogleChatScopes/);
  assert.match(spaceList, /hasApprovedGoogleChatScopes/);
  assert.match(spaceRoute, /hasApprovedGoogleChatScopes/);
  assert.match(syncRoute, /hasApprovedGoogleChatScopes/);
  assert.match(provisioning, /hasApprovedGoogleChatScopes/);
  assert.match(controls, /Google Account Security Settings/);
  assert.match(controls, /Google revocation can also invalidate SAGA&apos;s separate Google Drive grant/);
  assert.equal(connection.includes("oauth2.googleapis.com/revoke"), false);
});
