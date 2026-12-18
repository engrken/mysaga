const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const read = file => fs.readFileSync(path.join(process.cwd(), file), "utf8");

test("class announcements are tenant-, subject-, and teacher-scoped", () => {
  const route = read("src/app/api/teacher/subjects/[subjectId]/announcements/route.ts");
  const itemRoute = read("src/app/api/teacher/announcements/[announcementId]/route.ts");
  assert.match(route, /requireRole\("TEACHER"\)/);
  assert.match(route, /schoolId: teacher\.schoolId, teacherId: teacher\.id/);
  assert.match(route, /authorId: teacher\.id/);
  assert.match(itemRoute, /schoolId: teacher\.schoolId, authorId: teacher\.id/);
  assert.match(itemRoute, /subject: \{ schoolId: teacher\.schoolId, teacherId: teacher\.id \}/);
});

test("student feed only returns live notices from enrolled subjects", () => {
  const route = read("src/app/api/student/announcements/route.ts");
  const readRoute = read("src/app/api/student/announcements/[announcementId]/read/route.ts");
  assert.match(route, /requireRole\("STUDENT"\)/);
  assert.match(route, /status: "PUBLISHED"/);
  assert.match(route, /publishAt: \{ lte: now \}/);
  assert.match(route, /expiresAt: \{ gt: now \}/);
  assert.match(route, /studentUserId: student\.id/);
  assert.match(route, /studentNumber: \{ equals: student\.studentNumber\.trim\(\), mode: "insensitive" as const \}/);
  assert.match(route, /subject: \{ enrollments: \{ some:/);
  assert.match(readRoute, /subject: \{ enrollments: \{ some:/);
  assert.match(readRoute, /announcementRead\.upsert/);
});

test("announcement schema includes status and idempotent read receipts", () => {
  const schema = read("prisma/schema.prisma");
  const migration = read("prisma/migrations/20261127000400_class_announcements_bulletin/migration.sql");
  assert.match(schema, /model Announcement \{/);
  assert.match(schema, /model AnnouncementRead \{/);
  assert.match(schema, /@@unique\(\[announcementId, studentId\]\)/);
  assert.match(migration, /CREATE TYPE "AnnouncementStatus"/);
  assert.match(migration, /AnnouncementRead_announcementId_studentId_key/);
});

test("teacher gets a class tab and students get one compiled feed", () => {
  const portal = read("src/components/Portal.tsx");
  const nav = read("src/lib/class-navigation.ts");
  const page = read("src/app/[schoolId]/[page]/page.tsx");
  assert.match(nav, /"announcements"/);
  assert.match(portal, /openClassSection\("announcements"\)/);
  assert.match(portal, /<TeacherClassAnnouncements/);
  assert.match(portal, /<StudentAnnouncements/);
  assert.match(page, /page === "announcements" && user\.role !== "STUDENT"/);
});


test("archived announcements can be edited without being republished", () => {
  const component = read("src/components/SagaAnnouncements.tsx");
  assert.match(component, /status: item\.status/);
  assert.match(component, /<option value="ARCHIVED">Keep archived<\/option>/);
  assert.match(component, /form\.status === "ARCHIVED"/);
});

test("student route type accepts the dedicated announcements page", () => {
  const portal = read("src/components/Portal.tsx");
  const route = read("src/app/[schoolId]/[page]/page.tsx");
  assert.match(portal, /initialPage\?: "overview" \| "classes" \| "profile" \| "simulator" \| "chats" \| "announcements"/);
  assert.match(route, /type PageName = .*"announcements"/);
});


test("school-wide announcements are separate, tenant-scoped, and read-only to ordinary school users", () => {
  const schema = read("prisma/schema.prisma");
  const route = read("src/app/api/school-announcements/route.ts");
  const item = read("src/app/api/school-announcements/[announcementId]/route.ts");
  const readRoute = read("src/app/api/school-announcements/[announcementId]/read/route.ts");
  assert.match(schema, /canManageSchoolAnnouncements\s+Boolean\s+@default\(false\)/);
  assert.match(schema, /model Announcement \{[\s\S]*?subjectId String\?/);
  assert.match(route, /schoolId: user\.schoolId/);
  assert.match(route, /subjectId: null/);
  assert.match(route, /status: "PUBLISHED"/);
  assert.match(route, /canManageSchoolAnnouncements/);
  assert.match(route, /requireRole\("TEACHER"\)/);
  assert.match(item, /schoolId: teacher\.schoolId, subjectId: null/);
  assert.match(readRoute, /schoolId: user\.schoolId/);
  assert.match(readRoute, /announcementRead\.upsert/);
});

test("only school administrators or tenant managers can delegate same-school faculty publishing", () => {
  const managers = read("src/app/api/teacher/school-announcements/managers/route.ts");
  assert.match(managers, /!teacher\\.isSchoolAdmin && !teacher\\.isTenantManager/);
  assert.match(managers, /schoolId: teacher\.schoolId/);
  assert.match(managers, /role: "TEACHER"/);
  assert.match(managers, /canManageSchoolAnnouncements: parsed\.data\.canManage/);
  assert.match(managers, /disabledAt: null/);
});

test("school-wide announcement UI is a separate responsive board with role labels and safe Markdown", () => {
  const page = read("src/app/[schoolId]/school-announcements/page.tsx");
  const board = read("src/components/SchoolAnnouncementsBoard.tsx");
  const markdown = read("src/lib/announcement-markdown.tsx");
  const nav = read("src/components/Portal.tsx");
  assert.match(page, /schoolId !== user\.school\.slug/);
  assert.match(board, /SCHOOL-WIDE NOTICE BOARD/);
  assert.match(board, /Authorized faculty publishers/);
  assert.match(board, /AnnouncementMarkdown/);
  assert.match(board, /item\.author\.role/);
  assert.match(board, /isPinned/);
  assert.match(board, /min-w-0/);
  assert.match(nav, /School Announcements/);
  assert.doesNotMatch(markdown, /dangerouslySetInnerHTML/);
  assert.match(markdown, /noopener noreferrer/);
});

test("class bulletin remains subject-scoped and formatted separately from school notices", () => {
  const classRoute = read("src/app/api/teacher/subjects/[subjectId]/announcements/route.ts");
  const studentRoute = read("src/app/api/student/announcements/route.ts");
  const component = read("src/components/SagaAnnouncements.tsx");
  assert.match(classRoute, /schoolId: teacher\.schoolId, subjectId, authorId: teacher\.id/);
  assert.match(classRoute, /author: \{ select: \{ id: true, fullName: true, role: true \} \}/);
  assert.match(studentRoute, /subject: \{ enrollments: \{ some:/);
  assert.match(studentRoute, /author: \{ select: \{ id: true, fullName: true, role: true \} \}/);
  assert.match(component, /AnnouncementMarkdown/);
  assert.match(component, /Pin this announcement at the top of the class feed/);
});
