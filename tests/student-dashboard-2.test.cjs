const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const read = path => fs.readFileSync(path, "utf8");

test("student task center uses one scoped LMS feed with assessment-linked submission status", () => {
  const source = read("src/components/student-portal/StudentActionCenter.tsx");
  assert.match(source, /\/api\/student\/lms\/activities/);
  assert.doesNotMatch(source, /\/api\/student\/submission-monitoring/);
  assert.match(source, /x\.hasSubmission/);
  assert.match(source, /x\.quiz\?\.attempts/);
  assert.match(source, /progress\?\.isCompleted/);
  assert.match(source, /isLocked/);
  assert.match(source, /overdue/);
  assert.match(source, /Asia\/Manila/);
  assert.doesNotMatch(source, /while\(cursor\)|nextCursor/);
  assert.match(source, /learning and submission status can be verified/);
  assert.match(source, /Show all \u0024\{tasks.length\} tasks/);
});

test("student academic detail uses the per-enrollment grade endpoint without recalculating grades", () => {
  const source = read("src/components/student-portal/StudentAcademicDetails.tsx");
  assert.match(source, /\/api\/student\/grades\?enrollmentId=/);
  assert.match(source, /Configured allocation/);
  assert.match(source, /Effective course weight/);
  assert.match(source, /Assessment breakdown/);
  assert.match(source, /Attendance history/);
  for (const status of ["PRESENT", "ABSENT", "LATE", "EXCUSED"]) assert.ok(source.includes(status));
  assert.doesNotMatch(source, /calculateGradeBreakdown|equivalentFromBands/);
});
test("Student Dashboard 2.0 uses isolated fictional widgets in demo mode", () => {
  const overview = read("src/components/student-portal/OverviewDashboard.tsx");
  assert.match(overview, /demoMode \? <DemoStudentActionCenter\/> : <StudentActionCenter/);
  assert.match(overview, /demoMode \? <DemoStudentAcademicDetails\/> : <StudentAcademicDetails/);
  const demo = read("src/components/student-portal/DemoStudentExperience.tsx");
  assert.match(demo, /SAMPLE DATA — NOT OFFICIAL/);
  assert.match(demo, /Fictional sample course record/);
  assert.doesNotMatch(demo, /teacher-verified record/i);
  assert.match(demo, /Fictional quizzes, assignments, and lessons/);
  assert.doesNotMatch(demo, /fetch\(|\/api\/student\//);
  const css = read("src/app/student-mobile-ux.css");
  assert.match(css, /@media\(max-width:700px\)/);
  assert.match(css, /prefers-reduced-motion:reduce/);
});


test("student section shortcuts switch to Overview before scrolling and honor reduced motion",()=>{
  const portal=read("src/components/Portal.tsx");
  assert.match(portal, /setPendingStudentSection\(section\)/);
  assert.match(portal, /if \(tab !== "overview"\) navigatePage\("overview"\)/);
  assert.match(portal, /requestAnimationFrame/);
  assert.match(portal, /prefers-reduced-motion: reduce/);
  assert.match(portal, /pendingStudentSection === "learning" \? "student-lms-section" : "student-grade-section"/);
  const navigation=read("src/components/MobileBottomNavigation.tsx");
  assert.match(navigation, /new IntersectionObserver/);
  assert.match(navigation, /visibleSections = new Map/);
  assert.match(navigation, /visibleSections\.delete\(entry\.target\)/);
  assert.match(navigation, /if \(!visible\.length\)/);
  assert.match(navigation, /setActiveSection\(null\)/);
  assert.match(navigation, /student-lms-section/);
  assert.match(navigation, /student-grade-section/);
  assert.match(navigation, /activePage !== "overview"/);
  assert.match(navigation, /item.page === "overview" && activeSection/);
  assert.match(navigation, /item.section \? "location" : "page"/);
  assert.match(portal, /setPendingStudentSection\("learning"\)/);
  assert.match(portal, /setPendingStudentSection\("grades"\)/);
});


test("student lesson progress and notes use one school-principal transaction for lesson, prerequisite and own writes", () => {
  const helper = read("src/lib/student-lms-access.ts");
  const progress = read("src/app/api/lms/lessons/[id]/progress/route.ts");
  const notes = read("src/app/api/student/lms/lessons/[lessonId]/notes/route.ts");

  assert.ok(helper.includes("withSchoolPrincipalContextTransaction"));
  assert.ok(helper.includes('role: "STUDENT"'));
  assert.ok(helper.includes("activityEnrollmentIdentity(student)"));
  assert.ok(helper.includes("transaction.lmsLesson.findFirst"));
  assert.ok(helper.includes("transaction.lmsLessonProgress.findUnique"));
  assert.ok(helper.includes("requireAvailable"));
  assert.ok(!helper.includes("prisma."));

  assert.ok(progress.includes("withStudentLmsContextTransaction(student"));
  assert.ok(progress.includes("findStudentLmsLessonAccessInTransaction(tx, student, id, { requireAvailable: true })"));
  assert.ok(progress.includes("tx.lmsLessonProgress.findUnique"));
  assert.ok(progress.includes("tx.lmsLessonProgress.upsert"));
  assert.ok(progress.includes("completionTrigger === \"SCROLL_90\""));
  assert.ok(progress.includes("position >= 0.9"));
  assert.ok(!progress.includes("prisma."));

  assert.ok(notes.includes("withStudentLmsContextTransaction(student"));
  assert.ok(notes.includes("findStudentLmsLessonAccessInTransaction(tx, student, lessonId)"));
  assert.ok(notes.includes("tx.lmsLessonNote.findUnique"));
  assert.ok(notes.includes("tx.lmsLessonNote.upsert"));
  assert.ok(notes.includes("tx.lmsLessonNote.deleteMany"));
  assert.ok(notes.includes("sanitizeLessonHtml"));
  assert.ok(!notes.includes("prisma."));
});


test("student lesson attachment delivery authorizes and checks prerequisites in a school transaction before R2 access", () => {
  const route = read("src/app/api/lms/lesson-attachments/[id]/download/route.ts");
  assert.ok(route.includes("withSchoolPrincipalContextTransaction"));
  assert.ok(route.includes("withSchoolContextTransaction(user.schoolId"));
  assert.ok(route.includes("tx.lmsLessonAttachment.findFirst"));
  assert.ok(route.includes("tx.lmsLessonProgress.findUnique"));
  assert.ok(route.includes("activityEnrollmentIdentity(user)"));
  assert.ok(route.includes("schoolId: user.schoolId"));
  assert.ok(route.includes("teacherId: user.id"));
  assert.ok(route.includes("storageProvider: \"CLOUDFLARE_R2\""));
  assert.ok(route.includes("Complete the prerequisite lesson before viewing or downloading this file."));
  assert.ok(route.indexOf("withSchoolPrincipalContextTransaction") < route.indexOf("getR2Client().send"));
  assert.ok(!route.includes("prisma."));
  assert.ok(route.includes('attachment.fileKey.includes("\\\\"') || route.includes('attachment.fileKey.includes("\\\\\\\\")'));
});


test("Content Canvas image delivery uses school context for lesson, activity, enrollment and draft-preview checks", () => {
  const route = read("src/app/api/content-images/[id]/route.ts");
  assert.ok(route.includes("withSchoolPrincipalContextTransaction"));
  assert.ok(route.includes("withSchoolContextTransaction"));
  assert.ok(route.includes("tx.lmsLessonAttachment.findFirst"));
  assert.ok(route.includes("tx.lmsLessonProgress.findUnique"));
  assert.ok(route.includes("tx.classActivityAttachment.findFirst"));
  assert.ok(route.includes("tx.enrollment.findFirst"));
  assert.ok(route.includes("tx.subject.findFirst"));
  assert.ok(route.includes("activityEnrollmentIdentity(user)"));
  assert.ok(route.includes("isPublicationDue"));
  assert.ok(route.includes("gradeStatus: \"DRAFT\""));
  assert.ok(route.includes("loadImage(lessonResult.image.fileKey!"));
  assert.ok(route.includes("loadImage(activityResult.image.fileKey!"));
  assert.ok(!route.includes("prisma."));
  assert.ok(route.includes("HeadObjectCommand"));
  assert.ok(route.includes("GetObjectCommand"));
});


test("teacher Content Canvas image upload and cleanup revalidate exact class ownership", () => {
  const route = read("src/app/api/lms/classes/[classId]/content-images/route.ts");
  assert.ok(route.includes("withSchoolPrincipalContextTransaction"));
  assert.ok(route.includes("tx.subject.findFirst"));
  assert.ok(route.includes("tx.lmsLessonAttachment.findFirst"));
  assert.ok(route.includes("tx.classActivityAttachment.findFirst"));
  assert.ok(route.includes("schoolId: access.teacher.schoolId"));
  assert.ok(route.includes("teacherId: access.teacher.id"));
  assert.ok(route.includes("getSignedUrl"));
  assert.ok(route.includes("DeleteObjectCommand"));
  assert.ok(!route.includes("prisma."));
});


test("student published LMS workspace reads use one current school-principal transaction", () => {
  const route = read("src/app/api/student/lms/activities/route.ts");
  assert.ok(route.includes("withSchoolPrincipalContextTransaction"));
  assert.ok(route.includes("withSchoolContextTransaction"));
  assert.ok(route.includes('role: "STUDENT"'));
  assert.ok(route.includes("studentId: student.id"));
  assert.ok(route.includes("activityEnrollmentIdentity(student)"));
  for (const query of [
    "tx.enrollment.findMany",
    "tx.lmsModule.findMany",
    "tx.activitySubmission.findMany",
    "tx.quizAttempt.findMany"
  ]) assert.ok(route.includes(query), query);
  assert.ok(route.includes("buildLmsStudentTopicInsights"));
  assert.ok(route.includes("includeSubmissionStatus"));
  assert.ok(!route.includes("prisma."));
});
