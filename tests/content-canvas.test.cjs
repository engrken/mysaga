const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const read = file => fs.readFileSync(path.join(__dirname, "..", file), "utf8");

test("Content Canvas offers rich writing, HTML source, and browser preview modes", () => {
  const editor = read("src/components/ActivityRichEditor.tsx");
  assert.match(editor, /type CanvasMode = "write" \| "html" \| "preview"/);
  assert.match(editor, /role="tablist"/);
  assert.match(editor, /HTML source editor/);
  assert.match(editor, /srcDoc=\{previewDocument\}/);
  assert.match(editor, /sandbox=""/);
  assert.match(editor, /toggleBold\(\)/);
  assert.match(editor, /toggleBulletList\(\)/);
  assert.match(editor, /toggleOrderedList\(\)/);
  assert.match(editor, /toggleBlockquote\(\)/);
  assert.match(editor, /setHorizontalRule\(\)/);
  assert.match(editor, /setLink\(\{ href \}\)/);
  assert.match(editor, /visualDirtyRef\.current = true/);
  assert.match(editor, /if \(visualDirtyRef\.current\)/);
  assert.match(editor, /preserve original HTML until/);
  assert.doesNotMatch(editor, /dangerouslySetInnerHTML/);
});

test("HTML preview applies a restrictive Content Security Policy", () => {
  const editor = read("src/components/ActivityRichEditor.tsx");
  assert.match(editor, /default-src 'none'/);
  assert.match(editor, /object-src 'none'/);
  assert.match(editor, /frame-src 'none'/);
  assert.match(editor, /form-action 'none'/);
  assert.match(editor, /navigate-to 'none'/);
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
