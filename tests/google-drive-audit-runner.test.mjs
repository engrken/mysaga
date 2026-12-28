import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { summarizeGoogleDriveStudentAccessReadiness } from "../src/lib/google-drive-student-access-readiness.mjs";
import {
  classifyDriveApiFailure,
  diagnoseDriveFileReference,
  getGoogleDriveAuditScanStatus,
  parseDriveFileReference
} from "../src/lib/google-drive-audit-core.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (relative) => fs.readFileSync(path.join(root, relative), "utf8");

test("the production audit endpoint is FCU-only, administrator-only, password-confirmed and rate-limited", () => {
  const route = read("src/app/api/tenant-management/google-drive-audit/route.ts");
  assert.match(route, /export const runtime = "nodejs"/);
  assert.match(route, /export const dynamic = "force-dynamic"/);
  assert.match(route, /export const maxDuration = 60/);
  assert.match(route, /const SCHOOL_ID = "school_fcu"/);
  assert.match(route, /const MAX_FILES = 6/);
  assert.ok(route.includes("requireSchoolAdmin(SCHOOL_ID)"));
  assert.ok(route.includes("user.isTenantManager"));
  assert.ok(route.includes("withTenantManagerContextTransaction"));
  assert.ok(route.includes("withSchoolPrincipalContextTransaction"));
  assert.ok(route.includes("isSchoolAdmin: true"));
  assert.ok(route.includes("disabledAt: null"));
  assert.ok(route.includes("emailVerifiedAt: { not: null }"));
  assert.match(route, /request\.headers\.get\("origin"\)/);
  assert.match(route, /currentPassword: z\.string\(\)\.min\(1\)\.max\(100\)/);
  assert.match(route, /confirmed: z\.literal\(true\)/);
  assert.ok(route.includes("readJsonBodyLimited(request, AUDIT_REQUEST_BODY_LIMIT)"));
  assert.match(route, /bcrypt\.compare/);
  assert.match(route, /checkAuthThrottle/);
  assert.ok(route.includes("readInventoryFromTransaction(transaction, SCHOOL_ID, MAX_FILES)"));
  assert.ok(route.includes("runGoogleDrivePermissionAuditFromInventory(inventory, SCHOOL_ID, MAX_FILES)"));
  const auditCore = read("src/lib/google-drive-audit-core.mjs");
  const declarations = read("src/lib/google-drive-audit-core.d.mts");
  assert.match(auditCore, /export async function readInventoryFromTransaction/);
  assert.match(auditCore, /export async function runGoogleDrivePermissionAuditFromInventory/);
  assert.match(declarations, /export function readInventoryFromTransaction/);
  assert.match(declarations, /export function runGoogleDrivePermissionAuditFromInventory/);
  assert.match(route, /summarizeGoogleDriveAudit\(report\)/);
  assert.match(route, /Cache-Control": "private, no-store/);
  assert.equal(route.includes("getSession()"), false);
  assert.equal(route.includes("runGoogleDrivePermissionAudit(prisma"), false);
  assert.equal(route.includes("prisma."), false);
  assert.doesNotMatch(route, /request\.json\(\).*schoolId|request\.json\(\).*maxFiles/);
});

test("the shared audit core performs read-only inventory and GET-only Drive permission inspection", () => {
  const core = read("src/lib/google-drive-audit-core.mjs");
  assert.match(core, /SET TRANSACTION READ ONLY/);
  assert.match(core, /method: "GET"/);
  assert.match(core, /files\/.*\/permissions/);
  assert.match(core, /permissionDetails\(inherited,inheritedFrom,permissionType,role\)/);
  assert.match(core, /size,md5Checksum,sha256Checksum/);
  assert.match(core, /urlDiagnosis: diagnoseDriveFileReference/);
  assert.match(core, /const API_CONCURRENCY = 2/);
  assert.match(core, /const MAX_PERMISSION_PAGES = 2/);
  assert.match(core, /const MAX_FOLDERS = 2/);
  assert.match(core, /folderMap/);
  assert.match(core, /folders: reportFolders/);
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
  assert.doesNotMatch(responseBlock, /\bitems\b|\bfolders\b|\bunresolvedReferences\b|\bschoolId\b/);
  assert.match(summary, /Omit<RawGoogleDriveAuditReport, "items" \| "folders" \| "unresolvedReferences" \| "schoolId">/);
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
  assert.match(component, /Restricted file and folder findings/);
  assert.match(component, /Google Drive owner account/);
  assert.match(component, /Sharing permissions/);
  assert.match(component, /Unresolved legacy references/);
  assert.match(component, /Report is held in page memory and is not saved/);
  assert.match(component, /Do not revoke or edit sharing/);
});


