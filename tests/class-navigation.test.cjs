const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const ts = require("typescript");
const source = fs.readFileSync(path.join(__dirname, "../src/lib/class-navigation.ts"), "utf8");
const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
const syntheticModule = { exports: {} };
new Function("exports", "module", compiled)(syntheticModule.exports, syntheticModule);
const { CLASS_SECTIONS, courseCodeSlug, classRouteKey, classWorkspaceHref, parseClassWorkspaceQuery, resolveClassSelection, resolveClassRoute } = syntheticModule.exports;
const subjects = [{ id: "class-a", code: "ECE 18", academicYear: "2026-2027", term: "1st Semester" }, { id: "class-b", code: "ECE 6", academicYear: "2025-2026", term: "2nd Semester" }];

test("overview and sidebar links open a human-readable course URL", () => {
  const url = classWorkspaceHref("fcu", "class-a", "setup", {}, subjects);
  assert.equal(url, "/fcu/classes/ece-18");
  assert.equal(resolveClassRoute("ece-18", subjects)?.id, "class-a");
});
test("duplicate codes in separate terms use stable disambiguation", () => {
  const sameCode = [...subjects, { id: "class-c", code: "ECE-18", academicYear: "2027-2028", term: "1st Semester" }];
  assert.equal(classRouteKey(sameCode[0], sameCode), "ece-18--class-a");
  assert.equal(classWorkspaceHref("fcu", "class-c", "record", undefined, sameCode), "/fcu/classes/ece-18--class-c?section=record");
  assert.equal(resolveClassRoute("ece-18--class-c", sameCode)?.id, "class-c");
  assert.equal(resolveClassRoute("ece-18", sameCode), null);
});
test("deep links restore workspace section and student search", () => {
  const url = classWorkspaceHref("fcu", "class-a", "record", { student: "2026 007" }, subjects);
  assert.equal(url, "/fcu/classes/ece-18?section=record&student=2026+007");
  const decoded = parseClassWorkspaceQuery(Object.fromEntries(new URL(url, "https://example.test").searchParams));
  assert.equal(decoded.section, "record");
  assert.equal(decoded.student, "2026 007");
});
test("attendance shortcuts persist the requested section after page remount", () => {
  const url = classWorkspaceHref("fcu", "class-b", "attendance", { attendanceToday: true }, subjects);
  assert.equal(url, "/fcu/classes/ece-6?section=attendance&attendanceToday=1");
  assert.equal(parseClassWorkspaceQuery(Object.fromEntries(new URL(url, "https://example.test").searchParams)).attendanceToday, true);
});
test("the class directory stays unselected until a teacher opens a class", () => {
  assert.equal(resolveClassSelection(subjects, "", "All School Years", "All Terms"), "");
  assert.equal(resolveClassSelection(subjects, "class-b", "All School Years", "All Terms"), "class-b");
  assert.equal(resolveClassSelection(subjects, "class-b", "2026-2027", "1st Semester"), "class-a");
  assert.equal(resolveClassSelection([], "class-b", "All School Years", "All Terms"), "");
});
test("legacy bookmarked class IDs survive the redirect while data is loading", () => {
  assert.equal(classWorkspaceHref("fcu", "class-a"), "/fcu/classes?class=class-a");
  assert.equal(parseClassWorkspaceQuery({ class: "class-a" }).classId, "class-a");
});
test("slugs are URL-safe and cannot cross to another class", () => {
  assert.equal(courseCodeSlug("ECE 18 / Wireless"), "ece-18-wireless");
  assert.equal(classWorkspaceHref("FCU & More", "class-a", "final", undefined, subjects), "/FCU%20%26%20More/classes/ece-18?section=final");
  assert.equal(resolveClassRoute("unknown-course", subjects), null);
  assert.equal(resolveClassRoute("ece-18--class-evil", subjects), null);
});

