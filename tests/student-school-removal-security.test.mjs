import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const route = readFileSync(
  new URL("../src/app/api/tenant-management/schools/[schoolId]/student-removals/route.ts", import.meta.url),
  "utf8",
);

test("student archive and restore mutations enforce same-origin and a streamed request-size limit", () => {
  assert.match(route, /const MAX_REQUEST_BYTES = 8 \* 1024/);
  assert.match(route, /readJsonBodyLimited\(request, MAX_REQUEST_BYTES\)/);
  assert.doesNotMatch(route, /request\.json\(/);

  const postStart = route.indexOf("export async function POST(");
  const patchStart = route.indexOf("export async function PATCH(");
  assert.ok(postStart >= 0 && patchStart > postStart);
  const post = route.slice(postStart, patchStart);
  const patch = route.slice(patchStart);

  for (const action of [post, patch]) {
    assert.ok(action.includes("isCrossOriginMutation(request)"));
    assert.ok(action.indexOf("isCrossOriginMutation(request)") < action.indexOf("readBody(request)"));
    assert.ok(action.includes("readBody(request)"));
    assert.ok(action.includes("withSchoolAdminAuthorityTransaction(principal, schoolId"));
    assert.ok(!action.includes("prisma."));
  }
});

test("administrator password proof and archive/restore writes share the generation-bound principal transaction", () => {
  const postStart = route.indexOf("export async function POST(");
  const patchStart = route.indexOf("export async function PATCH(");
  const post = route.slice(postStart, patchStart);
  const patch = route.slice(patchStart);

  for (const action of [post, patch]) {
    const transactionStart = action.indexOf("withSchoolAdminAuthorityTransaction(principal, schoolId");
    const transactionEnd = action.indexOf("if (!result.passwordValid)", transactionStart);
    assert.ok(transactionStart >= 0 && transactionEnd > transactionStart);
    const transaction = action.slice(transactionStart, transactionEnd);
    assert.match(transaction, /tx\.user\.findFirst\(/);
    assert.match(transaction, /sessionVersion: manager\.sessionVersion/);
    assert.match(transaction, /bcrypt\.compare\(parsed\.data\.currentPassword, credentials\.passwordHash\)/);
    assert.match(transaction, /tx\.auditEvent\.create\(/);
    assert.doesNotMatch(transaction, /\bprisma\./);
  }

  assert.match(route, /withSchoolAdminAuthorityTransaction/);
  assert.match(route, /configuredTenantManagerEmail\(\)/);
  assert.match(route, /SchoolPrincipalContextError/);
});

test("provider permission reconciliation remains outside the committed database archive transaction", () => {
  const postStart = route.indexOf("export async function POST(");
  const patchStart = route.indexOf("export async function PATCH(");
  const post = route.slice(postStart, patchStart);
  const commitResult = post.indexOf("if (!result.passwordValid)");
  const providerCall = post.indexOf("reconcileGoogleDrivePermissionEntitlements");
  assert.ok(commitResult >= 0 && providerCall > commitResult);
});