test("canonical, account-indexed and legacy hash-style Drive folder URLs resolve as folders", () => {
  const canonical = parseDriveFileReference("https://drive.google.com/drive/folders/folder_12345");
  assert.deepEqual(canonical, { fileId: "folder_12345", resourceType: "FOLDER" });

  const indexed = parseDriveFileReference("https://drive.google.com/drive/u/0/folders/folder_67890?usp=sharing");
  assert.deepEqual(indexed, { fileId: "folder_67890", resourceType: "FOLDER" });

  const legacy = parseDriveFileReference("https://drive.google.com/drive/#folders/folder_abcde");
  assert.deepEqual(legacy, { fileId: "folder_abcde", resourceType: "FOLDER" });

  assert.equal(parseDriveFileReference("https://example.com/drive/folders/folder_12345"), null);
  assert.equal(parseDriveFileReference("https://drive.google.com/drive/folders/bad$id"), null);
  assert.equal(parseDriveFileReference("https://drive.google.com/folders/d/folder_12345"), null);

  const diagnostic = diagnoseDriveFileReference("https://drive.google.com/drive/folders/folder_12345");
  assert.equal(diagnostic.category, "SUPPORTED_DRIVE_FOLDER_REFERENCE");
  assert.equal(diagnostic.pathClass, "FOLDER_PATH");
  assert.equal("fileId" in diagnostic, false);
});

