import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";

const root = path.resolve(import.meta.dirname, "..");
const read = relative => fs.readFileSync(path.join(root, relative), "utf8");

test("student lesson-note access resolves published lesson and prerequisite through the transaction client", () => {
  const route = read("src/app/api/student/lms/lessons/[lessonId]/notes/route.ts");
  assert.match(route, /withStudentLessonTransaction\(student, async tx/);
  assert.match(route, /tx\.lmsLesson\.findFirst/);
  assert.match(route, /activity:\s*\{\s*isPublished: true/);
  assert.match(route, /module:\s*\{\s*isPublished: true/);
  assert.match(route, /subject:\s*\{\s*schoolId: student\.schoolId/);
  assert.match(route, /enrollments:\s*\{\s*some: \{ OR: activityEnrollmentIdentity\(student\) \}/);
  assert.match(route, /tx\.lmsLessonProgress\.findUnique/);
  assert.match(route, /isCompleted: true/);
});

test("student lesson-note GET, PUT and DELETE keep note operations inside the same lesson authorization transaction", () => {
  const route = read("src/app/api/student/lms/lessons/[lessonId]/notes/route.ts");
  assert.equal((route.match(/withStudentLessonTransaction\(student, async tx/g) || []).length, 3);
  assert.match(route, /tx\.lmsLessonNote\.findUnique/);
  assert.match(route, /tx\.lmsLessonNote\.upsert/);
  assert.match(route, /tx\.lmsLessonNote\.deleteMany/);
  assert.match(route, /studentId: student\.id, lessonId/);
  assert.doesNotMatch(route, /\bprisma\./);
});

test("demo lesson notes remain read-only and use only a school-scoped transaction for GET", () => {
  const route = read("src/app/api/student/lms/lessons/[lessonId]/notes/route.ts");
  assert.match(route, /student\.isDemo\s*\?\s*withSchoolContextTransaction/);
  assert.match(route, /withSchoolPrincipalContextTransaction\(/);
  assert.match(route, /if \(student\.isDemo\) return error\("Demo student accounts are read-only\.", 423\)/);
  assert.match(route, /export async function GET/);
  assert.match(route, /export async function PUT/);
  assert.match(route, /export async function DELETE/);
});

test("student lesson notes preserve sanitized content limit and private no-store responses", () => {
  const route = read("src/app/api/student/lms/lessons/[lessonId]/notes/route.ts");
  assert.match(route, /content: z\.string\(\)\.max\(50000\)/);
  assert.match(route, /sanitizeLessonHtml\(parsed\.data\.content\)/);
  assert.match(route, /Cache-Control": "private, no-store"/);
  assert.match(route, /SchoolPrincipalContextError/);
});
