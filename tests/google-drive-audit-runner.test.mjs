import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (relative) => fs.readFileSync(path.join(root, relative), "utf8");

test("the production audit endpoint is FCU-only, administrator-only, password-confirmed and rate-limited", () => {
  const route = read("src/app/api/tenant-management/google-drive-audit/route.ts");
  assert.match(route, /export const runtime = "nodejs"/);
  assert.match(route, /export const dynamic = "force-dynamic"/);
  assert.match(route, /export const maxDuration = 60/);
  assert.match(route, /const SCHOOL_ID = "school_fcu"/);
  assert.match(route, /const MAX_FILES = 6/);
  assert.match(route, /getSession\(\)/);
  assert.match(route, /user\.role === "TEACHER"/);
  assert.match(route, /user\.isTenantManager/);
  assert.match(route, /user\.isSchoolAdmin && user\.schoolId === SCHOOL_ID/);
  assert.match(route, /request\.headers\.get\("origin"\)/);
  assert.match(route, /currentPassword: z\.string\(\)\.min\(1\)\.max\(100\)/);
  assert.match(route, /confirmed: z\.literal\(true\)/);
  assert.match(route, /bcrypt\.compare/);
  assert.match(route, /checkAuthThrottle/);
  assert.match(route, /runGoogleDrivePermissionAudit\(prisma, SCHOOL_ID, MAX_FILES\)/);
  assert.match(route, /summarizeGoogleDriveAudit\(report\)/);
  assert.match(route, /Cache-Control": "private, no-store/);
  assert.doesNotMatch(route, /request\.json\(\).*schoolId|request\.json\(\).*maxFiles/);
});

test("the shared audit core performs read-only inventory and GET-only Drive permission inspection", () => {
  const core = read("src/lib/google-drive-audit-core.mjs");
  assert.match(core, /SET TRANSACTION READ ONLY/);
  assert.match(core, /method: "GET"/);
  assert.match(core, /files\/.*\/permissions/);
  assert.match(core, /permissionDetails\(inherited,inheritedFrom,permissionType,role\)/);
  assert.match(core, /const API_CONCURRENCY = 2/);
  assert.match(core, /const MAX_PERMISSION_PAGES = 2/);
  assert.match(core, /AbortSignal\.timeout\(4_000\)/);
  assert.match(core, /AbortSignal\.timeout\(5_000\)/);
  assert.match(core, /readOnlyAccessTokenForOwner/);
  assert.match(core, /tokenPromises: new Map\(\)/);
  assert.match(core, /maxWait: 5_000, timeout: 15_000/);
  assert.doesNotMatch(core, /method: "DELETE"|method: "PATCH"|method: "PUT"/);
  assert.doesNotMatch(core, /\.googleDriveFilePermission\./);
});

test("optional permission-ledger SQL is guarded by schema detection and remains in the read-only transaction", () => {
  const core = read("src/lib/google-drive-audit-core.mjs");
  assert.match(core, /SET TRANSACTION READ ONLY/);
  assert.match(core, /to_regclass/);
  assert.match(core, /hasOwnerSubject/);
  assert.match(core, /ledgerAvailable\s*\?\s*await tx\.\$queryRaw/);
  assert.match(core, /WHERE p\."schoolId" = \$\{schoolId\}/);
  assert.match(core, /LIMIT \$\{maxFiles \* 20 \+ 1\}/);
});