test("teacher class directory is scoped to the active Overview academic period without sidebar quick access", () => {
  const portal = fs.readFileSync(path.join(__dirname, "../src/components/Portal.tsx"), "utf8");
  assert.ok(portal.includes("academicYear=${encodeURIComponent(academicYear)}&term=${encodeURIComponent(activeTerm)}"));
  assert.doesNotMatch(portal, /QUICK ACCESS|sidebarClassQuery|classNavOpen/);
});

test("student grades use the Overview academic period without separate year and term filters", () => {
  const portal = fs.readFileSync(path.join(__dirname, "../src/components/Portal.tsx"), "utf8");
  assert.ok(portal.includes("view=summary&academicYear=${encodeURIComponent(academicYear)}&term=${encodeURIComponent(activeTerm)}"));
  assert.doesNotMatch(portal, /studentYearFilter|studentTermFilter/);
});


test("class directory has dedicated responsive and dark-mode presentation styles", () => {
  const styles = fs.readFileSync(path.join(__dirname, "../src/app/globals.css"), "utf8");
  for (const selector of [
    ".class-directory-hero{",
    ".class-directory-stats{",
    ".class-directory-stat{",
    ".class-directory-grid{",
    ".class-directory-card{",
    ".class-directory-card:focus-visible{",
    ".class-directory-pagination{",
    '.portal-layout[data-bs-theme="dark"] .class-directory-card,'
  ]) {
    assert.ok(styles.includes(selector), "Missing class directory style: " + selector);
  }
  assert.ok(styles.includes("@media(max-width:760px){"));
  assert.ok(styles.includes(".class-directory-grid{grid-template-columns:1fr;"));
  assert.ok(styles.includes("@media(max-width:1100px){"));
  assert.ok(styles.includes(".class-directory-stats{grid-template-columns:repeat(2,minmax(0,1fr))}"));
});


test("announcements is a supported deep-link section in the class workspace", () => {
  const url = classWorkspaceHref("fcu", "class-a", "announcements", undefined, subjects);
  assert.equal(url, "/fcu/classes/ece-18?section=announcements");
  assert.equal(parseClassWorkspaceQuery({ section: "announcements" }).section, "announcements");
});

test("legacy and updated section query values normalize to the same workspace destinations", () => {
  const aliases = {
    roster: "roster", "class-roll": "roster",
    activities: "activities", learning: "activities",
    setup: "setup", "grading-setup": "setup",
    items: "items", "assessment-items": "items",
    attendance: "attendance",
    record: "record", "record-scores": "record", "class-record": "record",
    final: "final", "final-grades": "final",
    analytics: "analytics",
    announcements: "announcements"
  };
  for (const [queryValue, expectedSection] of Object.entries(aliases)) {
    assert.equal(
      parseClassWorkspaceQuery({ section: queryValue }).section,
      expectedSection,
      `section=${queryValue} should resolve to ${expectedSection}`
    );
  }
  assert.equal(parseClassWorkspaceQuery({ section: "unknown-section" }).section, "setup");
});

test("submission monitor links retain exact assignment and quiz-attempt identifiers", () => {
  const decoded = parseClassWorkspaceQuery({
    class: "class-a", section: "activities", activityId: "activity-1", submissionId: "submission-1"
  });
  assert.equal(decoded.activityId, "activity-1");
  assert.equal(decoded.submissionId, "submission-1");
  assert.equal(classWorkspaceHref("fcu", "class-a", "activities", {
    activityId: decoded.activityId, submissionId: decoded.submissionId
  }, subjects), "/fcu/classes/ece-18?section=activities&activityId=activity-1&submissionId=submission-1");
  assert.equal(classWorkspaceHref("fcu", "class-a", "activities", {
    activityId: "legacy-quiz-1", quizAttemptId: "attempt-1"
  }, subjects), "/fcu/classes/ece-18?section=activities&activityId=legacy-quiz-1&quizAttemptId=attempt-1");
  assert.equal(classWorkspaceHref("fcu", "class-a", "activities", {
    activityId: "lms-quiz-1", lmsAttemptId: "lms-attempt-1"
  }, subjects), "/fcu/classes/ece-18?section=activities&activityId=lms-quiz-1&lmsAttemptId=lms-attempt-1");
});

