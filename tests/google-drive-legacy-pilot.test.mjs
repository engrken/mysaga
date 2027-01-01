import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");

test("legacy Drive pilot is FCU-admin-only, password-confirmed, and limited to exactly two distinct roster selectors", () => {
  const route = read("../src/app/api/tenant-management/google-drive-audit/legacy-pilot/route.ts");
  assert.match(route, /user\.isTenantManager/);
  assert.match(route, /requireSchoolAdmin\(SCHOOL_ID\)/);
  assert.match(read("../src/lib/auth.ts"), /user\.isSchoolAdmin && user\.schoolId === schoolId/);
  assert.match(route, /currentPassword: z\.string/);
  assert.match(route, /confirmed: z\.literal\(true\)/);
  assert.match(route, /\.length\(2\)/);
  assert.match(route, /new Set\(items\)\.size === 2/);
  assert.match(route, /isVerifiedFcuIdentity/);
  assert.match(route, /emailVerifiedAt/);
});

test("candidate lookup is tenant scoped, read-only, Drive-API-free, and capped at the audited file scope", () => {
  const route = read("../src/app/api/tenant-management/google-drive-audit/legacy-pilot/route.ts");
  assert.match(route, /withLegacyPilotReadTransaction/);
  const readSnapshot = route.slice(route.indexOf("async function readLegacyPilotSnapshot"), route.indexOf("async function withLegacyPilotReadTransaction"));
  assert.doesNotMatch(readSnapshot, /\.(create|createMany|update|updateMany|upsert|delete|deleteMany)\(/);
  assert.match(route, /MAX_PILOT_FILES = 6/);
  assert.match(route, /storageProvider: "GOOGLE_DRIVE"/);
  assert.match(route, /activityIsAvailable/);
  assert.match(route, /driveApiRequests: 0/);
  assert.match(route, /selectionToken/);
  assert.match(route, /createCipheriv\("aes-256-gcm"/);
  assert.match(route, /createDecipheriv\("aes-256-gcm"/);
  assert.match(route, /administratorId !== expectedAdministratorId/);
  assert.match(route, /SAGA_MANAGED_ACCESS/);
  assert.match(route, /EXTERNAL_DIRECT_ACCESS/);
  assert.doesNotMatch(route, /grantedBySaga|accessAlreadyPresent/);
  assert.match(route, /cipher\.getAuthTag\(\)/);
  const getHandler = route.slice(route.indexOf("export async function GET"), route.indexOf("export async function POST"));
  assert.doesNotMatch(getHandler, /googleDriveRequest|googleDriveAccessToken/);
});

test("grant-only pilot verifies the original owner and PDF metadata before reusing the SAGA grant ledger", () => {
  const route = read("../src/app/api/tenant-management/google-drive-audit/legacy-pilot/route.ts");
  assert.match(route, /googleDriveAccessTokenInMemory\(firstSnapshot\.connection\)/);
  assert.match(route, /owners\(emailAddress\)/);
  assert.match(route, /ownerEmails\.includes\(normalizeEmail\(firstSnapshot\.connection\.googleEmail\)\)/);
  assert.match(route, /ensureGoogleDriveDirectReaderPermission/);
  assert.match(route, /purpose: "CLASS_MATERIAL"/);
  assert.match(route, /auditEvent\.create/);
  assert.match(route, /publicPermissionRemovalAllowed: false/);
  assert.match(route, /permissionRevocations: 0/);
});

test("legacy pilot route contains no Drive permission delete, update, or folder-list operation", () => {
  const route = read("../src/app/api/tenant-management/google-drive-audit/legacy-pilot/route.ts");
  assert.doesNotMatch(route, /method:\s*["'](?:DELETE|PATCH|PUT)["']/);
  assert.doesNotMatch(route, /permissions\/\?pageToken|files\?q=/);
  assert.doesNotMatch(route, /folders|children/);
});

test("Google Drive audit UI exposes a grant-only pilot with two-student selection and no bulk-revoke control", () => {
  const component = read("../src/components/GoogleDriveAuditRunner.tsx");
  assert.match(component, /Load legacy pilot candidates/);
  assert.match(component, /Select exactly two eligible students/);
  assert.match(component, /Grant restricted reader access to the two selected students/);
  assert.match(component, /pilotPassword/);
  assert.match(component, /pilotConfirmed/);
  assert.match(component, /publicPermissionRemovalAllowed/);
  assert.doesNotMatch(component, /revoke all public permissions/i);
});
