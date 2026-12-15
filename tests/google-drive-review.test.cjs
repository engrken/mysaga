const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");

const root = path.resolve(__dirname, "..");
const read = relative => fs.readFileSync(path.join(root, relative), "utf8");
const DRIVE_SCOPE = "https://www.googleapis.com/auth/drive.file";

test("Google Drive uses a dedicated least-privilege OAuth state and token record", () => {
  const drive = read("src/lib/google-drive.ts");
  const chat = read("src/lib/google-chat.ts");
  assert.match(drive, /purpose:\s*"google-drive-oauth"/);
  assert.match(drive, /GOOGLE_DRIVE_SCOPE\s*=\s*"https:\/\/www\.googleapis\.com\/auth\/drive\.file"/);
  assert.match(drive, /googleDriveConnection\.upsert/);
  assert.match(drive, /encryptGoogleToken/);
  assert.match(drive, /decryptGoogleToken/);
  assert.match(chat, /google-chat-oauth/);
  assert.doesNotMatch(chat, /drive\.file/);
  assert.match(chat, /include_granted_scopes:\s*"false"/);
  assert.match(drive, /include_granted_scopes:\s*"false"/);
});

test("R2 is limited to 3 MB and larger files are routed to Drive", () => {
  const r2 = read("src/app/api/lms/classes/[classId]/lesson-upload-url/route.ts");
  const driveSession = read("src/app/api/lms/classes/[classId]/drive-upload-session/route.ts");
  const editor = read("src/components/lms/LessonEditorWorkspace.tsx");
  assert.match(r2, /MAX_FILE_SIZE\s*=\s*3\s*\*\s*1024\s*\*\s*1024/);
  assert.match(r2, /Connect Google Drive to upload larger files/);
  assert.match(driveSession, /MIN_DRIVE_UPLOAD\s*=\s*3\s*\*\s*1024\s*\*\s*1024\s*\+\s*1/);
  assert.match(driveSession, /MAX_DRIVE_UPLOAD\s*=\s*5_120_000_000_000/);
  assert.match(driveSession, /uploadType=resumable/);
  assert.match(driveSession, /X-Upload-Content-Type/);
  assert.match(driveSession, /sagaSchoolId/);
  assert.match(driveSession, /sagaClassId/);
  assert.match(driveSession, /sagaTeacherId/);
  assert.match(editor, /R2_MAX_LESSON_FILE_SIZE\s*=\s*3\s*\*\s*1024\s*\*\s*1024/);
  assert.match(editor, /driveRequired/);
  assert.match(editor, /larger than 3 MB/);
});

test("new Google Drive uploads grant direct reader permissions only to verified class identities", () => {
  const drive = read("src/lib/google-drive.ts");
  const access = read("src/lib/google-drive-permissions.ts");
  const finalize = read("src/app/api/lms/classes/[classId]/drive-attachment/route.ts");
  const teacherFinalize = read("src/app/api/teacher/activities/drive-attachment/route.ts");
  const teacherApi = read("src/app/api/teacher/activities/route.ts");
  const lessonApi = read("src/app/api/lms/classes/[classId]/activities/route.ts");
  const submissionFinalize = read("src/app/api/submissions/drive-attachment/route.ts");
  const submissionApi = read("src/app/api/submissions/route.ts");
  assert.match(access, /type:\s*"user"/);
  assert.match(access, /role:\s*"reader"/);
  assert.match(access, /emailAddress:\s*targetEmail/);
  assert.match(access, /permissions\(id,type,role,emailAddress\)/);
  assert.match(access, /prisma\.googleDriveFilePermission/);
  assert.match(access, /lmsActivityId/);
  assert.match(access, /managedBySaga/);
  assert.match(access, /grantClassMaterialDriveAccess/);
  assert.match(access, /grantStudentSubmissionFilesToTeacher/);
  assert.doesNotMatch(drive, /type:\s*"anyone"/);
  assert.doesNotMatch(access, /type:\s*"anyone"/);
  assert.doesNotMatch(finalize, /grantClassMaterialDriveAccess/);
  assert.doesNotMatch(teacherFinalize, /grantClassMaterialDriveAccess/);
  assert.match(teacherApi, /publishAccessActivityId/);
  assert.match(teacherApi, /grantClassMaterialDriveAccess/);
  assert.match(lessonApi, /Published LMS lesson Drive access provisioning deferred/);
  assert.match(lessonApi, /lmsActivityId: result\.activityId/);
  assert.doesNotMatch(submissionFinalize, /ensureGoogleDriveAnyoneReader/);
  assert.match(submissionApi, /grantStudentSubmissionFilesToTeacher/);
  assert.match(submissionApi, /fileAccessPending/);
  assert.match(finalize, /webViewLink/);
  assert.match(finalize, /5_120_000_000_000/);
});

