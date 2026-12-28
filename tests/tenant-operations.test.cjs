const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const ts = require("typescript");

const source = fs.readFileSync(path.join(__dirname, "../src/lib/tenant-operations.ts"), "utf8");
const compiled = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 }
}).outputText;
const mod = { exports: {} };
new Function("exports", "module", compiled)(mod.exports, mod);
const { daysUntil, tenantHealth, csvCell } = mod.exports;

const base = {
  isActive: true, subscriptionStatus: "ACTIVE",
  subscriptionExpiresAt: "2027-01-15T00:00:00.000Z",
  teacherCount: 2, verifiedTeacherCount: 2, classCount: 4
};

test("subscription expiry uses Philippine-local calendar days", () => {
  assert.equal(daysUntil("2026-11-13T00:00:00.000Z", "2026-11-13"), 0);
  assert.equal(daysUntil("2026-11-14T00:00:00.000Z", "2026-11-13"), 1);
  assert.equal(daysUntil("2026-11-12T00:00:00.000Z", "2026-11-13"), -1);
  assert.equal(daysUntil(null, "2026-11-13"), null);
});

test("school health distinguishes active, expiring and expired dates", () => {
  assert.deepEqual(tenantHealth(base, "2026-11-13"), { level: "good", label: "Operational" });
  assert.deepEqual(tenantHealth({ ...base, subscriptionExpiresAt: "2026-11-25T00:00:00.000Z" }, "2026-11-13"), { level: "warning", label: "Expires in 12d" });
  assert.deepEqual(tenantHealth({ ...base, subscriptionExpiresAt: "2026-11-13T00:00:00.000Z" }, "2026-11-13"), { level: "warning", label: "Expires today" });
  assert.deepEqual(tenantHealth({ ...base, subscriptionExpiresAt: "2026-11-12T00:00:00.000Z" }, "2026-11-13"), { level: "danger", label: "Expiry date passed" });
});

test("school health highlights setup and verified teacher onboarding gaps", () => {
  assert.equal(tenantHealth({ ...base, teacherCount: 0 }, "2026-11-13").label, "Needs first teacher");
  assert.equal(tenantHealth({ ...base, verifiedTeacherCount: 0 }, "2026-11-13").label, "Verify teacher accounts");
  assert.equal(tenantHealth({ ...base, classCount: 0 }, "2026-11-13").label, "No classes created");
  assert.deepEqual(tenantHealth({ ...base, subscriptionStatus: "PAST_DUE", isActive: false }, "2026-11-13"), { level: "danger", label: "Past due · Inactive" });
  assert.equal(tenantHealth({ ...base, subscriptionStatus: "SUSPENDED", isActive: false }, "2026-11-13").label, "Suspended");
});

test("CSV export neutralizes formula input and escapes quotes and line breaks", () => {
  assert.equal(csvCell('School "Alpha"'), '"School ""Alpha"""');
  assert.equal(csvCell("=HYPERLINK(\"unsafe\")"), '"\'=HYPERLINK(""unsafe"")"');
  assert.equal(csvCell(" +SUM(1,2)"), '"\' +SUM(1,2)"');
  assert.equal(csvCell("@SUM(1,2)"), '"\'@SUM(1,2)"');
  assert.equal(csvCell("hello\nworld"), '"hello\nworld"');
  assert.equal(csvCell(null), '""');
  assert.equal(csvCell(499), '"499"');
});


test("school settings routes bind profile reads and writes to revalidated admin transactions", () => {
  const route = fs.readFileSync(
    path.join(__dirname, "../src/app/api/tenant-management/schools/[schoolId]/settings/route.ts"),
    "utf8"
  );
  const schoolCreation = fs.readFileSync(
    path.join(__dirname, "../src/app/api/tenant-management/schools/route.ts"),
    "utf8"
  );

  assert.match(route, /export async function GET/);
  assert.match(route, /export async function PATCH/);
  assert.equal((route.match(/withSchoolSettingsAdminTransaction\(/g) || []).length, 2);
  assert.match(route, /withSchoolPrincipalContextTransaction/);
  assert.match(route, /isSchoolAdmin: true/);
  assert.match(route, /SCHOOL_ADMIN_ACCESS_REVOKED/);
  assert.match(route, /TENANT_MANAGER_ACCESS_REVOKED/);
  assert.match(route, /configuredTenantManagerEmail\(\)/);
  assert.match(route, /FOR SHARE/);
  assert.match(route, /lockSchoolForSettings/);

  assert.match(route, /SETTINGS_REQUEST_BODY_LIMIT = 2_048/);
  assert.match(route, /readJsonBodyLimited\(request, SETTINGS_REQUEST_BODY_LIMIT\)/);
  assert.match(route, /RequestBodyTooLargeError/);
  assert.match(route, /InvalidRequestBodyError/);
  assert.match(route, /status: 413/);
  assert.doesNotMatch(route, /request\.json\(\)/);

  const nameLock = route.indexOf("pg_advisory_xact_lock");
  const duplicateCheck = route.indexOf("transaction.school.findFirst", nameLock);
  const update = route.indexOf("transaction.school.update", duplicateCheck);
  const audit = route.indexOf("transaction.auditEvent.create", update);
  assert.ok(nameLock >= 0 && duplicateCheck > nameLock && update > duplicateCheck && audit > update,
    "School name serialization, duplicate check, profile update and audit must run in transaction order.");
  assert.ok(route.includes("hashtext(${name.toLowerCase()})"));
  assert.ok(schoolCreation.includes("hashtext(${normalizedName.toLowerCase()})"),
    "School profile changes must share the new-school creation advisory lock.");
  assert.doesNotMatch(route, /prisma\.school\.(findUnique|findFirst|update)/);
});

test("school activity history is read only in a revalidated tenant transaction", () => {
  const route = fs.readFileSync(
    path.join(__dirname, "../src/app/api/tenant-management/schools/[schoolId]/activity/route.ts"),
    "utf8"
  );
  const getStart = route.indexOf("export async function GET");
  const helperEnd = route.indexOf("function activityAuthorizationFailure", getStart);
  assert.ok(getStart >= 0 && helperEnd > getStart);
  const getRoute = route.slice(getStart, helperEnd);

  assert.ok(getRoute.includes("requireSchoolAdmin(schoolId)"));
  assert.ok(getRoute.includes("withSchoolActivityReadTransaction"));
  assert.ok(!getRoute.includes("prisma."));
  assert.ok(!getRoute.includes("tenantManagerIdentity"));
  assert.ok(getRoute.includes("transaction.auditEvent.findMany"));

  assert.ok(route.includes("withSchoolPrincipalContextTransaction"));
  assert.ok(route.includes("isSchoolAdmin: true"));
  assert.ok(route.includes("TENANT_MANAGER_ACCESS_REVOKED"));
  assert.ok(route.includes("configuredTenantManagerEmail()"));
  assert.ok(route.includes("FOR SHARE"));
  assert.ok(route.includes("activityAuthorizationFailure"));

  assert.ok(route.includes('entity: "school", entityId: schoolId'));
  assert.ok(route.includes('entity: { not: "score" }'));
  assert.ok(route.includes("skip: (parsed.data.page - 1) * pageSize"));
  assert.ok(route.includes("take: pageSize + 1"));
  assert.ok(route.includes("events: rows.slice(0, pageSize)"));
  assert.ok(route.includes("hasMore: rows.length > pageSize"));

  // Activity is retained for platform-manager review even if a school becomes inactive.
  assert.ok(route.includes("An inactive school's history remains visible"));
  assert.ok(!route.includes("subscriptionStatus !== \"ACTIVE\""));
});
