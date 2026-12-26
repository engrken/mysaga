import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
const read = path => readFileSync(new URL(path, import.meta.url), "utf8");

test("public class invitation preview uses the exact read-only invitation hash helper", () => {
  const route = read("../src/app/api/auth/class-invitation/route.ts");
  const helper = read("../src/lib/tenant-context.ts");
  assert.ok(route.includes("findPublicClassInvitation(digest)"));
  assert.ok(!route.includes("prisma."));
  assert.ok(helper.includes("export async function findPublicClassInvitation("));
  assert.ok(helper.includes("SET TRANSACTION READ ONLY"));
  assert.ok(helper.includes("TENANT_CONTEXT_SETTING_NAMES.publicClassInvitationHash"));
});

test("Google-first invitation preflight binds invite digest, resolved school and Student ID in a read-only transaction", () => {
  const route = read("../src/app/api/auth/google/class-invitation/route.ts");
  const helper = read("../src/lib/tenant-context.ts");
  assert.ok(route.includes("findPublicGoogleClassInvitationPreflight(inviteHash, studentNumber)"));
  assert.ok(!route.includes("prisma."));
  const start = helper.indexOf("export async function findPublicGoogleClassInvitationPreflight(");
  const end = helper.indexOf("/** Same transaction, successively bound to the invitation", start);
  const scope = helper.slice(start, end);
  assert.ok(scope.includes("SET TRANSACTION READ ONLY"));
  assert.ok(scope.includes("TENANT_CONTEXT_SETTING_NAMES.publicClassInvitationHash"));
  assert.ok(scope.includes("TENANT_CONTEXT_SETTING_NAMES.publicClassInvitationSchoolId"));
  assert.ok(scope.includes("TENANT_CONTEXT_SETTING_NAMES.publicClassInvitationStudentNumber"));
  assert.ok(scope.includes("studentTx.studentSchoolRemoval.findFirst"));
  assert.ok(scope.includes("studentTx.studentDirectory.findUnique"));
  assert.ok(scope.includes("studentTx.user.findFirst"));
});

test("student class listing and invitation join use one verified principal transaction", () => {
  const route = read("../src/app/api/student/classes/route.ts");
  assert.ok(route.includes("withSchoolPrincipalContextTransaction"));
  assert.ok(route.includes("enrollVerifiedStudentInTransaction"));
  assert.ok(!route.includes("prisma."));
  const enrollAt = route.indexOf("enrollVerifiedStudentInTransaction(");
  const syncAt = route.indexOf("syncGoogleChatEnrollment(");
  assert.ok(enrollAt >= 0 && syncAt > enrollAt);
});

test("teacher roster candidate lookup and enrollment use the exact teacher principal and transaction client", () => {
  const route = read("../src/app/api/teacher/subjects/[subjectId]/roster-candidates/route.ts");
  assert.ok(route.includes("withSchoolPrincipalContextTransaction"));
  assert.ok(route.includes("enrollVerifiedStudentInTransaction"));
  assert.ok(!route.includes("prisma."));
  assert.ok(route.includes("teacherId: teacher.id"));
  assert.ok(route.includes("schoolId: teacher.schoolId"));
});