test("CLASS_SECTIONS follows the nine-tab Class Workspace navigation order", () => {
  assert.deepEqual(CLASS_SECTIONS, [
    "roster", "activities", "setup", "items", "attendance",
    "record", "final", "analytics", "announcements"
  ]);
});

test("Class Workspace renders exactly nine tabs with the required labels and section keys", () => {
  const portal = fs.readFileSync(path.join(__dirname, "../src/components/Portal.tsx"), "utf8");
  const nav = portal.match(/<nav className="class-section-tabs"[^>]*>[\s\S]*?<\/nav>/)?.[0];
  assert.ok(nav, "Class Workspace navigation should be present");
  const labels = [...nav.matchAll(/>([^{}<>]+)<\/button>/g)].map(([, label]) => label.trim());
  assert.deepEqual(labels, [
    "Class Roll", "Learning Management", "Grading Setup", "Assessment Items",
    "Attendance", "Class Record", "Final Grades", "Class Analytics", "Announcements"
  ]);
  const keys = [...nav.matchAll(/classSection === "([^"]+)"/g)].map(([, key]) => key);
  assert.deepEqual(keys, [
    "roster", "activities", "setup", "items", "attendance",
    "record", "final", "analytics", "announcements"
  ]);
  for (const key of keys) assert.ok(portal.includes(`classSection === "${key}" &&`), `Missing section renderer for ${key}`);
  const styles = fs.readFileSync(path.join(__dirname, "../src/app/globals.css"), "utf8");
  assert.match(styles, /\.class-section-tabs\{[^}]*flex-wrap:nowrap;[^}]*overflow-x:auto/);
  assert.match(styles, /\.class-section-tabs button\{[^}]*white-space:nowrap/);
  assert.ok(styles.includes('.portal-layout[data-bs-theme="dark"] .class-section-tabs button.active{background:#263754;color:#9bb9ff}'));
});


test("teacher subject list is scoped to the active teacher and school transaction", () => {
  const route = fs.readFileSync(path.join(__dirname, "../src/app/api/teacher/subjects/route.ts"), "utf8");
  const start = route.indexOf("export async function GET(request: Request)");
  const end = route.indexOf("export async function POST(request: Request)", start);
  assert.ok(start >= 0 && end > start);
  const get = route.slice(start, end);
  assert.ok(get.includes("withSchoolPrincipalContextTransaction"));
  assert.ok(get.includes("withSchoolContextTransaction"));
  assert.ok(get.includes("teacherId: teacher.id"));
  assert.ok(get.includes("schoolId: teacher.schoolId"));
  assert.ok(get.includes("tx.subject.findMany"));
  assert.ok(!get.includes("prisma."));
});


test("teacher class creation and visibility updates use one school transaction", () => {
  const route = fs.readFileSync(path.join(__dirname, "../src/app/api/teacher/subjects/route.ts"), "utf8");
  assert.ok(route.includes("function withTeacherSchoolTransaction"));
  assert.ok(route.includes("withSchoolPrincipalContextTransaction"));
  assert.ok(route.includes("withSchoolContextTransaction"));
  assert.ok(route.includes("tx.subject.findFirst"));
  assert.ok(route.includes("tx.school.findUnique"));
  assert.ok(route.includes("tx.subject.count"));
  assert.ok(route.includes("tx.subject.create"));
  assert.ok(route.includes("tx.auditEvent.create"));
  assert.ok(route.includes("tx.subject.findMany"));
  assert.ok(route.includes("tx.subject.updateMany"));
  assert.ok(route.includes("tx.auditEvent.createMany"));
  assert.ok(!route.includes("prisma."));
  assert.ok(route.indexOf("provisionGoogleChatSpaceForSubject") > route.indexOf("withTeacherSchoolTransaction(teacher"));
});