test("teacher editor auto-fills an editable share-link field after Drive upload", () => {
  const editor = read("src/components/lms/LessonEditorWorkspace.tsx");
  const lessonApi = read("src/app/api/lms/classes/[classId]/activities/route.ts");
  assert.match(editor, /drive-upload-session/);
  assert.match(editor, /drive-attachment/);
  assert.match(editor, /method:\s*"PUT"/);
  assert.match(editor, /url:\s*finalized\.url/);
  assert.match(editor, /driveFileId:\s*finalized\.driveFileId/);
  assert.match(editor, /Google Drive Link \/ external download link/);
  assert.match(editor, /Google Drive, OneDrive, Dropbox, Box, MEGA/);
  assert.match(editor, /storageProvider:\s*"EXTERNAL_LINK"/);
  assert.match(editor, /Add external download link/);
  assert.match(editor, /sizeBytes:\s*0/);
  assert.match(editor, /External attachment display name/);
  assert.match(read("src/lib/lms-workspace.ts"), /linkOnly \? file\.sizeBytes >= 0 : file\.sizeBytes > 0/);
  assert.match(lessonApi, /sizeBytes: z\.number\(\)\.int\(\)\.nonnegative\(\)/);
});

test("manual HTTPS links are accepted from common file-storage providers", () => {
  const links = read("src/lib/drive-link.ts");
  const lessonApi = read("src/app/api/lms/classes/[classId]/activities/route.ts");
  for (const domain of ["drive.google.com", "onedrive.live.com", "1drv.ms", "sharepoint.com", "dropbox.com", "box.com", "mega.nz", "mediafire.com"]) {
    assert.ok(links.includes(domain), "Expected supported host " + domain);
  }
  assert.match(links, /url\.protocol !== "https:"/);
  assert.match(lessonApi, /validExternalStorageLink\(attachment\.url\)/);
  assert.match(lessonApi, /storageProvider:\s*"EXTERNAL_LINK"/);
});

test("student and teacher lesson views share secure file links and document previews", () => {
  const studentApi = read("src/app/api/student/lms/activities/route.ts");
  const viewer = read("src/components/lms/LessonStudentViewer.tsx");
  const teacher = read("src/components/ClassActivities.tsx");
  const attachments = read("src/components/lms/DocumentAttachmentViewer.tsx");
  assert.match(studentApi, /file\.fileUrl \?\? ""/);
  assert.match(studentApi, /api\/lms\/lesson-attachments/);
  assert.match(viewer, /DocumentAttachmentViewer/);
  assert.match(viewer, /Lesson files and links/);
  assert.match(teacher, /api\/lms\/lesson-attachments/);
  assert.match(attachments, /application\/pdf/);
  assert.match(attachments, /application\/vnd\.openxmlformats-officedocument\.wordprocessingml\.document/);
  assert.match(attachments, /renderDocxPreview/);
  assert.match(attachments, /safeExternalAttachmentUrl/);
  assert.doesNotMatch(viewer, /driveFileId|fileKey|storageProvider/);
});

test("external links have a database enum value and the Google Drive migration adds it", () => {
  const schema = read("prisma/schema.prisma");
  const migration = read("prisma/migrations/20261130000100_google_drive_integration/migration.sql");
  const workspace = read("src/lib/lms-workspace.ts");
  const lessonApi = read("src/app/api/lms/classes/[classId]/activities/route.ts");
  assert.match(schema, /enum StorageProvider[\s\S]*?EXTERNAL_LINK/);
  assert.match(migration, /ALTER TYPE "StorageProvider" ADD VALUE IF NOT EXISTS 'EXTERNAL_LINK'/);
  assert.match(migration, /CREATE TABLE "GoogleDriveConnection"/);
  assert.match(migration, /ADD COLUMN "driveFileId"/);
  assert.match(workspace, /"CLOUDFLARE_R2" \| "GOOGLE_DRIVE" \| "EXTERNAL_LINK"/);
  assert.match(lessonApi, /driveFileId: file\.driveFileId/);
});

test("privacy and reviewer documentation disclose restricted Drive access, legacy links, and size limits", () => {
  const privacy = read("src/app/privacy/page.tsx");
  const guide = read("docs/google-chat-oauth-reviewer-guide.md");
  assert.ok(privacy.includes("drive.file"));
  assert.match(privacy, /user · reader/);
  assert.match(privacy, /legacy/);
  assert.match(privacy, /Anyone with the[\s\S]*link/);
  assert.match(privacy, /5 TB per-file limit/);
  assert.match(privacy, /external sharing permissions/);
  assert.ok(guide.includes(DRIVE_SCOPE));
  assert.match(guide, /user \/ reader/);
  assert.match(guide, /exact Google account/);
  assert.match(guide, /Anyone with the link · Viewer/);
  assert.match(guide, /3 MB/);
  assert.match(guide, /5 TB/);
});

