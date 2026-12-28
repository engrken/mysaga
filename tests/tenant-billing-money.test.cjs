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


test("tenant invoice and payment export use a locked platform-manager transaction", () => {
  const helper = fs.readFileSync(path.join(__dirname, "../src/lib/tenant-manager-transaction.ts"), "utf8");
  const invoices = fs.readFileSync(
    path.join(__dirname, "../src/app/api/tenant-management/schools/[schoolId]/invoices/route.ts"),
    "utf8"
  );
  const exportRoute = fs.readFileSync(
    path.join(__dirname, "../src/app/api/tenant-management/payments/export/route.ts"),
    "utf8"
  );

  assert.ok(helper.includes("withTenantManagerAuthorizationTransaction"));
  assert.ok(helper.includes("configuredTenantManagerEmail()"));
  assert.ok(helper.includes("FOR SHARE"));
  assert.ok(helper.includes("TENANT_MANAGER_TRANSACTION_OPTIONS"));
  assert.ok(helper.includes("TenantManagerAuthorizationError"));

  assert.equal(invoices.split("withTenantManagerAuthorizationTransaction(").length - 1, 3);
  assert.ok(!invoices.includes("prisma.tenantInvoice."));
  assert.ok(invoices.includes("readJsonBodyLimited(request, INVOICE_REQUEST_BODY_LIMIT)"));
  assert.ok(invoices.includes("INVOICE_REQUEST_BODY_LIMIT = 2_048"));
  assert.ok(invoices.includes("RequestBodyTooLargeError"));
  assert.ok(invoices.includes("InvalidRequestBodyError"));
  assert.ok(invoices.includes("SCHOOL_NOT_FOUND"));

  const invoicePatch = invoices.slice(invoices.indexOf("export async function PATCH"));
  const schoolLockCall = invoicePatch.indexOf("lockBillingSchool(transaction, schoolId)");
  const invoiceRowLock = invoicePatch.indexOf('FROM "TenantInvoice"');
  const referenceLock = invoicePatch.indexOf("pg_advisory_xact_lock", invoiceRowLock);
  const duplicatePaymentRead = invoicePatch.indexOf('FROM "TenantPayment"', referenceLock);
  const paymentWrite = invoicePatch.indexOf("transaction.tenantPayment.create", duplicatePaymentRead);
  const auditWrite = invoicePatch.indexOf("transaction.auditEvent.create", paymentWrite);
  assert.ok(schoolLockCall >= 0 && invoiceRowLock > schoolLockCall &&
    referenceLock > invoiceRowLock && duplicatePaymentRead > referenceLock &&
    paymentWrite > duplicatePaymentRead && auditWrite > paymentWrite,
    "Invoice payment status, duplicate reference check, payment and audit must be serialized in one manager transaction.");
  assert.ok(invoicePatch.includes("FOR UPDATE"));
  assert.ok(invoicePatch.includes("tenant-payment-reference:"));

  const invoicePost = invoices.slice(invoices.indexOf("export async function POST"));
  assert.ok(invoicePost.indexOf("transaction.tenantInvoice.create") <
    invoicePost.indexOf("await sendPortalEmail"),
    "Invoice email delivery must remain after the committed invoice/audit transaction.");

  assert.ok(exportRoute.includes("withTenantManagerAuthorizationTransaction"));
  assert.ok(!exportRoute.includes("prisma.tenantPayment."));
  assert.ok(exportRoute.includes("transaction.tenantPayment.findMany"));
  assert.ok(exportRoute.includes("FOR SHARE"));
  assert.ok(exportRoute.includes("take: 10_001"));
  assert.ok(exportRoute.includes("rows.length > 10_000"));
});

test("invoice payment marking and school billing payments share reference serialization", () => {
  const invoices = fs.readFileSync(
    path.join(__dirname, "../src/app/api/tenant-management/schools/[schoolId]/invoices/route.ts"),
    "utf8"
  );
  const schools = fs.readFileSync(path.join(__dirname, "../src/app/api/tenant-management/schools/route.ts"), "utf8");

  const invoicePatch = invoices.slice(invoices.indexOf("export async function PATCH"));
  assert.ok(invoicePatch.includes('tenant-payment-reference:${schoolId}'));
  assert.ok(invoicePatch.includes("pg_advisory_xact_lock"));

  const schoolPatch = schools.slice(schools.indexOf("export async function PATCH"));
  assert.ok(schoolPatch.includes("withTenantManagerAuthorizationTransaction"));
  assert.ok(schoolPatch.includes("readJsonBodyLimited(request, SCHOOL_BILLING_REQUEST_BODY_LIMIT)"));
  assert.ok(schoolPatch.includes("SCHOOL_BILLING_REQUEST_BODY_LIMIT = 4_096"));
  const schoolLock = schoolPatch.indexOf('FROM "School"');
  const referenceLock = schoolPatch.indexOf("pg_advisory_xact_lock");
  const duplicateRead = schoolPatch.indexOf('FROM "TenantPayment"', referenceLock);
  const paymentWrite = schoolPatch.indexOf("transaction.tenantPayment.create", duplicateRead);
  const auditWrite = schoolPatch.indexOf("transaction.auditEvent.create", paymentWrite);
  assert.ok(schoolLock >= 0 && referenceLock > schoolLock && duplicateRead > referenceLock &&
    paymentWrite > duplicateRead && auditWrite > paymentWrite,
    "Direct school billing payments must lock the school and share invoice reference serialization.");
  assert.ok(schoolPatch.includes('tenant-payment-reference:${schoolId}'));
  assert.ok(schoolPatch.includes("CANNOT_SUSPEND_MANAGER_SCHOOL"));
});