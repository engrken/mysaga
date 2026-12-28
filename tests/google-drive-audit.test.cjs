"use strict";

const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");

const root = path.resolve(__dirname, "..");
const read = (relative) => fs.readFileSync(path.join(root, relative), "utf8");

test("legacy Drive audit script parses without executing or connecting to services", () => {
  const result = spawnSync(
    process.execPath,
    ["--check", "scripts/audit-google-drive-access.mjs"],
    { cwd: root, encoding: "utf8" }
  );
  assert.equal(result.status, 0, result.stderr || result.stdout);
});

test("legacy Drive audit is tenant-scoped and uses a read-only database transaction", () => {
  const audit = read("scripts/audit-google-drive-access.mjs");

  assert.ok(audit.includes("--school-id"));
  assert.ok(audit.includes("SET TRANSACTION READ ONLY"));
  assert.ok(audit.includes("to_regclass"));
  assert.ok(audit.includes("hasOwnerSubject"));
  assert.ok(audit.includes("where: { schoolId }"));
  assert.ok(audit.includes("permissionLedgerAvailable"));
  assert.ok(audit.includes("maxFiles"));
  assert.ok(audit.includes("API_CONCURRENCY = 2"));
});

test("legacy Drive audit reads permission metadata without changing Google Drive or database permissions", () => {
  const audit = read("scripts/audit-google-drive-access.mjs");

  assert.ok(audit.includes('https://www.googleapis.com/drive/v3/'));
  assert.ok(audit.includes('method: "GET"'));
  assert.ok(audit.includes("listAllPermissions"));
  assert.ok(audit.includes("permissionDetails(inherited,inheritedFrom,permissionType,role)"));
  assert.ok(audit.includes('permission.type === "anyone"'));
  assert.ok(audit.includes('permission.type === "domain"'));
  assert.ok(audit.includes("INHERITED_PUBLIC_PERMISSION"));
  assert.ok(audit.includes("DIRECT_PUBLIC_PERMISSION"));

  // The only POST is a refresh-token request. The Drive API helper is GET-only.
  assert.ok(audit.includes('fetch("https://oauth2.googleapis.com/token"'));
  assert.ok(!audit.includes('method: "DELETE"'));
  assert.ok(!/(?:prisma|tx)\.[A-Za-z][A-Za-z0-9]*\.(?:create|update|upsert|delete)(?:Many)?\s*\(/.test(audit));
});

test("legacy Drive audit reports ownership, relationship, ACL and shared-drive inconsistencies", () => {
  const audit = read("scripts/audit-google-drive-access.mjs");

  for (const finding of [
    "MISSING_OWNER_CONTEXT",
    "AMBIGUOUS_OWNER_CONTEXT",
    "OWNER_DRIVE_CONNECTION_MISSING",
    "OWNER_GOOGLE_TOKEN_UNAVAILABLE",
    "DRIVE_FILE_OWNER_EMAIL_MISMATCH",
    "DRIVE_FILE_OWNER_METADATA_MISSING",
    "LEDGER_OWNER_METADATA_MISMATCH",
    "LEDGER_MISSING_CLASS_ACTIVITY_RELATIONSHIP",
    "LEDGER_MISSING_SUBMISSION_RELATIONSHIP",
    "LEDGER_CLASS_RELATIONSHIP_MISMATCH",
    "LEDGER_PERMISSION_NOT_FOUND_IN_DRIVE",
    "LEDGER_PERMISSION_METADATA_MISMATCH",
    "LEDGER_REVOKED_PERMISSION_STILL_PRESENT",
    "UNTRACKED_DIRECT_USER_PERMISSION",
    "SHARED_DRIVE_FILE_REQUIRES_REVIEW",
    "PERMISSION_LIST_TRUNCATED"
  ]) {
    assert.ok(audit.includes(finding), "missing audit finding: " + finding);
  }
});

test("audit output documents the scan coverage boundary and omits stable Google subject identifiers", () => {
  const audit = read("scripts/audit-google-drive-access.mjs");

  assert.ok(audit.includes("ActivitySubmission.files JSON"));
  assert.ok(audit.includes("lesson HTML/body content"));
  assert.ok(audit.includes("permissionLedger: item.permissionLedger.map"));
  assert.ok(audit.includes("ownerGoogleSubject, ...row"));
  assert.ok(audit.includes("permissionLedgerSchemaIncomplete"));
  assert.ok(audit.includes("scopeLimitation"));
});

test("unsupported legacy Drive URLs are reported instead of being silently skipped", () => {
  const audit = read("scripts/audit-google-drive-access.mjs");
  const classStart = audit.indexOf("for (const row of legacyClassLinks)");
  const submissionStart = audit.indexOf("for (const row of legacySubmissionLinks)");
  const ledgerStart = audit.indexOf("for (const row of ledgerRows)");
  const classLoop = audit.slice(classStart, submissionStart);
  const submissionLoop = audit.slice(submissionStart, ledgerStart);

  assert.ok(classLoop.includes('issue: "LEGACY_CLASS_MATERIAL_URL_FILE_ID_UNRESOLVED"'));
  assert.ok(submissionLoop.includes('issue: "LEGACY_SUBMISSION_DRIVE_URL_FILE_ID_UNRESOLVED"'));
  assert.ok(classLoop.includes("unresolvedReferences.push"));
  assert.ok(submissionLoop.includes("unresolvedReferences.push"));
  assert.ok(!classLoop.includes("if (!parsed) continue"));
  assert.ok(!submissionLoop.includes("if (!parsed) continue"));
});


test("FCU Drive audit revalidates administrators and passwords before loading a transaction-bound inventory", () => {
  const route = read("src/app/api/tenant-management/google-drive-audit/route.ts");
  const core = read("src/lib/google-drive-audit-core.mjs");

  assert.match(route, /requireSchoolAdmin\(SCHOOL_ID\)/);
  assert.match(route, /withSchoolPrincipalContextTransaction/);
  assert.match(route, /withTenantManagerContextTransaction/);
  assert.match(route, /isSchoolAdmin: true/);
  assert.match(route, /configuredTenantManagerEmail\(\)/);
  assert.match(route, /bcrypt\.compare\(currentPassword, credentials\.passwordHash\)/);
  assert.match(route, /AUDIT_REQUEST_BODY_LIMIT = 2_048/);
  assert.match(route, /readJsonBodyLimited\(request, AUDIT_REQUEST_BODY_LIMIT\)/);
  assert.match(route, /RequestBodyTooLargeError/);
  assert.match(route, /InvalidRequestBodyError/);
  assert.match(route, /status: 413/);
  assert.match(route, /readInventoryFromTransaction\(transaction, SCHOOL_ID, MAX_FILES\)/);
  assert.match(route, /runGoogleDrivePermissionAuditFromInventory\(inventory, SCHOOL_ID, MAX_FILES\)/);
  assert.doesNotMatch(route, /request\.json\(\)|prisma\./);

  const inventoryLoad = route.indexOf("const inventory = await loadFcuAuditInventory");
  const providerScan = route.indexOf("const report = await runGoogleDrivePermissionAuditFromInventory(inventory");
  assert.ok(inventoryLoad >= 0 && providerScan > inventoryLoad,
    "The validated inventory transaction must finish before Google Drive API scans begin.");

  assert.match(core, /export async function readInventoryFromTransaction/);
  assert.match(core, /export async function runGoogleDrivePermissionAuditFromInventory/);
  assert.match(core, /async function readInventory\(prisma, schoolId, maxFiles\)/);
  assert.match(core, /SET TRANSACTION READ ONLY/);
  assert.match(core, /method: "GET"/);
  assert.match(core, /readOnly: true/);
  assert.match(core, /noPermissionCreateUpdateOrDelete: true/);
});
