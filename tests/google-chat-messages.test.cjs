const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");

const root = path.resolve(__dirname, "..");
const read = relative => fs.readFileSync(path.join(root, relative), "utf8");

test("teacher baseline separates message read, create and reactions from optional message management", () => {
  const source = read("src/lib/google-chat.ts");
  const scopes = source.match(/const GOOGLE_SCOPES = \[([\s\S]*?)\];/);
  assert.ok(scopes);
  assert.match(source, /CHAT_MESSAGES_READ_SCOPE = "https:\/\/www\.googleapis\.com\/auth\/chat\.messages\.readonly"/);
  assert.match(source, /CHAT_MESSAGES_CREATE_SCOPE = "https:\/\/www\.googleapis\.com\/auth\/chat\.messages\.create"/);
  assert.match(source, /CHAT_MESSAGES_REACTIONS_SCOPE = "https:\/\/www\.googleapis\.com\/auth\/chat\.messages\.reactions"/);
  assert.match(source, /CHAT_MESSAGES_MANAGE_SCOPE = "https:\/\/www\.googleapis\.com\/auth\/chat\.messages"/);
  assert.match(scopes[1], /CHAT_MESSAGES_READ_SCOPE/);
  assert.match(scopes[1], /CHAT_MESSAGES_CREATE_SCOPE/);
  assert.match(scopes[1], /CHAT_MESSAGES_REACTIONS_SCOPE/);
  assert.doesNotMatch(scopes[1], /CHAT_MESSAGES_MANAGE_SCOPE/);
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
  assert.match(route, /CHAT_MESSAGES_READ_SCOPE/);
  assert.match(route, /CHAT_MESSAGES_CREATE_SCOPE/);
  assert.match(route, /CHAT_MESSAGES_REACTIONS_SCOPE/);
  assert.match(route, /CHAT_MESSAGES_MANAGE_SCOPE/);
  assert.match(route, /state !== "JOINED"/);
  assert.match(route, /reconnectRequired: true/);
});

test("Google Chat feed supports history pagination and transient message serialization", () => {
  const route = read("src/app/api/class-chats/[subjectId]/google-messages/route.ts");
  assert.match(route, /orderBy: "createTime DESC"/);
  assert.match(route, /pageSize: "100"/);
  assert.match(route, /message.threadReply !== true/);
  assert.match(route, /pageToken/);
  assert.match(route, /spaces\.messages\.list|\/messages\?/);
  assert.match(route, /nextPageToken/);
  assert.match(route, /cardsV2/);
  assert.match(route, /Cache-Control/);
  assert.doesNotMatch(route, /prisma\.[a-zA-Z]*Message\.(create|upsert)/);
});

test("Teachers and connected students can create text messages and manage only their own messages", () => {
  const route = read("src/app/api/class-chats/[subjectId]/google-messages/route.ts");
  const component = read("src/components/GoogleChatMessages.tsx");
  assert.match(route, /action: z\.literal\("create"\)/);
  assert.match(route, /method: "POST"/);
  assert.match(route, /method: "PATCH"/);
  assert.match(route, /updateMask=text/);
  assert.match(route, /sender\.name !== context\.currentGoogleUser/);
  assert.match(route, /method: "DELETE"/);
  assert.match(component, /google-chat-composer/);
  assert.match(component, /Save changes/);
  assert.match(component, /Delete/);
  assert.match(component, /editingName/);
  assert.ok(component.includes('message.canManage && !message.optimistic && <div className="google-chat-message-actions">'));
  assert.match(route, /studentConnectionRequired: true/);
  assert.match(route, /googleChatStudentAccessToken/);
  assert.match(route, /verifyOwnsMessage/);
  assert.match(route, /canManageMessages: user\.role === "TEACHER"[\s\S]*?teacherCanManageMessages[\s\S]*?studentChatConnected[\s\S]*?CHAT_MESSAGES_MANAGE_SCOPE/);
  assert.match(route, /if \(!resolved\.canManageMessages\)/);
  assert.match(route, /messageManagementPermissionRequired: true/);
  assert.match(route, /canSendMessages: user\.role === "TEACHER" \? teacherCanSendMessages : studentChatConnected/);
  assert.match(component, /canSendMessages \? <form className="google-chat-composer"/);
  assert.match(component, /Connect Google Chat account/);
  assert.match(component, /disconnectStudentChat/);
  assert.match(component, /studentGoogleChat/);
  assert.match(component, /Google Chat connected/);
  assert.match(component, /messageManagementPermissionRequired/);
  assert.match(component, /Enable edit and delete for my own messages/);
  assert.match(component, /manageMessages/);
  assert.match(component, /method: "DELETE"/);
  assert.ok(component.includes("message.text && <button type=\"button\""));
  assert.ok(component.includes("deleteMessage(message)"));
});

