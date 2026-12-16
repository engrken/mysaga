# Cycle 5 — Revenue foundations and school onboarding: repository audit

**Audit date:** 16 December 2026  
**Tracking:** [Issue #310 — Cycle 5 Phase A audit](https://github.com/engrken/mysaga/issues/310)  
**Production baseline reviewed:** `main` / PR #306 at `cc70b385c534ad9322b1887534f0fd543566a0eb`  
**Audit method:** Read-only repository source, schema, migration and test inspection.  
**Status:** Initial repository audit; production data and money-record values have not been inspected.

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

## 3. Monetary data-flow and correctness risks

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

## 5. Fixed-precision design proposal — not implemented

For PHP amounts, the intended target should be PostgreSQL `NUMERIC(12,2)` / Prisma `Decimal @db.Decimal(12,2)`, subject to owner confirmation of the maximum supported invoice/receipt amount. This accommodates amounts up to 9,999,999,999.99, which exceeds the current PHP 10,000,000 API cap.

Recommended contract:

1. Keep amounts as decimal strings from the UI through the API. Do not pass monetary inputs through JavaScript `Number`.
2. Validate a canonical positive decimal string with at most two fractional digits; reject exponent notation, signs where not allowed, empty values, more than two decimal places, zero/negative amounts, and values above the explicit cap.
3. Construct Prisma Decimal values on the server. Avoid arithmetic on binary floating-point values.
4. Serialize money from APIs and CSV as canonical two-decimal strings (for example, `"499.00"`). Update client types and formatting deliberately rather than relying on implicit Decimal-to-JSON behavior.
5. Keep invoice amount and the corresponding payment amount identical at settlement. If partial payments are later required, introduce an explicit allocation model and partial-balance state as a separately designed feature; do not imply that the current `PAID`/ `VOID` flow supports installments.
6. Audit current references before adding a school-scoped unique constraint. Prefer a database-enforced idempotency rule after duplicates/null behavior and existing records have been reconciled.
7. Consider adding an optional invoice relation to payment entries (or a dedicated invoice-payment allocation model) so reconciliation does not depend only on a free-text note/reference.

## 6. Safe data audit and migration sequence

### Gate A — read-only Production data audit (COMPLETED 16 December 2026)

The owner approved the bounded Neon Production read. The aggregate-only audit returned zero payment rows and zero invoice rows. It therefore found no historical amounts, duplicates or invoice-payment records to reconcile. The exact results are recorded above. The original audit plan below defines the checks performed:
- row counts, minimum/maximum and null/negative amounts;
- the number of values that differ from two-decimal rounding beyond an explicitly chosen floating-point tolerance;
- old floating-point totals versus per-row rounded totals, overall and by school;
- duplicate non-null `(schoolId, reference)` values;
- paid invoices and the corresponding payment-ledger evidence, including entries without an unambiguous invoice relationship;
- values above the existing API ceiling and any unusual currency codes.

Do not return names, billing contacts, references, notes, or other personally identifying payment details in an audit summary. The query should report grouped counts and monetary aggregates only. The completed audit returned no tenant payment or invoice rows. Do not repeat it unchanged unless new payment/invoice records have been created.

### Gate B — migration design and recovery (PROPOSED; NOT APPROVED OR APPLIED)

The current Production billing tables are empty, but the audit result can become stale as soon as the live application records a payment or invoice. Repeat the aggregate preconditions after the billing-maintenance gate is active and immediately before DDL.

**Preferred cutover: controlled billing-maintenance window**
1. Prepare a small release that explicitly disables tenant billing reads and writes (plan/payment/invoice controls and their API routes) with a clear maintenance response. Do not disable ordinary student/teacher academic workflows.
2. Deploy that guard to Production first, then verify no billing route can read or mutate payment/invoice records. Keep billing maintenance active for the schema cutover.
3. Re-run the aggregate preconditions: row counts, non-finite/negative/zero values, sub-cent precision, value bounds, duplicate school/reference pairs, currency distribution, invoice states and ledger matches. Abort if any value is outside the accepted policy; never round an unexpected record automatically.
4. Apply one reviewed Prisma migration that alters `TenantPayment.amount` and `TenantInvoice.amount` from `DOUBLE PRECISION` to `NUMERIC(12,2)`. Include a migration-time validation guard so any unexpected value that cannot be represented exactly to two decimal places or exceeds the supported precision causes the migration to fail instead of rounding silently.
5. Deploy the Decimal-aware application release while the maintenance guard remains in effect. Update Prisma models to `Decimal @db.Decimal(12,2)`, strict decimal-string request validation, decimal-safe aggregation, and explicit two-decimal string serialization to the client/CSV/email paths.
6. Validate the deployed schema and app contract, confirm aggregate counts/totals are unchanged, run the bounded billing smoke tests with non-production fixtures, then re-enable billing endpoints and tenant billing UI.
7. Monitor a first manually recorded invoice/payment pair before considering the migration complete. Keep automated checkout and payment-provider work out of this milestone.

**Rollback/recovery**
- If the migration fails, leave billing maintenance active, retain the prior deployment and do not attempt a speculative reverse cast.
- If the Decimal-aware release fails after DDL, keep billing actions disabled and fix forward or restore from the verified Neon recovery point after assessing the effect on any writes since cutover.
- A reverse cast from `NUMERIC` to `DOUBLE PRECISION` is not guaranteed to preserve exact monetary values; do not describe it as lossless.
- The pre-existing backup branch is not a current-point-in-time rollback target. It was last forked on 4 December 2026 and was not inspected in this audit. Do not use it to restore billing state without a separate freshness and reconciliation review.

**Open implementation decisions:** confirm the supported maximum amount and currency policy; decide whether to add an optional direct `TenantPayment.invoiceId` relation; decide whether a school-scoped unique reference constraint is required for all nonblank references. PostgreSQL's ordinary unique constraint allows multiple NULL reference values, but blank strings must be normalized to NULL before relying on that behavior.

If any future stored amount has meaningful precision beyond two decimals or the precondition audit finds duplicate references/unreconciled invoices, stop and obtain an explicit accounting decision. Do not silently round historical payment records.

### Gate C — application implementation

Only after Gates A and B are accepted:
- update Prisma monetary fields to Decimal and introduce the selected schema migration;
- replace numeric route inputs with strict decimal-string validation and server-side Decimal creation;
- update response serialization, client types, currency display, aggregate totals, reminders and CSV output;
- make duplicate-reference/idempotency rules database-enforced after duplicate cleanup;
- add tests for input boundaries, exact-cent arithmetic, values at the maximum, aggregate sums, invoice settlement atomicity, retries, duplicate references and CSV output.

No production migration or billing code change is authorized by this repository audit.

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
| 1 | Finish source-level audit and access-gate reconciliation | Exact source map, issue list, tests and owner decisions recorded |
| 2 | Request and execute the bounded read-only money-data audit | No unexplained >2-decimal values, duplicates or unreconciled totals; exceptions documented |
| 3 | Approve fixed-precision and ledger-reconciliation design | Accounting policy, max amount, payment-reference semantics and rollback accepted |
| 4 | Implement Decimal API/storage and regression coverage | All monetary boundaries use exact decimal strings and all tests pass |
| 5 | Improve onboarding/support materials | Repeatable checklist and school administrator handoff |
| 6 | Reassess hosted checkout only after operational billing controls mature | Separate provider, fee, webhook, reconciliation and owner approval |

## 9. Explicit non-actions in this audit

- No Neon query, branch, compute, migration, seed, SQL write or production data export.
- No change to payment, invoice, school, plan or subscription records.
- No payment-provider integration, checkout, auto-charge, payment collection or refund execution.
- No change to current plan caps or the displayed Premium price.
- No new package dependency, schema change, application route, version bump or Production release.
- No Preview deployment; the repository remains main-only for Vercel Git deployments.

**Handoff:** Issue #310 tracks the next implementation gates. Production data audit Gate A is complete. Next, finalize a deployment-compatible Prisma Decimal / PostgreSQL NUMERIC(12,2) migration, strict decimal-string API contract, compatibility strategy, and recovery plan. This is still a proposal; do not apply a schema migration or change billing code until the plan is separately reviewed and approved.