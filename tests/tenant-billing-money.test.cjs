const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const ts = require("typescript");

function loadTypeScript(relativePath) {
  const source = fs.readFileSync(path.join(__dirname, "..", relativePath), "utf8");
  const compiled = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 }
  }).outputText;
  const mod = { exports: {} };
  new Function("exports", "module", compiled)(mod.exports, mod);
  return mod.exports;
}

const { normalizePositivePhpAmount, addPhpAmounts, formatPhpAmount } = loadTypeScript("src/lib/money.ts");
const { isTenantBillingMaintenanceEnabled } = loadTypeScript("src/lib/tenant-billing-maintenance.ts");

test("PHP amount parser accepts decimal strings and returns canonical two-place values", () => {
  assert.equal(normalizePositivePhpAmount("1"), "1.00");
  assert.equal(normalizePositivePhpAmount("0.1"), "0.10");
  assert.equal(normalizePositivePhpAmount(" 499.9 "), "499.90");
  assert.equal(normalizePositivePhpAmount("10000000.00"), "10000000.00");
  assert.equal(normalizePositivePhpAmount("10000000"), "10000000.00");
});

test("PHP amount parser rejects non-string, zero, negative, exponent and sub-cent inputs", () => {
  for (const value of [499, null, undefined, "", "0", "0.00", "-1.00", "+1.00", "1.001", "1.000", "1e3", "01.00", "10000000.01", "999999999.00"]) {
    assert.equal(normalizePositivePhpAmount(value), null, String(value));
  }
});

test("PHP aggregation uses integer cents and never introduces binary floating-point drift", () => {
  assert.equal(addPhpAmounts(["0.10", "0.20", "499.99", "10000000.00"]), "10000500.29");
  assert.equal(addPhpAmounts([]), "0.00");
  assert.throws(() => addPhpAmounts(["1.001"]), /canonical two-decimal/);
});

test("PHP display formatting preserves the exact two decimal places", () => {
  assert.equal(formatPhpAmount("1234567.89"), "₱1,234,567.89");
  assert.equal(formatPhpAmount("10.00"), "₱10.00");
});

test("tenant billing maintenance gate is explicit and fail-open only when unset/false", () => {
  assert.equal(isTenantBillingMaintenanceEnabled({ TENANT_BILLING_MAINTENANCE: "true" }), true);
  assert.equal(isTenantBillingMaintenanceEnabled({ TENANT_BILLING_MAINTENANCE: "1" }), true);
  assert.equal(isTenantBillingMaintenanceEnabled({ TENANT_BILLING_MAINTENANCE: " TRUE " }), true);
  assert.equal(isTenantBillingMaintenanceEnabled({ TENANT_BILLING_MAINTENANCE: "false" }), false);
  assert.equal(isTenantBillingMaintenanceEnabled({}), false);
});

test("all tenant billing read/write paths and reminder cron honor the maintenance gate", () => {
  const files = [
    "src/app/api/tenant-management/schools/route.ts",
    "src/app/api/tenant-management/schools/[schoolId]/invoices/route.ts",
    "src/app/api/tenant-management/payments/export/route.ts",
    "src/app/api/cron/tenant-billing-reminders/route.ts"
  ];
  for (const file of files) {
    const source = fs.readFileSync(path.join(__dirname, "..", file), "utf8");
    assert.match(source, /isTenantBillingMaintenanceEnabled\(\)/, file);
  }
});

