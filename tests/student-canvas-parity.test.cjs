const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const read = file => fs.readFileSync(path.join(__dirname, "..", file), "utf8");

test("student lesson notes use a student-owned lesson-scoped record and authenticated enrollment checks", () => {
  const schema = read("prisma/schema.prisma");
  const route = read("src/app/api/student/lms/lessons/[lessonId]/notes/route.ts");
  assert.match(schema, /model LmsLessonNote[\s\S]*@@unique\(\[studentId, lessonId\]\)/);
  assert.match(route, /requireRole\("STUDENT"\)/);
  assert.match(route, /schoolId: student\.schoolId/);
  assert.match(route, /activityEnrollmentIdentity\(student\)/);
  assert.match(route, /isPublished: true/);
  assert.match(route, /prerequisite\?\.isCompleted/);
  assert.match(route, /sanitizeLessonHtml\(parsed\.data\.content\)/);
  assert.match(route, /studentId_lessonId/);
});

test("student lesson reader exposes a separate private notes Canvas", () => {
  const viewer = read("src/components/lms/LessonStudentViewer.tsx");
  const notes = read("src/components/lms/LessonStudentNotes.tsx");
  assert.match(viewer, /<LessonStudentNotes key=\{lesson\.id\} lessonId=\{lesson\.id\} \/>/);
  assert.match(notes, /ActivityRichEditor/);
  assert.match(notes, /Save notes/);
  assert.match(notes, /Only you can see these notes/);
  assert.match(notes, /method: "PUT"/);
});

test("student assignment response uses the shared rich Canvas and server-side HTML sanitizer", () => {
  const uploader = read("src/components/StudentR2Uploader.tsx");
  const route = read("src/app/api/submissions/route.ts");
  assert.match(uploader, /<ActivityRichEditor value=\{text\}/);
  assert.match(uploader, /Submit assignment/);
  assert.match(route, /text: z\.string\(\)\.trim\(\)\.max\(50000\)/);
  assert.match(route, /sanitizeLessonHtml\(input\.text\)/);
});

test("teacher assignment review safely renders student Canvas responses as rich lesson content", () => {
  const teacherApi = read("src/app/api/teacher/activities/route.ts");
  const teacherWorkspace = read("src/components/ClassActivities.tsx");
  assert.match(teacherApi, /text: row\.text \? sanitizeLessonHtml\(row\.text\) : null/);
  assert.match(teacherWorkspace, /<div className="lesson-content" dangerouslySetInnerHTML=\{\{ __html: row\.text \}\}\/>/);
  assert.doesNotMatch(teacherWorkspace, /<p style=\{\{ whiteSpace: "pre-wrap" \}\}>\{row\.text\}<\/p>/);
});
