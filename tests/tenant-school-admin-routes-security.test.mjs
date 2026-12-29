import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

function route(path) {
  return readFileSync(new URL(path, import.meta.url), "utf8");
}

const archive = route("../src/app/api/tenant-management/schools/[schoolId]/student-removals/route.ts");
const directoryImport = route("../src/app/api/tenant-management/schools/[schoolId]/student-directory/import/route.ts");
const directoryRequests = route("../src/app/api/tenant-management/schools/[schoolId]/student-directory-requests/route.ts");
const portalAccount = route("../src/app/api/tenant-management/schools/[schoolId]/portal-account/route.ts");
const settings = route("../src/app/api/tenant-management/schools/[schoolId]/settings/route.ts");
const roster = route("../src/app/api/tenant-management/schools/[schoolId]/[roster]/route.ts");

test("tenant school administration database access uses the session-bound authority helper", () => {
  for (const [name, source] of [
    ["student archive and restore", archive],
    ["student directory import", directoryImport],
    ["student directory request decisions", directoryRequests],
    ["student portal provisioning", portalAccount],
    ["school settings", settings],
    ["student and teacher roster", roster],
  ]) {
    assert.match(source, /withSchoolAdminAuthorityTransaction/, name);
    assert.doesNotMatch(source, /\bprisma\s*\./, name + " must not use root Prisma");
    assert.match(source, /SchoolPrincipalContextError/, name + " maps revoked or stale principals");
    assert.match(source, /sessionVersion: (?:manager|admin)\.sessionVersion/, name + " binds the signed session generation");
  }
});

test("high-impact administration mutations enforce same-origin and streamed request limits", () => {
  for (const [name, source, maxBytes] of [
    ["student archive and restore", archive, "8 * 1024"],
    ["student directory import", directoryImport, "1024 * 1024"],
    ["student directory request decisions", directoryRequests, "2048"],
    ["student portal provisioning", portalAccount, "2048"],
    ["school settings", settings, "4096"],
    ["roster edit", roster, "8192"],
  ]) {
    assert.ok(source.includes("isCrossOriginMutation(request)"), name + " checks mutation origin");
    assert.ok(source.includes("readJsonBodyLimited(request, MAX_REQUEST_BYTES)"), name + " streams a bounded JSON body");
    assert.ok(source.includes("const MAX_REQUEST_BYTES = " + maxBytes), name + " uses the expected cap");
    assert.doesNotMatch(source, /request\.json\(/, name + " does not parse an unbounded body");
  }
});

test("password re-verification and protected mutations share the locked principal transaction", () => {
  for (const [name, source, callbackMarker, passwordExpression] of [
    ["student archive and restore", archive, "const result = await withSchoolAdminAuthorityTransaction", /bcrypt\\.compare\\(parsed\\.data\\.currentPassword, credentials\\.passwordHash\\)/],
    ["student directory import", directoryImport, "const outcome = await withSchoolAdminAuthorityTransaction", /bcrypt\\.compare\\(parsed\\.data\\.currentPassword, credentials\\.passwordHash\\)/],
    ["student portal provisioning", portalAccount, "const outcome = await withSchoolAdminAuthorityTransaction", /bcrypt\\.compare\\(parsed\\.data\\.currentPassword, credentials\\.passwordHash\\)/],
    ["roster edit", roster, "const outcome = await withSchoolAdminAuthorityTransaction", /bcrypt\\.compare\\(input\\.currentPassword, credentials\\.passwordHash\\)/],
  ]) {
    const callbackStart = source.indexOf(callbackMarker);
    const passwordCheck = source.search(passwordExpression);
    assert.ok(callbackStart >= 0 && passwordCheck > callbackStart, name + " verifies the password inside the authority transaction callback");
  }
  assert.match(directoryImport, /tx\.studentDirectory\.createMany/);
  assert.match(directoryRequests, /tx\.studentDirectoryRequest\.updateMany/);
  assert.match(portalAccount, /tx\.passwordResetToken\.create/);
  assert.match(settings, /tx\.school\.update/);
  assert.match(roster, /tx\.user\.updateMany/);
});

test("external email and Drive work remains outside the database transaction", () => {
  const portalCommit = portalAccount.indexOf("const outcome = await withSchoolAdminAuthorityTransaction");
  const portalEmail = portalAccount.indexOf("await sendPortalEmail");
  assert.ok(portalCommit >= 0 && portalEmail > portalCommit);
  assert.ok(portalAccount.indexOf("await withSchoolAdminAuthorityTransaction(principal, schoolId") > portalEmail,
    "activation delivery failure cleanup re-enters through the same scoped authority helper");

  const rosterCommit = roster.indexOf("const outcome = await withSchoolAdminAuthorityTransaction");
  const rosterNotice = roster.indexOf("after(async () =>");
  assert.ok(rosterCommit >= 0 && rosterNotice > rosterCommit);

  const archiveCommit = archive.indexOf("const result = await withSchoolAdminAuthorityTransaction");
  const driveCleanup = archive.indexOf("reconcileGoogleDrivePermissionEntitlements");
  assert.ok(archiveCommit >= 0 && driveCleanup > archiveCommit);
});
