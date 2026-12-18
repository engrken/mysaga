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

test("student grade-detail retry clears a stale error before and after a successful response", () => {
  const source = read("src/components/student-portal/StudentAcademicDetails.tsx");
  const start = source.indexOf("async function load(");
  const end = source.indexOf("\n return <section", start);
  assert.ok(start >= 0 && end > start);
  const load = source.slice(start, end);
  assert.match(load, /delete next\[id\]/);
  assert.ok(load.indexOf("delete next[id]") < load.indexOf("fetch("));
  assert.ok(load.lastIndexOf("delete next[id]") > load.indexOf("setDetails("));
});
