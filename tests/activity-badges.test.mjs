import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { countUnreadLessons } from "../src/lib/activity-badges.ts";

const read = relative => readFileSync(new URL("../" + relative, import.meta.url), "utf8");

test("counts accessible lessons that have not been completed", () => {
  const count = countUnreadLessons([
    { isLocked: false, isPreview: false, prerequisiteId: null, progress: [], prerequisite: null },
    { isLocked: false, isPreview: false, prerequisiteId: null, progress: [{ isCompleted: false }], prerequisite: null },
    { isLocked: false, isPreview: false, prerequisiteId: null, progress: [{ isCompleted: true }], prerequisite: null }
  ]);
  assert.equal(count, 2);
});

test("does not count a locked lesson until its prerequisite is complete", () => {
  const lesson = {
    isLocked: true,
    isPreview: false,
    prerequisiteId: "prerequisite",
    progress: [],
    prerequisite: { progress: [{ isCompleted: false }] }
  };
  assert.equal(countUnreadLessons([lesson]), 0);
  assert.equal(countUnreadLessons([{ ...lesson, prerequisite: { progress: [{ isCompleted: true }] } }]), 1);
});

test("counts an explicitly available preview even when the lesson is flagged locked", () => {
  assert.equal(countUnreadLessons([{
    isLocked: true,
    isPreview: true,
    prerequisiteId: null,
    progress: [],
    prerequisite: null
  }]), 1);
});

test("does not count locked lessons without a prerequisite or completed progress", () => {
  assert.equal(countUnreadLessons([{
    isLocked: true,
    isPreview: false,
    prerequisiteId: null,
    progress: [],
    prerequisite: null
  }]), 0);
});