test("Google sign-in stores a tenant-scoped stable subject and retries student Drive ACL sync", () => {
  const schema = read("prisma/schema.prisma");
  const auth = read("src/lib/google-auth.ts");
  const callback = read("src/app/api/auth/google/callback/route.ts");
  assert.match(schema, /model GoogleIdentity/);
  assert.match(schema, /googleSubject\s+String/);
  assert.match(schema, /@@unique\(\[schoolId, googleSubject\]\)/);
  assert.match(auth, /schoolId_googleSubject/);
  assert.match(auth, /where: \{ userId: user\.id \}/);
  assert.match(auth, /identity\.sub/);
  assert.match(auth, /syncStudentClassMaterialDrivePermissions/);
  assert.match(auth, /identity-conflict/);
  assert.match(callback, /identity-already-linked/);
});

test("Drive permission records are isolated by entitlement and preserve provider permission ownership", () => {
  const schema = read("prisma/schema.prisma");
  const migration = read("prisma/migrations/20261215000000_private_google_drive_access/migration.sql");
  const access = read("src/lib/google-drive-permissions.ts");

  assert.match(schema, /entitlementKey\s+String/);
  assert.match(schema, /@@unique\(\[schoolId, fileId, googleSubject, entitlementKey\], map: "GoogleDrivePermission_entitlement_key"\)/);
  assert.match(migration, /"entitlementKey" TEXT NOT NULL/);
  assert.match(migration, /CREATE UNIQUE INDEX "GoogleDrivePermission_entitlement_key"/);
  assert.match(access, /function buildEntitlementKey/);
  assert.match(access, /class-activity:/);
  assert.match(access, /lms-activity:/);
  assert.match(access, /submission:/);
  assert.ok(access.includes("const managedBySaga = permission.managedBySaga ||"));
  assert.match(access, /create: \{[\s\S]*?managedBySaga,[\s\S]*?grantedAt/);
  assert.match(access, /update: \{[\s\S]*?managedBySaga,[\s\S]*?grantedAt/);
  assert.match(access, /previouslyManagedPermissions\.some\(record => record\.permissionId === permission\.permissionId\)/);
  assert.match(access, /teacher: \{ is: \{ schoolId: input\.schoolId, role: "TEACHER", disabledAt: null \} \}/);
  assert.match(access, /student: \{ is: \{ schoolId: input\.schoolId, role: "STUDENT", disabledAt: null \} \}/);
  assert.match(access, /pendingStudentIds\.size/);

  const sync = access.slice(
    access.indexOf("export async function syncStudentClassMaterialDrivePermissions"),
    access.indexOf("export async function grantStudentSubmissionFilesToTeacher")
  );
  assert.ok(sync.includes("let granted = 0;"));
  assert.ok(sync.includes("let pending = 0;"));
  assert.ok(sync.includes("let failed = 0;"));
  assert.ok(sync.includes("const now = new Date();"));
  assert.match(sync, /prisma\.subject\.findMany/);
  assert.doesNotMatch(sync, /prisma\.enrollment\.findMany/);
  assert.doesNotMatch(sync, /prisma\.subject\.findFirst/);
  assert.match(sync, /enrollments: \{[\s\S]*?some: \{/);
  assert.match(sync, /studentUserId: input\.studentId/);
});

test("Google Drive regression test runs in the normal test and build pipelines", () => {
  const pkg = JSON.parse(read("package.json"));
  const workflow = read(".github/workflows/google-chat-integration.yml");
  assert.match(pkg.scripts["test:google-drive"], /google-drive-review\.test\.cjs/);
  assert.match(pkg.scripts.build, /test:google-drive/);
  assert.match(workflow, /npm run test:google-drive/);
});


test("teacher Drive popup sends confirmation to the signed initiating origin", () => {
  const drive = read("src/lib/google-drive.ts");
  const connect = read("src/app/api/teacher/google-drive/connect/route.ts");
  const callback = read("src/app/api/integrations/google/callback/route.ts");
  const editor = read("src/components/lms/LessonEditorWorkspace.tsx");
  assert.match(drive, /purpose: "google-drive-oauth",[\s\S]*\.\.\.returnTarget/);
  assert.match(drive, /getGoogleDriveOAuthReturnTarget/);
  assert.match(connect, /createGoogleOAuthReturnTarget\(request\.url, url\.searchParams\.get\("returnTo"\)\)/);
  assert.match(callback, /getGoogleDriveOAuthReturnTarget\(state\)/);
  assert.match(callback, /drivePopupResult\("connected", result\.returnOrigin, result\.returnTo\)/);
  assert.match(editor, /NEXT_PUBLIC_GOOGLE_OAUTH_CALLBACK_ORIGIN/);
  assert.match(editor, /searchParams\.set\("returnTo", window\.location\.pathname \+ window\.location\.search\)/);
  assert.match(editor, /setInterval\(async \(\) =>/);
  assert.match(editor, /data\.connection\.updatedAt !== previousUpdatedAt/);
});

test("student Drive popup uses the same signed-origin callback protection", () => {
  const drive = read("src/lib/google-drive-student.ts");
  const connect = read("src/app/api/student/google-drive/connect/route.ts");
  const callback = read("src/app/api/integrations/google/callback/route.ts");
  const uploader = read("src/components/StudentR2Uploader.tsx");
  assert.match(drive, /purpose: "google-drive-student-oauth",[\s\S]*\.\.\.returnTarget/);
  assert.match(drive, /getGoogleDriveStudentOAuthReturnTarget/);
  assert.match(connect, /createGoogleOAuthReturnTarget\(request\.url, url\.searchParams\.get\("returnTo"\)\)/);
  assert.match(callback, /getGoogleDriveStudentOAuthReturnTarget\(state\)/);
  assert.match(callback, /studentDrivePopupResult\("connected", result\.returnOrigin, result\.returnTo\)/);
  assert.match(uploader, /NEXT_PUBLIC_GOOGLE_OAUTH_CALLBACK_ORIGIN/);
  assert.match(uploader, /setInterval\(async \(\) =>/);
  assert.match(uploader, /data\.connection\.updatedAt !== previousUpdatedAt/);
});

test("Drive permission lifecycle removes only the exact SAGA-managed owner-scoped reader grant", () => {
  const permissions = read("src/lib/google-drive-permissions.ts");
  const lifecycle = read("src/lib/google-drive-permission-lifecycle.ts");
  const schema = read("prisma/schema.prisma");
  const migration = read("prisma/migrations/20261215000000_private_google_drive_access/migration.sql");

  assert.ok(schema.includes("ownerGoogleSubject String"));
  assert.ok(migration.includes('"ownerGoogleSubject" TEXT NOT NULL'));
  assert.ok(permissions.includes("ownerGoogleSubject: input.ownerGoogleSubject"));
  assert.ok(lifecycle.includes("managedBySaga"));
  assert.ok(lifecycle.includes("ownerGoogleSubject"));
  assert.ok(lifecycle.includes("remainingEntitlements"));
  assert.ok(lifecycle.includes('providerPermission?.type !== "user"'));
  assert.ok(lifecycle.includes('providerPermission.role !== "reader"'));
  assert.ok(lifecycle.includes("permissionDetails(inherited,inheritedFrom,permissionType,role)"));
  assert.ok(lifecycle.includes("detail.inherited === true"));
  assert.ok(lifecycle.includes('method: "DELETE"'));
  assert.ok(lifecycle.includes('status: "REVOKED"'));
  assert.ok(lifecycle.includes("retryGoogleDrivePermissionRevocationsForOwner"));
  assert.ok(!lifecycle.includes('type: "anyone"'));
});

test("permission lifecycle is invoked on withdrawal, school removal, content changes and Drive submission replacement", () => {
  const classRoute = read("src/app/api/teacher/subjects/[subjectId]/route.ts");
  const rosterRemoval = read("src/app/api/tenant-management/schools/[schoolId]/student-removals/route.ts");
  const classActivities = read("src/app/api/teacher/activities/route.ts");
  const lmsActivities = read("src/app/api/lms/classes/[classId]/activities/route.ts");
  const submissions = read("src/app/api/submissions/route.ts");
  const oauthCallback = read("src/app/api/integrations/google/callback/route.ts");

  assert.ok(classRoute.includes("reconcileGoogleDrivePermissionEntitlements"));
  assert.ok(classRoute.includes("syncStudentClassMaterialDrivePermissions"));
  assert.ok(rosterRemoval.includes("recipientUserId:parsed.data.accountId"));
  assert.ok(classActivities.includes("entitlementKey: `class-activity:${activityId}`"));
  assert.ok(lmsActivities.includes("fileIdsToKeep: publishedDriveFileIds"));
  assert.ok(submissions.includes("previousDriveFileIds"));
  assert.ok(oauthCallback.includes("retryGoogleDrivePermissionRevocationsForOwner"));
});
