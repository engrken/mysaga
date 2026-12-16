# Cycle 5 — Revenue foundations and school onboarding: audit and implementation checkpoint

**Audit date:** 16 December 2026  
**Tracking:** [Issue #310 — Cycle 5 Phase A audit](https://github.com/engrken/mysaga/issues/310)  
**Production baseline reviewed:** `main` / PR #306 at `cc70b385c534ad9322b1887534f0fd543566a0eb`  
**Audit method:** Read-only repository source, schema, migration and test inspection.  
**Status:** Repository audit and read-only Production data Gate A completed. Owner approved Gate B/C implementation on 16 December 2026. Decimal application/schema changes are prepared in PR #312 but remain unmerged and not deployed; Production still uses the old Float schema until the gated cutover.

## 1. Executive findings

SAGA already has the core of a manual school billing workflow: school plans, teacher/class/student-seat limits, subscription activation and expiry, manual payment entries, invoices, email notices and CSV export. It does not automatically charge a school or use a hosted payment provider in the audited flow.

The most important correctness issue is monetary storage. Both `TenantPayment.amount` and `TenantInvoice.amount` are Prisma `Float` fields backed by PostgreSQL `DOUBLE PRECISION`. Inputs pass through JavaScript `Number`; the UI's `step="0.01"` is not a substitute for strict API validation. Database aggregation, invoice settlement, display formatting and CSV export therefore need a coherent exact-decimal contract before any automated checkout, tax, refunds or revenue reconciliation is considered.

The second risk area is the payment ledger's relationship to invoices. Invoice settlement creates a payment entry in the same transaction as the invoice status change, but the payment model has no `invoiceId` foreign key. A note and a reference string are currently used to describe the relationship. Duplicate-reference detection is an application-level lookup, not a database uniqueness guarantee.

The plan entitlements are centralized and actively enforced at several important write paths. The subscription gate is implemented in multiple authentication/onboarding paths, however, and its exact behavior should be reconciled before automating renewal or suspension decisions.

## 2. Verified implementation inventory

| Area | Current implementation | Source |
|---|---|---|
| School plan catalogue | `FREE`, `PREMIUM`, `ENTERPRISE`; limits are 1/10/500, 10/50/5,000 and 1,000/10,000/100,000 teachers/classes/student-class seats respectively | `src/lib/plans.ts` |
| Teacher cap | Teacher registration checks the selected school's teacher count against the plan inside the account-creation transaction | `src/app/api/auth/register/route.ts` |
| Class cap | Teacher class creation checks the school's class count for the selected academic year against the plan limit | `src/app/api/teacher/subjects/route.ts` |
| Student-seat cap | Verified student enrollment checks total enrollment seats for the school's academic year | `src/lib/class-enrollment.ts`; class-roster update route |
| Subscription fields | School has `plan`, `isActive`, text `subscriptionStatus`, and nullable `subscriptionExpiresAt` | `prisma/schema.prisma` |
| School workspace creation | Tenant manager creates school and initial `SCHOOL_ADMIN` invitation in one transaction; the invitation expires in seven days. Billing email uses the supplied address or falls back to initial admin email | `src/app/api/tenant-management/schools/route.ts` |
| Teacher/admin invitations | Tenant management supports invitations, role selection and revocation; invitation links are single-use and time-limited | `src/components/TenantManagement.tsx`; tenant invitation routes/models |
| Plan/status changes | Tenant manager can manually set plan, subscription status and paid-through date; status changes update `isActive` and are audited. A payment object is optional, so plan changes are not technically conditioned on an invoice being settled or a payment being recorded | `src/app/api/tenant-management/schools/route.ts` |
| Manual direct payment | Optional payment record can be added when saving school settings; reference is checked against existing entries for the same school | `src/app/api/tenant-management/schools/route.ts` |
| Manual invoice creation | Invoice is created transactionally with an audit event; email is sent after commit | `src/app/api/tenant-management/schools/[schoolId]/invoices/route.ts` |
| Invoice settlement | An `ISSUED` invoice can be marked `PAID` or `VOID`; marking paid creates a payment-ledger entry in the same transaction | `src/app/api/tenant-management/schools/[schoolId]/invoices/route.ts` |
| Reminders | Daily Vercel cron at 09:00 invokes the tenant billing reminder route; reminder rows are unique by invoice and reminder offset | `vercel.json`; `src/app/api/cron/tenant-billing-reminders/route.ts`; Prisma schema |
| Payment export | Payment history can be exported as CSV, with an optional school filter and a 10,000-row safety limit | `src/app/api/tenant-management/payments/export/route.ts` |
| Displayed price | Tenant management currently displays Premium at **₱499 per school/month**, and Pro/Enterprise as agreement-based. This is a UI string, not a centralized product-price catalogue or checkout contract | `src/components/TenantManagement.tsx` |

### 2.1 Plan enforcement

The three plan limits are centralized in `src/lib/plans.ts`, reducing the risk of different limits being hard-coded across routes. Repository inspection confirms checks in teacher registration, class creation and student enrollment. The UI also displays the current limits to the tenant manager.

The limits are entitlements, not a billing engine. They do not define a storage allowance, metered usage, renewal payment, paid-feature catalogue or automated plan transition. Do not increase limits until school usage and support/storage cost have been reviewed.

### 2.2 Subscription and access gates

The school model has both `isActive` and `subscriptionStatus`; the status is stored as `String`, while the tenant-management API validates the known values `ACTIVE`, `PAST_DUE`, `SUSPENDED` and `CANCELLED`.

The standard password-login and Google sign-in entry paths deny an inactive school, a non-`ACTIVE` subscription status, or an expired `subscriptionExpiresAt`. Some account-registration preflight paths appear to check only `isActive` (and, for student registration, that the school has a teacher). This may be intentional because account creation and login are separate phases, but the policy is duplicated and should be normalized before a payment event can automatically change subscription access.

**Required follow-up:** centralize the school access decision in a shared policy helper and add positive/negative tests for password login, Google sign-in, teacher registration, student registration, invitation acceptance and class invitation join. This is a design/test task; this audit does not change any access policy.

## 3. Baseline monetary data-flow and correctness risks (pre-implementation)

### 3.1 Storage

- `TenantPayment.amount` is declared `Float` in `prisma/schema.prisma`; migration `20261108000900_tenant_management_and_remove_registrar` creates the column as `DOUBLE PRECISION`.
- `TenantInvoice.amount` is declared `Float`; migration `20261118000100_tenant_workspaces_billing` creates it as `DOUBLE PRECISION`.
- The invoice status enum is `ISSUED`, `PAID`, `VOID`. The invoice model has no paid-balance or partial-payment allocation field.
- The payment model has no invoice foreign key. The invoice settlement path currently records the invoice number in the payment reference when no external reference is provided, and writes an invoice description in the note.

### 3.2 Input and transport

- Payment and invoice route schemas accept positive JSON numbers up to PHP 10,000,000; they do not enforce a maximum of two fractional digits at the API boundary.
- The browser stores amount text in component state, uses number inputs with `step="0.01"`, then converts values with `Number(...)` before sending JSON.
- Browser step validation helps ordinary form use but can be bypassed by a direct API request. Number conversion also discards the user's exact decimal string before server validation.

### 3.3 Calculations and output

- Lifetime school receipts are aggregated using Prisma `_sum.amount` on the floating-point payment column.
- The administration screen formats amounts with `Intl.NumberFormat` and two maximum fractional digits. Invoice and reminder email bodies use `toFixed(2)`.
- CSV export serializes the payment amount from the database result. A stable decimal-string output contract is not documented.
- Invoice settlement copies the invoice amount into the payment ledger atomically, which is a useful invariant to retain.
- Payment reference duplicate checks use `findFirst` inside a transaction. The Prisma model has no `@@unique([schoolId, reference])` constraint. Concurrent submissions can therefore require a database-level idempotency safeguard; existing duplicate data must be audited before adding one.

### 3.4 Known unknowns

No production financial rows were queried for this audit. It is not yet known whether stored payment or invoice amounts contain more than two meaningful decimal places, whether there are duplicate school/reference pairs, or whether any historical values fall outside the current API maximum. Do not assume existing values are safe to round.

The current focused `tests/tenant-operations.test.cjs` file covers subscription-date helpers, tenant health labels and CSV escaping. It does not provide tests for exact-cent amount parsing, monetary aggregation or invoice-to-payment reconciliation. Broader route-level money coverage should be inventoried as implementation begins.

## 4. Production data audit results — read-only (16 December 2026)

**Target verified:** Neon project `mysaga-db`; default Production branch `main` (`br-withered-sky-b324zlc3`); database `neondb`; AWS `aws-ap-southeast-1`. The project had two branches at the time of inspection: Production `main` and the pre-existing backup branch. No branch was created.

**Method:** Three aggregate-only `SELECT` queries against `public."TenantPayment"` and `public."TenantInvoice"`. The queries returned counts, sums and quality flags only. They did not select school IDs, invoice numbers, payment references, names, billing contacts or notes.

| Production check | TenantPayment | TenantInvoice |
|---|---:|---:|
| Rows | 0 | 0 |
| Non-finite amounts (NaN / +/-Infinity) | 0 | 0 |
| Negative amounts | 0 | 0 |
| Zero amounts | 0 | 0 |
| Amounts above current ₱10,000,000 API cap | 0 | 0 |
| Meaningful precision beyond 2 decimal places (threshold > ₱0.000001) | 0 | 0 |
| Raw amount total | ₱0.00 | ₱0.00 |
| Sum if rounded to 2 decimal places | ₱0.00 | ₱0.00 |
| Aggregate absolute rounding delta | ₱0.00 | ₱0.00 |

**Reference and reconciliation results:**
- Payment rows: 0; missing/blank references: 0.
- Duplicate nonblank `(schoolId, reference)` groups: 0; excess duplicate rows: 0.
- Invoices: 0 issued, 0 paid, 0 void; outstanding and paid invoice totals are both ₱0.00.
- Paid invoices without a linked ledger row: 0.
- Paid invoices with multiple linked ledger rows: 0.
- Paid invoice/payment total or currency mismatches: 0.
- Issued invoices with a payment-ledger entry: 0.
- Payment rows carrying an unmatched invoice-note marker: 0.

**Interpretation:** These billing tables are empty in the inspected Production database. There are no historic payment or invoice amounts to backfill, round, or reconcile on this branch at this time. This is not evidence that binary floating-point storage is safe for future payments; the existing schema remains `DOUBLE PRECISION` and still needs a fixed-precision design before new financial records are accepted.

**Migration implication:** A conversion of the two currently empty columns should not require a historical row-by-row reconciliation on this Production branch. It still requires a reviewed migration and deployment plan because the live application and any older code instance may be using the existing Prisma `Float` contract. Do not assume a type-only database change is automatically backward-compatible. Check the pre-existing backup branch separately only if it is part of the approved recovery plan; this production audit did not query or alter it.

**Safety confirmation:** The audit used `SELECT` statements only. No SQL write, schema operation, migration, branch creation, data export or PII retrieval occurred.

## 5. Fixed-precision design — selected and implemented in PR #312 (NOT MERGED / NOT DEPLOYED)

The selected contract is PostgreSQL `NUMERIC(12,2)` / Prisma `Decimal @db.Decimal(12,2)` for both PHP amount columns. The existing API ceiling of **₱10,000,000.00 per record** is retained even though the database column has additional representational headroom. The current manual routes create PHP records only; no currency/pricing policy or plan amount is changed.

Implemented in PR #312:
1. Keep payment and invoice amount values as decimal strings from browser input through JSON API requests. No JavaScript `Number(...)` conversion occurs on those money inputs.
2. Accept positive canonical decimal strings with no more than two fractional digits. Reject numeric JSON values, exponent notation, signs, zero/negative values, malformed/leading-zero forms, sub-cent values and values above ₱10,000,000.00.
3. Construct `Prisma.Decimal` server-side and use integer-cent `BigInt` for dashboard lifetime-receipt aggregation. Display formatting groups the peso portion as a `BigInt`; it does not calculate through binary floating point.
4. Return canonical two-place strings in school payment summaries, recent payment lists and invoice JSON. CSV and invoice/reminder emails use `toFixed(2)` on Prisma Decimal values.
5. Preserve the existing atomic invoice-settlement transaction: the payment ledger amount comes directly from the invoice Decimal. The existing `PAID` / `VOID` model remains single-settlement; partial payments/installments are not introduced.
6. Add a database-enforced school-scoped unique `(schoolId, reference)` index. Multiple NULL references remain allowed; application validation trims blank optional references to NULL. The migration aborts if a non-NULL blank reference or duplicate group appears before cutover.
7. Add database checks retaining the current positive amount and ₱10,000,000.00 ceiling. The migration verifies range and two-decimal tolerance before altering either column, and does not silently round unexpected values.

A direct `TenantPayment.invoiceId` relation is intentionally deferred. It needs a separately reviewed reconciliation/backfill policy for any data created before the cutover; the current invoice-note/reference behavior is preserved for this milestone.

## 6. Safe data audit and migration sequence

### Gate A — read-only Production data audit (COMPLETED 16 December 2026)

The owner approved the bounded Neon Production read. The aggregate-only audit returned zero payment rows and zero invoice rows. It therefore found no historical amounts, duplicate references or invoice/payment records to reconcile. Exact results are in section 4. Do not repeat this audit unchanged unless billing rows may have been created since it ran.

### Gate B — migration design and recovery (OWNER APPROVED 16 DECEMBER 2026; NOT APPLIED)

The owner approved proceeding with the controlled cutover design and the current PHP amount policy. The previously completed audit can become stale as soon as the live application records an invoice or payment. A fresh aggregate-only precondition audit remains mandatory after billing maintenance is active and immediately before DDL.

**Cutover sequence**
1. Set the Production Vercel environment variable `TENANT_BILLING_MAINTENANCE=true` and deploy the maintenance-gate release first. The gate returns HTTP 503 for tenant billing directory/plan reads and writes, invoice GET/POST/PATCH and payment CSV export. The invoice-reminder cron exits without querying invoices or sending mail. School learning, student/teacher authentication, classes, grades, LMS and academic routes do not use this flag. School workspace creation and nonbilling profile/invitation endpoints remain separately available.
2. Verify the maintenance response on each gated route and verify academic workflows remain available. Keep the flag enabled throughout schema and application cutover.
3. Re-run aggregate preconditions on Production main: row counts; non-finite, negative, zero and above-cap values; precision beyond two decimals using the approved tolerance; duplicate and blank references; currency distribution; invoice states; and invoice/ledger reconciliation. Abort if anything unexpected appears. Do not export row-level identifiers or silently round records.
4. Apply migration `20261216120000_tenant_billing_decimal_precision`. It runs inside an explicit transaction with a 5-second lock timeout, rechecks amount range and precision, rejects duplicate school/reference pairs and blank references, alters both columns to `NUMERIC(12,2)`, adds amount-range checks and adds the unique school/reference index. The exact SQL is exercised by the PostgreSQL 16 isolated-schema integration test in CI. The migration must fail atomically on any failed precondition.
5. Deploy the Decimal-aware app while maintenance remains enabled. The Prisma schema, route input validation, API serialization, dashboard totals, CSV and reminder/invoice email paths use the Decimal contract.
6. Validate the deployed column types and constraints, compare aggregate row counts and totals with the pre-cutover audit, and run bounded non-production fixture tests for invoice creation, one-time settlement, duplicate-reference conflict and export formatting.
7. Only after verification, unset `TENANT_BILLING_MAINTENANCE` (or set it to `false`) and deploy the re-enable release. Monitor the first manually recorded invoice/payment pair. Automated checkout and payment-provider work remain outside this milestone.

**Rollback/recovery**
- If the migration fails, leave billing maintenance active and keep the prior deployment. Do not attempt a speculative reverse cast.
- If the Decimal-aware app fails after DDL, keep billing actions gated and fix forward or restore from a verified current recovery point after checking writes made since cutover.
- A reverse cast from `NUMERIC` to `DOUBLE PRECISION` is not guaranteed to preserve exact monetary values.
- The old 4 December backup branch is not a current point-in-time rollback. Do not use it as a substitute for a verified, fresh recovery point.

**Decisions fixed for this milestone:** PHP-only manual entries; current per-record cap retained at ₱10,000,000.00; positive amounts with at most two decimal places; school-scoped unique nonblank references; optional invoice relation deferred; no partial-payment allocation model.

### Gate C — application implementation (PREPARED IN PR #312; NOT MERGED / NOT DEPLOYED)

- Prisma payment/invoice fields changed in the branch to `Decimal @db.Decimal(12,2)`; matching migration added.
- Decimal-string request validation and server-side Prisma Decimal creation added.
- JSON/CSV/email serialization and dashboard receipt aggregation updated.
- Maintenance gate applied to tenant billing routes, payment export and invoice reminder cron.
- Regression tests cover amount boundaries, exact-cent aggregation, formatting, API string contracts, schema safeguards and maintenance-route coverage. A PostgreSQL 16 integration script (`scripts/validate-tenant-billing-migration.mjs`) exercises the actual SQL migration against isolated disposable schemas, including successful conversion, NULL-reference behavior, unique/range checks and atomic rollback for sub-cent/duplicate/blank-reference preconditions. The Google Chat CI workflow runs this test against its ephemeral PostgreSQL service.
- Release metadata is prepared as `v0.57.0-beta.1` in `package.json`, `package-lock.json` and `src/data/releases.json`; the global footer will identify the deployed commit automatically when the Production build is available.
- The code has not been merged or deployed, and the migration has not been run against Neon. Production remains unchanged until the owner approves the release cutover.

## 7. School onboarding checklist

This checklist reflects the existing workflow and highlights what support/operations should verify:

1. **Create workspace:** tenant manager enters official school name, short name, initial administrator email and optional billing email. The workspace is created with the schema defaults (FREE plan, active status and no expiry).
2. **Set the billing contact:** confirm that the billing address is monitored. If omitted at creation, the current route falls back to the initial administrator email.
3. **Initial administrator:** deliver the single-use invitation; it expires after seven days. If email delivery fails, the UI returns a secure invitation URL for controlled manual delivery.
4. **Complete school profile:** confirm portal name, branding, privacy controller/contact and privacy policy URL.
5. **Set plan deliberately:** verify the plan, active status and paid-through date in tenant management. Manual plan activation must be supported by an approved commercial decision and audit trail.
6. **Invite faculty:** issue teacher/school-admin invitations, verify recipient email and role, and monitor expiry/revocation.
7. **Validate entitlements:** create the first teacher/class and roster only within plan limits. Confirm that exhausted limits fail server-side rather than only in the UI.
8. **Confirm access policy:** test the expected behavior for active, past-due, suspended, cancelled and expired workspaces through each sign-in/registration path.
9. **Review billing records:** for each manual invoice, verify description, currency, amount, due date, recipient email, paid/void outcome and audit history. For any payment, verify reference uniqueness and ledger evidence.
10. **Close onboarding:** provide the tenant administrator with the support channel, plan limits, renewal date/expiry and school-specific operating checklist.

## 8. Recommended implementation order

| Order | Milestone | Exit condition |
|---|---|---|
| 1 | Repository/source and access-gate audit | Completed and recorded in this document |
| 2 | Bounded read-only Production data audit | Completed 16 December 2026; both billing tables were empty |
| 3 | Owner approval of precision and migration design | Approved 16 December 2026; ₱10,000,000.00 PHP limit and reference policy fixed |
| 4 | Implement Decimal API/storage and regression coverage | Prepared in PR #312; merge/deploy and migration gates remain outstanding |
| 5 | Complete school onboarding/support materials | Repeatable checklist and administrator handoff |
| 6 | Reassess hosted checkout only after operational billing controls mature | Separate provider, fee, webhook, reconciliation and owner approval |

## 9. Explicit non-actions and release boundary

- No Neon migration, SQL write, seed, branch creation or Production record change has been performed by PR #312.
- The new Prisma migration is committed to the development branch only; it has not been applied to any database.
- No production billing maintenance flag has been changed and no Production deployment has been made.
- No payment-provider integration, checkout, auto-charge, payment collection, refund execution, price change or plan-cap change.
- No direct invoice foreign key or partial-payment/installment behavior was added.
- Release metadata is prepared as `v0.57.0-beta.1` in this PR; it is not yet live. No Vercel Preview deployment; the repository remains main-only for Vercel Git deployments.
- Teacher/student live-account acceptance remains the separate post-roadmap gate.

**Handoff:** PR #312 is the implementation candidate, stacked after cleanup PR #309 and audit PR #311. Review its exact CI head and migration SQL. The next production sequence is: release the maintenance gate with the Production env flag set, re-audit current data, apply the reviewed migration, verify, then redeploy with the gate disabled. Do not apply the migration before the maintenance gate is live.
