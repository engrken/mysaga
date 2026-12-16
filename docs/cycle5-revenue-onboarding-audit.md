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

## 4. Fixed-precision design proposal — not implemented

For PHP amounts, the intended target should be PostgreSQL `NUMERIC(12,2)` / Prisma `Decimal @db.Decimal(12,2)`, subject to owner confirmation of the maximum supported invoice/receipt amount. This accommodates amounts up to 9,999,999,999.99, which exceeds the current PHP 10,000,000 API cap.

Recommended contract:

1. Keep amounts as decimal strings from the UI through the API. Do not pass monetary inputs through JavaScript `Number`.
2. Validate a canonical positive decimal string with at most two fractional digits; reject exponent notation, signs where not allowed, empty values, more than two decimal places, zero/negative amounts, and values above the explicit cap.
3. Construct Prisma Decimal values on the server. Avoid arithmetic on binary floating-point values.
4. Serialize money from APIs and CSV as canonical two-decimal strings (for example, `"499.00"`). Update client types and formatting deliberately rather than relying on implicit Decimal-to-JSON behavior.
5. Keep invoice amount and the corresponding payment amount identical at settlement. If partial payments are later required, introduce an explicit allocation model and partial-balance state as a separately designed feature; do not imply that the current `PAID`/ `VOID` flow supports installments.
6. Audit current references before adding a school-scoped unique constraint. Prefer a database-enforced idempotency rule after duplicates/null behavior and existing records have been reconciled.
7. Consider adding an optional invoice relation to payment entries (or a dedicated invoice-payment allocation model) so reconciliation does not depend only on a free-text note/reference.

## 5. Safe data audit and migration sequence

### Gate A — read-only production data audit (requires separate approval)

After the owner expressly approves a bounded Neon production read, use an aggregate-only audit to determine:
- row counts, minimum/maximum and null/negative amounts;
- the number of values that differ from two-decimal rounding beyond an explicitly chosen floating-point tolerance;
- old floating-point totals versus per-row rounded totals, overall and by school;
- duplicate non-null `(schoolId, reference)` values;
- paid invoices and the corresponding payment-ledger evidence, including entries without an unambiguous invoice relationship;
- values above the existing API ceiling and any unusual currency codes.

Do not return names, billing contacts, references, notes, or other personally identifying payment details in an audit summary. The query should report grouped counts and monetary aggregates only. No such query has been run as part of this work.

### Gate B — migration design and recovery

If the audit confirms two-decimal values and the owner confirms the accounting policy:
- capture a verified backup/export and record aggregate reconciliation totals before writes;
- select an expand/backfill/contract or carefully staged type-conversion strategy compatible with the live application version;
- validate every converted value, row count, per-school total, invoice/receipt pairing and reference uniqueness;
- retain a documented rollback path and avoid dropping old values until the new application version has been verified.

If any stored amount has meaningful precision beyond two decimals, stop and obtain an explicit accounting decision. Do not silently round historical payment records.

### Gate C — application implementation

Only after Gates A and B are accepted:
- update Prisma monetary fields to Decimal and introduce the selected schema migration;
- replace numeric route inputs with strict decimal-string validation and server-side Decimal creation;
- update response serialization, client types, currency display, aggregate totals, reminders and CSV output;
- make duplicate-reference/idempotency rules database-enforced after duplicate cleanup;
- add tests for input boundaries, exact-cent arithmetic, values at the maximum, aggregate sums, invoice settlement atomicity, retries, duplicate references and CSV output.

No production migration or billing code change is authorized by this repository audit.

## 6. School onboarding checklist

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

## 7. Recommended implementation order

| Order | Milestone | Exit condition |
|---|---|---|
| 1 | Finish source-level audit and access-gate reconciliation | Exact source map, issue list, tests and owner decisions recorded |
| 2 | Request and execute the bounded read-only money-data audit | No unexplained >2-decimal values, duplicates or unreconciled totals; exceptions documented |
| 3 | Approve fixed-precision and ledger-reconciliation design | Accounting policy, max amount, payment-reference semantics and rollback accepted |
| 4 | Implement Decimal API/storage and regression coverage | All monetary boundaries use exact decimal strings and all tests pass |
| 5 | Improve onboarding/support materials | Repeatable checklist and school administrator handoff |
| 6 | Reassess hosted checkout only after operational billing controls mature | Separate provider, fee, webhook, reconciliation and owner approval |

## 8. Explicit non-actions in this audit

- No Neon query, branch, compute, migration, seed, SQL write or production data export.
- No change to payment, invoice, school, plan or subscription records.
- No payment-provider integration, checkout, auto-charge, payment collection or refund execution.
- No change to current plan caps or the displayed Premium price.
- No new package dependency, schema change, application route, version bump or Production release.
- No Preview deployment; the repository remains main-only for Vercel Git deployments.

**Handoff:** Issue #310 tracks the next implementation gates. The first external dependency is explicit owner approval for a narrowly scoped, aggregate-only Production data audit.