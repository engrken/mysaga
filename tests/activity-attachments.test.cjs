const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");

const root = path.resolve(__dirname, "..");
const read = relative => fs.readFileSync(path.join(root, relative), "utf8");

test("student submissions use the 3 MB private R2 cutoff", () => {
  const uploader = read("src/components/StudentR2Uploader.tsx");
  const uploadUrl = read("src/app/api/submissions/upload-url/route.ts");
  const submission = read("src/app/api/submissions/route.ts");
  assert.match(uploader, /MAX_R2_FILE_SIZE\s*=\s*3\s*\*\s*1024\s*\*\s*1024/);
  assert.match(uploadUrl, /MAX_R2_FILE_SIZE\s*=\s*3\s*\*\s*1024\s*\*\s*1024/);
  assert.match(submission, /MAX_R2_FILE_SIZE\s*=\s*3\s*\*\s*1024\s*\*\s*1024/);
  assert.match(uploader, /type="file" multiple/);
  assert.match(uploader, /up to 40 files or external links/);
  assert.match(submission, /z\.array\(attachmentSchema\)\.max\(40\)/);
});

test("students have a separate Drive connection and direct resumable large-file upload", () => {
  const oauth = read("src/lib/google-drive-student.ts");
  const connect = read("src/app/api/student/google-drive/connect/route.ts");
  const connection = read("src/app/api/student/google-drive/connection/route.ts");
  const callback = read("src/app/api/integrations/google/callback/route.ts");
  const session = read("src/app/api/submissions/drive-upload-session/route.ts");
  const finalize = read("src/app/api/submissions/drive-attachment/route.ts");
  const uploader = read("src/components/StudentR2Uploader.tsx");
  assert.match(oauth, /google-drive-student-oauth/);
  assert.match(oauth, /googleDriveStudentConnection\.upsert/);
  assert.match(oauth, /encryptGoogleToken/);
  assert.match(oauth, /decryptGoogleToken/);
  assert.match(connect, /createGoogleDriveStudentOAuthUrl/);
  assert.match(connection, /googleDriveStudentConnection/);
  assert.match(callback, /completeGoogleDriveStudentOAuth/);
  assert.match(callback, /SAGA_STUDENT_GOOGLE_DRIVE_OAUTH/);
  assert.match(callback, /drivePopupResult\(status: "connected" \| "error", targetOrigin: string, returnTo = "\/"\)/);
  assert.match(callback, /postMessage\(result, \$\{JSON\.stringify\(targetOrigin\)\}\)/);
  assert.match(callback, /getGoogleDriveStudentOAuthReturnTarget\(state\)/);
  assert.match(connect, /createGoogleOAuthReturnTarget\(request\.url, url\.searchParams\.get\("returnTo"\)\)/);
  assert.match(uploader, /NEXT_PUBLIC_GOOGLE_OAUTH_CALLBACK_ORIGIN/);
  assert.match(uploader, /event\.origin !== expectedCallbackOrigin/);
  assert.match(session, /uploadType=resumable/);
  assert.match(session, /sagaStudentId/);
  assert.match(session, /sagaAssignmentId/);
  assert.match(session, /existingSubmission\?\.offline/);
  assert.match(session, /activity\.subject\.gradeStatus !== "DRAFT"/);
  assert.match(finalize, /properties\.sagaStudentId !== student\.id/);
  assert.match(finalize, /activity\.subject\.gradeStatus !== "DRAFT"/);
  assert.match(finalize, /enrollments\.find\(row => row\.studentUserId === student\.id\)/);
  assert.match(finalize, /existingSubmission\?\.offline/);
  assert.doesNotMatch(finalize, /ensureGoogleDriveAnyoneReaderForAccessToken/);
  assert.match(read("src/app/api/submissions/route.ts"), /grantStudentSubmissionFilesToTeacher/);
  assert.match(uploader, /\/api\/submissions\/drive-upload-session/);
  assert.match(uploader, /\/api\/submissions\/drive-attachment/);
  assert.match(uploader, /Connect Google Drive/);
});

