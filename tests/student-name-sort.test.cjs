const assert = require("node:assert/strict");
const fs = require("node:fs");
const test = require("node:test");
const ts = require("typescript");

const helperSource = fs.readFileSync("src/lib/student-name-sort.ts", "utf8");
const compiled = ts.transpileModule(helperSource, {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS }
}).outputText;
const exportsObject = {};
new Function("exports", compiled)(exportsObject);
const { normalizeStudentNameSortKey, sortRosterBySurname } = exportsObject;

const entry = (id, studentName, studentNumber = id) => ({ id, studentName, studentNumber });
const ids = rows => rows.map(row => row.id);

test("sorts surnames before given names and supports comma-first and conventional names", () => {
  const roster = [
    entry("1", "Juan D. Santos"),
    entry("2", "Maria C. Reyes"),
    entry("3", "Pedro De la Cruz"),
    entry("4", "Ana Ñañez")
  ];
  assert.deepEqual(ids(sortRosterBySurname(roster)), ["3", "4", "2", "1"]);
});

test("uses the matched Student Directory surname as the authoritative sort key", () => {
  const roster = [
    entry("1", "Pedro Cruz", "STU-001"),
    entry("2", "Maria Navarro", "STU-002")
  ];
  const directory = [{
    studentNumber: "stu-001",
    firstName: "Pedro",
    middleName: null,
    lastName: "Zulu"
  }];
  assert.deepEqual(ids(sortRosterBySurname(roster, directory)), ["2", "1"]);
});

test("treats N and Ñ as equivalent for surname comparison, then sorts by given name", () => {
  assert.equal(normalizeStudentNameSortKey("N"), normalizeStudentNameSortKey("Ñ"));
  const roster = [
    entry("1", "Navas, Zoe"),
    entry("2", "Ñavas, Ana")
  ];
  assert.deepEqual(ids(sortRosterBySurname(roster)), ["2", "1"]);
});

test("sorts by middle name and then Student ID when surnames and given names tie", () => {
  const roster = [
    entry("1", "Santos, Juan M.", "2026-0002"),
    entry("2", "Santos, Juan D.", "2026-0003"),
    entry("3", "Santos, Juan D.", "2026-0001")
  ];
  assert.deepEqual(ids(sortRosterBySurname(roster)), ["3", "2", "1"]);
});

test("recognizes compound surname particles and keeps suffixes out of the surname", () => {
  const roster = [
    entry("1", "Juan Santos, Jr."),
    entry("2", "Pedro De la Cruz"),
    entry("3", "Ana Santos")
  ];
  assert.deepEqual(ids(sortRosterBySurname(roster)), ["2", "3", "1"]);
});

test("safely handles a punctuation-only imported name", () => {
  const roster = [entry("1", ",,") , entry("2", "Santos, Juan")];
  assert.deepEqual(ids(sortRosterBySurname(roster)), ["1", "2"]);
});

test("does not mutate the caller's enrollment array", () => {
  const roster = [entry("1", "Zulu, Ana"), entry("2", "Alpha, Ben")];
  const originalIds = ids(roster);
  const sorted = sortRosterBySurname(roster);
  assert.deepEqual(ids(roster), originalIds);
  assert.deepEqual(ids(sorted), ["2", "1"]);
});

test("Class Workspace and its alternate list/export endpoints use shared surname ordering", () => {
  const subjectRoute = fs.readFileSync("src/app/api/teacher/subjects/[subjectId]/route.ts", "utf8");
  const attendanceRoute = fs.readFileSync("src/app/api/teacher/subjects/[subjectId]/attendance/route.ts", "utf8");
  const isoRoute = fs.readFileSync("src/app/api/teacher/subjects/[subjectId]/iso-export/route.ts", "utf8");
  const portal = fs.readFileSync("src/components/Portal.tsx", "utf8");

  assert.match(subjectRoute, /sortRosterBySurname/);
  assert.match(attendanceRoute, /sortRosterBySurname/);
  assert.match(isoRoute, /sortRosterBySurname/);
  assert.match(subjectRoute, /studentDirectory\.findMany/);
  assert.match(attendanceRoute, /studentDirectory\.findMany/);
  assert.match(isoRoute, /studentDirectory\.findMany/);
  assert.doesNotMatch(portal, /\.sort\(\(a,b\) => a\.studentName\.localeCompare\(b\.studentName\)\)/);
  assert.match(portal, /enrollmentOrder/);
});
