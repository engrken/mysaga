# SAGA Portal — tenant manager onboarding runbook

**Audience:** Designated SAGA platform tenant manager  
**Scope:** New school workspace setup, first school administrator handoff, plan controls, manual invoices/payments, and support boundaries  
**Last checked against source:** 16 December 2026  
**Related support manual:** Signed-in Portal → Help & guides → Tenant manager  
**School administrator support:** Signed-in Portal → Help & guides → School admin

This runbook describes the current manual SAGA operations. It is not a customer contract, accounting policy, automatic subscription collection workflow, or substitute for a school's official financial records.

## 1. Roles and access boundaries

The platform tenant manager is a designated, verified teacher account whose identity is configured for platform administration. The manager uses `/manage` for cross-school operations.

A school administrator is a teacher account with administrator access for one school. A school administrator is routed to that school's administration workspace and can manage its school profile, teacher invitations, Student Directory, student accounts, roster and activity history.

Only the designated tenant manager can create school workspaces, change plan/subscription settings, issue platform invoices, record platform-level billing payments, export the cross-school payment ledger, and appoint school administrators. A school administrator may manage their own school's contacts and school-level records, but cannot use the platform-wide tenant operations as an ordinary school admin.

Never share the tenant manager account, authentication codes, invitation links or session material. Use each recipient's individual account and keep school actions scoped to the selected workspace.

## 2. Pre-onboarding intake

Before creating a workspace, verify with the school's authorized contact:

- Official registered school name and preferred short name.
- Individual email address for the first school administrator.
- Monitored billing/finance email address and responsible office.
- Approved plan, subscription start and paid-through/expiry decision, where applicable.
- School privacy controller, privacy contact email and privacy policy URL.
- Branding details for portal title, logo text and primary color.

Do not use a generic shared email as the first administrator without confirming that the school controls it and that the intended administrator can receive and protect the invitation.

## 3. Create the workspace and invite the first administrator

1. Sign in using the designated tenant manager account and open **Tenant management** at `/manage`.
2. Select **Add school**.
3. Enter the official school name, short name and initial school administrator email. Enter the billing email when it is known.
4. Select **Create workspace & invite admin** and wait for the result.
5. Confirm the new workspace appears in the school directory before proceeding.

The create-workspace API normalizes the school name and short name, rejects duplicate school names, and creates the workspace plus its initial `SCHOOL_ADMIN` invitation in one database transaction. New workspaces default to **Freemium**, **Active**, and no subscription expiry. If the billing email is left blank, it initially falls back to the administrator email.

The invitation is single-use and expires after **seven days**. When invitation email delivery succeeds, tell the named administrator to open the email and complete account setup. If delivery fails, the page displays the secure invitation URL. Copy it and send it directly to the intended administrator over a private channel. Never post the URL in a public group, shared ticket, or broad mailing list.

## 4. Complete school profile and handoff

After the initial administrator signs in, ask them to review the school profile and contacts:

- Official school name, short name and portal title.
- Logo text and primary brand color.
- Privacy controller, privacy contact email and privacy policy URL.
- Billing email; verify that the recipient mailbox is monitored.
- School-specific administrator and support contacts.

The billing contact receives invoice notices. If the billing email is blank when an invoice is created, the invoice route falls back to the first school-administrator email it finds. Keep this contact current when the finance office or administrator changes.

Use the existing **School admin** manual for school-level account and roster operations. School administrators can invite teachers, review their Student Directory, create/activate student portal accounts, and manage their own school records. Only the platform tenant manager can appoint another school administrator.

## 5. Plan limits and subscription state

Current server-enforced limits:

| Plan | Teachers | Classes | Student-class seats |
|---|---:|---:|---:|
| Freemium | 1 | 10 | 500 |
| Premium | 10 | 50 | 5,000 |
| Pro / Enterprise | 1,000 | 10,000 | 100,000 |

The Tenant Operations page currently displays Premium at **₱499 per school/month** and Pro / Enterprise as custom pricing. Confirm the approved commercial offer and any written agreement before quoting or assigning a paid plan. The displayed price is not a checkout and does not automatically charge a school.

Available subscription states are **Active**, **Past due**, **Suspended** and **Cancelled**. Access checks also consider the workspace active flag and subscription expiry date. Change the plan, status and expiry deliberately, in accordance with the approved agreement and service policy. Record the business basis through the approved administrative/audit process. A plan change does not establish that payment was received; payment entry is a separate action.

