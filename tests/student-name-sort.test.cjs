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
const { normalizeStudentNameSortKey, sortRosterBySurname, formatStudentDisplayName, addStudentDisplayNames, parseStudentNameParts } = exportsObject;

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



test("splits tenant roster names into separate parts, including compound surnames", () => {
  assert.deepEqual(parseStudentNameParts("Dela Cruz, Juan Aboy"), {
    lastName: "Dela Cruz", firstName: "Juan", middleName: "Aboy", suffix: ""
  });
  assert.deepEqual(parseStudentNameParts("Juan Aboy Dela Cruz"), {
    lastName: "Dela Cruz", firstName: "Juan", middleName: "Aboy", suffix: ""
  });
  assert.deepEqual(parseStudentNameParts("Santos, Maria"), {
    lastName: "Santos", firstName: "Maria", middleName: "", suffix: ""
  });
});

test("sorts tenant roster rows by structured last name, then first and middle name", () => {
  const roster = [
    { ...entry("1", "Juan Aboy Dela Cruz", "001"), lastName: "Dela Cruz", firstName: "Juan", middleName: "Aboy" },
    { ...entry("2", "Ana B. Santos", "002"), lastName: "Santos", firstName: "Ana", middleName: "B." },
    { ...entry("3", "Pedro M. Dela Cruz", "003"), lastName: "Dela Cruz", firstName: "Pedro", middleName: "M." }
  ];
  assert.deepEqual(ids(sortRosterBySurname(roster)), ["1", "3", "2"]);
});

test("tenant student roster API and table use separate name fields and surname pagination", () => {
  const route = fs.readFileSync("src/app/api/tenant-management/schools/[schoolId]/[roster]/route.ts", "utf8");
  const component = fs.readFileSync("src/components/TenantRoster.tsx", "utf8");
  assert.match(route, /parseStudentNameParts/);
  assert.match(route, /sortRosterBySurname/);
  assert.match(route, /firstName/);
  assert.match(route, /middleName/);
  assert.match(route, /lastName/);
  assert.match(component, /Last Name/);
  assert.match(component, /First Name/);
  assert.match(component, /Middle Name/);
  assert.match(component, /entry\.lastName/);
  assert.match(component, /entry\.firstName/);
  assert.match(component, /entry\.middleName/);
});

test("formats official directory names as LAST NAME, FIRST NAME and excludes middle names", () => {
  assert.equal(formatStudentDisplayName(
    { firstName: "Juan", lastName: "Santos" }, "Juan Miguel Santos"
  ), "SANTOS, JUAN");
  assert.equal(formatStudentDisplayName(
    { firstName: "Maria", lastName: "Dela Cruz" }, "Maria Clara Dela Cruz"
  ), "DELA CRUZ, MARIA");
  assert.equal(formatStudentDisplayName(
    { firstName: "María", lastName: "Peña" }, "María de la Peña"
  ), "PEÑA, MARÍA");
});

test("adds display names by matching Student ID and preserves fallback names verbatim", () => {
  const roster = [
    entry("1", "Juan Miguel Dela Cruz", "2023-0001"),
    entry("2", "Imported Name As Entered", "LEGACY-02"),
    entry("3", "No middle fields", "2023-0003")
  ];
  const directory = [
    { studentNumber: " 2023-0001 ", firstName: "Juan", middleName: "Miguel", lastName: "Dela Cruz" },
    { studentNumber: "2023-0003", firstName: "Ana", middleName: null, lastName: "" }
  ];
  const named = addStudentDisplayNames(roster, directory);
  assert.equal(named[0].displayName, "DELA CRUZ, JUAN");
  assert.equal(named[1].displayName, "Imported Name As Entered");
  assert.equal(named[2].displayName, "No middle fields");
  assert.equal(roster[0].studentName, "Juan Miguel Dela Cruz", "original enrollment data must not be mutated");
});


test("resolves class display names from the school directory across class workspaces and exports", () => {
  const subjectRoute = fs.readFileSync("src/app/api/teacher/subjects/[subjectId]/route.ts", "utf8");
  const attendanceRoute = fs.readFileSync("src/app/api/teacher/subjects/[subjectId]/attendance/route.ts", "utf8");
  const overviewRoute = fs.readFileSync("src/app/api/teacher/overview/route.ts", "utf8");
  const searchRoute = fs.readFileSync("src/app/api/teacher/student-search/route.ts", "utf8");
  const isoRoute = fs.readFileSync("src/app/api/teacher/subjects/[subjectId]/iso-export/route.ts", "utf8");
  const portal = fs.readFileSync("src/components/Portal.tsx", "utf8");
  const registration = fs.readFileSync("src/app/register/page.tsx", "utf8");
  const lookupRoute = fs.readFileSync("src/app/api/auth/student-registration-name/route.ts", "utf8");

  assert.match(subjectRoute, /addStudentDisplayNames/);
  assert.match(attendanceRoute, /addStudentDisplayNames/);
  assert.match(overviewRoute, /displayNamesByEnrollmentId/);
  assert.match(searchRoute, /addStudentDisplayNames/);
  assert.match(isoRoute, /enrollment\.displayName/);
  assert.match(portal, /function displayStudentName/);
  assert.match(portal, /displayStudentName\(enrollment\)/);
  assert.doesNotMatch(registration, /studentOfficialName/);
  assert.match(registration, /auth-directory-status/);
  assert.match(registration, /Student Directory record verified\./);
  assert.match(registration, /studentDirectoryLookup === "matched"/);
  assert.match(lookupRoute, /studentDirectory\.findUnique/);
});
