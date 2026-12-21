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
  assert.match(route, /exists: Boolean\(note\)/);
  const deleteHandler = route.slice(route.indexOf("export async function DELETE"));
  assert.match(deleteHandler, /requireRole\("STUDENT"\)/);
  assert.match(deleteHandler, /accessibleLesson\(student, lessonId\)/);
  assert.match(deleteHandler, /prisma\.lmsLessonNote\.deleteMany/);
  assert.match(deleteHandler, /where: \{ studentId: student\.id, lessonId \}/);
});

test("student study notes open from the lesson header instead of occupying lesson content flow", () => {
  const viewer = read("src/components/lms/LessonStudentViewer.tsx");
  const notes = read("src/components/lms/LessonStudentNotes.tsx");
  const notesIndex = viewer.indexOf("<LessonStudentNotes key={lesson.id} lessonId={lesson.id} previewOnly={previewStudyNotes} />");
  const readingIndex = viewer.indexOf('className="lms-reader-content"');

  assert.ok(notesIndex >= 0 && notesIndex < readingIndex, "Study notes must be available from the lesson header before the lesson body.");
  assert.equal((viewer.match(/<LessonStudentNotes/g) ?? []).length, 1, "Notes must have one header entry point and no inline lesson section.");
  assert.match(notes, /My study notes/);
  assert.match(notes, /ActivityRichEditor/);
  assert.match(notes, /Save notes/);
  assert.match(notes, /Only you can see these notes/);
  assert.match(notes, /aria-modal="true"/);
  assert.match(notes, /LmsPortalLayer lockScroll/);
  assert.match(notes, /method: "PUT"/);
  assert.match(notes, /method: "DELETE"/);
  assert.match(notes, /!previewOnly && noteExists && !confirmDelete/);
  assert.match(notes, /Delete permanently/);
  assert.match(notes, /confirmDelete/);
  assert.match(notes, /if \(!open \|\| previewOnly \|\| loadedLessonIdRef\.current === lessonId\) return;/);
  assert.match(notes, /if \(previewOnly \|\| saving \|\| deleting \|\| loading \|\| !loaded \|\| confirmDelete\) return;/);
  assert.match(notes, /if \(previewOnly \|\| deleting \|\| saving \|\| loading \|\| !loaded \|\| !noteExists \|\| !confirmDelete\) return;/);
  assert.match(notes, /Changes in this editor are temporary/);
  assert.match(notes, /Preview only — no student notes are loaded or saved/);
  assert.match(notes, /!previewOnly && <button/);
  assert.match(viewer, /showStudyNotes = true/);
  assert.match(viewer, /showStudyNotes && <LessonStudentNotes/);
  assert.match(viewer, /previewStudyNotes = false/);
  assert.match(viewer, /previewOnly=\{previewStudyNotes\}/);
  const lessonEditor = read("src/components/lms/LessonEditorWorkspace.tsx");
  assert.match(lessonEditor, /showStudyNotes previewStudyNotes/,
    "Teacher previews must show the notes dialog in local-only preview mode.");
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