## 6. Manual payment ledger

SAGA currently records payments manually. There is no hosted checkout, automatic debit, payment-provider webhook or automatic charge.

When funds have actually been received and reconciled against the school's authorized finance evidence:

1. Select the correct school workspace.
2. Use the **Record payment** form.
3. Enter the positive PHP amount, payment method, actual paid date, and any supported coverage dates, reference and note.
4. Check the school and reference before saving.
5. Confirm the entry appears in Payment history and the audit trail.

Amounts must be supplied as decimal strings with at most two decimal places. The current per-record limit is **₱10,000,000.00**. A nonblank payment reference must be unique within its school; multiple missing references are allowed, but a blank value should not be used as a reference. Record only received funds, not a quote, expected renewal or unpaid invoice. Store the source evidence in the school's approved financial records system.

## 7. Manual invoice issue, settlement and reminders

In the selected workspace, use **Invoices & due-date reminders** to enter a clear description, amount and due date. The invoice is sent to the school's billing email, or to the school administrator fallback when billing email is absent and email delivery is configured.

Automated reminder emails are scheduled **seven days before**, **one day before**, **on the due date**, **one day after**, and **seven days after** the invoice due date.

The current invoice lifecycle is a single-settlement **Issued → Paid** or **Issued → Void** workflow:

- Mark an invoice **Paid** only after the full invoice amount has been received and reconciled.
- The Paid transition and creation of the matching payment-ledger entry occur in one database transaction.
- Void only an invoice that remains Issued and is no longer valid.
- Use the school-scoped payment reference rules and check for an existing reference before confirming settlement.

SAGA does **not** currently allocate partial payments, manage installments, calculate outstanding installment balances, issue credit notes or process refunds. Do not mark a partially paid invoice as Paid, and do not create duplicate invoice/payment entries to mimic installments. Escalate partial-payment, refund or allocation cases for a separately approved accounting procedure.

## 8. Reporting, audit and data protection

Use the selected school's Payment history and Activity & accountability sections to review records. The full payment ledger can be exported as CSV. The export is limited to 10,000 rows; filter to a specific school when a platform-wide export would exceed that limit.

Downloaded finance reports may contain school names, payment references, notes and the account that recorded a payment. Store them only in the school's authorized finance location and share them only with approved recipients. Never put passwords, OTPs, session data, Google OAuth tokens or invitation links in billing notes, exports or support tickets.

## 9. Completion checklist

- [ ] Official school name and short name are confirmed.
- [ ] Initial administrator email is confirmed and the single-use invitation is delivered securely.
- [ ] Billing email is monitored and recorded.
- [ ] Privacy controller/contact/policy URL and branding have been handed to the school administrator.
- [ ] Approved plan, subscription status and expiry decision are recorded.
- [ ] School administrator knows how to invite teachers and manage the Student Directory.
- [ ] Current teacher/class/student-seat limits are explained.
- [ ] Manual invoice/payment process and its no-installment/no-auto-charge boundary are explained.
- [ ] School administrator is directed to Help & guides → School admin.
- [ ] Remaining live teacher/student account acceptance is scheduled separately; setup completion alone does not count as acceptance.

## 10. Source map and operational ownership

- Workspace creation and initial invitation: `src/app/api/tenant-management/schools/route.ts`
- Plan entitlements: `src/lib/plans.ts`
- Role separation and tenant-manager identity: `src/lib/auth.ts`
- School profile and billing contact: `src/app/api/tenant-management/schools/[schoolId]/settings/route.ts`
- School invitations: `src/app/api/tenant-management/schools/[schoolId]/invitations/route.ts`
- Manual invoice lifecycle: `src/app/api/tenant-management/schools/[schoolId]/invoices/route.ts`
- Payment export: `src/app/api/tenant-management/payments/export/route.ts`
- Exact PHP amount handling and database policy: `src/lib/money.ts`, `prisma/schema.prisma`, and `prisma/migrations/20261216120000_tenant_billing_decimal_precision/migration.sql`
- In-portal instructions: `src/data/support-guides.ts` and `src/components/PortalGuides.tsx`

The SAGA platform tenant manager owns cross-school plan and billing operations. The school's authorized administrator owns day-to-day school setup, faculty invitations and student-directory administration. When a request crosses those boundaries, route it to the role that owns the action instead of sharing elevated credentials.
