const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");

const root = path.resolve(__dirname, "..");
const read = relative => fs.readFileSync(path.join(root, relative), "utf8");

test("the full chat.messages scope is requested instead of narrower read/create scopes", () => {
  const source = read("src/lib/google-chat.ts");
  const scopes = source.match(/const GOOGLE_SCOPES = \[([\s\S]*?)\];/);
  assert.ok(scopes);
  assert.match(scopes[1], /https:\/\/www\.googleapis\.com\/auth\/chat\.messages["']/);
  assert.doesNotMatch(scopes[1], /chat\.messages\.readonly|chat\.messages\.create/);
});

test("Google Chat message API is limited to the linked class Space and current school", () => {
  const route = read("src/app/api/class-chats/[subjectId]/google-messages/route.ts");
  assert.match(route, /where: user\.role === "TEACHER"/);
  assert.match(route, /teacherId: user\.id/);
  assert.match(route, /studentUserId: user[.]id/);
  assert.match(route, /studentNumber: [{] equals: user[.]studentNumber[.]trim[(][)], mode: "insensitive" as const [}]/);
  assert.match(route, /googleChatSpace: \{ select: \{ spaceName: true/);
  assert.match(route, /messageBelongsToSpace/);
  assert.match(route, /resolved\.spaceName/);
  assert.match(route, /CHAT_MESSAGES_SCOPE/);
  assert.match(route, /state !== "JOINED"/);
  assert.match(route, /reconnectRequired: true/);
});

test("Google Chat feed supports history pagination and transient message serialization", () => {
  const route = read("src/app/api/class-chats/[subjectId]/google-messages/route.ts");
  assert.match(route, /orderBy: "createTime DESC"/);
  assert.match(route, /pageSize: "25"/);
  assert.match(route, /pageToken/);
  assert.match(route, /spaces\.messages\.list|\/messages\?/);
  assert.match(route, /nextPageToken/);
  assert.match(route, /cardsV2/);
  assert.match(route, /Cache-Control/);
  assert.doesNotMatch(route, /prisma\.[a-zA-Z]*Message\.(create|upsert)/);
});

test("Google Chat teacher can create text messages and manage own message text", () => {
  const route = read("src/app/api/class-chats/[subjectId]/google-messages/route.ts");
  const component = read("src/components/GoogleChatMessages.tsx");
  assert.match(route, /action: z\.literal\("create"\)/);
  assert.match(route, /method: "POST"/);
  assert.match(route, /method: "PATCH"/);
  assert.match(route, /updateMask=text/);
  assert.match(route, /sender\.name !== context\.currentGoogleUser/);
  assert.match(route, /method: "DELETE"/);
  assert.match(component, /Send Google Chat message/);
  assert.match(component, /Save changes/);
  assert.match(component, /Delete/);
  assert.match(component, /editingName/);
  assert.ok(component.includes('message.canManage && role === "TEACHER" && <div className="google-chat-message-actions">'));
  assert.ok(component.includes("message.text && <button type=\"button\""));
  assert.ok(component.includes("deleteMessage(message)"));
});

test("Google Chat reactions can be listed, added, and removed only by the connected teacher identity", () => {
  const route = read("src/app/api/class-chats/[subjectId]/google-messages/route.ts");
  const component = read("src/components/GoogleChatMessages.tsx");
  assert.match(route, /pageSize: "100"/);
  assert.match(route, /reactionPageToken/);
  assert.ok(route.includes('parsedName.data + "/reactions?" + params.toString()'));
  assert.match(route, /action: z\.literal\("react"\)/);
  assert.match(route, /method: "POST"/);
  assert.match(route, /action: z\.literal\("delete-reaction"\)/);
  assert.match(route, /item\.user\?\.name === resolved\.currentGoogleUser/);
  assert.match(route, /method: "DELETE"/);
  assert.match(component, /QUICK_REACTIONS/);
  assert.match(component, /Reactions/);
  assert.ok(component.includes("reaction.ownedByCurrentUser"));
  assert.match(component, /Remove your reaction/);
});

test("Google Chat card previews are rendered as text and safe HTTPS links only", () => {
  const component = read("src/components/GoogleChatMessages.tsx");
  assert.match(component, /GoogleCardPreview/);
  assert.match(component, /safeExternalUrl/);
  assert.match(component, /url\.protocol === "https:"/);
  assert.match(component, /cardsV2/);
  assert.match(component, /target="_blank" rel="noopener noreferrer"/);
  assert.doesNotMatch(component, /dangerouslySetInnerHTML/);
  assert.match(component, /read-only/);
});

test("Class Chats presents separate SAGA and Google Chat feeds", () => {
  const hub = read("src/components/ClassChatsHub.tsx");
  assert.match(hub, /SAGA Messages/);
  assert.match(hub, /Google Chat Space/);
  assert.match(hub, /<GoogleChatMessages/);
  assert.match(hub, /chatSource === "google"/);
});

test("OAuth, Privacy, Terms, and reviewer instructions describe the same messages capability", () => {
  const source = read("src/lib/google-chat.ts");
  const privacy = read("src/app/privacy/page.tsx");
  const terms = read("src/app/terms/page.tsx");
  const guide = read("docs/google-chat-oauth-reviewer-guide.md");
  const controls = read("src/components/GoogleChatControls.tsx");
  for (const value of [source, privacy, terms, guide, controls]) {
    assert.ok(value.includes("chat.messages"), "Every disclosure must name the full messages scope.");
  }
  assert.match(privacy, /active, joined member/);
  assert.match(privacy, /transiently/);
  assert.match(terms, /has joined that Space/);
  assert.match(guide, /message read, text send, edit, delete/);
  assert.match(controls, /card payloads/);
});
