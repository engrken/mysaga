import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";

const root = path.resolve(import.meta.dirname, "..");
const read = relative => fs.readFileSync(path.join(root, relative), "utf8");

test("Drive entitlement records use the exact owner principal and no root Prisma client", () => {
  const source = read("src/lib/google-drive-permissions.ts");
  assert.doesNotMatch(source, /\bprisma\./);
  assert.match(source, /permissionOwnerPrincipal\(input\)/);
  assert.match(source, /id: input\.ownerUserId/);
  assert.match(source, /role: input\.purpose === "CLASS_MATERIAL" \? "TEACHER" as const : "STUDENT" as const/);
  assert.match(source, /withSchoolPrincipalContextTransaction\(permissionOwnerPrincipal\(input\)/);
  assert.match(source, /verifyPermissionOwnerScope\(tx, input\)/);
  assert.match(source, /tx\.googleDriveFilePermission\.findMany/);
  assert.match(source, /tx\.googleDriveFilePermission\.upsert/);
});

test("class-material grants revalidate the owning teacher, Drive connection and same-school roster in one transaction", () => {
  const source = read("src/lib/google-drive-permissions.ts");
  const start = source.indexOf("export async function grantClassMaterialDriveAccess");
  const end = source.indexOf("export async function syncStudentClassMaterialDrivePermissions", start);
  const fn = source.slice(start, end);
  assert.match(fn, /withSchoolPrincipalContextTransaction\(\{\s*id: input\.teacherId,\s*schoolId: input\.schoolId,\s*role: "TEACHER"/);
  assert.match(fn, /tx\.subject\.findFirst/);
  assert.match(fn, /teacherId: input\.teacherId/);
  assert.match(fn, /tx\.googleDriveConnection\.findUnique/);
  assert.match(fn, /connection\.googleSubject !== input\.ownerGoogleSubject/);
  assert.match(fn, /tx\.enrollment\.findMany/);
  assert.match(fn, /studentUserId: \{ not: null \}/);
  assert.match(fn, /emailVerifiedAt: \{ not: null \}/);
  assert.match(fn, /identity\.schoolId !== input\.schoolId/);
  assert.match(fn, /identity\.emailVerifiedAt/);
  assert.match(fn, /recordDrivePermission\(/);
  assert.doesNotMatch(fn, /\bprisma\./);
});

test("student-triggered class-material sync validates the signed Google identity and active enrollment in one student transaction", () => {
  const source = read("src/lib/google-drive-permissions.ts");
  const start = source.indexOf("export async function syncStudentClassMaterialDrivePermissions");
  const end = source.indexOf("export async function grantStudentSubmissionFilesToTeacher", start);
  const fn = source.slice(start, end);
  assert.match(fn, /withSchoolPrincipalContextTransaction\(\{\s*id: input\.studentId,\s*schoolId: input\.schoolId,\s*role: "STUDENT"/);
  assert.match(fn, /tx\.googleIdentity\.findUnique/);
  assert.match(fn, /identity\.googleSubject !== input\.googleSubject/);
  assert.match(fn, /identity\.googleEmail\)\s*!== normalizedEmail\(input\.googleEmail/);
  assert.match(fn, /tx\.subject\.findMany/);
  assert.match(fn, /studentUserId: input\.studentId/);
  assert.match(fn, /schoolId: input\.schoolId/);
  assert.match(fn, /schoolId: true,\s*teacherId: true,\s*googleSubject: true/);
  assert.match(fn, /googleDriveAccessToken\(connection\)/);
  assert.doesNotMatch(fn, /\bprisma\./);
});

test("submission-file grants validate the student-owned Drive connection, exact submission, enrollment and class before granting", () => {
  const source = read("src/lib/google-drive-permissions.ts");
  const start = source.indexOf("export async function grantStudentSubmissionFilesToTeacher");
  const fn = source.slice(start);
  assert.match(fn, /withSchoolPrincipalContextTransaction\(\{\s*id: input\.studentId,\s*schoolId: input\.schoolId,\s*role: "STUDENT"/);
  assert.match(fn, /tx\.googleDriveStudentConnection\.findUnique/);
  assert.match(fn, /studentConnection\.googleSubject !== input\.ownerGoogleSubject/);
  assert.match(fn, /tx\.activitySubmission\.findFirst/);
  assert.match(fn, /id: input\.submissionId/);
  assert.match(fn, /activityId: input\.activityId/);
  assert.match(fn, /studentUserId: input\.studentId/);
  assert.match(fn, /tx\.subject\.findFirst/);
  assert.match(fn, /prepared\.teacherId/);
  assert.doesNotMatch(fn, /\bprisma\./);
});

test("Google Drive permission provider calls occur between owner preflight and owner-scoped record persistence", () => {
  const source = read("src/lib/google-drive-permissions.ts");
  const start = source.indexOf("async function recordDrivePermission");
  const end = source.indexOf("export async function grantGoogleDriveFileReaderAccess", start);
  const fn = source.slice(start, end);
  const preflight = fn.indexOf("withPermissionOwnerTransaction(input");
  const provider = fn.indexOf("ensureDirectReaderPermission(");
  const persist = fn.indexOf("return await withPermissionOwnerTransaction(input", provider);
  assert.ok(preflight >= 0 && provider > preflight && persist > provider);
  assert.match(fn, /await verifyPermissionOwnerScope\(tx, input\)/);
  assert.match(fn, /tx\.googleDriveFilePermission\.upsert/);
});

test("existing owner-managed Drive permissions are never rewritten or downgraded", () => {
  const source = read("src/lib/google-drive-permissions.ts");
  const ensure = source.slice(
    source.indexOf("async function ensureDirectReaderPermission"),
    source.indexOf("function permissionOwnerPrincipal")
  );
  assert.match(ensure, /Never rewrite or downgrade a permission created outside SAGA/);
  assert.match(ensure, /return \{ permissionId: existing\.id, managedBySaga: false \}/);
  assert.match(source, /const managedBySaga = permission\.managedBySaga \|\|/);
  assert.match(source, /(?:claim\.)?previouslyManagedPermissions\.some\(record => record\.permissionId === permission!?\.permissionId\)/);
});


test("permission-record revalidation covers the recipient as well as the file owner", () => {
  const source = read("src/lib/google-drive-permissions.ts");
  const start = source.indexOf("async function verifyPermissionOwnerScope");
  const end = source.indexOf("async function withPermissionOwnerTransaction", start);
  const scope = source.slice(start, end);
  assert.match(scope, /tx\.subject\.findFirst/);
  assert.match(scope, /teacherId: input\.ownerUserId/);
  assert.match(scope, /tx\.googleDriveConnection\.findUnique/);
  assert.match(scope, /tx\.enrollment\.findFirst/);
  assert.match(scope, /tx\.classActivityAttachment\.findFirst/);
  assert.match(scope, /tx\.lmsLessonAttachment\.findFirst/);
  assert.match(scope, /module:\s*\{\s*classId: input\.subjectId,[\s\S]*?isPublished: true/);
  assert.match(scope, /studentUserId: input\.recipientUserId/);
  assert.match(scope, /googleSubject: input\.recipientGoogleSubject/);
  assert.match(scope, /emailVerifiedAt: \{ not: null \}/);
  assert.match(scope, /tx\.googleDriveStudentConnection\.findUnique/);
  assert.match(scope, /tx\.activitySubmission\.findFirst/);
  assert.match(scope, /tx\.activitySubmissionFile\.findFirst/);
  assert.match(scope, /tx\.user\.findFirst/);
  assert.match(scope, /role: "TEACHER"/);
  assert.match(scope, /teacherConnectionMatches/);
  assert.match(scope, /teacherIdentityMatches/);
});
