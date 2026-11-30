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
  "https://www.googleapis.com/auth/chat.messages.create"
];

test("OAuth requests the four reviewed Chat scopes and the expected identity scope", () => {
  const source = read("src/lib/google-chat.ts");
  const scopesBlock = source.match(/const GOOGLE_SCOPES = \[([\s\S]*?)\];/);
  assert.ok(scopesBlock, "Google Chat scope list must be declared in one place.");
  const scopes = [...scopesBlock[1].matchAll(/"(https:\/\/www\.googleapis\.com\/auth\/[^"]+)"/g)].map(match => match[1]);
  assert.deepEqual(scopes, ["https://www.googleapis.com/auth/userinfo.email", ...requestedChatScopes]);
});

test("chat.spaces.readonly lists actual Spaces for the teacher's selector", () => {
  const route = read("src/app/api/teacher/google-chat/spaces/route.ts");
  const controls = read("src/components/GoogleChatControls.tsx");
  assert.match(route, /spaces\?pageSize=100/);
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
  assert.match(read("src/components/Portal.tsx"), /GoogleChatControls/);
});

test("chat.messages.create posts teacher-authored announcements", () => {
  const route = read("src/app/api/teacher/google-chat/subjects/[subjectId]/announcements/route.ts");
  const controls = read("src/components/GoogleChatControls.tsx");
  assert.match(route, /\/messages/);
  assert.match(route, /method:\s*"POST"/);
  assert.match(controls, /Send announcement/);
});

test("privacy notice and reviewer guide disclose every requested scope purpose", () => {
  const privacy = read("src/app/privacy/page.tsx");
  const guide = read("docs/google-chat-oauth-reviewer-guide.md");
  for (const scope of requestedChatScopes) {
    const shortName = scope.split("/").pop();
    assert.ok(privacy.includes(shortName), `Privacy notice must describe ${shortName}.`);
    assert.ok(guide.includes(scope), `Reviewer guide must document ${scope}.`);
  }
  assert.match(privacy, /does not use this connection to read Google Chat message history/i);
  assert.match(guide, /expand \*\*Show all services\*\*/);
});
