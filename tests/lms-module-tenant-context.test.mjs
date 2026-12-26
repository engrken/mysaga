import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";

const root = path.resolve(import.meta.dirname, "..");
const read = relative => fs.readFileSync(path.join(root, relative), "utf8");

test("teacher LMS module rename uses one verified school-principal transaction", () => {
  const route = read("src/app/api/lms/classes/[classId]/modules/route.ts");
  assert.match(route, /withSchoolPrincipalContextTransaction\(principal, async tx/);
  assert.match(route, /tx\.\$queryRaw<Array/);
  assert.match(route, /"teacherId" = \$\{teacher\.id\} AND "schoolId" = \$\{teacher\.schoolId\}/);
  assert.match(route, /tx\.lmsModule\.findFirst/);
  assert.match(route, /tx\.lmsModule\.updateMany/);
  assert.match(route, /where: \{ id: courseModule\.id, classId \}/);
  assert.match(route, /tx\.auditEvent\.create/);
  assert.match(route, /SchoolPrincipalContextError/);
  assert.doesNotMatch(route, /\bprisma\./);
});

test("LMS module rename keeps the grade-state lock and read-only feature gates", () => {
  const route = read("src/app/api/lms/classes/[classId]/modules/route.ts");
  assert.match(route, /assertActivitiesWritable\("teacher"\)/);
  assert.match(route, /assertActivitiesActionAllowed\("draft"\)/);
  assert.match(route, /locked\[0\]\.gradeStatus !== "DRAFT"/);
  const transaction = route.slice(route.indexOf("withSchoolPrincipalContextTransaction"), route.indexOf("if (\"failure\" in result)"));
  assert.ok(transaction.indexOf("withSchoolPrincipalContextTransaction") < transaction.indexOf("tx.$queryRaw"));
  assert.ok(transaction.indexOf("tx.lmsModule.updateMany") < transaction.indexOf("tx.auditEvent.create"));
});
