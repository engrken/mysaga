import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";

const root = path.resolve(import.meta.dirname, "..");
const read = relative => fs.readFileSync(path.join(root, relative), "utf8");

test("ISO grade export loads the teacher-owned Subject graph and roster directory in one verified principal transaction", () => {
  const route = read("src/app/api/teacher/subjects/[subjectId]/iso-export/route.ts");
  assert.match(route, /withSchoolPrincipalContextTransaction\(principal, async tx/);
  assert.match(route, /tx\.subject\.findFirst/);
  assert.match(route, /teacherId: teacher\.id, schoolId: teacher\.schoolId/);
  assert.match(route, /tx\.studentDirectory\.findMany/);
  assert.match(route, /where: \{ schoolId: subject\.schoolId, studentNumber:/);
  assert.match(route, /scores: \{ select: \{ assessmentId: true, points: true, remark: true \} \}/);
  assert.match(route, /gradeBands:/);
  assert.match(route, /SchoolPrincipalContextError/);
  assert.doesNotMatch(route, /\bprisma\./);
});

test("ISO workbook calculation and signed Python export happen after the tenant read transaction closes", () => {
  const route = read("src/app/api/teacher/subjects/[subjectId]/iso-export/route.ts");
  const contextStart = route.indexOf("withSchoolPrincipalContextTransaction(principal");
  const recordsReady = route.indexOf("if (!records)", contextStart);
  const calculateRows = route.indexOf("const rows: unknown[][]", recordsReady);
  const providerFetch = route.indexOf("const pythonResponse = await fetch(baseUrl", calculateRows);
  assert.ok(contextStart >= 0);
  assert.ok(recordsReady > contextStart);
  assert.ok(calculateRows > recordsReady);
  assert.ok(providerFetch > calculateRows);
  assert.match(route, /SAGA-ISO-EXPORT-v1/);
  assert.match(route, /X-Saga-Iso-Signature/);
});

test("ISO export uses same-school Student Directory data only for internal roster display ordering", () => {
  const route = read("src/app/api/teacher/subjects/[subjectId]/iso-export/route.ts");
  const directoryStart = route.indexOf("const directoryNames = studentNumbers.length");
  const ordered = route.indexOf("sortRosterBySurname(subject.enrollments, directoryNames)", directoryStart);
  const rowProjectionStart = route.indexOf("const rows: unknown[][]", ordered);
  const rowProjectionEnd = route.indexOf("const logoBytes", rowProjectionStart);
  assert.ok(directoryStart >= 0 && ordered > directoryStart && rowProjectionStart > ordered && rowProjectionEnd > rowProjectionStart);
  assert.doesNotMatch(route.slice(rowProjectionStart, rowProjectionEnd), /studentNumber/);
  assert.match(route, /where: \{ schoolId: subject\.schoolId, studentNumber:/);
});
