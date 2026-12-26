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
  assert.match(portal, /initialPage\?: .*"google-chat".*"school-announcements".*"announcements"/);
  assert.match(route, /type PageName = .*"announcements"/);
});

test("school-wide and class announcement boards are separate tenant-scoped models", () => {
  const schema = read("prisma/schema.prisma");
  const migration = read("prisma/migrations/20261218180000_school_announcements_native_chat/migration.sql");
  const start = schema.indexOf("model SchoolAnnouncement {");
  const end = schema.indexOf("\nmodel ", start + 8);
  assert.ok(start >= 0 && end > start);
  const schoolModel = schema.slice(start, end);
  assert.match(schoolModel, /schoolId\s+String/);
  assert.match(schoolModel, /authorId\s+String/);
  assert.match(schoolModel, /isPinned\s+Boolean/);
  assert.match(schoolModel, /status\s+AnnouncementStatus/);
  assert.match(schoolModel, /@@index\(\[schoolId, status, isPinned, publishAt\]\)/);
  assert.match(migration, /CREATE TABLE "SchoolAnnouncement"/);
  assert.match(migration, /SchoolAnnouncement_schoolId_fkey/);
  assert.match(migration, /SchoolAnnouncement_authorId_fkey/);
  const classStart = schema.indexOf("model Announcement {");
  const classEnd = schema.indexOf("\nmodel ", classStart + 8);
  const classModel = schema.slice(classStart, classEnd);
  assert.match(classModel, /subjectId\s+String\s/);
  assert.doesNotMatch(classModel, /subjectId\s+String\?/);
});

test("school-wide announcement APIs restrict visibility and management by tenant and author role", () => {
  const route = read("src/app/api/school-announcements/route.ts");
  const itemRoute = read("src/app/api/teacher/school-announcements/[announcementId]/route.ts");
  assert.match(route, /user\.schoolId/);
  assert.match(route, /user\.role !== "TEACHER" && user\.role !== "STUDENT"/);
  assert.match(route, /status: "PUBLISHED"/);
  assert.match(route, /publishAt: \{ lte: now \}/);
  assert.match(route, /expiresAt: \{ gt: now \}/);
  assert.match(route, /isSchoolAdmin \|\| user\.isTenantManager/);
  assert.match(route, /authorId: user\.id/);
  assert.match(route, /requireRole\("TEACHER"\)/);
  assert.match(itemRoute, /schoolId: teacher\.schoolId/);
  assert.match(itemRoute, /function canManage\(user: \{ id: string; isSchoolAdmin: boolean; isTenantManager: boolean \}, authorId: string\)/);
  assert.match(itemRoute, /return user\.isSchoolAdmin \|\| user\.isTenantManager \|\| user\.id === authorId/);
  assert.equal((itemRoute.match(/!canManage\(teacher, existing\.authorId\)/g) || []).length, 2);
  assert.match(itemRoute, /status: z\.enum\(\["DRAFT", "PUBLISHED", "ARCHIVED"\]\)/);
});

test("school board displays pinned Markdown notices with responsive cards and per-author editing rules", () => {
  const board = read("src/components/SchoolAnnouncementsBoard.tsx");
  const markdown = read("src/components/AnnouncementBody.tsx");
  const css = read("src/app/globals.css");
  assert.match(board, /isPinned/);
  assert.match(board, /managerId/);
  assert.match(board, /canManageAll \|\| item\.author\.id === managerId/);
  assert.match(board, /New announcement/);
  assert.match(board, /Archive/);
  assert.match(markdown, /safeHref/);
  assert.match(markdown, /url\.protocol === "https:" \|\| url\.protocol === "http:"/);
  assert.doesNotMatch(markdown, /dangerouslySetInnerHTML/);
  assert.match(css, /school-announcement-grid/);
  assert.match(css, /grid-template-columns:repeat\(2,minmax\(0,1fr\)\)/);
  assert.match(css, /@media\(max-width:760px\)[\s\S]*school-announcement-grid/);
});

