import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";

const root = path.resolve(import.meta.dirname, "..");
const read = relative => fs.readFileSync(path.join(root, relative), "utf8");

test("teacher Google Drive OAuth and refresh use the signed teacher principal", () => {
  const service = read("src/lib/google-drive.ts");
  assert.doesNotMatch(service, /\bprisma\./);
  assert.match(service, /verifyGoogleDriveOAuthState\(state\)/);
  assert.match(service, /payload\.uid as string/);
  assert.match(service, /payload\.sid as string/);
  assert.match(service, /role: "TEACHER"/);
  assert.match(service, /tx\.user\.findFirst/);
  assert.match(service, /tx\.googleDriveConnection\.findUnique/);
  assert.match(service, /tx\.googleDriveConnection\.upsert/);
  assert.match(service, /tx\.googleDriveConnection\.updateMany/);
  assert.match(service, /id: connection\.id,\s*schoolId: connection\.schoolId,\s*teacherId: connection\.teacherId/);
  assert.match(service, /updated\.count !== 1/);
  assert.match(service, /schoolId: string;\s*teacherId: string;/);

  const exchange = service.indexOf('fetch("https://oauth2.googleapis.com/token"');
  const identity = service.indexOf('fetch("https://openidconnect.googleapis.com/v1/userinfo"');
  const persist = service.indexOf("tx.googleDriveConnection.upsert");
  assert.ok(exchange >= 0 && identity > exchange && persist > identity);
});

test("student Google Drive OAuth and refresh use the verified student principal", () => {
  const service = read("src/lib/google-drive-student.ts");
  assert.doesNotMatch(service, /\bprisma\./);
  assert.match(service, /verifyGoogleDriveStudentOAuthState\(state\)/);
  assert.match(service, /role: "STUDENT"/);
  assert.match(service, /tx\.user\.findFirst/);
  assert.match(service, /tx\.googleDriveStudentConnection\.findUnique/);
  assert.match(service, /tx\.googleDriveStudentConnection\.upsert/);
  assert.match(service, /tx\.googleDriveStudentConnection\.updateMany/);
  assert.match(service, /id: connection\.id,\s*schoolId: connection\.schoolId,\s*studentId: connection\.studentId/);
  assert.match(service, /updated\.count !== 1/);
  assert.match(service, /schoolId: string;\s*studentId: string;/);

  const exchange = service.indexOf('fetch("https://oauth2.googleapis.com/token"');
  const identity = service.indexOf('fetch("https://openidconnect.googleapis.com/v1/userinfo"');
  const persist = service.indexOf("tx.googleDriveStudentConnection.upsert");
  assert.ok(exchange >= 0 && identity > exchange && persist > identity);
});

test("student Drive connection and Google identity status endpoints are principal-scoped and fail closed", () => {
  const studentConnection = read("src/app/api/student/google-drive/connection/route.ts");
  const teacherConnection = read("src/app/api/teacher/google-drive/connection/route.ts");
  const identity = read("src/app/api/student/google-identity/route.ts");
  for (const route of [studentConnection, teacherConnection, identity]) {
    assert.doesNotMatch(route, /\bprisma\./);
    assert.match(route, /withSchoolPrincipalContextTransaction/);
    assert.match(route, /SchoolPrincipalContextError/);
  }
  assert.match(studentConnection, /role: "STUDENT"/);
  assert.match(studentConnection, /tx\.googleDriveStudentConnection\.findUnique/);
  assert.match(studentConnection, /tx\.googleDriveStudentConnection\.deleteMany/);
  assert.match(studentConnection, /schoolId_studentId: \{ schoolId: student\.schoolId, studentId: student\.id \}/);
  assert.match(teacherConnection, /role: "TEACHER"/);
  assert.match(teacherConnection, /tx\.googleDriveConnection\.findUnique/);
  assert.match(teacherConnection, /tx\.googleDriveConnection\.deleteMany/);
  assert.match(teacherConnection, /schoolId_teacherId: \{ schoolId: teacher\.schoolId, teacherId: teacher\.id \}/);
  assert.match(identity, /role: "STUDENT"/);
  assert.match(identity, /tx\.googleIdentity\.findUnique/);
  assert.match(identity, /maskEmail/);
});

test("Drive token consumers select exact school and owner keys for refresh authorization", () => {
  const permissions = read("src/lib/google-drive-permissions.ts");
  const lifecycle = read("src/lib/google-drive-permission-lifecycle.ts");
  const legacyPilot = read("src/app/api/tenant-management/google-drive-audit/legacy-pilot/route.ts");
  assert.match(permissions, /id: true,\s*schoolId: true,\s*teacherId: true,\s*googleSubject: true/);
  assert.match(lifecycle, /id: true,\s*schoolId: true,\s*teacherId: true,\s*googleSubject: true/);
  assert.match(lifecycle, /schoolId: true,\s*studentId: true,\s*googleSubject: true/);
  assert.match(legacyPilot, /id: true,\s*schoolId: true,\s*teacherId: true,\s*googleSubject: true/);
});

test("OAuth-only scoping does not change Drive permission grants or owner-managed permissions", () => {
  const permissions = read("src/lib/google-drive-permissions.ts");
  const lifecycle = read("src/lib/google-drive-permission-lifecycle.ts");
  assert.match(permissions, /Never rewrite or downgrade a permission created outside SAGA/);
  assert.match(permissions, /managedBySaga: false/);
  assert.match(lifecycle, /if \(!current\.managedBySaga\)/);
  assert.match(lifecycle, /provider permission was left unchanged because SAGA did not create it/);
  assert.match(lifecycle, /managedBySaga: true/);
  assert.match(lifecycle, /providerPermission\.permissionDetails\?\.some/);
});
