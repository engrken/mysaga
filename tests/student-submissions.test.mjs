import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { buildSubmittedAssessmentKeys, hasSubmittedAssessment } from "../src/lib/student-lms-submission-status.ts";

const root = path.resolve(import.meta.dirname, "..");
const read = relative => fs.readFileSync(path.join(root, relative), "utf8");

test("student submissions endpoint is authenticated and limited to the student's own enrolled classes", () => {
  const route = read("src/app/api/student/submission-monitoring/route.ts");
  assert.match(route, /requireRole\("STUDENT"\)/);
  assert.match(route, /activityEnrollmentIdentity\(student\)/);
  assert.match(route, /subject: \{ schoolId: student\.schoolId \}/);
  assert.match(route, /withSchoolPrincipalContextTransaction\(principal, async tx =>/);
  assert.match(route, /tx\.enrollment\.findMany/);
  assert.match(route, /tx\.classActivity\.findMany/);
  assert.match(route, /tx\.activitySubmission\.findMany/);
  assert.match(route, /tx\.quizAttempt\.findMany/);
  assert.match(route, /tx\.lmsQuizAttempt\.findMany/);
  assert.match(route, /SchoolPrincipalContextError/);
  assert.doesNotMatch(route, /\bprisma\./);
  assert.match(route, /studentId: student\.id/);
  assert.match(route, /deriveSubmissionStatus/);
  assert.match(route, /offline: false/);
  assert.match(route, /Cache-Control/);
});

test("student dashboard has period-filtered recent submissions and a full paginated history", () => {
  const dashboard = read("src/components/student-portal/OverviewDashboard.tsx");
  const component = read("src/components/student-portal/StudentSubmissionMonitoring.tsx");
  const portal = read("src/components/Portal.tsx");
  const route = read("src/app/[schoolId]/[page]/page.tsx");
  assert.match(dashboard, /StudentSubmissionMonitoring/);
  assert.match(dashboard, /schoolSlug/);
  assert.match(dashboard, /academicYear/);
  assert.match(dashboard, /term/);
  assert.match(component, /My recent submissions/);
  assert.match(component, /View all submissions/);
  assert.match(component, /Load more/);
  assert.match(component, /Awaiting review/);
  assert.match(component, /Resubmitted/);
  assert.match(portal, /my-submissions/);
  assert.match(dashboard, /student-recent-submissions-\$\{academicYear\}-\$\{term\}/);
  assert.match(route, /page === "my-submissions"/);
});

test("teacher recent submissions use Overview's selected period and reserve local filters for View All", () => {
  const portal = read("src/components/Portal.tsx");
  const component = read("src/components/SubmissionMonitoring.tsx");
  assert.match(portal, /teacher-recent-submissions-\$\{academicYear\}-\$\{activeTerm\}/);
  assert.match(portal, /initialAcademicYear=\{academicYear\} initialTerm=\{activeTerm\}/);
  assert.match(component, /mode === "all" &&/);
  assert.match(component, /Latest student work for/);
});

test("academic-period preference stays personal but is reused across the same user's portal workspace", () => {
  const portal = read("src/components/Portal.tsx");
  assert.match(portal, /saga-academic-period:\$\{user\.id\}/);
  assert.match(portal, /academicPeriodReady/);
  assert.match(portal, /calendarSystem/);
  assert.doesNotMatch(portal, /api\("\/api\/academic-period"/);
  assert.doesNotMatch(portal, /schoolActiveAcademicYear/);
});


test("student Action Center uses assessment-linked submission status from the LMS feed instead of paging full history", () => {
  const component = read("src/components/student-portal/StudentActionCenter.tsx");
  assert.match(component, /fetch\("\/api\/student\/lms\/activities\?/);
  assert.doesNotMatch(component, /\/api\/student\/submission-monitoring/);
  assert.match(component, /if\(x\.hasSubmission\)continue/);
  assert.match(component, /x\.quiz\?\.attempts/);
  assert.doesNotMatch(component, /nextCursor|while\(cursor\)/);

  const route = read("src/app/api/student/lms/activities/route.ts");
  assert.match(route, /activityEnrollmentIdentity\(student\)/);
  assert.match(route, /schoolId: student\.schoolId/);
  assert.match(route, /searchParams\.get\("includeSubmissionStatus"\) === "1"/);
  assert.match(route, /if \(includeSubmissionStatus\)/);
  const optionalLookup = route.slice(route.indexOf("if (includeSubmissionStatus)"), route.indexOf("const classRows"));
  assert.match(optionalLookup, /tx\.activitySubmission\.findMany/);
  assert.match(optionalLookup, /tx\.quizAttempt\.findMany/);
  assert.match(optionalLookup, /Promise\.all/);
  assert.match(route, /candidateAssessmentIds/);
  assert.match(route, /enrollmentId: \{ in: enrollmentIds \}/);
  assert.match(route, /assessmentId: \{ in: candidateAssessmentIds \}/);
  assert.match(route, /subjectId: \{ in: subjectIds \}/);
  assert.match(route, /offline: false/);
  assert.match(route, /submittedAt: \{ not: null \}/);
  assert.match(route, /visibleClassActivityStatuses: \("OPEN" \| "CLOSED"\)\[\] = \["OPEN", "CLOSED"\]/);
  assert.match(route, /status: \{ in: visibleClassActivityStatuses \}/);
  assert.match(route, /const enrollmentIds = enrollments\.map\(row => row\.id\)/);
  assert.match(route, /buildSubmittedAssessmentKeys\(/);
  assert.match(route, /hasSubmittedAssessment\(submittedAssessmentKeys, module\.classId, activity\.assessmentId\)/);
  assert.doesNotMatch(route, /subjectIdByEnrollmentId\.get\(row\.enrollmentId\)/);

  const actionCenter = read("src/components/student-portal/StudentActionCenter.tsx");
  const lmsWorkspace = read("src/components/lms/LmsStudentActivities.tsx");
  assert.match(actionCenter, /activityParams\.set\("includeSubmissionStatus","1"\)/);
  assert.doesNotMatch(lmsWorkspace, /includeSubmissionStatus/);
});

test("full student submission history keeps its independent cursor pagination and filters", () => {
  const component = read("src/components/student-portal/StudentSubmissionMonitoring.tsx");
  assert.match(component, /nextCursor/);
  assert.match(component, /function loadMore/);
  assert.match(component, /mode === "all" && nextCursor/);
  const route = read("src/app/api/student/submission-monitoring/route.ts");
  assert.match(route, /parseCursor/);
  assert.match(route, /nextCursor: hasMore/);
});


test("submission status matches the exact enrolled class and assessment", () => {
  const subjectByEnrollment = new Map([
    ["enrollment-a", "subject-a"],
    ["enrollment-b", "subject-b"]
  ]);
  const rows = [
    // Assignment submission from subject A.
    { enrollmentId: "enrollment-a", activity: { subjectId: "subject-a", assessmentId: "assessment-a" } },
    // Legacy quiz attempt from subject B.
    { enrollmentId: "enrollment-b", activity: { subjectId: "subject-b", assessmentId: "assessment-b" } }
  ];

  const keys = buildSubmittedAssessmentKeys(rows, subjectByEnrollment);
  assert.equal(hasSubmittedAssessment(keys, "subject-a", "assessment-a"), true);
  assert.equal(hasSubmittedAssessment(keys, "subject-b", "assessment-b"), true);
  assert.equal(keys.size, 2);
});

test("a matching assessment identifier from another class cannot suppress this class task", () => {
  const keys = buildSubmittedAssessmentKeys(
    [{
      enrollmentId: "enrollment-b",
      activity: { subjectId: "subject-b", assessmentId: "shared-assessment" }
    }],
    new Map([["enrollment-b", "subject-b"]])
  );

  assert.equal(hasSubmittedAssessment(keys, "subject-b", "shared-assessment"), true);
  assert.equal(hasSubmittedAssessment(keys, "subject-a", "shared-assessment"), false);
});

test("submission status does not match a different assessment in the same class", () => {
  const keys = buildSubmittedAssessmentKeys(
    [{
      enrollmentId: "enrollment-a",
      activity: { subjectId: "subject-a", assessmentId: "submitted-assessment" }
    }],
    new Map([["enrollment-a", "subject-a"]])
  );

  assert.equal(hasSubmittedAssessment(keys, "subject-a", "another-assessment"), false);
});

test("submission matching fails closed for null, empty, or unmapped identifiers", () => {
  const rows = [
    { enrollmentId: "enrollment-a", activity: { subjectId: "subject-a", assessmentId: null } },
    { enrollmentId: "enrollment-a", activity: { subjectId: "subject-a", assessmentId: "" } },
    { enrollmentId: "missing-enrollment", activity: { subjectId: "subject-a", assessmentId: "unmapped-assessment" } }
  ];
  const keys = buildSubmittedAssessmentKeys(rows, new Map([["enrollment-a", "subject-a"]]));

  assert.equal(keys.size, 0);
  assert.equal(hasSubmittedAssessment(keys, "subject-a", null), false);
  assert.equal(hasSubmittedAssessment(keys, "subject-a", ""), false);
});


test("submission matching rejects rows whose enrollment belongs to a different subject", () => {
  const keys = buildSubmittedAssessmentKeys(
    [{
      enrollmentId: "enrollment-a",
      activity: { subjectId: "subject-b", assessmentId: "assessment-b" }
    }],
    new Map([["enrollment-a", "subject-a"]])
  );

  assert.equal(keys.size, 0);
  assert.equal(hasSubmittedAssessment(keys, "subject-b", "assessment-b"), false);
});
