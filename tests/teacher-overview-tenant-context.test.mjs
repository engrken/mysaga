import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";

const root = path.resolve(import.meta.dirname, "..");
const read = relative => fs.readFileSync(path.join(root, relative), "utf8");

test("teacher overview loads class, assessment, attendance and roster data through the transaction client", () => {
  const route = read("src/app/api/teacher/overview/route.ts");
  assert.match(route, /async function loadOverviewRecords\(tx: Prisma\.TransactionClient/);
  assert.match(route, /tx\.subject\.findMany/);
  assert.match(route, /tx\.assessment\.findMany/);
  assert.match(route, /tx\.score\.groupBy/);
  assert.match(route, /tx\.studentDirectory\.findMany/);
  assert.match(route, /where: \{ schoolId: input\.schoolId, studentNumber:/);
  const loaded = route.indexOf("const { subjects, upcomingAttendance");
  const rosterProjection = route.indexOf("const rosterRows = subjects.flatMap(subject => subject.enrollments)", loaded);
  assert.ok(loaded >= 0 && rosterProjection > loaded);
  assert.doesNotMatch(route, /\bprisma\./);
});

test("ordinary teacher overview uses revalidated principal context and binds teacher plus school", () => {
  const route = read("src/app/api/teacher/overview/route.ts");
  assert.match(route, /withSchoolPrincipalContextTransaction\(principal, tx => loadOverviewRecords\(tx, input\)\)/);
  assert.match(route, /teacherId: teacher\.id, schoolId: teacher\.schoolId/);
  assert.match(route, /SchoolPrincipalContextError/);
});

test("demo teacher overview is read-only and retains only the signed school-level read context", () => {
  const route = read("src/app/api/teacher/overview/route.ts");
  assert.match(route, /teacher\.isDemo\s*\?\s*await withSchoolContextTransaction\(teacher\.schoolId/);
  assert.match(route, /: await withSchoolPrincipalContextTransaction/);
});

test("dashboard calculations and response projection happen after the tenant-scoped database read transaction", () => {
  const route = read("src/app/api/teacher/overview/route.ts");
  const loaded = route.indexOf("loaded = teacher.isDemo");
  const destructure = route.indexOf("const { subjects, upcomingAttendance", loaded);
  const calculate = route.indexOf("const attendanceRisk =", destructure);
  const response = route.indexOf("return NextResponse.json({", calculate);
  assert.ok(loaded >= 0 && destructure > loaded && calculate > destructure && response > calculate);
});