test("badge summary API is authenticated, tenant-scoped, period-filtered, and read-only", () => {
  const route = read("src/app/api/portal/activity-badges/route.ts");
  assert.match(route, /const actor = await getSession\(\)/);
  assert.equal((route.match(/\bgetSession\(/g) ?? []).length, 1, "badge route must resolve the session once");
  assert.doesNotMatch(route, /requireRole\(/);
  assert.match(route, /actor\.role !== "STUDENT" && actor\.role !== "TEACHER"/);
  assert.match(route, /if \(actor\.role === "STUDENT"\)/);
  assert.match(route, /activityEnrollmentIdentity\(student\)/);
  assert.match(route, /schoolId: student\.schoolId/);
  assert.match(route, /teacherId: teacher\.id/);
  assert.match(route, /schoolId: teacher\.schoolId/);
  assert.match(route, /periodFilter\(academicYear, term\)/);
  assert.match(route, /kind: "ASSIGNMENT"/);
  assert.match(route, /submissions: \{ none:/);
  assert.match(route, /Cache-Control.*private, no-store/);
  assert.match(route, /withSchoolPrincipalContextTransaction/);
  assert.match(route, /tx\.enrollment\.findMany/);
  assert.match(route, /tx\.lmsLesson\.findMany/);
  assert.match(route, /tx\.classActivity\.count/);
  assert.match(route, /tx\.activitySubmission\.count/);
  assert.match(route, /tx\.quizAttempt\.count/);
  assert.match(route, /tx\.lmsQuizAttempt\.count/);
  assert.doesNotMatch(route, /\bprisma\./);

  const assignmentCount = route.slice(route.indexOf("tx.activitySubmission.count"), route.indexOf("tx.quizAttempt.count"));
  assert.match(assignmentCount, /offline: false/);
  assert.match(assignmentCount, /gradedAt: null/);
  assert.match(assignmentCount, /practice: false/);
  assert.match(assignmentCount, /subject: subjectScope/);
  assert.doesNotMatch(assignmentCount, /status:/,
    "previously submitted work remains reviewable even if the activity is later unpublished");

  const legacyQuizCount = route.slice(route.indexOf("tx.quizAttempt.count"), route.indexOf("tx.lmsQuizAttempt.count"));
  assert.match(legacyQuizCount, /submittedAt: \{ not: null \}/);
  assert.match(legacyQuizCount, /gradedAt: null/);
  assert.match(legacyQuizCount, /kind: "QUIZ"/);
  assert.match(legacyQuizCount, /practice: false/);
  assert.match(legacyQuizCount, /subject: subjectScope/);

  const lmsQuizCount = route.slice(route.indexOf("tx.lmsQuizAttempt.count"));
  assert.match(lmsQuizCount, /status: "NEEDS_MANUAL_GRADING"/);
  assert.match(lmsQuizCount, /practice: false/);
  assert.match(lmsQuizCount, /module: \{ subject: subjectScope \}/);
  assert.match(route, /pendingReviews = pendingAssignments \+ pendingLegacyQuizAttempts \+ pendingLmsQuizAttempts/);
});


test("activity badge route emits only redacted request timing metrics", () => {
  const route = read("src/app/api/portal/activity-badges/route.ts");
  assert.match(route, /randomUUID\(\)/);
  assert.match(route, /event: "saga\.activity_badges"/);
  assert.match(route, /durationMs: elapsedMs\(startedAt\)/);
  assert.match(route, /sessionMs/);
  assert.match(route, /enrollmentQueryMs/);
  assert.match(route, /badgeQueryMs/);

  const logStart = route.indexOf('console.info("[saga:performance] activity-badges"');
  assert.notEqual(logStart, -1, "badge performance log must use the stable search prefix");
  const logEnd = route.indexOf("));", logStart);
  assert.notEqual(logEnd, -1, "badge performance log payload must be complete");
  const logBlock = route.slice(logStart, logEnd);
  assert.doesNotMatch(logBlock, /schoolId|studentId|teacherId|studentNumber|email|subjectId|academicYear|term|unreadLessons|pendingAssignments|pendingReviews|error\.message/i);
  assert.match(route, /catch \(error\) \{\s*if \(error instanceof SchoolPrincipalContextError\) \{\s*return respond\(\{ error: "Unauthorized\." \}, 401\);\s*\}\s*outcome = "exception";\s*statusCode = 500;\s*throw error;/);
  assert.match(route, /return respond\(\{ error: "Unauthorized\." \}, 401\)/);
  assert.match(route, /Cache-Control.*private, no-store/);
});

test("student and teacher navigation display the appropriate live badge counts", () => {
  const portal = read("src/components/Portal.tsx");
  const mobileNav = read("src/components/MobileBottomNavigation.tsx");
  const dashboard = read("src/components/student-portal/OverviewDashboard.tsx");
  const studentUploader = read("src/components/StudentR2Uploader.tsx");
  const lessonViewer = read("src/components/lms/LessonStudentViewer.tsx");
  const teacherActivities = read("src/components/ClassActivities.tsx");

  assert.match(portal, /\/api\/portal\/activity-badges/);
  assert.match(portal, /pendingReviews/);
  assert.match(portal, /unreadLessons/);
  assert.match(portal, /saga:activity-badges-refresh/);
  assert.match(portal, /window\.setInterval\(\(\) => \{/);
  assert.match(portal, /ACTIVITY_BADGE_BACKGROUND_REFRESH_COOLDOWN_MS = 15_000/);
  assert.match(portal, /refreshInFlight/);
  assert.match(portal, /refreshRequested/);
  assert.match(portal, /if \(force\) refreshRequested = true/);
  assert.match(portal, /const handleActivityChange = \(\) => \{ void refresh\(true\); \}/);
  assert.match(portal, /const handleAmbientRefresh = \(\) => \{ void refresh\(\); \}/);
  const badgeEffectStart = portal.indexOf("useEffect(() => {\n    if (user.isDemo) { setActivityBadgeCounts(null); return; }");
  const badgeEffectEnd = portal.indexOf("const academicYears =", badgeEffectStart);
  const badgeEffect = portal.slice(badgeEffectStart, badgeEffectEnd);
  assert.ok(badgeEffectStart >= 0 && badgeEffectEnd > badgeEffectStart);
  assert.doesNotMatch(badgeEffect, /tab\]/);
  assert.match(portal, /document\.visibilityState === "visible"/);
  assert.match(portal, /window\.clearInterval\(reviewPoll\)/);
  assert.match(portal, /submissions or quiz attempts awaiting review/);
  assert.match(mobileNav, /mobile-bottom-nav__badge/);
  assert.match(mobileNav, /submissions or quiz attempts awaiting review/);
  assert.match(dashboard, /student-activity-badge-summary/);
  assert.match(studentUploader, /saga:activity-badges-refresh/);
  assert.match(lessonViewer, /if \(completed\) window\.dispatchEvent/);
  assert.match(teacherActivities, /action === "grade-rubric" \|\| action === "grade-quiz"/);
  assert.match(teacherActivities, /saga:activity-badges-refresh/);
  const manualGrade = teacherActivities.slice(teacherActivities.indexOf("async function submitManualGrading"), teacherActivities.indexOf("async function persistLmsStudio"));
  assert.match(manualGrade, /window\.dispatchEvent\(new Event\("saga:activity-badges-refresh"\)\)/);
});

test("teacher review badge sources match official pending-review categories without double counting", () => {
  const route = read("src/app/api/portal/activity-badges/route.ts");
  const gradeRoute = read("src/app/api/teacher/subjects/[subjectId]/route.ts");
  assert.match(route, /pendingAssignments/);
  assert.match(route, /pendingLegacyQuizAttempts/);
  assert.match(route, /pendingLmsQuizAttempts/);
  assert.match(route, /Promise\.all\(\[/);
  assert.match(route, /const pendingReviews = pendingAssignments \+ pendingLegacyQuizAttempts \+ pendingLmsQuizAttempts/);

  assert.match(gradeRoute, /tx\.activitySubmission\.count/);
  assert.match(gradeRoute, /tx\.quizAttempt\.count/);
  assert.match(gradeRoute, /tx\.lmsQuizAttempt\.count/);
  assert.match(gradeRoute, /pendingReviewCount = pendingAssignments \+ pendingLegacyQuizAttempts \+ pendingLmsQuizAttempts/);
});
