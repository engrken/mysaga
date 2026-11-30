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

test("Drive upload uses a resumable browser upload and verifies signed class metadata", () => {
  const session = read("src/app/api/lms/classes/[classId]/drive-upload-session/route.ts");
  const finalize = read("src/app/api/lms/classes/[classId]/drive-attachment/route.ts");
  const editor = read("src/components/lms/LessonEditorWorkspace.tsx");
  const lessonApi = read("src/app/api/lms/classes/[classId]/activities/route.ts");
  assert.match(session, /uploadType=resumable/);
  assert.match(session, /X-Upload-Content-Length/);
  assert.match(session, /sagaSchoolId/);
  assert.match(session, /sagaClassId/);
  assert.match(session, /sagaTeacherId/);
  assert.match(finalize, /getGoogleDriveFile/);
  assert.doesNotMatch(finalize, /ensureGoogleDriveReaders/);
  assert.match(lessonApi, /if \(shouldShareDriveFiles\)/);
  assert.match(lessonApi, /input\.publish, input\.lesson!\.attachments/);
  assert.match(finalize, /properties\.sagaClassId !== classId/);
  assert.match(editor, /drive-upload-session/);
  assert.match(editor, /drive-attachment/);
  assert.match(editor, /method:\s*"PUT"/);
});

test("Drive uploads share only verified, enrolled student accounts and remain separately connected", () => {
  const library = read("src/lib/google-drive.ts");
  const attach = read("src/app/api/lms/classes/[classId]/activities/route.ts");
  const connect = read("src/app/api/teacher/google-drive/connect/route.ts");
  const connection = read("src/app/api/teacher/google-drive/connection/route.ts");
  assert.match(library, /permissions\?sendNotificationEmail=false/);
  assert.match(attach, /emailVerifiedAt:\s*\{\s*not:\s*null\s*\}/);
  assert.match(attach, /ensureGoogleDriveReaders/);
  assert.match(connect, /createGoogleDriveOAuthUrl/);
  assert.match(connection, /googleDriveConnection/);
  assert.match(read("src/app/api/integrations/google/callback/route.ts"), /completeGoogleDriveOAuth/);
});

test("Learning attachment persistence keeps Drive file identifiers distinct from manual links and R2 keys", () => {
  const schema = read("prisma/schema.prisma");
  const migration = read("prisma/migrations/20261130000100_google_drive_integration/migration.sql");
  const workspace = read("src/lib/lms-workspace.ts");
  const lessonApi = read("src/app/api/lms/classes/[classId]/activities/route.ts");
  assert.match(schema, /model GoogleDriveConnection/);
  assert.match(schema, /driveFileId\s+String\?/);
  assert.match(migration, /CREATE TABLE "GoogleDriveConnection"/);
  assert.match(migration, /ADD COLUMN "driveFileId"/);
  assert.match(workspace, /driveFileId\?: string \| null/);
  assert.match(lessonApi, /driveFileId: file\.driveFileId/);
});

test("privacy and reviewer documentation distinguish Drive upload from Chat and Google Sign-In", () => {
  const privacy = read("src/app/privacy/page.tsx");
  const guide = read("docs/google-chat-oauth-reviewer-guide.md");
  assert.ok(privacy.includes("drive.file"));
  assert.match(privacy, /does not[\s\S]*change how users sign in to SAGA/);
  assert.match(privacy, /does not delete the original Drive file[\s\S]*automatically revoke permissions/i);
  assert.ok(guide.includes(DRIVE_SCOPE));
  assert.match(guide, /Google Sign-In is not part of this flow/);
});

test("Google Drive regression test runs in the normal test and build pipelines", () => {
  const pkg = JSON.parse(read("package.json"));
  const workflow = read(".github/workflows/google-chat-integration.yml");
  assert.match(pkg.scripts["test:google-drive"], /google-drive-review\.test\.cjs/);
  assert.match(pkg.scripts.build, /test:google-drive/);
  assert.match(workflow, /npm run test:google-drive/);
});
