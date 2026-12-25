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
