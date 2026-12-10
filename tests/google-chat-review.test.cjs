const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");

const root = path.resolve(__dirname, "..");
const read = relative => fs.readFileSync(path.join(root, relative), "utf8");
const requestedChatScopes = [
  "https://www.googleapis.com/auth/chat.spaces.readonly",
  "https://www.googleapis.com/auth/chat.spaces.create",
  "https://www.googleapis.com/auth/chat.memberships",
  "https://www.googleapis.com/auth/chat.messages.readonly",
  "https://www.googleapis.com/auth/chat.messages.create",
  "https://www.googleapis.com/auth/chat.messages.reactions"
];

test("Teacher baseline requests only granular Chat read, create, reactions, and class-management scopes", () => {
  const source = read("src/lib/google-chat.ts");
  const scopesBlock = source.match(/const GOOGLE_SCOPES = \[([\s\S]*?)\];/);
  assert.ok(scopesBlock, "Google Chat baseline scope list must be declared in one place.");
  for (const scope of requestedChatScopes.slice(0, 3)) assert.ok(scopesBlock[1].includes(scope));
  assert.match(scopesBlock[1], /CHAT_MESSAGES_READ_SCOPE/);
  assert.match(scopesBlock[1], /CHAT_MESSAGES_CREATE_SCOPE/);
  assert.match(scopesBlock[1], /CHAT_MESSAGES_REACTIONS_SCOPE/);
  assert.doesNotMatch(scopesBlock[1], /CHAT_MESSAGES_MANAGE_SCOPE/);
  assert.match(source, /CHAT_MESSAGES_READ_SCOPE = "https:\/\/www\.googleapis\.com\/auth\/chat\.messages\.readonly"/);
  assert.match(source, /CHAT_MESSAGES_CREATE_SCOPE = "https:\/\/www\.googleapis\.com\/auth\/chat\.messages\.create"/);
  assert.match(source, /CHAT_MESSAGES_REACTIONS_SCOPE = "https:\/\/www\.googleapis\.com\/auth\/chat\.messages\.reactions"/);
  assert.match(source, /CHAT_MESSAGES_MANAGE_SCOPE = "https:\/\/www\.googleapis\.com\/auth\/chat\.messages"/);
  assert.match(source, /requestMessageManagement\s*=\s*false/);
  assert.match(source, /include_granted_scopes:\s*requestMessageManagement\s*\?\s*"true"\s*:\s*"false"/);
  assert.match(source, /payload\.requestMessageManagement === true/);
  assert.ok(source.includes("CHAT_MESSAGES_MANAGE_SCOPE"));
});

test("Student Google Chat authorization defaults to create-only and adds message management only on opt-in", () => {
  const studentOAuth = read("src/lib/google-chat-student.ts");
  const connect = read("src/app/api/student/google-chat/connect/route.ts");
  const connection = read("src/app/api/student/google-chat/connection/route.ts");
  const callback = read("src/app/api/integrations/google/callback/route.ts");
  assert.match(studentOAuth, /CHAT_MESSAGES_CREATE_SCOPE/);
  assert.match(studentOAuth, /CHAT_MESSAGES_MANAGE_SCOPE/);
  assert.match(studentOAuth, /requestMessageManagement\s*=\s*false/);
  assert.match(studentOAuth, /payload\.requestMessageManagement === true/);
  assert.ok(studentOAuth.includes("googleEmail !== student.email.trim().toLowerCase()"));
  assert.ok(studentOAuth.includes('purpose: "google-chat-student-oauth"'));
  assert.ok(studentOAuth.includes("encryptGoogleToken"));
  assert.ok(studentOAuth.includes("decryptGoogleToken"));
  assert.ok(connect.includes('requireRole("STUDENT")'));
  assert.ok(connection.includes("googleChatStudentConnection"));
  assert.ok(callback.includes("completeGoogleChatStudentOAuth"));
  assert.ok(studentOAuth.includes("CHAT_MESSAGES_CREATE_SCOPE"));
  assert.ok(studentOAuth.includes("CHAT_MESSAGES_MANAGE_SCOPE"));
  assert.ok(connect.includes('searchParams.get("manageMessages") === "1"'));
  assert.ok(!studentOAuth.includes("chat.spaces.create"));
  assert.ok(!studentOAuth.includes("chat.memberships"));
});

