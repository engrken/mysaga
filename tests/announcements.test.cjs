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


test("school announcement login prompts and live notifications are per-student and tenant-scoped", () => {
  const schema = read("prisma/schema.prisma");
  const migration = read("prisma/migrations/20261224000100_school_announcement_student_prompts/migration.sql");
  const promptRoute = read("src/app/api/student/school-announcements/prompts/route.ts");
  const portal = read("src/components/Portal.tsx");
  const promptUi = read("src/components/student-portal/SchoolAnnouncementPrompts.tsx");
  const promptCss = read("src/components/student-portal/SchoolAnnouncementPrompts.module.css");
  const board = read("src/components/SchoolAnnouncementsBoard.tsx");
  const createRoute = read("src/app/api/school-announcements/route.ts");
  const updateRoute = read("src/app/api/teacher/school-announcements/[announcementId]/route.ts");

  assert.ok(schema.includes("model SchoolAnnouncementReceipt {"));
  assert.ok(schema.includes("doNotShowAgain"));
  assert.ok(schema.includes("isImportant"));
  assert.ok(migration.includes('CREATE TABLE "SchoolAnnouncementReceipt"'));
  assert.ok(migration.includes('FOREIGN KEY ("schoolId", "announcementId")'));
  assert.ok(migration.includes('FOREIGN KEY ("schoolId", "studentId")'));

  assert.ok(promptRoute.includes('requireRole("STUDENT")'));
  assert.ok(promptRoute.includes("schoolId: student.schoolId"));
  assert.ok(promptRoute.includes("studentId: student.id"));
  assert.ok(promptRoute.includes("doNotShowAgain: true"));
  assert.ok(promptRoute.includes("OR: [{ updatedAt: { gte: since } }, { publishAt: { gte: since } }]"));
  assert.ok(promptRoute.includes("prisma.schoolAnnouncementReceipt.upsert"));
  assert.ok(promptRoute.includes("schoolId_announcementId_studentId"));

  assert.ok(portal.includes("!teacher && !user.isDemo && <StudentSchoolAnnouncementPrompts"));
  assert.ok(portal.includes("enabled={!onboardingOpen}"));
  assert.ok(promptUi.includes("if (!enabled) return;"));
  assert.ok(promptUi.includes("readSessionDismissals(studentId)"));
  assert.ok(promptUi.includes("rememberSessionDismissals(studentId, loginAnnouncements)"));
  assert.ok(portal.includes("studentId={user.id}"));
  assert.ok(portal.includes("sessionStorage.removeItem"));
  assert.ok(promptUi.includes("POLL_INTERVAL_MS = 60_000"));
  assert.ok(promptUi.includes("seenAnnouncementUpdatesRef"));
  assert.ok(promptUi.includes("item.updatedAt"));
  assert.ok(promptRoute.includes("publishAt: { lte: now }"));
  assert.ok(promptUi.includes("TOAST_DURATION_MS = 60_000"));
  assert.ok(promptUi.includes("Do Not Show This Announcement Again"));
  assert.ok(promptUi.includes('method: "POST"'));
  assert.ok(promptCss.includes("animation: announcementToastFade 4s ease 56s forwards;"));
  assert.ok(promptCss.includes("animation: announcementTimer 60s linear forwards;"));

  assert.ok(board.includes('canManageAll && <div className="form-check mb-3"'));
  assert.ok(board.includes("isImportant"));
  assert.ok(createRoute.includes("Boolean((teacher.isSchoolAdmin || teacher.isTenantManager) && parsed.data.isImportant)"));
  assert.ok(updateRoute.includes("teacher.isSchoolAdmin || teacher.isTenantManager ? parsed.data.isImportant ?? existing.isImportant : existing.isImportant"));
});
