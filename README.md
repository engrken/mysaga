# SAGA Portal

SAGA (School Assessment, Grading & Analytics) is a multi-school grading portal built with Next.js, Bootstrap, PostgreSQL/Neon, and Prisma. Each school has an isolated workspace. Teachers manage their own classes; students see grades linked to their accounts. The system supports terms, academic years, class rosters, weighted assessment categories, attendance, analytics, grade publication, and final-grade equivalents.


## Development roadmap

The authoritative development sequence, priorities, infrastructure guardrails, release gates, and acceptance criteria are maintained in [ROADMAP.md](ROADMAP.md). Review it before starting any SAGA development milestone.

Operational guidance: the public [SAGA Support Center](/support) contains student, faculty and school administrator manuals. The designated tenant manager receives a separate role-gated manual in signed-in **Help & guides**. The platform-side procedure is documented in [docs/tenant-manager-onboarding-runbook.md](docs/tenant-manager-onboarding-runbook.md).

## Current features

- Separate teacher and student account roles.
- Teacher-created subjects with a class roster, assessment categories, editable weights, configurable percentage conversion, and editable final-grade thresholds/remarks.
- Assessment scores are entered against maximum points and calculated using category weights. Sample categories reflect the current spreadsheet’s 20/30/25/15/10 weights and its 70/30 conversion for scored work; attendance/participation defaults to direct percentage.
- Student accounts automatically match same-school class roster entries by student number. Students see a class after its grades are submitted; teachers do not need a separate link step.
- Teacher-controlled publication; students see only published subjects linked to their account.
- Profile name/photo editing, sign-in email changes verified through both inboxes, authenticated password changes, hashed passwords, signed HttpOnly sessions, secure production cookies, request validation, database-backed auth throttling, and grade-change audit events for key teacher actions.
- Responsive Bootstrap UI with a compact mobile score-entry view and a no-horizontal-scroll workbook layout on wider screens.
- School-scoped page URLs: `/{schoolSlug}/overview`, `/{schoolSlug}/classes`, and `/{schoolSlug}/profile`; tenant management is at `/manage`.
- The designated SAGA tenant manager can create school workspaces, issue the initial single-use school-administrator invitation, manage plans/subscription state, and handle platform-level manual billing. School administrators manage only their own school's profile, contacts, teacher invitations and rosters.
- Tenant invoices and payments are manual records; Vercel Cron emails billing contacts reminders 7 and 1 day before invoices are due, on the due date, and 1 and 7 days after. There is no hosted checkout or automatic charge. The signed-in tenant-manager manual and internal onboarding runbook describe the current single-settlement invoice workflow and its no-installment boundary.
- SAGA Virtual Assistant for authenticated, non-demo teachers: a workspace-scoped, read-only copilot for SAGA feature guidance and class-level questions about the currently open class (overview, enrollment/assessment counts, due assessments, grade-sheet workflow, attendance-session count, activity metadata, and visibility). Academic facts are queried and answered inside SAGA; COGNIX receives only a fixed allowlisted help-topic code, never teacher free text or class/student academic records. Individual student records remain in the relevant private SAGA screens.

SAGA is an independently operated service and is not an official system of any school unless that school has separately authorized its use. The supplied workbooks are not included in this repository. They contain personal academic information and must be handled securely. Before entering real student data, the portal owner and each participating teacher should establish their respective responsibilities, lawful basis, notice, retention, access, and incident procedures under the Data Privacy Act of 2012. Obtain guidance from the appropriate privacy professional or Data Protection Officer where applicable.

## Local setup

Requirements: Node.js 20.19+ (or a supported current LTS), npm, and PostgreSQL. For Neon, use the pooled connection string as `DATABASE_URL` and the direct connection string as `DIRECT_URL`.

1. Copy `.env.example` to `.env` and set the database URLs, a random `AUTH_SECRET` of at least 32 characters, and a long `TEACHER_INVITE_CODE`.
2. Run `npm install`.
3. Run `npm run db:push` to create/update the development schema.
4. Run `npm run dev` and open `http://localhost:3000`.
5. Share the teacher invitation code only with approved teachers. Rotate it if it is exposed.

The grade scale and default weights are examples based on the supplied grade sheet. A teacher should confirm course-specific grading rules before entering or publishing actual results.

## Deploying on Vercel + Neon

1. Connect this repository to a Vercel project and provision a Neon PostgreSQL database in a region suitable for the intended users and applicable privacy obligations.
2. Add `DATABASE_URL` (pooled runtime URL), `DIRECT_URL` (direct migration URL), `AUTH_SECRET`, `TEACHER_INVITE_CODE`, and a random `CRON_SECRET` to Vercel’s environment variables. Set `APP_URL` to the canonical production origin used for invitation links. Add `GMAIL_SMTP_USER` and `GMAIL_SMTP_APP_PASSWORD` to enable verification and billing email. Set `SAGA_PRIVACY_CONTACT_EMAIL` to a monitored privacy-request address; this is displayed on the public `/privacy` page. Use separate random secrets for production and preview deployments.
3. Apply reviewed Prisma migrations with `npm run db:migrate` using the production schema administrator’s direct connection before deploying. The production build checks migration status. Set `SAGA_TENANT_MANAGER_EMAIL` to the platform manager’s verified teacher email when granting access. Once that manager changes their sign-in email, keep the configured value to retain the link to the same account. Use a separate database for local and preview deployments.
4. Deploy and confirm database connection, account creation, student/teacher access separation, roster linking, score calculations, and publication behavior with synthetic records before importing real data.
5. Configure backups, retention, access to deployment logs, incident response, and a way for authorized staff to fulfill privacy requests.

The daily Vercel Cron job at `/api/cron/tenant-billing-reminders` requires `CRON_SECRET` and a configured billing email (or a school administrator account email). Verify the cron deployment and SMTP delivery before relying on reminders. Invoices and payment records are administrative records only; they do not represent payment-gateway transactions.

## Before real student records are used

- Review the public `/privacy` notice and configure `SAGA_PRIVACY_CONTACT_EMAIL` with the service operator’s verified, monitored privacy contact. Each school must also complete its workspace privacy controller, contact email, and policy URL in school settings. Consult the applicable Data Protection Officer or privacy professional; do not imply school endorsement or approval.
- Configure and verify Gmail SMTP before relying on password recovery or email-change verification in production. Student accounts are matched automatically using the school-verified student number; the teacher still controls when grades become visible by submitting the class record.
- Set up a controlled process for issuing and rotating the teacher invitation code.
- Review Vercel and Neon processing terms and the selected hosting/database regions; determine who is responsible for records when other faculty use the portal. Use least-privilege access and restrict production database credentials.
- Migrate legacy workbooks only through an approved, secure process. Do not commit workbooks, class lists, student numbers, grades, credentials, or database dumps to GitHub.
- Run a security and accessibility review, and check the exact grading rules against each course’s approved syllabus before publication.

## Notes on data migration

The legacy HTML page performs a local name search inside an uploaded workbook; it is not a multi-user database. SAGA is a multi-tenant service; each school workspace is isolated from the others. This portal does not import the supplied workbooks automatically. Teachers can paste roster rows into a class using `Full Name<TAB>Student Number` lines. Assessment definitions and marks should be entered or migrated only after the responsible person approves the handling process and the conversion is reconciled against the source grade sheets.
