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
  assert.match(session, /uploadType=resumable/);
  assert.match(session, /sagaStudentId/);
  assert.match(session, /sagaAssignmentId/);
  assert.match(session, /existingSubmission\?\.offline/);
  assert.match(session, /activity\.subject\.gradeStatus !== "DRAFT"/);
  assert.match(finalize, /properties\.sagaStudentId !== student\.id/);
  assert.match(finalize, /activity\.subject\.gradeStatus !== "DRAFT"/);
  assert.match(finalize, /enrollments\.find\(row => row\.studentUserId === student\.id\)/);
  assert.match(finalize, /existingSubmission\?\.offline/);
  assert.match(finalize, /ensureGoogleDriveAnyoneReaderForAccessToken/);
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
  assert.match(route, /activitySubmissionFile\.createMany/);
  assert.match(links, /"onedrive\.live\.com"/);
  assert.match(links, /"dropbox\.com"/);
  assert.match(links, /"mega\.nz"/);
  assert.match(read("src/components/StudentR2Uploader.tsx"), /Add external download link/);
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
  assert.match(uploader, /\/api\/teacher\/activities\/drive-upload-session/);
  assert.match(uploader, /\/api\/teacher\/activities\/attachment-upload-url/);
  assert.match(uploader, /\/api\/teacher\/activities\/drive-attachment/);
  assert.match(classPage, /attachments: value\.attachments/);
  assert.match(api, /classActivityAttachment\.createMany/);
  assert.match(api, /verifyClassActivityAttachments/);
  assert.match(api, /ensureGoogleDriveAnyoneReader/);
  assert.match(api, /validExternalStorageLink/);
});

test("students can download R2 class materials only when enrolled", () => {
  const studentApi = read("src/app/api/student/activities/route.ts");
  const download = read("src/app/api/activities/materials/download/route.ts");
  const classPage = read("src/components/ClassActivities.tsx");
  assert.match(studentApi, /attachments: attachments\.map/);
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
  assert.match(schema, /model GoogleDriveStudentConnection/);
  assert.match(schema, /model ClassActivityAttachment/);
  assert.match(schema, /driveFileId\s+String\?/);
  assert.match(migration, /CREATE TABLE "GoogleDriveStudentConnection"/);
  assert.match(migration, /CREATE TABLE "ClassActivityAttachment"/);
  assert.match(migration, /ALTER TABLE "ActivitySubmissionFile" ADD COLUMN "driveFileId"/);
});

test("activity attachment regressions run as part of the regular test and build pipelines", () => {
  const pkg = JSON.parse(read("package.json"));
  assert.match(pkg.scripts["test:activity-attachments"], /activity-attachments\.test\.cjs/);
  assert.match(pkg.scripts.test, /test:activity-attachments/);
  assert.match(pkg.scripts.build, /test:activity-attachments/);
});