test("student class workspace exposes only enrolled class announcements and native Portal Chat", () => {
  const route = read("src/app/[schoolId]/classes/[classSlug]/page.tsx");
  const workspace = read("src/components/StudentClassWorkspace.tsx");
  const feed = read("src/app/api/student/announcements/route.ts");
  assert.match(route, /user\.role === "STUDENT"/);
  assert.match(route, /schoolId: school\.id, enrollments: \{ some: \{ OR: identity \} \}/);
  assert.match(route, /return <StudentClassWorkspace/);
  assert.doesNotMatch(route.slice(route.indexOf('if (user.role === "STUDENT")'), route.indexOf('if (user.role !== "TEACHER")')), /initialPage="classes"|Portal user/);
  assert.match(workspace, /StudentAnnouncements subjectId=\{classInfo\.id\}/);
  assert.match(workspace, /Open Portal Chat/);
  assert.match(feed, /searchParams\.get\("subjectId"\)/);
  assert.match(feed, /subjectId: requestedSubjectId/);
  assert.match(feed, /subject: \{ enrollments: \{ some:/);
});



test("teacher class announcement list and create use one verified school-principal transaction", () => {
  const route = read("src/app/api/teacher/subjects/[subjectId]/announcements/route.ts");
  assert.match(route, /withSchoolPrincipalContextTransaction\(principal, async tx/);
  assert.match(route, /tx\.subject\.findFirst/);
  assert.match(route, /tx\.announcement\.findMany/);
  assert.match(route, /tx\.announcement\.create/);
  assert.match(route, /schoolId: teacher\.schoolId, teacherId: teacher\.id/);
  assert.match(route, /schoolId: teacher\.schoolId, subjectId, authorId: teacher\.id/);
  assert.doesNotMatch(route, /\bprisma\./);
});

test("teacher class announcement update and delete keep resource authorization inside the tenant transaction", () => {
  const route = read("src/app/api/teacher/announcements/[announcementId]/route.ts");
  assert.equal((route.match(/withSchoolPrincipalContextTransaction\(principal/g) || []).length, 2);
  assert.match(route, /tx\.announcement\.findFirst/);
  assert.match(route, /tx\.announcement\.updateMany/);
  assert.match(route, /tx\.announcement\.deleteMany/);
  assert.match(route, /schoolId: teacher\.schoolId/);
  assert.match(route, /authorId: teacher\.id/);
  assert.match(route, /subject: \{ schoolId: teacher\.schoolId, teacherId: teacher\.id \}/);
  assert.doesNotMatch(route, /\bprisma\./);
});

test("school-wide announcement reads and creation use the verified same-school transaction", () => {
  const route = read("src/app/api/school-announcements/route.ts");
  assert.match(route, /withSchoolPrincipalContextTransaction\(principal, async tx/);
  assert.match(route, /tx\.schoolAnnouncement\.findMany/);
  assert.match(route, /tx\.user\.findFirst/);
  assert.match(route, /schoolId: user\.schoolId/);
  assert.match(route, /account\.isSchoolAdmin \|\| user\.isTenantManager/);
  assert.match(route, /tx\.schoolAnnouncement\.create/);
  assert.match(route, /tx\.auditEvent\.create/);
  assert.doesNotMatch(route, /\bprisma\./);
});

test("school-wide announcement management keeps author/admin checks, updates and audit writes in one transaction", () => {
  const route = read("src/app/api/teacher/school-announcements/[announcementId]/route.ts");
  assert.equal((route.match(/withSchoolPrincipalContextTransaction\(principal/g) || []).length, 2);
  assert.match(route, /tx\.user\.findFirst/);
  assert.match(route, /select: \{ isSchoolAdmin: true \}/);
  assert.match(route, /canManage\(manager, existing\.authorId\)/);
  assert.match(route, /manager\.isSchoolAdmin \|\| manager\.isTenantManager/);
  assert.match(route, /tx\.schoolAnnouncement\.updateMany/);
  assert.match(route, /tx\.schoolAnnouncement\.deleteMany/);
  assert.equal((route.match(/tx\.auditEvent\.create/g) || []).length, 2);
  assert.doesNotMatch(route, /\bprisma\./);
});

