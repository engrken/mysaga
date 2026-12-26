import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync, existsSync } from "node:fs";

const read = path => readFileSync(new URL(path, import.meta.url), "utf8");
const hasNoCohortGate = source => {
  assert.doesNotMatch(source, /communicationsUatEnabled|isCommunicationsUat|SAGA_COMMUNICATIONS_UAT|not-in-uat-cohort/);
};

test("communications pages are available to every authenticated non-demo teacher and student", () => {
  const page = read("../src/app/[schoolId]/[page]/page.tsx");
  const portal = read("../src/components/Portal.tsx");
  const mobile = read("../src/components/MobileBottomNavigation.tsx");
  const classPage = read("../src/app/[schoolId]/classes/[classSlug]/page.tsx");
  const studentWorkspace = read("../src/components/StudentClassWorkspace.tsx");

  hasNoCohortGate(page);
  hasNoCohortGate(portal);
  hasNoCohortGate(mobile);
  hasNoCohortGate(classPage);
  assert.match(page, /page === "chats".*page === "google-chat".*page === "school-announcements"/s);
  assert.match(page, /user\.isDemo.*page === "chats"/s);
  assert.match(page, /user\.role !== "TEACHER".*user\.role !== "STUDENT"/s);
  assert.match(portal, /!user\.isDemo && tab === "chats"/);
  assert.match(portal, /!user\.isDemo && tab === "google-chat"/);
  assert.match(portal, /!user\.isDemo && tab === "school-announcements"/);
  assert.match(mobile, /label: "Chats", page: "chats"/);
  assert.match(classPage, /portalChatEnabled=\{!user\.isDemo\}/);
  assert.match(studentWorkspace, /portalChatEnabled &&/);
});

test("Portal Chat server access remains authenticated, role-aware, school-scoped and class-scoped", () => {
  const access = read("../src/lib/class-chat-access.ts");
  const index = read("../src/app/api/portal-chat/route.ts");
  const chatIndex = read("../src/app/api/class-chats/route.ts");
  const messages = read("../src/app/api/class-chats/[subjectId]/messages/route.ts");
  const attachment = read("../src/app/api/class-chats/[subjectId]/messages/[messageId]/attachment/route.ts");

  hasNoCohortGate(access);
  hasNoCohortGate(index);
  hasNoCohortGate(chatIndex);
  assert.match(access, /if \(!user \|\| user\.isDemo/);
  assert.match(access, /schoolId: user\.schoolId, teacherId: user\.id/);
  assert.match(access, /enrollments:\s*\{\s*some:/);
  assert.match(index, /schoolId: user\.schoolId, teacherId: user\.id/);
  assert.match(index, /enrollments: \{ some: \{ OR: identity \} \}/);
  assert.match(chatIndex, /schoolId: user\.schoolId, teacherId: user\.id/);
  assert.match(chatIndex, /subject: \{\s*schoolId: user\.schoolId/);
  assert.match(messages, /findClassChatAccess\(subjectId\)/);
  assert.match(attachment, /findClassChatAccess\(subjectId\)/);
});

test("school-wide announcements are tenant-scoped and retain teacher-only publishing", () => {
  const collection = read("../src/app/api/school-announcements/route.ts");
  const item = read("../src/app/api/teacher/school-announcements/[announcementId]/route.ts");
  const board = read("../src/components/SchoolAnnouncementsBoard.tsx");

  hasNoCohortGate(collection);
  hasNoCohortGate(item);
  assert.match(collection, /user\.schoolId/);
  assert.match(collection, /requireRole\("TEACHER"\)/);
  assert.match(collection, /schoolId: teacher\.schoolId/);
  assert.match(item, /requireRole\("TEACHER"\)/);
  assert.match(item, /schoolId: teacher\.schoolId/);
  assert.match(board, /canManageAll/);
});

test("Google Chat remains optional and its external operations are limited to the owning teacher and enrolled same-school students", () => {
  const chat = read("../src/lib/google-chat.ts");
  const provisioning = read("../src/lib/google-chat-provisioning.ts");
  const createClass = read("../src/app/api/teacher/subjects/route.ts");
  const connect = read("../src/app/api/teacher/google-chat/connect/route.ts");
  const space = read("../src/app/api/teacher/google-chat/subjects/[subjectId]/space/route.ts");
  const sync = read("../src/app/api/teacher/google-chat/subjects/[subjectId]/sync/route.ts");

  hasNoCohortGate(chat);
  hasNoCohortGate(provisioning);
  hasNoCohortGate(createClass);
  assert.match(chat, /schoolId === DEMO_SCHOOL_ID/);
  assert.doesNotMatch(chat, /isDemo: false/);
  assert.match(chat, /role: "STUDENT"/);
  assert.match(chat, /googleChatTeacherPrincipal\(\{ schoolId, teacherId \}\)/);
  assert.match(chat, /subject: \{ schoolId, teacherId/);
  assert.match(chat, /hasApprovedGoogleChatScopes\(connection\.scopes\)/);
  assert.match(provisioning, /subject: \{ schoolId, teacherId: owner\.teacherId \}/);
  assert.match(provisioning, /studentUserId: \{ not: null \}/);
  assert.match(provisioning, /schoolId === DEMO_SCHOOL_ID/);
  assert.doesNotMatch(provisioning, /isDemo: false/);
  assert.match(provisioning, /googleIdentity: \{ is: \{ schoolId \} \}/);
  assert.match(createClass, /provisionGoogleChatSpaceForSubject\(/);
  assert.match(connect, /requireRole\("TEACHER"\)/);
  assert.match(connect, /teacher\.isDemo/);
  assert.match(space, /schoolId: teacher\.schoolId, teacherId: teacher\.id/);
  assert.match(sync, /schoolId: teacher\.schoolId, teacherId: teacher\.id/);
  assert.match(sync, /teacher\.isDemo/);
  assert.doesNotMatch(sync, /isDemo: false/);
});

test("the former allowlist helper and UAT-only test are removed from the source tree", () => {
  assert.equal(existsSync(new URL("../src/lib/communications-uat.ts", import.meta.url)), false);
  assert.equal(existsSync(new URL("./communications-uat-gate-runner.mjs", import.meta.url)), false);
});

test("communications rollout has no feature switch or cohort allowlist wired into runtime or CI", () => {
  const packageJson = read("../package.json");
  const messengerWorkflow = read("../.github/workflows/class-messenger-validation.yml");
  const googleChatWorkflow = read("../.github/workflows/google-chat-integration.yml");
  for (const source of [packageJson, messengerWorkflow, googleChatWorkflow]) {
    assert.doesNotMatch(source, /SAGA_COMMUNICATIONS_UAT_|communications-uat-gate-runner/);
  }
  assert.match(packageJson, /test:communications/);
  assert.match(packageJson, /tests\/communications-access-runner\.mjs/);
});
