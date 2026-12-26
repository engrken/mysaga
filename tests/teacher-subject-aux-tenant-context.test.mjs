import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";

const root = path.resolve(import.meta.dirname, "..");
const read = relative => fs.readFileSync(path.join(root, relative), "utf8");

test("teacher grade-change history resolves enrollment and history under one verified school principal", () => {
  const route = read("src/app/api/teacher/subjects/[subjectId]/grade-history/route.ts");
  assert.match(route, /withSchoolPrincipalContextTransaction\(principal, tx =>/);
  assert.match(route, /tx\.enrollment\.findFirst/);
  assert.match(route, /id: enrollmentId/);
  assert.match(route, /subjectId/);
  assert.match(route, /teacherId: teacher\.id, schoolId: teacher\.schoolId/);
  assert.match(route, /gradeChangeHistory:/);
  assert.match(route, /actor: \{ select: \{ fullName: true \} \}/);
  assert.match(route, /teacher\.isDemo/);
  assert.doesNotMatch(route, /\bprisma\./);
});

test("class invitation code reads and mutations use the verified teacher transaction client", () => {
  const route = read("src/app/api/teacher/subjects/[subjectId]/invite/route.ts");
  assert.equal((route.match(/withSchoolPrincipalContextTransaction\(principal/g) || []).length, 3);
  assert.match(route, /tx\.subject\.findFirst/);
  assert.match(route, /tx\.subject\.updateMany/);
  assert.match(route, /teacherId: teacher\.id, schoolId: teacher\.schoolId/);
  assert.match(route, /gradeStatus: "DRAFT"/);
  assert.match(route, /joinCodeHash: hashClassJoinCode\(code\)/);
  assert.match(route, /joinCodeHash: null/);
  assert.equal((route.match(/tx\.auditEvent\.create/g) || []).length, 2);
  assert.match(route, /checkAuthThrottle/);
  assert.doesNotMatch(route, /\bprisma\./);
});

test("invitation rotation checks Draft state again in the write predicate to prevent a submit race", () => {
  const route = read("src/app/api/teacher/subjects/[subjectId]/invite/route.ts");
  const update = route.slice(route.indexOf("const updated = await tx.subject.updateMany"), route.indexOf("if (updated.count", route.indexOf("const updated = await tx.subject.updateMany")));
  assert.match(update, /gradeStatus: "DRAFT"/);
  assert.match(update, /schoolId: teacher\.schoolId/);
  assert.match(update, /teacherId: teacher\.id/);
});
