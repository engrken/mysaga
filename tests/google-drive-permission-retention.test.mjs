import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = relative => readFileSync(new URL(relative, import.meta.url), "utf8");

test("routine Drive entitlement retirement changes only the SAGA ledger", () => {
  const helper = read("../src/lib/google-drive-permission-lifecycle.ts");
  assert.match(helper, /status: "PRESERVED"/);
  assert.match(helper, /revokedAt: null/);
  assert.match(helper, /summary\.revoked =? 0|revoked: 0/);
  assert.match(helper, /summary\.preserved \+= changed\.count/);
  assert.match(helper, /explicit file-owner action/);
  assert.doesNotMatch(helper, /googleDriveRequest|googleDriveAccessToken|googleDriveStudentAccessToken/);
  assert.doesNotMatch(helper, /method:\s*["']DELETE["']/);
});

test("Google OAuth reconnect never retries provider permission revocation", () => {
  const callback = read("../src/app/api/integrations/google/callback/route.ts");
  assert.doesNotMatch(callback, /retryGoogleDrivePermissionRevocationsForOwner/);
  assert.match(callback, /Reconnecting authenticates the original owner; it does not authorize ACL changes/);
});

test("PRESERVED is an explicit database state distinct from provider revocation", () => {
  const schema = read("../prisma/schema.prisma");
  const migration = read("../prisma/migrations/20261226000200_drive_permission_retention/migration.sql");
  assert.match(schema, /enum GoogleDrivePermissionStatus[\s\S]*?PRESERVED[\s\S]*?REVOKED/);
  assert.match(migration, /ALTER TYPE "GoogleDrivePermissionStatus" ADD VALUE IF NOT EXISTS 'PRESERVED'/);
});

test("routine lifecycle callers use provider-permission preservation, not revocation", () => {
  const paths = [
    "../src/app/api/submissions/route.ts",
    "../src/app/api/teacher/activities/route.ts",
    "../src/app/api/teacher/subjects/[subjectId]/route.ts",
    "../src/app/api/lms/classes/[classId]/activities/route.ts",
    "../src/app/api/tenant-management/schools/[schoolId]/student-removals/route.ts"
  ];
  for (const path of paths) {
    const route = read(path);
    assert.match(route, /preserveGoogleDrivePermissionEntitlements/);
    assert.doesNotMatch(route, /reconcileGoogleDrivePermissionEntitlements/);
    assert.doesNotMatch(route, /permissions\/.*method:\s*["']DELETE["']/);
  }
});

test("all routine Drive lifecycle callers preserve provider ACLs rather than revoking them", () => {
  const routes = [
    "../src/app/api/submissions/route.ts",
    "../src/app/api/teacher/activities/route.ts",
    "../src/app/api/teacher/subjects/[subjectId]/route.ts",
    "../src/app/api/lms/classes/[classId]/activities/route.ts",
    "../src/app/api/tenant-management/schools/[schoolId]/student-removals/route.ts"
  ];
  for (const path of routes) {
    const route = read(path);
    assert.match(route, /preserveGoogleDrivePermissionEntitlements/);
    assert.doesNotMatch(route, /reconcileGoogleDrivePermissionEntitlements/);
    assert.doesNotMatch(route, /permissions\/.*method:\s*["']DELETE["']/);
  }
  const submission = read("../src/app/api/submissions/route.ts");
  assert.match(submission, /drivePermissionsPreserved/);
  const roster = read("../src/app/api/teacher/subjects/[subjectId]/route.ts");
  assert.match(roster, /drivePermissionsPreserved/);
  const studentRemoval = read("../src/app/api/tenant-management/schools/[schoolId]/student-removals/route.ts");
  assert.match(studentRemoval, /drivePermissionsPreserved/);
});