test("student submissions accept private R2, managed Drive, and external HTTPS links", () => {
  const route = read("src/app/api/submissions/route.ts");
  const links = read("src/lib/drive-link.ts");
  assert.match(route, /z\.literal\("CLOUDFLARE_R2"\)/);
  assert.match(route, /z\.literal\("GOOGLE_DRIVE"\)/);
  assert.match(route, /z\.literal\("EXTERNAL_LINK"\)/);
  assert.match(route, /validExternalStorageLink/);
  assert.match(route, /sagaPurpose !== "student-assignment-submission"/);
  assert.match(route, /verifiedDriveFile\.webViewLink \|\|/);
  assert.match(route, /verifiedDriveFile\.name/);
  assert.match(route, /let verifiedDriveFile: Awaited<ReturnType<typeof getGoogleDriveStudentFile>> \| null = null/);
  assert.match(route, /activitySubmissionFile\.createMany/);
  assert.match(links, /"onedrive\.live\.com"/);
  assert.match(links, /"dropbox\.com"/);
  assert.match(links, /"mega\.nz"/);
  assert.match(read("src/components/StudentR2Uploader.tsx"), /Add external download link/);
});


test("final assignment submission rechecks activity state, enrollment, and grade state under the teacher's class lock", () => {
  const studentApi = read("src/app/api/submissions/route.ts");
  const teacherApi = read("src/app/api/teacher/activities/route.ts");
  const transactionStart = studentApi.indexOf("const saved = await prisma.$transaction");
  const transactionEnd = studentApi.indexOf("\n\n  if (!saved)", transactionStart);
  assert.ok(transactionStart >= 0 && transactionEnd > transactionStart);
  const transaction = studentApi.slice(transactionStart, transactionEnd);
  const teacherMutation = teacherApi.slice(teacherApi.indexOf("export async function POST"));

  assert.match(transaction, /SELECT "gradeStatus" FROM "Subject"[\s\S]*?FOR UPDATE/);
  assert.match(transaction, /tx\.classActivity\.findFirst/);
  assert.match(transaction, /isAssignmentAcceptingSubmissions\(currentActivity, transactionNow\)/);
  assert.match(transaction, /status: true, publishAt: true, availableAt: true/);
  assert.match(transaction, /tx\.enrollment\.findFirst/);
  assert.match(transaction, /OR: activityEnrollmentIdentity\(student\)/);
  assert.match(transaction, /locked\[0\]\.gradeStatus !== "DRAFT"/);
  assert.ok(transaction.indexOf("isAssignmentAcceptingSubmissions(currentActivity, transactionNow)") <
    transaction.indexOf("tx.activitySubmission.upsert"));
  assert.ok(transaction.indexOf("tx.enrollment.findFirst") <
    transaction.indexOf("tx.activitySubmission.upsert"));
  assert.match(teacherMutation, /SELECT "gradeStatus" FROM "Subject"[\s\S]*?FOR UPDATE/);
  assert.match(teacherMutation, /if \(input\.action === "close"\)[\s\S]*?status: "CLOSED"/);
});

test("teacher Assignment and Resource Studio supports multi-file class materials", () => {
  const studio = read("src/components/lms/ActivityStudioWorkspace.tsx");
  const uploader = read("src/components/lms/LessonEditorWorkspace.tsx");
  const classPage = read("src/components/ClassActivities.tsx");
  const api = read("src/app/api/teacher/activities/route.ts");
  assert.match(studio, /LessonAttachmentUploader/);
  assert.match(studio, /uploadScope="ACTIVITY"/);
  assert.match(studio, /draft\.attachments/);
  assert.match(uploader, /uploadScope === "ACTIVITY"/);
  assert.match(uploader, /event\.origin !== expectedCallbackOrigin/);
  assert.match(uploader, /\/api\/teacher\/activities\/drive-upload-session/);
  assert.match(uploader, /\/api\/teacher\/activities\/attachment-upload-url/);
  assert.match(uploader, /\/api\/teacher\/activities\/drive-attachment/);
  assert.match(classPage, /attachments: value\.attachments/);
  assert.match(api, /classActivityAttachment\.createMany/);
  assert.match(api, /verifyClassActivityAttachments/);
  assert.match(api, /grantClassMaterialDriveAccess/);
  assert.doesNotMatch(api, /ensureGoogleDriveAnyoneReader/);
  assert.match(api, /validExternalStorageLink/);
  assert.match(api, /function serializeClassActivityAttachment/);
  assert.match(api, /name: file\.fileName/);
  assert.match(api, /sizeBytes: Number\(file\.fileSize\)/);
  assert.match(api, /attachments: activity\.attachments\.filter\(file => !file\.fileKey\?\.startsWith\("content-images\/activity\/"\)\)\.map\(serializeClassActivityAttachment\)/);
  assert.match(api, /fileUrl: file\.webViewLink \|\|/);
  const lessonApi = read("src/app/api/lms/classes/[classId]/activities/route.ts");
  assert.match(lessonApi, /fileUrl: file\.webViewLink \|\|/);
  assert.match(lessonApi, /lessonR2KeysToDelete = previousAttachments/);
  assert.ok(lessonApi.indexOf("if (lessonR2KeysToDelete.length || unusedContentImageKeys.length)") > lessonApi.indexOf("if (\"failure\" in result"));
  assert.match(lessonApi, /keysToDelete = \[\.\.\.new Set\(\[\.\.\.lessonR2KeysToDelete, \.\.\.unusedContentImageKeys\]\)\]/);
  assert.ok(api.indexOf("await verifyClassActivityAttachments(") < api.indexOf("const response = await prisma.$transaction"));
  assert.ok(api.indexOf("// Delete replaced private objects only after the database transaction commits.") >
    api.indexOf("const response = await prisma.$transaction"));
  assert.match(api, /deletedR2Keys = activity\.attachments/);
  assert.ok(api.indexOf("for (const fileKey of deletedR2Keys)") >
    api.indexOf("export async function DELETE"));
  assert.match(uploader, /A learning item can contain up to 40 attachments/);
});