test("tenant billing reminder cron uses a transaction-local worker scope and sends email outside database transactions", () => {
  const route = fs.readFileSync(path.join(__dirname, "../src/app/api/cron/tenant-billing-reminders/route.ts"), "utf8");
  assert.match(route, /if \(!authorized\(request\)\)/);
  assert.match(route, /withTenantBillingReminderWorkerContextTransaction\(tx => tx\.tenantInvoice\.findMany/);
  assert.match(route, /withTenantBillingReminderWorkerContextTransaction\(tx =>[\s\S]*?tx\.tenantInvoiceReminder\.create/);
  assert.match(route, /withTenantBillingReminderWorkerContextTransaction\(tx =>[\s\S]*?tx\.tenantInvoiceReminder\.deleteMany/);
  assert.doesNotMatch(route, /prisma\.(?:tenantInvoice|tenantInvoiceReminder)/);
  assert.match(route, /await sendPortalEmail\(/);
  assert.match(route, /isTenantBillingMaintenanceEnabled\(\)/);
  const helper = fs.readFileSync(path.join(__dirname, "../src/lib/tenant-context.ts"), "utf8");
  assert.match(helper, /withTenantBillingReminderWorkerContextTransaction/);
  assert.match(helper, /"tenant-billing-reminder-cron-v1"/);
});


test("money crosses browser/API boundary as a string, never JavaScript Number", () => {
  const component = fs.readFileSync(path.join(__dirname, "../src/components/TenantManagement.tsx"), "utf8");
  const schoolsRoute = fs.readFileSync(path.join(__dirname, "../src/app/api/tenant-management/schools/route.ts"), "utf8");
  const invoicesRoute = fs.readFileSync(path.join(__dirname, "../src/app/api/tenant-management/schools/[schoolId]/invoices/route.ts"), "utf8");
  assert.doesNotMatch(component, /(?:amount|Amount):\s*Number\(/);
  assert.doesNotMatch(schoolsRoute, /amount:\s*z\.number/);
  assert.doesNotMatch(invoicesRoute, /amount:\s*z\.number/);
  assert.match(schoolsRoute, /new Prisma\.Decimal\(normalizedPaymentAmount!/);
  assert.match(invoicesRoute, /new Prisma\.Decimal\(normalizedAmount\)/);
  assert.match(invoicesRoute, /amount: updated\.amount\.toFixed\(2\)/);
});

test("Prisma schema and guarded migration use NUMERIC(12,2) with reference uniqueness", () => {
  const schema = fs.readFileSync(path.join(__dirname, "../prisma/schema.prisma"), "utf8");
  const migration = fs.readFileSync(path.join(__dirname, "../prisma/migrations/20261216120000_tenant_billing_decimal_precision/migration.sql"), "utf8");
  assert.match(schema, /model TenantPayment \{[\s\S]*?amount\s+Decimal\s+@db\.Decimal\(12, 2\)[\s\S]*?@@unique\(\[schoolId, reference\]\)/);
  assert.match(schema, /model TenantInvoice \{[\s\S]*?amount\s+Decimal\s+@db\.Decimal\(12, 2\)/);
  assert.match(migration, /ROUND\("amount"::numeric, 2\)/);
  assert.match(migration, /duplicate school\/reference groups/);
  assert.match(migration, /CREATE UNIQUE INDEX "TenantPayment_schoolId_reference_key"/);
  assert.match(migration, /TenantPayment_amount_range_check/);
  assert.match(migration, /TenantInvoice_amount_range_check/);
  assert.match(migration, /^BEGIN;/);
  assert.match(migration, /SET LOCAL lock_timeout = '5s'/);
  assert.match(migration, /COMMIT;\s*$/);
});


test("tenant invoice routes revalidate the platform manager and transact invoice/payment operations", () => {
  const route = fs.readFileSync(
    path.join(__dirname, "../src/app/api/tenant-management/schools/[schoolId]/invoices/route.ts"),
    "utf8"
  );
  const context = fs.readFileSync(
    path.join(__dirname, "../src/lib/tenant-context.ts"),
    "utf8"
  );

  assert.equal(route.split("withTenantManagerContextTransaction(").length - 1, 3);
  assert.ok(route.includes("configuredTenantManagerEmail()"));
  assert.match(route, /TenantManagerContextError/);
  assert.match(route, /function lockInvoiceSchool/);
  const lockInvoiceSchool = route.slice(route.indexOf("function lockInvoiceSchool"), route.indexOf("export async function GET"));
  assert.ok(lockInvoiceSchool.includes('FROM "School"') && lockInvoiceSchool.includes("FOR SHARE"));

  assert.match(route, /INVOICE_REQUEST_BODY_LIMIT = 2_048/);
  assert.ok(route.includes("readJsonBodyLimited(request, INVOICE_REQUEST_BODY_LIMIT)"));
  assert.match(route, /RequestBodyTooLargeError/);
  assert.match(route, /InvalidRequestBodyError/);
  assert.match(route, /status: 413/);
  assert.equal(route.includes("request.json()"), false);
  for (const model of ["school", "tenantInvoice", "tenantPayment"]) {
    assert.equal(route.includes(`prisma.${model}.`), false, `Unexpected root Prisma ${model} access`);
  }

  const patchStart = route.indexOf("export async function PATCH");
  const invoiceLock = route.indexOf('FROM "TenantInvoice"', patchStart);
  const paymentAdvisory = route.indexOf("pg_advisory_xact_lock", invoiceLock);
  const duplicateCheck = route.indexOf("transaction.tenantPayment.findFirst", paymentAdvisory);
  const invoiceUpdate = route.indexOf("transaction.tenantInvoice.updateMany", duplicateCheck);
  const paymentCreate = route.indexOf("transaction.tenantPayment.create", invoiceUpdate);
  const audit = route.indexOf("transaction.auditEvent.create", paymentCreate);
  assert.ok(
    patchStart >= 0 && invoiceLock > patchStart && paymentAdvisory > invoiceLock &&
    duplicateCheck > paymentAdvisory && invoiceUpdate > duplicateCheck &&
    paymentCreate > invoiceUpdate && audit > paymentCreate,
    "Payment transition must lock invoice/reference and commit invoice, payment and audit in order."
  );
  assert.match(route, /status: "ISSUED"/);
  assert.match(route, /INVOICE_NOT_ISSUED/);
  assert.match(route, /DUPLICATE_PAYMENT_REFERENCE/);
  assert.match(route, /INVOICE_CHANGED/);

  const invoiceCreate = route.indexOf("transaction.tenantInvoice.create");
  const invoiceAudit = route.indexOf("transaction.auditEvent.create", invoiceCreate);
  const mail = route.indexOf("await sendPortalEmail");
  assert.ok(invoiceCreate >= 0 && invoiceAudit > invoiceCreate && mail > invoiceAudit,
    "Invoice issue audit must commit before its notification email is sent.");

  assert.match(context, /export function withTenantManagerContextTransaction/);
  assert.match(context, /TenantManagerContextError/);
  assert.match(context, /FOR SHARE/);
  assert.match(context, /"disabledAt" IS NULL/);
  assert.ok(context.includes('AND "schoolId" = ${normalizedSchoolId}'));
  assert.match(context, /"emailVerifiedAt" IS NOT NULL/);
  assert.match(context, /configuredManagerEmail/);
  assert.match(context, /withTransactionLocalTenantContext/);
  assert.ok(context.includes("TENANT_CONTEXT_SETTING_NAMES.tenantManagerIdentity"));
  assert.match(context, /"tenant-manager-identity-bootstrap-v1"/);
  assert.match(context, /managerIdentityValid/);
  assert.ok(context.includes('WHERE "tenantManagerEmail" = ${normalizedConfiguredEmail}'));
  assert.match(context, /FOR SHARE/);

  const uniqueErrorMapping = route.indexOf('error.code === "P2002"');
  assert.ok(uniqueErrorMapping > patchStart,
    "Payment-reference uniqueness conflicts are mapped only in the invoice payment transition, not invoice creation.");
});


test("global school management validates the platform manager and transacts school/payment operations", () => {
  const route = fs.readFileSync(
    path.join(__dirname, "../src/app/api/tenant-management/schools/route.ts"),
    "utf8"
  );

  assert.equal((route.match(/withTenantManagerContextTransaction\(/g) || []).length, 3);
  assert.match(route, /configuredTenantManagerEmail\(\)/);
  assert.match(route, /TENANT_SCHOOL_REQUEST_BODY_LIMIT = 2_048/);
  assert.match(route, /readJsonBodyLimited\(request, TENANT_SCHOOL_REQUEST_BODY_LIMIT\)/);
  assert.match(route, /RequestBodyTooLargeError/);
  assert.match(route, /InvalidRequestBodyError/);
  assert.match(route, /status: 413/);
  assert.doesNotMatch(route, /request\.json\(\)/);
  assert.doesNotMatch(route, /prisma\./);

  const getStart = route.indexOf("export async function GET");
  const postStart = route.indexOf("export async function POST");
  const patchStart = route.indexOf("export async function PATCH");
  assert.ok(getStart >= 0 && postStart > getStart && patchStart > postStart);

  const getRoute = route.slice(getStart, postStart);
  assert.match(getRoute, /transaction\.school\.findMany/);
  assert.match(getRoute, /transaction\.\$queryRaw/);
  assert.match(getRoute, /transaction\.user\.groupBy/);
  assert.match(getRoute, /transaction\.subject\.groupBy/);
  assert.match(getRoute, /transaction\.tenantPayment\.groupBy/);
  assert.match(getRoute, /totalPayments/);
  assert.match(getRoute, /tenantPayments: school\.tenantPayments\.map/);

  const nameLock = route.indexOf("pg_advisory_xact_lock", postStart);
  const duplicateSchoolCheck = route.indexOf("transaction.school.findFirst", nameLock);
  const schoolCreate = route.indexOf("transaction.school.create", duplicateSchoolCheck);
  const initialInvitation = route.indexOf("transaction.tenantInvitation.create", schoolCreate);
  const schoolAudit = route.indexOf("transaction.auditEvent.create", initialInvitation);
  const invitationMail = route.indexOf("await sendPortalEmail", schoolAudit);
  assert.ok(nameLock > postStart && duplicateSchoolCheck > nameLock && schoolCreate > duplicateSchoolCheck &&
    initialInvitation > schoolCreate && schoolAudit > initialInvitation && invitationMail > schoolAudit,
    "New-school name uniqueness, School, invitation and audit must commit before the invitation email.");

  const schoolForUpdate = route.indexOf('FROM "School"', patchStart);
  const paymentLock = route.indexOf("pg_advisory_xact_lock", schoolForUpdate);
  const paymentDuplicate = route.indexOf("transaction.tenantPayment.findFirst", paymentLock);
  const schoolUpdate = route.indexOf("transaction.school.update", paymentDuplicate);
  const paymentCreate = route.indexOf("transaction.tenantPayment.create", schoolUpdate);
  const patchAudit = route.indexOf("transaction.auditEvent.create", paymentCreate);
  assert.ok(patchStart >= 0 && schoolForUpdate > patchStart && route.indexOf("FOR UPDATE", schoolForUpdate) > schoolForUpdate &&
    paymentLock > schoolForUpdate && paymentDuplicate > paymentLock && schoolUpdate > paymentDuplicate &&
    paymentCreate > schoolUpdate && patchAudit > paymentCreate,
    "Subscription, payment and audit changes must run after the locked School and payment-reference checks.");
  assert.match(route, /SELF_SUSPEND_NOT_ALLOWED/);
  assert.match(route, /DUPLICATE_PAYMENT_REFERENCE/);
  assert.match(route, /new Prisma\.Decimal\(normalizedPaymentAmount!/);
});


test("tenant activity history and payment CSV export use validated transaction clients", () => {
  const activity = fs.readFileSync(
    path.join(__dirname, "../src/app/api/tenant-management/schools/[schoolId]/activity/route.ts"),
    "utf8"
  );
  const paymentExport = fs.readFileSync(
    path.join(__dirname, "../src/app/api/tenant-management/payments/export/route.ts"),
    "utf8"
  );

  const activityQuery = activity.slice(
    activity.indexOf("async function listSchoolActivity"),
    activity.indexOf("export async function GET")
  );
  assert.match(activityQuery, /transaction\.auditEvent\.findMany/);
  assert.match(activityQuery, /actor: \{ schoolId \}/);
  assert.match(activityQuery, /entity: \{ not: "score" \}/);
  assert.match(activityQuery, /entityId: schoolId/);
  assert.match(activityQuery, /pageSize \+ 1/);
  assert.match(activityQuery, /orderBy: \[\{ createdAt: "desc" \}, \{ id: "desc" \}\]/);

  const activityGet = activity.slice(activity.indexOf("export async function GET"));
  assert.match(activityGet, /requireSchoolAdmin\(schoolId\)/);
  assert.match(activityGet, /withSchoolPrincipalContextTransaction/);
  assert.match(activityGet, /withTenantManagerContextTransaction/);
  assert.match(activityGet, /isSchoolAdmin: true/);
  assert.match(activityGet, /configuredTenantManagerEmail\(\)/);
  assert.match(activityGet, /lockActivitySchool/);
  assert.match(activityGet, /listSchoolActivity\(transaction, schoolId, parsed\.data\.page\)/);
  assert.doesNotMatch(activity, /prisma\./);
  assert.match(activity, /function lockActivitySchool/);
  assert.match(activity, /FOR SHARE/);
  assert.match(activity, /SchoolPrincipalContextError/);
  assert.match(activity, /TenantManagerContextError/);

  const exportGet = paymentExport.slice(paymentExport.indexOf("export async function GET"));
  assert.match(exportGet, /requireTenantManager\(\)/);
  assert.match(exportGet, /withTenantManagerContextTransaction/);
  assert.match(exportGet, /configuredTenantManagerEmail\(\)/);
  assert.match(exportGet, /transaction\.tenantPayment\.findMany/);
  assert.match(exportGet, /take: 10001/);
  assert.match(exportGet, /rows\.length > 10000/);
  assert.match(exportGet, /status: 413/);
  assert.match(exportGet, /transaction\.\$queryRaw/);
  assert.match(exportGet, /FROM "School"[\s\S]*?FOR SHARE/);
  assert.match(exportGet, /csvCell/);
  assert.match(exportGet, /new Response\("\\uFEFF" \+ contents/);
  assert.match(exportGet, /text\/csv; charset=utf-8/);
  assert.match(exportGet, /Cache-Control.*private, no-store/);
  assert.match(exportGet, /X-Content-Type-Options.*nosniff/);
  assert.doesNotMatch(exportGet, /prisma\./);
  assert.match(exportGet, /TenantManagerContextError/);
  assert.match(exportGet, /SCHOOL_NOT_FOUND/);
});