test("Google Chat thread replies stay with their parent message and use the connected writer account", () => {
  const route = read("src/app/api/class-chats/[subjectId]/google-messages/route.ts");
  const component = read("src/components/GoogleChatMessages.tsx");
  assert.match(route, /threadNameSchema/);
  assert.match(route, /threadBelongsToSpace/);
  assert.match(route, /parentMessage\.threadReply === true/);
  assert.match(route, /parentMessage\.thread\?\.name !== create\.data\.threadName/);
  assert.match(route, /filter: "thread\.name = " \+ parsedThreadName\.data/);
  assert.match(route, /messageReplyOption=REPLY_MESSAGE_OR_FAIL/);
  assert.match(route, /spaceThreadingState/);
  assert.match(route, /threadingEnabled/);
  assert.match(route, /messageBody\.thread = \{ name: create\.data\.threadName \}/);
  assert.match(route, /message\.threadReply !== true/);
  assert.match(route, /resolved\.token,[\s\S]*?target/);
  assert.match(component, /threadReplies/);
  assert.match(component, /createThreadReply/);
  assert.match(component, /parentMessageName/);
  assert.match(component, /google-chat-inline-thread/);
  assert.match(component, /!message\.threadReply/);
  assert.match(component, /threadingEnabled === false/);
  assert.match(component, /setInterval\(refresh, 5000\)/);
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

test("Google Chat message event API supports automatic created, updated, and deleted changes", () => {
  const route = read("src/app/api/class-chats/[subjectId]/google-messages/route.ts");
  assert.match(route, /eventsSince/);
  assert.match(route, /spaceEvents/);
  assert.match(route, /startTime/);
  assert.match(route, /google\.workspace\.chat\.message\.v1\.created/);
  assert.match(route, /google\.workspace\.chat\.message\.v1\.updated/);
  assert.match(route, /google\.workspace\.chat\.message\.v1\.deleted/);
  assert.match(route, /messageBatchCreatedEventData/);
  assert.match(route, /messageBatchUpdatedEventData/);
  assert.match(route, /messageBatchDeletedEventData/);
  assert.match(route, /eventType = \(event\.eventType \?\? ""\)\.toLowerCase\(\)/);
  assert.match(route, /nextPageToken/);
  assert.match(route, /checkedAt/);
  assert.match(route, /28 \* 24 \* 60 \* 60 \* 1000/);
});

test("Class Chats uses Google Chat as its only conversation source", () => {
  const hub = read("src/components/ClassChatsHub.tsx");
  const inbox = read("src/components/GoogleChatClassInbox.tsx");
  const component = read("src/components/GoogleChatMessages.tsx");
  const api = read("src/app/api/class-chats/route.ts");
  assert.match(hub, /GoogleChatClassInbox/);
  assert.doesNotMatch(hub, /SAGA Messages|class-chat-source-tabs/);
  assert.match(inbox, /Google Chat Spaces/);
  assert.match(inbox, /<GoogleChatMessages/);
  assert.match(component, /eventsSince/);
  assert.match(component, /pollEvents/);
  assert.match(component, /eventPageTokenRef/);
  assert.match(component, /eventPollCheckedAtRef/);
  assert.match(component, /eventCursorRef\.current = eventPollCheckedAtRef\.current/);
  assert.match(component, /schedule\(failures \? Math\.min\(5000 \* Math\.pow\(2, failures\), 30_000\) : 5000\)/);
  assert.match(component, /document\.visibilityState !== "visible"/);
  assert.doesNotMatch(component, />Refresh</);
  assert.doesNotMatch(api, /addChatSummaries|ClassChatMessage|lastMessageSender|unreadCount/);
});

test("Google Chat thread has separate incoming and outgoing bubbles, grouping, search, and anchored composer", () => {
  const component = read("src/components/GoogleChatMessages.tsx");
  const css = read("src/app/globals.css");
  assert.match(component, /message\.sender\.name === currentGoogleUser/);
  assert.match(component, /is-incoming/);
  assert.match(component, /is-outgoing/);
  assert.match(component, /groupedWith/);
  assert.match(component, /google-chat-date-divider/);
  assert.match(component, /google-chat-sender-avatar/);
  assert.match(component, /google-chat-search-row/);
  assert.match(component, /google-chat-composer/);
  assert.match(component, /google-chat-emoji-picker/);
  assert.match(component, /aria-live="polite"/);
  assert.match(component, /google-chat-student-composer/);
  assert.match(component, /Typing and peer read receipts are not exposed by this integration/);
  assert.match(css, /\.google-chat-message-row\.is-incoming/);
  assert.match(css, /\.google-chat-message-row\.is-outgoing/);
  assert.match(css, /\.google-chat-composer\{/);
  assert.match(css, /@media\(max-width:760px\)/);
});

test("OAuth, Privacy, Terms, and reviewer instructions describe the same messages capability", () => {
  const source = read("src/lib/google-chat.ts");
  const privacy = read("src/app/privacy/page.tsx");
  const terms = read("src/app/terms/page.tsx");
  const guide = read("docs/google-chat-oauth-reviewer-guide.md");
  const controls = read("src/components/GoogleChatControls.tsx");
  for (const value of [source, privacy, terms, guide, controls]) {
    assert.ok(value.includes("chat.messages.readonly"), "Every disclosure must name read-only messages access.");
    assert.ok(value.includes("chat.messages.create"), "Every disclosure must name message creation.");
    assert.ok(value.includes("chat.messages.reactions"), "Every disclosure must name reaction access.");
    assert.ok(value.includes("chat.messages"), "Every disclosure must explain the optional message-management scope.");
  }
  assert.match(privacy, /active, joined member/);
  assert.match(privacy, /transiently/);
  assert.match(privacy, /threaded replies/);
  assert.match(privacy, /cannot be\s+converted through the current API/);
  assert.match(terms, /has joined that Space/);
  assert.match(terms, /reply within an existing Google Chat message thread/);
  assert.match(terms, /cannot be\s+converted/);
  assert.match(guide, /message read, text send, threaded reply, edit\/delete/);
  assert.match(guide, /nested thread panel/);
  assert.match(controls, /card payloads/);
});