test("students can download R2 class materials only when enrolled", () => {
  const studentApi = read("src/app/api/student/activities/route.ts");
  const download = read("src/app/api/activities/materials/download/route.ts");
  const classPage = read("src/components/ClassActivities.tsx");
  assert.match(studentApi, /attachments: filterStudentActivityAttachments\(attachments, row\.availableAt, now\)\s*\.filter\(file => !file\.fileKey\?\.startsWith\("content-images\/activity\/"\)\)\.map/);
  assert.match(studentApi, /\/api\/activities\/materials\/download/);
  assert.match(download, /user\.role !== "TEACHER" && user\.role !== "STUDENT"/);
  assert.match(download, /prisma\.enrollment\.findFirst/);
  assert.match(download, /getSignedUrl/);
  assert.match(classPage, /active\.attachments\?\.map/);
});

test("teacher submission viewer displays student external links without exposing R2 keys", () => {
  const viewer = read("src/components/TeacherSubmissionViewer.tsx");
  const page = read("src/components/ClassActivities.tsx");
  assert.match(viewer, /"EXTERNAL_LINK"/);
  assert.match(viewer, /Open shared link/);
  assert.match(page, /Open shared link/);
});

test("schema migration adds separate student Drive credentials and class-material attachments", () => {
  const schema = read("prisma/schema.prisma");
  const migration = read("prisma/migrations/20261130000200_google_drive_student_and_activity_attachments/migration.sql");
  const privacy = read("src/app/privacy/page.tsx");
  const r2Guide = read("docs/cloudflare-r2-setup.md");
  assert.match(schema, /model GoogleDriveStudentConnection/);
  assert.match(schema, /model ClassActivityAttachment/);
  assert.match(schema, /driveFileId\s+String\?/);
  assert.match(migration, /CREATE TABLE "GoogleDriveStudentConnection"/);
  assert.match(migration, /CREATE TABLE "ClassActivityAttachment"/);
  assert.match(migration, /ALTER TABLE "ActivitySubmissionFile" ADD COLUMN "driveFileId"/);
  assert.doesNotMatch(privacy, /files up to 5 MB per file/);
  assert.match(privacy, /Files up to and including\s+3 MB/);
  assert.match(privacy, /authenticated access checks/);
  assert.match(r2Guide, /3 MB or smaller/);
  assert.match(r2Guide, /up to 40 attachments/);
  assert.doesNotMatch(r2Guide, /5 MB or smaller/);
});

test("activity attachment regressions run as part of the regular test and build pipelines", () => {
  const pkg = JSON.parse(read("package.json"));
  assert.match(pkg.scripts["test:activity-attachments"], /activity-attachments\.test\.cjs/);
  assert.match(pkg.scripts.test, /test:activity-attachments/);
  assert.match(pkg.scripts.build, /test:activity-attachments/);
});


