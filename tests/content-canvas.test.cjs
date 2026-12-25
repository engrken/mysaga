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
  assert.match(editor, /sandbox="allow-same-origin"/);
  assert.doesNotMatch(editor, /sandbox="[^"]*allow-scripts/);
  assert.match(editor, /toggleBold\(\)/);
  assert.match(editor, /toggleBulletList\(\)/);
  assert.match(editor, /toggleOrderedList\(\)/);
  assert.match(editor, /toggleBlockquote\(\)/);
  assert.match(editor, /setHorizontalRule\(\)/);
  assert.match(editor, /insertTable/);
  assert.match(editor, /insertCallout/);
  assert.match(editor, /insertColumns/);
  assert.match(editor, /addImage/);
  assert.match(editor, /setLink\(\{ href \}\)/);
  assert.match(editor, /visualDirtyRef\.current = true/);
  assert.match(editor, /if \(visualDirtyRef\.current\)/);
  assert.match(editor, /preserve original HTML until/);
  assert.doesNotMatch(editor, /dangerouslySetInnerHTML/);
});

test("HTML preview applies a restrictive Content Security Policy", () => {
  const editor = read("src/components/ActivityRichEditor.tsx");
  assert.match(editor, /default-src 'none'/);
  assert.match(editor, /img-src 'self' https: data:/);
  assert.match(editor, /name=\\"referrer\\" content=\\"no-referrer\\"/);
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
  assert.match(teacherApi, /sanitizeLessonHtml\(normalizedInstructions\)/);
});

