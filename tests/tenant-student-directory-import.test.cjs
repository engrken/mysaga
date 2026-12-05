const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const root = path.resolve(__dirname, "..");
const read = relative => fs.readFileSync(path.join(root, relative), "utf8");

test("Student Directory CSV import is school-admin-only and reauthenticates the administrator", () => {
  const route = read("src/app/api/tenant-management/schools/[schoolId]/student-directory/import/route.ts");
  assert.match(route, /requireSchoolAdmin\(schoolId\)/);
  assert.match(route, /checkAuthThrottle/);
  assert.match(route, /bcrypt\.compare\(parsed\.data\.currentPassword/);
  assert.match(route, /confirmed: z\.literal\(true\)/);
  assert.match(route, /rows: z\.array\(rowSchema\)\.min\(1\)\.max\(250\)/);
  assert.match(route, /Cache-Control.*no-store/);
});

test("Student Directory import never creates portal accounts or overwrites existing records", () => {
  const route = read("src/app/api/tenant-management/schools/[schoolId]/student-directory/import/route.ts");
  const component = read("src/components/StudentDirectoryCsvImport.tsx");
  assert.match(route, /studentDirectory\.createMany\(\{ data: inserts, skipDuplicates: true \}\)/);
  assert.match(route, /pg_advisory_xact_lock/);
  assert.match(route, /FROM "StudentDirectory"/);
  assert.match(route, /FROM "User"/);
  assert.match(route, /FROM "StudentSchoolRemoval"/);
  assert.match(route, /upper\(btrim\("studentNumber"\)\)/);
  assert.match(route, /lower\(btrim\("email"\)\)/);
  assert.match(route, /"restoredAt"\s+IS NULL/);
  assert.doesNotMatch(route, /user\.create|user\.upsert|enrollment\.delete|studentDirectory\.delete/);
  assert.match(component, /does not create portal accounts/);
  assert.match(component, /Existing records are skipped, never overwritten/);
  assert.match(component, /Download CSV template/);
  assert.match(component, /Preview and validate it before importing/);
});

test("CSV import is rendered only in the tenant student roster", () => {
  const roster = read("src/components/TenantRoster.tsx");
  assert.match(roster, /import StudentDirectoryCsvImport from "\.\/StudentDirectoryCsvImport"/);
  assert.match(roster, /\{isStudentRoster && <StudentDirectoryCsvImport/);
  assert.match(roster, /onImported=\{\(\) => setRevision\(value => value \+ 1\)\}/);
});

test("tenant roster keeps manual verification and reversible archive actions wired after import addition", () => {
  const roster = read("src/components/TenantRoster.tsx");
  assert.match(roster, /Verify manually/);
  assert.match(roster, /CreatePortalAccountAction/);
  assert.match(roster, /StudentSchoolRemovalAction/);
});