test("LMS lesson attachments support private inline PDF and DOCX previews for authorized teachers and students", () => {
  const route = read("src/app/api/lms/lesson-attachments/[id]/download/route.ts");
  const studentApi = read("src/app/api/student/lms/activities/route.ts");
  const teacherPage = read("src/components/ClassActivities.tsx");
  const viewer = read("src/components/lms/LessonStudentViewer.tsx");
  const preview = read("src/components/lms/DocumentAttachmentViewer.tsx");
  assert.match(route, /searchParams\.get\("inline"\) === "1"/);
  assert.match(route, /user\.role === "STUDENT"/);
  assert.match(route, /enrollments: \{ some:/);
  assert.match(route, /user\.role === "TEACHER"/);
  assert.match(route, /teacherId: user\.id/);
  assert.match(route, /isPublished: true/);
  assert.match(route, /isLocked/);
  assert.match(route, /Complete the prerequisite lesson/);
  assert.match(route, /application\/pdf/);
  assert.match(route, /application\/vnd\.openxmlformats-officedocument\.wordprocessingml\.document/);
  assert.match(route, /Content-Disposition/);
  assert.match(studentApi, /file\.fileUrl \?\? ""/);
  assert.match(studentApi, /file\.fileKey\?\.startsWith\("content-images\/lms\/"\)/);
  assert.doesNotMatch(studentApi, /fileKey: file\.fileKey/);
  assert.match(teacherPage, /api\/lms\/lesson-attachments/);
  assert.match(viewer, /DocumentAttachmentViewer/);
  assert.match(preview, /credentials: "same-origin"/);
  assert.match(preview, /dangerouslySetInnerHTML/);
  assert.match(preview, /target="_blank" rel="noopener noreferrer"/);
});

test("Assignment and Resource attachments are returned to teachers and enrolled students and previewed consistently", () => {
  const teacherApi = read("src/app/api/teacher/activities/route.ts");
  const studentApi = read("src/app/api/student/activities/route.ts");
  const download = read("src/app/api/activities/materials/download/route.ts");
  const classPage = read("src/components/ClassActivities.tsx");
  const studio = read("src/components/lms/ActivityStudioWorkspace.tsx");
  assert.match(teacherApi, /classActivityAttachment/);
  assert.match(teacherApi, /api\/activities\/materials\/download\?attachmentId=/);
  assert.match(studentApi, /attachments: filterStudentActivityAttachments\(attachments, row\.availableAt, now\)\s*\.filter\(file => !file\.fileKey\?\.startsWith\("content-images\/activity\/"\)\)\.map/);
  assert.match(studentApi, /api\/activities\/materials\/download\?attachmentId=/);
  assert.match(download, /user\.role === "STUDENT"/);
  assert.match(download, /prisma\.enrollment\.findFirst/);
  assert.match(download, /user\.role === "TEACHER"/);
  assert.match(download, /teacherId: user\.id/);
  assert.match(download, /searchParams/);
  assert.match(download, /previewContentType/);
  assert.match(classPage, /active\.attachments\?\.map/);
  assert.match(classPage, /DocumentAttachmentViewer/);
  assert.match(studio, /DocumentAttachmentViewer/);
  assert.match(studio, /safeExternalAttachmentUrl/);
});


test("private PDF preview supports byte ranges and offers a standalone browser viewer for mobile and tablet devices", () => {
  const lessonDownload = read("src/app/api/lms/lesson-attachments/[id]/download/route.ts");
  const activityDownload = read("src/app/api/activities/materials/download/route.ts");
  const viewer = read("src/components/lms/DocumentAttachmentViewer.tsx");

  for (const route of [lessonDownload, activityDownload]) {
    assert.ok(route.includes('contentType === "application/pdf" ? request.headers.get("range")'));
    assert.ok(route.includes("Range: requestedRange"));
    assert.ok(route.includes('headers.set("Accept-Ranges", "bytes")'));
    assert.ok(route.includes('headers.set("Content-Range", object.ContentRange)'));
    assert.ok(route.includes('headers.set("Content-Length", String(object.ContentLength))'));
    assert.ok(route.includes("status: object.ContentRange ? 206 : 200"));
  }

  assert.ok(viewer.includes('href={pdfSource} target="_blank"'));
  assert.ok(viewer.includes("Open PDF in browser tab"));
  assert.ok(viewer.includes("phones and tablets"));
  assert.ok(viewer.includes('referrerPolicy="no-referrer"'));
});

test("DOCX renderer parses Word XML and creates escaped, allowlisted HTML", () => {
  const parser = read("src/lib/docx-preview.ts");
  assert.match(parser, /word\/document\.xml/);
  assert.match(parser, /DecompressionStream\("deflate-raw"\)/);
  assert.match(parser, /escapeHtml/);
  assert.match(parser, /application\/xml/);
  assert.match(parser, /target="_blank" rel="noopener noreferrer"/);
  assert.match(parser, /localName === "tbl"/);
});


test("Resource accepts supported storage-provider links and the teacher preview includes the same visible content as students", () => {
  const teacherApi = read("src/app/api/teacher/activities/route.ts");
  const studentApi = read("src/app/api/student/activities/route.ts");
  const classPage = read("src/components/ClassActivities.tsx");
  assert.match(teacherApi, /input\.materialUrl && !validExternalStorageLink\(input\.materialUrl\)/);
  assert.doesNotMatch(teacherApi, /input\.materialUrl && !validDriveLink\(input\.materialUrl\)/);
  assert.match(teacherApi, /Add resource content, a supported file-storage link, or at least one attachment before publishing/);
  assert.match(teacherApi, /instructions: sanitizeLessonHtml\(activity\.instructions\)/);
  assert.match(studentApi, /\? \{ questions: true, instructions: true, materialUrl: true, lessonPages: true \}/);
  assert.match(studentApi, /attachments: filterStudentActivityAttachments\(attachments, row\.availableAt, now\)\s*\.filter\(file => !file\.fileKey\?\.startsWith\("content-images\/activity\/"\)\)\.map/);
  assert.match(classPage, /dangerouslySetInnerHTML=\{\{ __html: legacyPreview\.instructions \}\}/);
  assert.match(classPage, /safeExternalAttachmentUrl\(legacyPreview\.materialUrl\)/);
  assert.match(classPage, /legacyPreview\.attachments\?\.map\(file => <DocumentAttachmentViewer/);
  assert.match(classPage, /!legacyPreview\.attachments\?\.length/);
});


test("editing a Resource preserves existing private R2 attachments through the draft API verification", () => {
  const classPage = read("src/components/ClassActivities.tsx");
  const teacherApi = read("src/app/api/teacher/activities/route.ts");
  const resourceWorkspace = read("src/components/lms/ResourceEditorWorkspace.tsx");
  const studio = read("src/components/lms/ActivityStudioWorkspace.tsx");

  assert.match(classPage, /setResourceStudioOpen\(\(activity\?\.kind \?\? kind\) === "RESOURCE"\)/);
  assert.match(classPage, /materialUrl: activity\.materialUrl \?\? "", attachments: activity\.attachments \?\? \[\]/);
  assert.match(classPage, /attachments: value\.attachments\.map\(file => file\.storageProvider === "CLOUDFLARE_R2"[\s\S]*?\? \{ \.\.\.file, url: "" \}[\s\S]*?: file\)/);
  assert.match(classPage, /isEditing=\{Boolean\(editing\)\}/);
  assert.match(classPage, /onSave=\{persistLegacyStudioActivity\}/);
  assert.match(resourceWorkspace, /kind="RESOURCE"/);
  assert.match(studio, /attachments=\{draft\.attachments\}/);
  assert.match(teacherApi, /attachments: activity\.attachments\.filter\(file => !file\.fileKey\?\.startsWith\("content-images\/activity\/"\)\)\.map\(serializeClassActivityAttachment\)/);
  assert.match(teacherApi, /if \(!attachment\.fileKey \|\| attachment\.url \|\|/);
  assert.match(teacherApi, /fileKey: attachment\.fileKey, fileUrl: null/);
});

test("editing and republishing an LMS lesson preserves private R2 and Google Drive attachment identity", () => {
  const classPage = read("src/components/ClassActivities.tsx");
  const lessonApi = read("src/app/api/lms/classes/[classId]/activities/route.ts");

  // Existing R2 download URLs are for authorized display only. The save API
  // verifies private objects using fileKey and requires url to be empty.
  assert.ok(classPage.includes("driveFileId: string | null;"));
  assert.ok(classPage.includes("driveFileId: file.driveFileId ?? null,"));
  assert.ok(classPage.includes('attachments: lesson.attachments.map(file => file.storageProvider === "CLOUDFLARE_R2"'));
  assert.ok(classPage.includes('? { ...file, url: "" }'));
  assert.ok(classPage.includes(': file),'));
  assert.ok(lessonApi.includes("if (!attachment.fileKey || attachment.url)"));
});


test("external class materials clearly identify provider-managed link access", () => {
  const viewer = read("src/components/lms/DocumentAttachmentViewer.tsx");
  const classPage = read("src/components/ClassActivities.tsx");

  assert.match(viewer, /file\.storageProvider === "EXTERNAL_LINK"/);
  assert.match(viewer, /"Open shared link"/);
  assert.match(viewer, /The file provider controls access; SAGA cannot verify whether the intended recipients can open it/);
  assert.match(viewer, /target="_blank" rel="noopener noreferrer"/);

  // External links remain provider-managed; this UI does not create a SAGA file
  // proxy or claim that SAGA has verified the recipient's provider permissions.
  assert.match(classPage, /containsExternalStorageLink\(active\.instructions\)/);
  assert.match(classPage, /containsExternalStorageLink\(legacyPreview\.instructions\)/);
  assert.match(classPage, /The provider controls access/);
});

test("supported PDF and Word attachments retain their in-SAGA preview paths", () => {
  const viewer = read("src/components/lms/DocumentAttachmentViewer.tsx");

  // PDF preview prefers a Drive embed or SAGA's authorized inline route,
  // while retaining a browser-tab fallback for mobile/blocked embeds.
  assert.match(viewer, /function isGoogleDriveHost\(value: string\)/);
  assert.match(viewer, /const isDriveHostLink = !internalPreviewUrl && isGoogleDriveHost\(file.url\)/);
  assert.match(viewer, /const pdfSource = isPdf \? \(drivePreview \|\| internalPreviewUrl \|\| \(isDriveHostLink \? "" : safeUrl\)\) : ""/);
  assert.match(viewer, /expanded && isPdf && <>[\s\S]*?src=\{pdfSource\}/);
  assert.match(viewer, /Open PDF in browser tab/);
  assert.match(viewer, /target="_blank" rel="noopener noreferrer" referrerPolicy="no-referrer"/);

  // Drive-hosted Word documents use the provider preview; SAGA-managed
  // Word documents retain the authenticated inline fetch and local renderer.
  assert.match(viewer, /expanded && isDocx && useDrivePreview && <iframe[\s\S]*?src=\{drivePreview\}/);
  assert.match(viewer, /expanded && isDocx && internalPreviewUrl && <>/);
  assert.match(viewer, /renderDocxPreview\(await response\.arrayBuffer\(\)\)/);
});


test("lesson completion is acknowledged only after the progress API confirms the save", () => {
  const viewer = read("src/components/lms/LessonStudentViewer.tsx");
  const persistStart = viewer.indexOf("const persistProgress = useCallback");
  const persistEnd = viewer.indexOf("const retryPendingProgress", persistStart);
  assert.ok(persistStart >= 0 && persistEnd > persistStart);
  const persist = viewer.slice(persistStart, persistEnd);
  const serverSave = persist.slice(persist.indexOf("try {"));
  assert.ok(serverSave.indexOf("await request") >= 0);
  assert.ok(serverSave.indexOf("await request") < serverSave.indexOf("setCompletedLessonIds"));
  assert.match(persist, /catch \(error\)/);
  assert.match(viewer, /Retry save/);

  const activities = read("src/components/lms/LmsStudentActivities.tsx");
  const saveStart = activities.indexOf("async function saveLessonProgress");
  const saveEnd = activities.indexOf("async function saveAnswer", saveStart);
  assert.ok(saveStart >= 0 && saveEnd > saveStart);
  assert.doesNotMatch(activities.slice(saveStart, saveEnd), /catch\s*\(/);
});

test("opened student LMS readers scroll into view and receive focus accessibly", () => {
  const source = read("src/components/lms/LmsStudentActivities.tsx");
  assert.match(source, /activeQuizRegionRef/);
  assert.match(source, /activeLessonRegionRef/);
  assert.match(source, /scrollIntoView\(\{ behavior: reduceMotion \? "auto" : "smooth"/);
  assert.match(source, /target\.focus\(\{ preventScroll: true \}\)/);
  assert.match(source, /prefers-reduced-motion: reduce/);
});

test("DOCX retry clears a prior preview error on explicit close or reopen without effect-state updates", () => {
  const source = read("src/components/lms/DocumentAttachmentViewer.tsx");
  assert.match(source, /onClick=\{\(\) => \{ setDocxError\(""); setExpanded\(value => !value\); \}\}/);
  const start = source.indexOf("useEffect(() =>");
  const end = source.indexOf("  const downloadHref", start);
  assert.ok(start >= 0 && end > start);
  const effect = source.slice(start, end);
  assert.equal(effect.indexOf('setDocxError("")'), -1);
  assert.match(effect, /\.catch\(cause =>/);
});