test("Content Canvas exposes structured image, table, callout, and column nodes", () => {
  const nodes = read("src/components/lms/content-canvas-nodes.ts");
  const editor = read("src/components/ActivityRichEditor.tsx");
  assert.match(nodes, /name: "contentImage"/);
  assert.match(nodes, /name: "contentTable"/);
  assert.match(nodes, /name: "contentTableRow"/);
  assert.match(nodes, /name: "contentTableCell"/);
  assert.match(nodes, /name: "contentCallout"/);
  assert.match(nodes, /name: "contentColumns"/);
  assert.match(nodes, /name: "contentColumn"/);
  assert.match(editor, /Use an HTTPS image URL or a same-site image path/);
  assert.match(editor, /Math\.min\(8/);
  assert.match(editor, /isHeader: row === 0/);
});

test("LMS sanitizer preserves the classes and safe table cell attributes used by Canvas", () => {
  const sanitizer = read("src/lib/class-activities.ts");
  const studentStyles = read("src/app/globals.css");
  assert.match(sanitizer, /table: \["class"\]/);
  assert.match(sanitizer, /th: \["colspan", "rowspan", "scope"\]/);
  assert.match(sanitizer, /td: \["colspan", "rowspan"\]/);
  assert.match(sanitizer, /"\*": \["class"\]/);
  assert.match(studentStyles, /\.saga-content-callout/);
  assert.match(studentStyles, /\.saga-content-columns/);
  assert.match(studentStyles, /\.saga-content-table/);
  assert.match(studentStyles, /\.saga-content-image/);
});


test("Content Canvas accepts clipboard paste and drag-and-drop image uploads to private R2", () => {
  const editor = read("src/components/ActivityRichEditor.tsx");
  const upload = read("src/app/api/lms/classes/[classId]/content-images/route.ts");
  const imageRoute = read("src/app/api/content-images/[id]/route.ts");
  const storage = read("src/lib/content-image-storage.ts");
  assert.match(editor, /onPasteCapture=\{handlePasteCapture\}/);
  assert.match(editor, /onDropCapture=\{handleDropCapture\}/);
  assert.match(editor, /clipboardData\.items/);
  assert.match(editor, /dataTransfer\.files/);
  assert.match(editor, /updateAttributes\("contentImage"/);
  assert.match(editor, /optimizeCanvasImage/);
  assert.match(editor, /maximumDimension = 2560/);
  assert.match(editor, /canvas\.toBlob/);
  assert.match(editor, /Remove image/);
  assert.match(editor, /Align left/);
  assert.match(upload, /MAX_CONTENT_IMAGE_SIZE = 5 \* 1024 \* 1024/);
  assert.match(upload, /contentImageObjectKey/);
  assert.match(upload, /getSignedUrl/);
  assert.match(upload, /ContentLength: prepared\.data\.fileSize/);
  assert.match(upload, /signableHeaders: new Set\(\["content-type", "content-disposition", "content-length"\]\)/);
  assert.match(upload, /uploadHeaders/);
  assert.match(upload, /HeadObjectCommand/);
  assert.match(upload, /requireRole\("TEACHER"\)/);
  assert.match(upload, /gradeStatus !== "DRAFT"/);
  assert.match(upload, /authorizedClass\(classId, false\)/);
  assert.match(storage, /HeadObjectCommand/);
  assert.match(storage, /ContentLength !== image\.sizeBytes/);
  assert.match(imageRoute, /getSession\(\)/);
  assert.match(imageRoute, /HeadObjectCommand/);
  assert.match(imageRoute, /head\.ContentLength > 5 \* 1024 \* 1024/);
  assert.match(imageRoute, /enrollments: \{ some:/);
  assert.match(imageRoute, /isLocked/);
  assert.match(imageRoute, /isPublished: true/);
  assert.match(imageRoute, /Cross-Origin-Resource-Policy/);
  assert.match(imageRoute, /purposeValue === "LMS_LESSON"/);
  assert.match(imageRoute, /purposeValue === "CLASS_ACTIVITY"/);
  assert.doesNotMatch(imageRoute, /getSignedUrl/);
});

test("Content Canvas images persist separately from ordinary attachments and remain editable", () => {
  const lessonApi = read("src/app/api/lms/classes/[classId]/activities/route.ts");
  const legacyApi = read("src/app/api/teacher/activities/route.ts");
  const teacherLms = read("src/app/api/lms/classes/[classId]/activities/route.ts");
  const studentLms = read("src/app/api/student/lms/activities/route.ts");
  const studentLegacy = read("src/app/api/student/activities/route.ts");
  const lessonEditor = read("src/components/lms/LessonEditorWorkspace.tsx");
  const studio = read("src/components/lms/ActivityStudioWorkspace.tsx");
  const classPage = read("src/components/ClassActivities.tsx");

  assert.match(lessonApi, /contentImages: z\.array\(contentImageSchema\)/);
  assert.match(lessonApi, /extractContentImageIds\(normalizedLessonBody\)/);
  assert.match(lessonApi, /normalizeContentImageUrls\(lesson.body, "LMS_LESSON"\)/);
  assert.match(lessonApi, /existingInlineImages/);
  assert.match(lessonApi, /tx\.lmsLessonAttachment\.createMany\(\{ data: contentImageRows \}\)/);
  assert.match(lessonApi, /unusedContentImageKeys/);
  assert.match(lessonApi, /contentImageIds\.length > 40/);
  assert.match(lessonApi, /!existingImageIds\.has\(image\.id\)/);
  assert.match(lessonApi, /usedContentImages\.filter\(file => !existingImageIds\.has\(file\.id\)\)/);
  assert.match(legacyApi, /inlineImages: z\.array\(contentImageSchema\)/);
  assert.match(legacyApi, /extractContentImageIds/);
  assert.match(legacyApi, /normalizeContentImageUrls\(input.instructions, "CLASS_ACTIVITY"\)/);
  assert.match(legacyApi, /tx\.classActivityAttachment\.createMany\(\{ data: contentImageRows \}\)/);
  assert.match(legacyApi, /contentImageIds\.length > 40/);
  assert.match(legacyApi, /!existingImageIds\.has\(image\.id\)/);
  assert.match(legacyApi, /usedInlineImages\.filter\(file => !existingImageIds\.has\(file\.id\)\)/);
  assert.match(lessonEditor, /purpose: "LMS_LESSON"/);
  assert.match(studio, /purpose: "CLASS_ACTIVITY"/);
  assert.match(classPage, /legacyContentImages\["page:" \+ page\.id\]/);
  assert.match(classPage, /inlineImages: allLegacyContentImages/);
  assert.match(teacherLms, /attachments: activity\.lesson\.attachments\.filter\(file => !file\.fileKey\?\.startsWith\("content-images\/lms\/"\)\)/);
  assert.match(studentLms, /file\.fileKey\?\.startsWith\("content-images\/lms\/"\)/);
  assert.match(studentLegacy, /file\.fileKey\?\.startsWith\("content-images\/activity\/"\)/);
  assert.match(lessonApi, /contentImageIds\.length > 40/);
  assert.match(legacyApi, /contentImageIds\.length > 40/);
  assert.match(read("src/app/privacy/page.tsx"), /up to 5 MB per[\s\S]*inline images/i);
  assert.match(read("src/app/terms/page.tsx"), /up to 5 MB per image/);
  assert.match(read("docs/cloudflare-r2-setup.md"), /Content Canvas inline images[\s\S]*5 MB each/);
  assert.doesNotMatch(studio, /sandbox="allow-scripts/);
});


test("Privacy Notice, Terms, and R2 documentation disclose private Content Canvas image storage", () => {
  const privacy = read("src/app/privacy/page.tsx");
  const privacyVersion = read("src/lib/privacy-notice.ts");
  const terms = read("src/app/terms/page.tsx");
  const r2 = read("docs/cloudflare-r2-setup.md");
  assert.match(privacy, /SAGA_PRIVACY_NOTICE_VERSION/);
  assert.match(privacyVersion, /SAGA_PRIVACY_NOTICE_VERSION = "2\.21"/);
  assert.match(privacy, /JPEG, PNG, WebP, and GIF/);
  assert.match(privacy, /up to 5 MB per image/);
  assert.match(privacy, /not public R2 objects/);
  assert.match(terms, /Version 2026-12-17\.1/);
  assert.match(terms, /up to 5 MB per image/);
  assert.match(terms, /authenticated/);
  assert.match(r2, /Content Canvas inline images/);
  assert.match(r2, /5 MB each/);
  assert.match(r2, /content-images\/(?:lms|activity)\/\{classId\}\/\{teacherId\}\/\{imageId\}/);
});


test("LMS lesson and Class Activity upload entry points revalidate teacher class ownership in school transactions", () => {
  const paths = [
    "src/app/api/lms/classes/[classId]/lesson-upload-url/route.ts",
    "src/app/api/lms/classes/[classId]/drive-attachment/route.ts",
    "src/app/api/lms/classes/[classId]/drive-upload-session/route.ts",
    "src/app/api/teacher/activities/attachment-upload-url/route.ts",
    "src/app/api/teacher/activities/drive-attachment/route.ts",
    "src/app/api/teacher/activities/drive-upload-session/route.ts"
  ];
  const sources = paths.map(read);
  for (let index = 0; index < sources.length; index++) {
    const source = sources[index];
    assert.ok(source.includes("withSchoolPrincipalContextTransaction"), paths[index]);
    assert.ok(source.includes("role: \"TEACHER\""), paths[index]);
    assert.ok(source.includes("schoolId: teacher.schoolId"), paths[index]);
    assert.ok(source.includes("teacherId: teacher.id"), paths[index]);
    assert.ok(source.includes("gradeStatus !== \"DRAFT\"") || source.includes("subject.gradeStatus !== \"DRAFT\""), paths[index]);
    assert.ok(!source.includes("prisma."), paths[index]);
  }

  for (const index of [1, 2, 4, 5]) {
    const source = sources[index];
    assert.ok(source.includes("tx.googleDriveConnection.findUnique"), paths[index]);
  }
  for (const index of [0, 3]) {
    assert.ok(sources[index].includes("getSignedUrl"), paths[index]);
  }
  assert.ok(sources[1].includes("getGoogleDriveFile"));
  assert.ok(sources[2].includes("googleDriveAccessToken"));
  assert.ok(sources[4].includes("getGoogleDriveFile"));
  assert.ok(sources[5].includes("googleDriveAccessToken"));

  // Provider calls follow the database authorization block; no Drive ACL or
  // permission mutation is introduced by this tenant-context migration.
  for (const index of [1, 2, 4, 5]) {
    assert.ok(sources[index].indexOf("withSchoolPrincipalContextTransaction") < sources[index].indexOf("getGoogleDriveFile") ||
      sources[index].indexOf("withSchoolPrincipalContextTransaction") < sources[index].indexOf("googleDriveAccessToken"));
    assert.ok(!/permissions\.create|permissions\.update|permissions\.delete/.test(sources[index]));
  }
});