test("the browser response serializer removes all file-level and identity-level detail", () => {
  const summary = read("src/lib/google-drive-audit-summary.ts");
  const responseBlock = summary.slice(summary.lastIndexOf("  return {"));
  assert.match(responseBlock, /auditVersion: report\.auditVersion/);
  assert.match(responseBlock, /inventory: report\.inventory/);
  assert.match(responseBlock, /findings: report\.findings/);
  assert.match(responseBlock, /issueCounts/);
  assert.match(responseBlock, /map\(\(\[code, count\]\)/);
  assert.doesNotMatch(responseBlock, /\bitems\b|\bunresolvedReferences\b|\bschoolId\b/);
});

test("the administrator page and UI disclose the fixed scope and do not render raw audit items", () => {
  const page = read("src/app/manage/google-drive-audit/page.tsx");
  const component = read("src/components/GoogleDriveAuditRunner.tsx");
  assert.match(page, /user\.isSchoolAdmin && user\.schoolId === "school_fcu"/);
  assert.match(page, /user\.isTenantManager/);
  assert.match(component, /\/api\/tenant-management\/google-drive-audit/);
  assert.match(component, /currentPassword/);
  assert.match(component, /confirmed/);
  assert.match(component, /read-only audit/);
  assert.match(component, /summary\.issueCounts\.map/);
  assert.doesNotMatch(component, /summary\.items|summary\.unresolvedReferences|permissionId|googleEmail|fileId/);
});

test("the standalone CLI delegates to the shared audit core and never writes the detailed report to storage", () => {
  const cli = read("scripts/audit-google-drive-permissions.mjs");
  assert.match(cli, /runGoogleDrivePermissionAudit/);
  assert.match(cli, /process\.stdout\.write\(JSON\.stringify\(report/);
  assert.match(cli, /await prisma\.\$disconnect\(\)/);
  assert.doesNotMatch(cli, /writeFile|createWriteStream/);
});

test("the audit CLI and ESM core passes Node syntax checks without executing services", () => {
  const cli = spawnSync(process.execPath, ["--check", "scripts/audit-google-drive-permissions.mjs"], {
    cwd: root, encoding: "utf8"
  });
  assert.equal(cli.status, 0, cli.stderr || cli.stdout);
  const core = spawnSync(process.execPath, ["--check", "src/lib/google-drive-audit-core.mjs"], {
    cwd: root, encoding: "utf8"
  });
  assert.equal(core.status, 0, core.stderr || core.stdout);
});


test("the restricted detail serializer exposes only an administrator review allowlist", () => {
  const details = read("src/lib/google-drive-audit-details.ts");
  assert.match(details, /export function serializeGoogleDriveAuditDetails/);
  assert.match(details, /name: metadata\?\.name/);
  assert.match(details, /connectedGoogleAccount/);
  assert.match(details, /driveOwnerAccounts/);
  assert.match(details, /sourceReferences/);
  assert.match(details, /publicLinkDiscoverable/);
  assert.match(details, /inheritanceSourcePresent/);
  assert.match(details, /unresolvedReferences/);
  assert.match(details, /containsProviderPermissionIds: false/);
  assert.match(details, /containsDriveFileIds: false/);
  assert.match(details, /containsSagaUserIds: false/);
  assert.match(details, /containsRawUrls: false/);
  assert.match(details, /persisted: false/);
  assert.doesNotMatch(details, /permissionId:/);
  assert.doesNotMatch(details, /userId:/);
  assert.doesNotMatch(details, /ownerGoogleSubject:/);
  assert.doesNotMatch(details, /inheritedFrom:/);
  assert.doesNotMatch(details, /fileId:/);
});

test("the detail report is returned only from the existing authenticated, password-confirmed FCU audit route", () => {
  const route = read("src/app/api/tenant-management/google-drive-audit/route.ts");
  const component = read("src/components/GoogleDriveAuditRunner.tsx");
  assert.match(route, /serializeGoogleDriveAuditDetails\(report\)/);
  assert.match(route, /return NextResponse\.json\(\{ summary, details \}/);
  assert.ok(route.indexOf("bcrypt.compare") < route.indexOf("serializeGoogleDriveAuditDetails(report)"));
  assert.match(component, /Restricted file-level findings/);
  assert.match(component, /Google Drive owner account/);
  assert.match(component, /Sharing permissions/);
  assert.match(component, /Unresolved legacy references/);
  assert.match(component, /Report is held in page memory and is not saved/);
  assert.match(component, /Do not revoke or edit sharing/);
});
