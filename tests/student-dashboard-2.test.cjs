const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const read = path => fs.readFileSync(path, "utf8");

test("student task center uses authenticated LMS and submission feeds", () => {
  const source = read("src/components/student-portal/StudentActionCenter.tsx");
  assert.match(source, /\/api\/student\/lms\/activities/);
  assert.match(source, /\/api\/student\/submission-monitoring/);
  assert.match(source, /submittedIds\.includes\(x\.id\)/);
  assert.match(source, /progress\?\.isCompleted/);
  assert.match(source, /isLocked/);
  assert.match(source, /overdue/);
  assert.match(source, /Asia\/Manila/);
});

test("student academic detail uses the per-enrollment grade endpoint without recalculating grades", () => {
  const source = read("src/components/student-portal/StudentAcademicDetails.tsx");
  assert.match(source, /\/api\/student\/grades\?enrollmentId=/);
  assert.match(source, /Configured weight/);
  assert.match(source, /Assessment breakdown/);
  assert.match(source, /Attendance history/);
  for (const status of ["PRESENT", "ABSENT", "LATE", "EXCUSED"]) assert.ok(source.includes(status));
  assert.doesNotMatch(source, /calculateGradeBreakdown|equivalentFromBands/);
});

test("Student Dashboard 2.0 is limited to the real student overview and keeps demo mode unchanged", () => {
  const overview = read("src/components/student-portal/OverviewDashboard.tsx");
  assert.match(overview, /!demoMode && <StudentActionCenter/);
  assert.match(overview, /!demoMode && <StudentAcademicDetails/);
  const css = read("src/app/student-mobile-ux.css");
  assert.match(css, /@media\(max-width:700px\)/);
  assert.match(css, /prefers-reduced-motion:reduce/);
});
