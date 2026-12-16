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
  assert.match(route, /status: "OPEN"/);
  assert.match(route, /submissions: \{ none:/);
  assert.match(route, /gradedAt: null/);
  assert.match(route, /status: \{ in: \["OPEN", "CLOSED"\] \}/);
  assert.match(route, /Cache-Control.*private, no-store/);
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
  assert.match(route, /catch \(error\) \{\s*outcome = "exception";\s*statusCode = 500;\s*throw error;/);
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
  assert.match(portal, /ACTIVITY_BADGE_BACKGROUND_REFRESH_COOLDOWN_MS = 15_000/);
  assert.match(portal, /const handleActivityChange = \(\) => \{ void refresh\(true\); \};/);
  assert.match(portal, /refreshInFlight/);
  assert.match(portal, /refreshRequested/);
  assert.match(portal, /\}, \[user\.role, user\.isDemo, academicYear, activeTerm\]\);/);
  assert.doesNotMatch(portal, /\[user\.role, user\.isDemo, academicYear, activeTerm, tab\]/);
  assert.match(mobileNav, /mobile-bottom-nav__badge/);
  assert.match(dashboard, /student-activity-badge-summary/);
  assert.match(studentUploader, /saga:activity-badges-refresh/);
  assert.match(lessonViewer, /if \(completed\) window\.dispatchEvent/);
  assert.match(teacherActivities, /action === "grade-rubric"/);
});
