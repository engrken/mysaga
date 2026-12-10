import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = path => readFileSync(new URL("../" + path, import.meta.url), "utf8");

test("Content Canvas provides rich writing, HTML source, and rendered preview modes", () => {
  const editor = read("src/components/ActivityRichEditor.tsx");
  assert.match(editor, /type CanvasMode = "write" \| "html" \| "preview"/);
  assert.match(editor, /role="tablist"/);
  assert.match(editor, /HTML source editor/);
  assert.match(editor, /EditorContent editor=\{previewEditor\}/);
  assert.match(editor, /toggleBold\(\)/);
  assert.match(editor, /toggleBulletList\(\)/);
  assert.match(editor, /toggleOrderedList\(\)/);
  assert.match(editor, /toggleBlockquote\(\)/);
  assert.match(editor, /setHorizontalRule\(\)/);
  assert.match(editor, /safeLink/);
  assert.doesNotMatch(editor, /dangerouslySetInnerHTML/);
});

test("Content Canvas source links are restricted to safe protocols", () => {
  const editor = read("src/components/ActivityRichEditor.tsx");
  assert.match(editor, /\["https:", "http:", "mailto:"\]/);
  assert.match(editor, /!href\.startsWith\("\/\/"\)/);
});

test("LMS content continues through the server-side HTML sanitizer before student delivery", () => {
  const sanitizer = read("src/lib/class-activities.ts");
  const lessonApi = read("src/app/api/student/lms/activities/route.ts");
  const activityApi = read("src/app/api/student/activities/route.ts");
  const teacherApi = read("src/app/api/teacher/activities/route.ts");
  assert.match(sanitizer, /sanitizeHtml\(value/);
  assert.match(sanitizer, /allowedSchemes: \["http", "https", "mailto"\]/);
  assert.match(sanitizer, /noopener noreferrer/);
  assert.match(lessonApi, /sanitizeLessonHtml\(activity\.lesson\.content\)/);
  assert.match(activityApi, /sanitizeLessonHtml\(page\.content\)/);
  assert.match(teacherApi, /sanitizeLessonHtml\(input\.instructions\)/);
});
