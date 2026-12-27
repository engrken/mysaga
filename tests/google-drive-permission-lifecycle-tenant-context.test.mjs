import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";

const root = path.resolve(import.meta.dirname, "..");
const read = relative => fs.readFileSync(path.join(root, relative), "utf8");

test("Drive permission lifecycle has no root Prisma path and requires an explicit actor", () => {
  const lifecycle = read("src/lib/google-drive-permission-lifecycle.ts");
  assert.doesNotMatch(lifecycle, /\bprisma\./);
  assert.doesNotMatch(lifecycle, /from ["']@\/lib\/prisma["']/);
  assert.match(lifecycle, /actor: GoogleDrivePermissionLifecycleActor/);
  assert.match(lifecycle, /assertLifecycleScope\(input\.actor, input\)/);
  assert.match(lifecycle, /withLifecycleTransaction/);
  assert.match(lifecycle, /withSchoolPrincipalContextTransaction/);
  assert.match(lifecycle, /withTenantManagerSchoolContextTransaction/);
});

test("owner revocation is restricted to the exact teacher or student and their purpose", () => {
  const lifecycle = read("src/lib/google-drive-permission-lifecycle.ts");
  assert.match(lifecycle, /actor\.role === "TEACHER" \? "CLASS_MATERIAL" : "STUDENT_SUBMISSION"/);
  assert.match(lifecycle, /actor\.id !== input\.ownerUserId/);
  assert.match(lifecycle, /actor\.role !== expectedRole/);
  assert.match(lifecycle, /ownerUserId: input\.actor\.id/);
  assert.match(lifecycle, /ownerUserId: input\.ownerUserId/);
  assert.match(lifecycle, /status: "FAILED"/);
  assert.match(lifecycle, /managedBySaga: true/);
});

test("school administrators and tenant managers can only clean one recipient's same-school class-material records", () => {
  const lifecycle = read("src/lib/google-drive-permission-lifecycle.ts");
  assert.match(lifecycle, /Administrative Drive cleanup must target one same-school student recipient/);
  assert.match(lifecycle, /input\.recipientUserId/);
  assert.match(lifecycle, /purpose !== "CLASS_MATERIAL"/);
  assert.match(lifecycle, /isSchoolAdmin: true/);
  assert.match(lifecycle, /kind: "TENANT_MANAGER"/);
  assert.match(lifecycle, /recipient: \{ is: \{ id: recipientUserId, schoolId, role: "STUDENT" \} \}/);
  assert.match(lifecycle, /recipient: \{ is: \{ schoolId, role: "STUDENT" \} \}/);
  assert.match(lifecycle, /subject: \{ is: \{ schoolId, teacherId: actor\.id \} \}/);
  assert.match(lifecycle, /owner: \{ is: \{ id: actor\.id, schoolId, role: "STUDENT" \} \}/);

  const managerRoute = read("src/app/api/tenant-management/schools/[schoolId]/student-removals/route.ts");
  assert.match(managerRoute, /configuredTenantManagerEmail/);
  assert.match(managerRoute, /kind:"TENANT_MANAGER"/);
  assert.match(managerRoute, /kind:"SCHOOL_ADMIN"/);
  assert.match(managerRoute, /recipientUserId:parsed\.data\.accountId/);
});

test("tenant-manager context locks the configured owner and requested active school", () => {
  const context = read("src/lib/tenant-context.ts");
  const start = context.indexOf("export function withTenantManagerSchoolContextTransaction");
  const end = context.indexOf("export function withSchoolContextTransaction", start);
  const helper = context.slice(start, end);
  assert.match(helper, /tenantManagerIdentity/);
  assert.match(helper, /tenantManagerEmail/);
  assert.match(helper, /"tenantManagerEmail" = \${tenantManagerEmail}/);
  assert.match(helper, /"id", "role", "emailVerifiedAt", "disabledAt"/);
  assert.match(helper, /FOR SHARE/);
  assert.match(helper, /"id" = \${principal\.id}/);
  assert.match(helper, /"email"[\s\S]*"tenantManagerEmail" IS NULL/);
  assert.match(helper, /TENANT_CONTEXT_SETTING_NAMES\.school/);
  assert.match(helper, /"id" = \${schoolId}/);
  assert.match(helper, /subscriptionStatus !== "ACTIVE"/);
  assert.match(helper, /school\.slug === "demo"/);
  assert.match(helper, /TenantManagerContextError/);
});

test("revocation preserves shared entitlements and never modifies owner-managed or inherited provider permissions", () => {
  const lifecycle = read("src/lib/google-drive-permission-lifecycle.ts");
  assert.match(lifecycle, /remainingEntitlements > 0/);
  assert.match(lifecycle, /if \(!current\.managedBySaga\)/);
  assert.match(lifecycle, /provider permission was left unchanged because SAGA did not create it/);
  assert.match(lifecycle, /providerPermission\.type !== "user"/);
  assert.match(lifecycle, /providerPermission\.role !== "reader"/);
  assert.match(lifecycle, /detail\.inherited === true \|\| Boolean\(detail\.inheritedFrom\)/);
  assert.match(lifecycle, /normalizedEmail\(providerPermission\.emailAddress \|\| ""\)/);
  assert.match(lifecycle, /status: ACTIVE_OR_FAILED/);
  assert.match(lifecycle, /provider permission was preserved because another entitlement was still active/);
});

test("Drive provider inspection and deletion occur outside the principal transactions and are rechecked before delete", () => {
  const lifecycle = read("src/lib/google-drive-permission-lifecycle.ts");
  const preflight = lifecycle.indexOf("const preflight = await withLifecycleTransaction");
  const token = lifecycle.indexOf("await googleDriveAccessToken(preflight.ownerConnection.value)", preflight);
  const providerRead = lifecycle.indexOf("providerPermission = await googleDriveRequest", token);
  const finalCheck = lifecycle.indexOf("const stillLast = await withLifecycleTransaction", providerRead);
  const providerDelete = lifecycle.indexOf('{ method: "DELETE" }', finalCheck);
  const markRevoked = lifecycle.indexOf("await markRevoked(input.actor", providerDelete);
  assert.ok(preflight >= 0 && token > preflight);
  assert.ok(providerRead > token && finalCheck > providerRead);
  assert.ok(providerDelete > finalCheck && markRevoked > providerDelete);
  assert.match(lifecycle, /await googleDriveStudentAccessToken\(preflight\.ownerConnection\.value\)/);
});

test("reconnected-owner retry carries the exact actor and cannot retry another owner's records", () => {
  const lifecycle = read("src/lib/google-drive-permission-lifecycle.ts");
  const start = lifecycle.indexOf("export async function retryGoogleDrivePermissionRevocationsForOwner");
  const fn = lifecycle.slice(start);
  assert.match(fn, /actor: Extract<GoogleDrivePermissionLifecycleActor, \{ kind: "OWNER" \}>/);
  assert.match(fn, /actor\.id !== input\.ownerUserId/);
  assert.match(fn, /actor\.role !== expectedRole/);
  assert.match(fn, /actor: input\.actor/);
  assert.match(fn, /permissionRecordId: row\.id/);
});

test("all Drive permission cleanup entry points pass their correct actor authority", () => {
  assert.match(read("src/app/api/submissions/route.ts"), /actor: \{ kind: "OWNER", id: student\.id, schoolId: student\.schoolId, role: "STUDENT" \}/);
  assert.match(read("src/app/api/teacher/activities/route.ts"), /actor: \{ kind: "OWNER", id: teacher\.id, schoolId: teacher\.schoolId, role: "TEACHER" \}/);
  assert.match(read("src/app/api/teacher/subjects/[subjectId]/route.ts"), /actor: \{ kind: "OWNER", id: teacher\.id, schoolId: teacher\.schoolId, role: "TEACHER" \}/);
  assert.match(read("src/app/api/lms/classes/[classId]/activities/route.ts"), /actor: \{ kind: "OWNER", id: teacher\.id, schoolId: teacher\.schoolId, role: "TEACHER" \}/);
  assert.match(read("src/app/api/integrations/google/callback/route.ts"), /actor: \{ kind: "OWNER", id: result\.student\.id, schoolId: result\.student\.schoolId, role: "STUDENT" \}/);
  assert.match(read("src/app/api/integrations/google/callback/route.ts"), /actor: \{ kind: "OWNER", id: result\.user\.id, schoolId: result\.user\.schoolId, role: "TEACHER" \}/);
});