test("folder inspections have a separate two-folder cap and share the two-request concurrency queue", () => {
  const core = read("src/lib/google-drive-audit-core.mjs");
  assert.match(core, /const MAX_FOLDERS = 2/);
  assert.match(core, /const folderMap = new Map\(\)/);
  assert.match(core, /const allItems = inventory\.fileMap\.sort/);
  assert.match(core, /const allFolders = inventory\.folderMap\.sort/);
  assert.match(core, /const itemsToScan = allItems\.slice\(0, rawMaxFiles\)/);
  assert.match(core, /const foldersToScan = allFolders\.slice\(0, MAX_FOLDERS\)/);
  assert.match(core, /\[\.\.\.itemsToScan, \.\.\.foldersToScan\]/);
  assert.match(core, /mapWithConcurrency\([\s\S]*API_CONCURRENCY[\s\S]*auditOneFile/);
  assert.match(core, /distinctDriveFolderIds: allFolders\.length/);
});

test("legacy Drive URL diagnosis returns safe format metadata without echoing URLs or identifiers", () => {
  const valid = diagnoseDriveFileReference("https://drive.google.com/file/d/abcde_12345/view?usp=sharing");
  assert.equal(valid.category, "SUPPORTED_DRIVE_REFERENCE");
  assert.equal(valid.hostClass, "GOOGLE_DRIVE");
  assert.equal(valid.protocol, "HTTPS");
  assert.equal(valid.pathClass, "RESOURCE_D");
  assert.equal("fileId" in valid, false);

  const missing = diagnoseDriveFileReference("https://drive.google.com/open");
  assert.equal(missing.category, "UNSUPPORTED_GOOGLE_DRIVE_PATH");
  const unsupported = diagnoseDriveFileReference("https://example.com/resource/12345");
  assert.equal(unsupported.category, "UNSUPPORTED_HOST");
  const invalid = diagnoseDriveFileReference("https://docs.google.com/document/d/abc$123");
  assert.equal(invalid.category, "INVALID_FILE_ID");
  const malformed = diagnoseDriveFileReference("not a URL");
  assert.equal(malformed.category, "INVALID_URL");
});

test("detail allowlist exposes per-entry inheritance and checksum match counts, never raw checksums", () => {
  const details = read("src/lib/google-drive-audit-details.ts");
  const component = read("src/components/GoogleDriveAuditRunner.tsx");
  assert.match(details, /permissionDetails: \(permission\.permissionDetails \|\| \[\]\)\.map/);
  assert.match(details, /inheritanceSourcePresent: Boolean\(detail\.inheritedFrom\)/);
  assert.match(details, /MATCHED_IN_SCANNED_SET/);
  assert.match(details, /DRIVE_SHA256_AND_SIZE/);
  assert.match(details, /DRIVE_MD5_AND_SIZE/);
  assert.match(details, /containsRawChecksums: false/);
  assert.doesNotMatch(details, /md5Checksum:/);
  assert.doesNotMatch(details, /fileId:/);
  assert.doesNotMatch(details, /inheritedFrom:/);
  assert.match(component, /permission\.permissionDetails\.map/);
  assert.match(component, /Sanitized URL diagnosis/);
  assert.match(component, /SHA-256 \+ size/);
  assert.match(component, /contentComparisonLabel\(file\)/);
  assert.match(component, /details\.folders/);
  assert.match(component, /Google Drive folder/);
  assert.match(component, /Folder metadata and sharing permissions only/);
});

test("file size parsing uses decimal byte counts for checksum matching", () => {
  const details = read("src/lib/google-drive-audit-details.ts");
  assert.match(details, /\/\^\\d\+\$\//);
  assert.match(details, /Number\.isSafeInteger\(size\)/);
});

test("Drive API errors are reduced to safe diagnostic categories", () => {
  assert.equal(
    classifyDriveApiFailure({ status: 403, providerReason: "appNotAuthorizedToFile" }),
    "APP_NOT_AUTHORIZED_TO_FILE"
  );
  assert.equal(
    classifyDriveApiFailure({ status: 404, providerReason: "notFound" }),
    "NOT_FOUND_OR_NO_READ_ACCESS"
  );
  assert.equal(
    classifyDriveApiFailure({ status: 403, providerReason: "domainPolicy" }),
    "PERMISSION_DENIED"
  );
  assert.equal(classifyDriveApiFailure({ status: 429 }), "OTHER_READ_FAILURE");
  assert.equal(classifyDriveApiFailure({ status: 500 }), "OTHER_READ_FAILURE");
  assert.equal(classifyDriveApiFailure(null), "OTHER_READ_FAILURE");

  const core = read("src/lib/google-drive-audit-core.mjs");
  assert.match(core, /payload\?\.error\?\.errors/);
  assert.match(core, /entry\?\.reason/);
  assert.match(core, /DRIVE_RESOURCE_METADATA_READ_FAILED/);
  assert.match(core, /DRIVE_RESOURCE_PERMISSION_LIST_READ_FAILED/);
  assert.doesNotMatch(core, /DRIVE_FILE_NOT_ACCESSIBLE_TO_RECORDED_OWNER/);
});

test("audit scan states distinguish success, partial access, attempted failure and skipped resources", () => {
  assert.equal(
    getGoogleDriveAuditScanStatus({ scanned: true, metadataRead: true, permissionsRead: true, scanAttempted: true }),
    "SCANNED"
  );
  assert.equal(
    getGoogleDriveAuditScanStatus({ scanned: true, metadataRead: true, permissionsRead: false, scanAttempted: true }),
    "PARTIAL"
  );
  assert.equal(
    getGoogleDriveAuditScanStatus({ scanned: false, metadataRead: true, permissionsRead: false, scanAttempted: true }),
    "PARTIAL"
  );
  assert.equal(getGoogleDriveAuditScanStatus({ scanned: false, metadataRead: false, scanAttempted: true }), "FAILED");
  assert.equal(getGoogleDriveAuditScanStatus({ scanned: false, metadataRead: false, scanAttempted: false }), "NOT_ATTEMPTED");
  assert.equal(getGoogleDriveAuditScanStatus({}), "NOT_ATTEMPTED");

  const core = read("src/lib/google-drive-audit-core.mjs");
  assert.match(core, /partiallyScannedDriveFileIds/);
  assert.match(core, /partiallyScannedDriveFolderIds/);
  assert.match(core, /countAttempted\(audited\)/);
  assert.match(core, /countStatus\(auditedFolders, "PARTIAL"\)/);
  assert.match(core, /item\.permissionsRead = permissionResult\.truncated !== true/);
});

test("detailed audit output exposes only safe provider failure categories and never raw provider errors", () => {
  const details = read("src/lib/google-drive-audit-details.ts");
  const component = read("src/components/GoogleDriveAuditRunner.tsx");
  assert.match(details, /getGoogleDriveAuditScanStatus\(item\)/);
  assert.match(details, /APP_NOT_AUTHORIZED_TO_FILE/);
  assert.match(details, /NOT_FOUND_OR_NO_READ_ACCESS/);
  assert.match(details, /scanStatus: getGoogleDriveAuditScanStatus/);
  assert.doesNotMatch(details, /item\.error|error\.message|providerReason/);
  assert.match(component, /"PARTIAL" \| "FAILED" \| "NOT_ATTEMPTED"/);
  assert.match(component, /Drive read diagnosis:/);
  assert.match(component, /metadata was read, but the permissions list did not complete/i);
});


test("student identity readiness aggregates active students without exposing identities", () => {
  const attachments = [
    { fileId: "file-a", subjectId: "subject-1", subject: { code: "ECE 15", title: "Methods of Research" } },
    { fileId: "file-a", subjectId: "subject-1", subject: { code: "ECE 15", title: "Methods of Research" } },
    { fileId: "file-b", subjectId: "subject-2", subject: { code: "ECE 16", title: "Communications" } }
  ];
  const enrollments = [
    { subjectId: "subject-1", studentUserId: "student-1", student: { googleIdentity: { schoolId: "school_fcu", googleSubject: "sub-1", googleEmail: "one@example.test", emailVerifiedAt: new Date() } } },
    { subjectId: "subject-1", studentUserId: "student-2", student: { googleIdentity: null } },
    { subjectId: "subject-2", studentUserId: "student-1", student: { googleIdentity: { schoolId: "school_fcu", googleSubject: "sub-1", googleEmail: "one@example.test", emailVerifiedAt: new Date() } } },
    { subjectId: "subject-2", studentUserId: "student-3", student: { googleIdentity: { schoolId: "other_school", googleSubject: "sub-3", googleEmail: "three@example.test", emailVerifiedAt: new Date() } } },
    { enrollmentId: "unlinked-enrollment", subjectId: "subject-1", studentUserId: null, student: null }
  ];

  const result = summarizeGoogleDriveStudentAccessReadiness(attachments, enrollments, "school_fcu");
  assert.equal(result.distinctDriveFiles, 2);
  assert.equal(result.referencedClassCount, 2);
  assert.equal(result.activeEnrollmentRows, 5);
  assert.equal(result.distinctActiveRosterMembers, 4);
  assert.equal(result.studentsWithVerifiedGoogleIdentity, 1);
  assert.equal(result.studentsMissingVerifiedGoogleIdentity, 3);
  assert.equal(result.rosterEntriesWithoutPortalAccount, 1);
  assert.equal(result.status, "BLOCKED_MISSING_VERIFIED_IDENTITIES");
  assert.equal(result.readyForRestrictedGrantProvisioning, false);
  assert.equal(result.publicPermissionRemovalAllowed, false);
  assert.equal(result.classes[0].rosterEntriesWithoutPortalAccount, 1);
  assert.equal("studentUserId" in result, false);
  assert.equal("googleEmail" in result, false);
  assert.equal("googleSubject" in result, false);
});

test("student identity readiness never treats a complete identity set as proof of file access", () => {
  const attachments = [{ fileId: "file-a", subjectId: "subject-1", subject: { code: "ECE 15", title: "Methods" } }];
  const enrollments = [
    { subjectId: "subject-1", studentUserId: "student-1", student: { googleIdentity: { schoolId: "school_fcu", googleSubject: "sub-1", googleEmail: "one@example.test", emailVerifiedAt: "2026-12-15T00:00:00.000Z" } } }
  ];
  const result = summarizeGoogleDriveStudentAccessReadiness(attachments, enrollments, "school_fcu");
  assert.equal(result.status, "IDENTITIES_COMPLETE_ACCESS_NOT_YET_VERIFIED");
  assert.equal(result.readyForRestrictedGrantProvisioning, true);
  assert.equal(result.publicPermissionRemovalAllowed, false);
});

test("student identity readiness reports missing file references or active enrollments as blocked states", () => {
  const noFiles = summarizeGoogleDriveStudentAccessReadiness([], [], "school_fcu");
  assert.equal(noFiles.status, "NO_FILE_REFERENCES");
  assert.equal(noFiles.readyForRestrictedGrantProvisioning, false);

  const noStudents = summarizeGoogleDriveStudentAccessReadiness(
    [{ fileId: "file-a", subjectId: "subject-1", subject: { code: "ECE 15", title: "Methods" } }],
    [],
    "school_fcu"
  );
  assert.equal(noStudents.status, "NO_ACTIVE_ENROLLMENTS");
  assert.equal(noStudents.readyForRestrictedGrantProvisioning, false);
  assert.equal(noStudents.publicPermissionRemovalAllowed, false);
});

test("the independent readiness endpoint revalidates FCU administrators in tenant transactions and makes no Drive calls", () => {
  const route = read("src/app/api/tenant-management/google-drive-audit/readiness/route.ts");
  assert.match(route, /export async function GET/);
  assert.ok(route.includes("requireSchoolAdmin(SCHOOL_ID)"));
  assert.match(route, /withSchoolPrincipalContextTransaction/);
  assert.match(route, /withTenantManagerContextTransaction/);
  assert.match(route, /isSchoolAdmin: true/);
  assert.ok(route.includes("configuredTenantManagerEmail()"));
  assert.match(route, /lockFcuReadinessSchool/);
  assert.ok(route.includes("transaction.classActivityAttachment.findMany"));
  assert.ok(route.includes("transaction.enrollment.findMany"));
  assert.match(route, /studentUserId: null/);
  assert.ok(route.includes("enrollmentId: row.id"));
  assert.match(route, /googleIdentity/);
  assert.match(route, /VALIDATED TENANT TRANSACTION/);
  assert.match(route, /summarizeGoogleDriveStudentAccessReadiness/);
  assert.equal(route.includes("prisma."), false);
  for (const forbidden of ["SET TRANSACTION READ ONLY", "googleDriveRequest", "runGoogleDrivePermissionAudit", "permissions/", 'method: "POST"']) {
    assert.equal(route.includes(forbidden), false, `Unexpected readiness side effect: ${forbidden}`);
  }
});
test("the browser UI separates identity coverage from the Drive audit and classifies teacher-shared folders for owner review", () => {
  const component = read("src/components/GoogleDriveAuditRunner.tsx");
  assert.match(component, /Check student identity coverage/);
  assert.match(component, /method: "GET"/);
  assert.match(component, /does not call Google Drive, repeat the ACL audit, or change permissions/);
  assert.match(component, /Public permission removal remains blocked/);
  assert.match(component, /teacher-supplied external folder link in an activity instruction, not a SAGA upload/);
  assert.match(component, /Teacher-shared folder references · owner review/);
});


test("legacy FCU Drive pilot candidate GET uses validated read-only tenant context without changing the grant POST", () => {
  const route = read("src/app/api/tenant-management/google-drive-audit/legacy-pilot/route.ts");
  const getStart = route.indexOf("export async function GET");
  const postStart = route.indexOf("export async function POST");
  assert.ok(getStart >= 0 && postStart > getStart, "The candidate GET must remain separate from the grant POST.");
  const getRoute = route.slice(getStart, postStart);
  const postRoute = route.slice(postStart);

  assert.match(getRoute, /requireSchoolAdmin\\(SCHOOL_ID\\)/);
  assert.match(getRoute, /withLegacyPilotReadTransaction/);
  assert.match(getRoute, /MAX_PILOT_FILES/);
  assert.match(getRoute, /createSelectionToken/);
  assert.match(getRoute, /VALIDATED TENANT TRANSACTION — READ-ONLY DATA QUERIES/);
  assert.match(getRoute, /driveApiRequests: 0/);
  assert.match(getRoute, /noPermissionChanges: true/);
  assert.doesNotMatch(getRoute, /getSession\\(\\)|prisma\\.|googleDriveAccessToken|googleDriveRequest|grantGoogleDriveFileReaderAccess/);

  assert.match(route, /withSchoolPrincipalContextTransaction/);
  assert.match(route, /withTenantManagerContextTransaction/);
  assert.match(route, /isSchoolAdmin: true/);
  assert.match(route, /configuredTenantManagerEmail\\(\\)/);
  assert.match(route, /transaction\\.classActivityAttachment\\.findMany/);
  assert.match(route, /transaction\\.enrollment\\.findMany/);
  assert.match(route, /lockLegacyPilotSchool/);

  assert.match(postRoute, /googleDriveAccessToken/);
  assert.match(postRoute, /grantGoogleDriveFileReaderAccess/);
  assert.match(postRoute, /permissionRevocations: 0/);
});;


test("legacy FCU grant-only POST validates actor, password, file owner and two identities before staging reader grants", () => {
  const route = read("src/app/api/tenant-management/google-drive-audit/legacy-pilot/route.ts");
  const drive = read("src/lib/google-drive.ts");
  const permissions = read("src/lib/google-drive-permissions.ts");

  const postStart = route.indexOf("export async function POST");
  assert.ok(postStart >= 0);
  const postRoute = route.slice(postStart);

  assert.match(postRoute, /requireSchoolAdmin\(SCHOOL_ID\)/);
  assert.match(postRoute, /PILOT_GRANT_BODY_LIMIT = 8_192/);
  assert.match(postRoute, /readJsonBodyLimited\(request, PILOT_GRANT_BODY_LIMIT\)/);
  assert.match(postRoute, /RequestBodyTooLargeError/);
  assert.match(postRoute, /InvalidRequestBodyError/);
  assert.doesNotMatch(postRoute, /request\.json\(\)/);

  assert.match(route, /withLegacyPilotGrantTransaction/);
  assert.match(route, /withTenantManagerContextTransaction/);
  assert.match(route, /withSchoolPrincipalContextTransaction/);
  assert.match(route, /bcrypt\.compare\(currentPassword, actor\.passwordHash\)/);
  assert.match(route, /isSchoolAdmin: true/);
  assert.match(route, /configuredTenantManagerEmail\(\)/);
  assert.match(route, /PILOT_ATTACHMENT_NOT_AVAILABLE/);
  assert.match(route, /FOR SHARE OF caa, ca, s, teacher/);
  assert.match(route, /GoogleDriveConnection/);
  assert.match(route, /Enrollment/);
  assert.match(route, /GoogleIdentity/);
  assert.match(route, /FOR SHARE OF e, student, identity/);
  assert.ok(route.includes('const connectionRows = await transaction.$queryRaw<PilotGrantConnection[]>'));
  assert.ok(route.includes('LIMIT 1\\n    FOR SHARE'));
  assert.ok(route.includes('ORDER BY e."id"\\n    FOR SHARE OF e, student, identity'));
  assert.ok(route.includes('update: { status: "PENDING", lastError: null }'));
  assert.match(route, /PILOT_STUDENT_IDENTITIES_NOT_DISTINCT/);

  const metadataRead = postRoute.indexOf("googleDriveRequest<");
  const pendingTransaction = postRoute.indexOf("readPilotGrantSnapshot(transaction, user, parsed.data, true)");
  const pendingLedger = route.indexOf("transaction.googleDriveFilePermission.upsert");
  const grantLoop = postRoute.indexOf("ensureGoogleDriveDirectReaderPermission");
  assert.ok(metadataRead > 0 && pendingTransaction > metadataRead &&
    pendingLedger > 0 && grantLoop > pendingTransaction,
    "Drive ownership must be checked before the second authorized transaction stages intents, which must precede provider grants.");

  assert.match(postRoute, /sameStudents/);
  assert.match(postRoute, /grantSnapshot\.connection\.id !== firstSnapshot\.connection\.id/);
  assert.match(postRoute, /googleDriveAccessTokenInMemory/);
  assert.doesNotMatch(postRoute, /googleDriveAccessToken\(/);
  assert.match(postRoute, /transaction\.auditEvent\.create/);
  assert.match(postRoute, /publicPermissionRemovalAllowed: false/);
  assert.match(postRoute, /permissionRevocations: 0/);
  assert.doesNotMatch(postRoute, /prisma\./);

  assert.match(route, /status: "PENDING"/);
  assert.match(route, /entitlementKey = "class-activity:"/);
  assert.match(permissions, /export async function findPreviouslyManagedDrivePermissionIds/);
  assert.match(permissions, /export function ensureGoogleDriveDirectReaderPermission/);
  assert.match(permissions, /export async function recordGoogleDrivePermissionGrant/);
  assert.match(permissions, /export async function recordGoogleDrivePermissionFailure/);
  assert.ok(permissions.includes("export async function findPreviouslyManagedDrivePermissionIds"));
  assert.ok(permissions.includes("export function ensureGoogleDriveDirectReaderPermission"));
  assert.ok(permissions.includes("export async function recordGoogleDrivePermissionGrant"));
  assert.ok(permissions.includes("export async function recordGoogleDrivePermissionFailure"));
  const transactionHelpersStart = permissions.indexOf("export async function findPreviouslyManagedDrivePermissionIds");
  const legacyRootWrapperStart = permissions.indexOf("async function recordDrivePermission", transactionHelpersStart);
  assert.ok(transactionHelpersStart >= 0 && legacyRootWrapperStart > transactionHelpersStart);
  const transactionHelpers = permissions.slice(transactionHelpersStart, legacyRootWrapperStart);
  assert.doesNotMatch(transactionHelpers, /prisma\\./);
  assert.match(transactionHelpers, /transaction\\.googleDriveFilePermission/);

  assert.match(permissions, /Never rewrite or downgrade a permission created outside SAGA/);
  assert.match(permissions, /role: "reader"/);
  assert.doesNotMatch(permissions, /role: "writer"|type: "anyone"/);

  const tokenRefresh = drive.slice(
    drive.indexOf("export async function googleDriveAccessTokenInMemory"),
    drive.indexOf("export async function googleDriveRequest")
  );
  assert.ok(tokenRefresh.includes("decryptGoogleToken(connection.encryptedRefreshToken)"));
  assert.doesNotMatch(tokenRefresh, /prisma\.|googleDriveConnection\.update/);
});


test("legacy FCU Drive retry locks the owner token row and refreshes only staged ledger metadata", () => {
  const route = read("src/app/api/tenant-management/google-drive-audit/legacy-pilot/route.ts");
  const snapshotStart = route.indexOf("async function readPilotGrantSnapshot");
  const snapshotEnd = route.indexOf("export async function GET", snapshotStart);
  const snapshot = route.slice(snapshotStart, snapshotEnd);
  const post = route.slice(route.indexOf("export async function POST"));

  assert.match(snapshot, /SELECT "id", "googleSubject", "googleEmail", "encryptedAccessToken"/);
  assert.match(snapshot, /FROM "GoogleDriveConnection"[\s\S]*?LIMIT 1[\s\S]*?FOR SHARE/);
  assert.match(snapshot, /ORDER BY e\."id"[\s\S]*?FOR SHARE OF e, student, identity/);
  assert.match(snapshot, /status: "PENDING"/);
  assert.match(snapshot, /googleEmail: normalizeEmail\(identity\.googleEmail\)/);
  assert.match(snapshot, /ownerGoogleSubject: connection\.googleSubject/);
  assert.match(snapshot, /recipientUserId: row\.studentUserId!/);
  assert.match(snapshot, /lastError: null/);
  assert.match(post, /Google Drive reader permission could not be provisioned\./);
  assert.doesNotMatch(post, /prisma\./);
});
