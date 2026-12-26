const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const read = file => fs.readFileSync(path.join(process.cwd(), file), "utf8");

test("school announcement API returns only live same-school notices to active school users", () => {
  const route = read("src/app/api/school-announcements/route.ts");
  assert.match(route, /user\.role !== "TEACHER" && user\.role !== "STUDENT"/);
  assert.match(route, /schoolId: user\.schoolId/);
  assert.match(route, /status: "PUBLISHED"/);
  assert.match(route, /publishAt: \{ lte: now \}/);
  assert.match(route, /expiresAt: \{ gt: now \}/);
  assert.match(route, /user\.isSchoolAdmin \|\| user\.isTenantManager/);
  assert.match(route, /authorId: user\.id/);
  assert.match(route, /schoolAnnouncement\.findMany/);
  assert.match(route, /schoolAnnouncement\.create/);
});

test("school announcement writes require a teacher and restrict edits to author or school admin", () => {
  const create = read("src/app/api/school-announcements/route.ts");
  const manage = read("src/app/api/teacher/school-announcements/[announcementId]/route.ts");
  assert.match(create, /requireRole\("TEACHER"\)/);
  assert.match(create, /schoolId: teacher\.schoolId/);
  assert.match(create, /authorId: teacher\.id/);
  assert.match(create, /auditEvent\.create/);
  assert.match(manage, /where: \{ id: announcementId, schoolId: teacher\.schoolId \}/);
  assert.match(manage, /function canManage\(user: \{ id: string; isSchoolAdmin: boolean; isTenantManager: boolean \}, authorId: string\)/);
  assert.match(manage, /return user\.isSchoolAdmin \|\| user\.isTenantManager \|\| user\.id === authorId/);
  assert.equal((manage.match(/canManage\(manager, existing\.authorId\)/g) || []).length, 2);
  assert.match(manage, /const account = await tx\.user\.findFirst/);
  assert.match(manage, /select: \{ isSchoolAdmin: true \}/);
  assert.match(manage, /isSchoolAdmin: account\.isSchoolAdmin/);
  assert.doesNotMatch(manage, /\bprisma\./);
  assert.match(manage, /where: \{ id: announcementId, schoolId: teacher\.schoolId \}/);
  assert.match(manage, /schoolAnnouncement\.update/);
  assert.match(manage, /schoolAnnouncement\.delete/);
});

test("school-wide and class boards have separate models, routes and navigation labels", () => {
  const schema = read("prisma/schema.prisma");
  const classApi = read("src/app/api/teacher/subjects/[subjectId]/announcements/route.ts");
  const schoolApi = read("src/app/api/school-announcements/route.ts");
  const portal = read("src/components/Portal.tsx");
  assert.match(schema, /model SchoolAnnouncement \{/);
  assert.match(schema, /model Announcement \{/);
  assert.match(schema, /model AnnouncementRead \{/);
  assert.match(classApi, /subjectId/);
  assert.match(schoolApi, /schoolAnnouncement/);
  assert.match(portal, /navigatePage\("school-announcements"\)/);
  assert.match(portal, /navigatePage\("announcements"\)/);
  assert.match(portal, /School announcements/);
  assert.match(portal, /Class announcements/);
});

test("Markdown announcement rendering allows safe links and never renders raw HTML", () => {
  const body = read("src/components/AnnouncementBody.tsx");
  assert.match(body, /safeHref/);
  assert.match(body, /url\.protocol === "https:" \|\| url\.protocol === "http:"/);
  assert.match(body, /target="_blank" rel="noopener noreferrer"/);
  assert.doesNotMatch(body, /dangerouslySetInnerHTML/);
});

test("school announcement migration retains only tenant-scoped announcement fields and indexes", () => {
  const migration = read("prisma/migrations/20261218180000_school_announcements_native_chat/migration.sql");
  assert.match(migration, /CREATE TABLE "SchoolAnnouncement"/);
  assert.match(migration, /SchoolAnnouncement_schoolId_status_isPinned_publishAt_idx/);
  assert.match(migration, /SchoolAnnouncement_authorId_createdAt_idx/);
  assert.match(migration, /ON DELETE CASCADE ON UPDATE CASCADE/);
  assert.match(migration, /DROP TABLE IF EXISTS "GoogleChatStudentConnection"/);
});