test("chat.spaces.readonly lists actual Spaces for the teacher's selector", () => {
  const route = read("src/app/api/teacher/google-chat/spaces/route.ts");
  const controls = read("src/components/GoogleChatControls.tsx");
  assert.match(route, /new URLSearchParams\(\{[\s\S]*pageSize:\s*"100",[\s\S]*filter:\s*'spaceType = "SPACE"'/);
  assert.match(route, /\`spaces\?\$\{params\.toString\(\)\}\`/);
  assert.doesNotMatch(route, /spaceType%3DSPACE|spaceType=SPACE/);
  assert.match(controls, /Refresh existing Spaces/);
  assert.match(controls, /Link selected Space/);
});

test("chat.spaces.create creates and links a dedicated class Space", () => {
  const route = read("src/app/api/teacher/google-chat/subjects/[subjectId]/space/route.ts");
  const controls = read("src/components/GoogleChatControls.tsx");
  assert.match(route, /token,\s*"spaces",\s*\{\s*method:\s*"POST"/);
  assert.match(controls, /Create class Space/);
});

test("chat.memberships adds verified class members and removes tracked members on roster deletion", () => {
  const library = read("src/lib/google-chat.ts");
  const addStart = library.indexOf("export async function syncGoogleChatEnrollment");
  const removeStart = library.indexOf("export async function removeGoogleChatEnrollment");
  assert.ok(addStart >= 0 && removeStart > addStart);
  const addFlow = library.slice(addStart, removeStart);
  const removeFlow = library.slice(removeStart);
  assert.match(addFlow, /\$\{spaceName\}\/members/);
  assert.match(addFlow, /method:\s*"POST"/);
  assert.match(removeFlow, /method:\s*"DELETE"/);
  const rosterRoute = read("src/app/api/teacher/subjects/[subjectId]/route.ts");
  assert.match(rosterRoute, /removeGoogleChatEnrollment\(enrollment\.id, teacher\.schoolId\)/);
  assert.match(rosterRoute, /chatRemoval\.ok/);
  assert.doesNotMatch(read("src/components/Portal.tsx"), /GoogleChatControls/);
  assert.match(read("src/components/GoogleChatClassInbox.tsx"), /GoogleChatControls key=\{activeClass\.subjectId\}/);
});

test("SAGA class announcements stay in SAGA and are not posted through Google Chat controls", () => {
  const controls = read("src/components/GoogleChatControls.tsx");
  const privacy = read("src/app/privacy/page.tsx");
  const terms = read("src/app/terms/page.tsx");
  const chatAnnouncementRoute = path.join(root, "src/app/api/teacher/google-chat/subjects/[subjectId]/announcements/route.ts");
  assert.doesNotMatch(controls, /sendAnnouncement|Send a class announcement|\/announcements/);
  assert.equal(fs.existsSync(chatAnnouncementRoute), false);
  assert.match(privacy, /does not provide a second announcement/);
  assert.match(terms, /does not provide another SAGA announcement composer/);
});

test("Privacy Notice and Terms describe the active Google Chat messages and reactions feature", () => {
  const privacy = read("src/app/privacy/page.tsx");
  const terms = read("src/app/terms/page.tsx");
  const normalizedTerms = terms.replace(/\s+/g, " ").toLowerCase();
  const guide = read("docs/google-chat-oauth-reviewer-guide.md");
  for (const scope of requestedChatScopes) {
    const shortName = scope.split("/").pop();
    assert.ok(privacy.includes(shortName), `Privacy notice must describe ${shortName}.`);
    assert.ok(guide.includes(scope), `Reviewer guide must document ${scope}.`);
  }
  assert.ok(privacy.includes("chat.messages.readonly"));
  assert.ok(privacy.includes("chat.messages.create"));
  assert.ok(privacy.includes("chat.messages.reactions"));
  assert.ok(privacy.includes("chat.messages.readonly"));
  assert.ok(privacy.includes("chat.messages.create"));
  assert.ok(privacy.includes("chat.messages.reactions"));
  assert.ok(privacy.includes("chat.messages"));
  assert.ok(privacy.includes("spaces.messages.list"));
  assert.ok(privacy.includes("spaces.spaceEvents.list"));
  assert.ok(privacy.includes("active, joined member"));
  assert.match(privacy, /does not\s+import these messages/);
  assert.ok(privacy.includes("permanent Google Chat message archive"));
  assert.ok(privacy.includes("does not create or edit card payloads"));
  assert.ok(privacy.includes("read-only"));
  assert.ok(read("src/lib/google-chat.ts").includes("chat.messages.readonly"));
  assert.ok(read("src/lib/google-chat.ts").includes("chat.messages.create"));
  assert.ok(read("src/lib/google-chat.ts").includes("chat.messages.reactions"));
  assert.ok(read("src/lib/google-chat.ts").includes("chat.messages"));
  assert.ok(privacy.includes("Google Chat messages, attached cards, reactions, and associated"));
  assert.ok(privacy.includes("metadata, is never used to train, retrain,"));
  assert.ok(privacy.includes("SAGA Portal&apos;s use"));
  assert.ok(privacy.includes("transfer of information received from Google APIs to any other app will"));
  assert.ok(privacy.includes("will") && privacy.includes("adhere to the"));
  assert.match(privacy, /Google API Services User Data Policy/);
  assert.match(privacy, /including the Limited Use requirements/);
  assert.match(privacy, /Version 2\.13/);
  assert.match(privacy, /private Vercel/);
  assert.match(privacy, /private Cloudflare R2/);
  assert.match(privacy, /Files larger than 3 MB/);
  assert.match(privacy, /Anyone with the link/);
  assert.match(privacy, /Historical SAGA-native class conversations/);
  assert.match(privacy, /not automatically migrated or deleted/);
  assert.match(privacy, /authenticated Portal when their respective ad slots are configured/);
  assert.match(privacy, /manual(?:ly)? record(?:ed)? payment/i);
  assert.doesNotMatch(privacy, /<strong>SAGA Class Chats\.<\/strong> The portal also provides its own class/);
  assert.ok(normalizedTerms.includes("google workspace apis"));
  assert.ok(normalizedTerms.includes("chat.messages"));
  assert.ok(normalizedTerms.includes("has joined that space"));
  assert.ok(normalizedTerms.includes("version 2026-12-10.1"));
  assert.ok(normalizedTerms.includes("current class chats experience"));
  assert.ok(normalizedTerms.includes("sole conversation source"));
  assert.ok(normalizedTerms.includes("student can send text messages"));
  assert.ok(normalizedTerms.includes("does not provide other participants’ typing indicators"));
  assert.ok(normalizedTerms.includes("historical saga-native messages"));
  assert.ok(normalizedTerms.includes("anyone with the link · viewer"));
  assert.ok(normalizedTerms.includes("not an online payment gateway"));
  assert.ok(normalizedTerms.includes("does not automatically require every already-active account"));
  assert.ok(!normalizedTerms.includes("saga class chats is a separate, saga-hosted class conversation service"));
  assert.ok(normalizedTerms.includes("drive.file"));
  assert.ok(normalizedTerms.includes("the saga virtual assistant"));
  assert.ok(normalizedTerms.includes("transactional email"));
  assert.ok(normalizedTerms.includes("google adsense"));
  assert.ok(normalizedTerms.includes("filamer christian university"));
  assert.ok(normalizedTerms.includes("academic integrity guidelines"));
  assert.ok(normalizedTerms.includes("https://myaccount.google.com/permissions"));
  assert.ok(guide.includes("**Show all services**"));
});

test("updated Terms version is synchronized across registration and student activation", () => {
  const terms = read("src/app/terms/page.tsx");
  const registerApi = read("src/app/api/auth/register/route.ts");
  const registerPage = read("src/app/register/page.tsx");
  const activationApi = read("src/app/api/auth/reset-password/route.ts");
  const activationPage = read("src/app/reset-password/page.tsx");
  assert.match(terms, /Version 2026-12-06\.6/);
  assert.match(registerApi, /termsVersion: z\.literal\("2026-12-06\.6"\)/);
  assert.match(registerPage, /termsVersion: "2026-12-06\.6"/);
  assert.match(activationApi, /const TERMS_VERSION = "2026-12-06\.6"/);
  assert.match(activationPage, /termsVersion: "2026-12-06\.6" as const/);
});

test("reviewer seed creates an isolated, pre-verified teacher/student test workspace safely", () => {
  const seed = read("prisma/seed-google-chat-reviewers.ts");
  const login = read("src/app/api/auth/login/route.ts");
  assert.match(seed, /SAGA Google OAuth Review Workspace/);
  assert.ok(seed.includes('email: "google.teacher@sagaportal.online"'));
  assert.ok(seed.includes('email: "google.student@sagaportal.online"'));
  assert.match(seed, /emailVerifiedAt: existing\?\.emailVerifiedAt \?\? now/);
  assert.match(seed, /bcrypt\.hash\(input\.password, 12\)/);
  assert.match(seed, /tenantManagerEmail: null/);
  assert.match(seed, /isSchoolAdmin: false/);
  assert.match(seed, /prisma\.\$transaction/);
  assert.match(seed, /endsWith\("\.neon\.tech"\)/);
  assert.match(seed, /process\.env\.CI === "true"/);
  assert.ok(seed.includes("PrismaClient as PrismaClientType"));
  assert.ok(seed.includes("as PrismaClientType"));
  assert.match(seed, /subjectId_studentNumber/);
  assert.match(login, /const requiresFreshEmailVerification = !user\.emailVerifiedAt \|\| manager \|\| failedLoginThrottle\.attempts >= 10;/);
});


test("consumer Google credentials can create a Chat Space without externalUserAllowed", () => {
  const route = read("src/app/api/teacher/google-chat/subjects/[subjectId]/space/route.ts");
  assert.match(route, /credential used in the request can't be used to create a space/i);
  assert.match(route, /consumerAccountDefaultSharing/);
  assert.match(route, /body: JSON\.stringify\(\{ spaceType: "SPACE", displayName \}\)/);
  assert.match(route, /space\.externalUserAllowed === true/);
  assert.match(route, /consumerAccountDefaultSharing && space\.externalUserAllowed == null/);
});

test("Google Chat OAuth returns to the originating SAGA page", () => {
  const oauth = read("src/lib/google-chat.ts");
  const connect = read("src/app/api/teacher/google-chat/connect/route.ts");
  const callback = read("src/app/api/integrations/google/callback/route.ts");
  const controls = read("src/components/GoogleChatControls.tsx");
  assert.match(oauth, /purpose: "google-chat-oauth",[\s\S]*\.\.\.returnTarget/);
  assert.match(connect, /createGoogleOAuthReturnTarget\(request\.url, url\.searchParams\.get\("returnTo"\)\)/);
  assert.match(controls, /searchParams\.set\("returnTo", returnTo\)/);
  assert.match(callback, /new URL\(result\.returnTo, result\.returnOrigin\)/);
});


test("deleted Google Chat Spaces are reconciled from the live spaces.get result", () => {
  const library = read("src/lib/google-chat.ts");
  const spaceRoute = read("src/app/api/teacher/google-chat/subjects/[subjectId]/space/route.ts");
  const controls = read("src/components/GoogleChatControls.tsx");

  assert.match(library, /export async function getLiveGoogleChatSpace/);
  assert.match(library, /googleChatRequest<GoogleChatSpaceDetails>\(input\.accessToken, input\.spaceName\)/);
  assert.match(library, /status !== 404 && status !== 410/);
  assert.match(library, /transaction\.googleChatSpace\.deleteMany/);
  assert.match(library, /transaction\.googleChatMembershipSync\.updateMany/);
  assert.match(library, /googleMembershipName: null,[\s\S]*status: "PENDING",[\s\S]*lastError: null/);
  assert.match(spaceRoute, /getLiveGoogleChatSpace\(/);
  assert.match(spaceRoute, /deleted: true/);
  assert.match(controls, /setInterval\(checkSpace, 30_000\)/);
  assert.match(controls, /addEventListener\("focus", checkSpace\)/);
  assert.match(controls, /Refresh Space status/);
});

test("member sync reconciles a deleted Space instead of leaving failed invitations pending", () => {
  const sync = read("src/app/api/teacher/google-chat/subjects/[subjectId]/sync/route.ts");
  const library = read("src/lib/google-chat.ts");
  const controls = read("src/components/GoogleChatControls.tsx");

  assert.match(sync, /getLiveGoogleChatSpace\(/);
  assert.match(sync, /spaceDeleted: true/);
  assert.match(sync, /result\.reason === "space-deleted"/);
  assert.match(sync, /status: "PENDING", lastError: null/);
  assert.match(library, /if \(status === 404 \|\| status === 410\)/);
  assert.match(library, /reason: "space-deleted"/);
  assert.match(controls, /if \(data\.spaceDeleted\)/);
  assert.match(controls, /setSpace\(null\)/);
});


test("replacement creation first reconciles a stale deleted class Space", () => {
  const route = read("src/app/api/teacher/google-chat/subjects/[subjectId]/space/route.ts");
  const post = route.slice(route.indexOf("export async function POST"));
  assert.match(post, /googleChatSpace:\s*\{\s*select:\s*\{\s*spaceName:\s*true\s*\}\s*\}/);
  const reconcile = post.indexOf("const live = await getLiveGoogleChatSpace");
  const create = post.indexOf('googleChatRequest<ChatSpace>(token, "spaces"');
  assert.ok(reconcile >= 0, "POST must verify the previously linked Space with spaces.get.");
  assert.ok(create > reconcile, "Replacement creation must happen only after stale-link reconciliation.");
  assert.match(post, /if \(!live\.deleted\)[\s\S]*status:\s*409/);
  assert.match(post, /A Google Chat Space is still linked to this class/);
  assert.match(read("src/lib/google-chat.ts"), /if \(status !== 404 && status !== 410\) throw error/);
});


test("a permission-denied linked Space is shown as inaccessible, not silently deleted", () => {
  const route = read("src/app/api/teacher/google-chat/subjects/[subjectId]/space/route.ts");
  const get = route.slice(route.indexOf("export async function GET"), route.indexOf("export async function POST"));
  assert.match(get, /if \(status === 403\)[\s\S]*inaccessible: true/);
  assert.match(get, /It may still exist, or this account may no longer be a member/);
  assert.doesNotMatch(get, /googleChatSpace\.deleteMany/);
});

test("replacing an inaccessible Google Chat Space requires explicit confirmation and only unlinks SAGA", () => {
  const route = read("src/app/api/teacher/google-chat/subjects/[subjectId]/space/route.ts");
  const post = route.slice(route.indexOf("export async function POST"));
  const controls = read("src/components/GoogleChatControls.tsx");
  const confirmation = post.indexOf("replacementConfirmationRequired: true");
  const unlink = post.indexOf("transaction.googleChatSpace.deleteMany");
  assert.ok(confirmation >= 0 && unlink > confirmation);
  assert.match(post, /if \(!parsed\.data\.replaceInaccessibleSpace\)/);
  assert.match(post, /transaction\.googleChatMembershipSync\.updateMany/);
  assert.match(post, /where: \{ subjectId \}/);
  assert.match(controls, /window\.confirm\(/);
  assert.match(controls, /does NOT delete the old Google Chat Space/i);
  assert.match(controls, /Replace inaccessible Space/);
  assert.match(controls, /spaceInaccessible/);
});

