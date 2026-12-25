# SAGA tenant-isolation access-path register

**Status:** initial static source review; not a complete call-site certification  
**Source baseline:** `main` after school-scoped FK work (PR #354)  
**Development branch:** `feature/saga-tenant-isolation-foundation-20261225`  
**Database access:** none — source review only; Neon must remain untouched while CU usage is at 100%.

This register complements [the 58-model ownership inventory](./tenant-database-ownership-inventory.md) and [model-to-route coverage index](./tenant-isolation-model-route-coverage.md). It records representative application entry points and service paths that must be considered before introducing transaction-scoped school context. A route's existing school filter is evidence of application-level authorization, not proof that every nested relation or write is tenant-safe under RLS.

## 1. Trust and context boundaries

| Path | Current behavior observed in source | Classification and development consequence |
|---|---|---|
| `src/lib/auth.ts:getSession()` | Verifies the signed `fcu_portal_session` JWT, reloads the user by subject from Prisma, and rejects if JWT role or `schoolId` differs from the current database record. Also checks disabled account, verified email, active school/subscription, password-change time, and identity-change time. | Primary tenant-principal source candidate. The trusted value is the database-revalidated session object's `schoolId`, not a raw request value or unverified token claim. |
| `src/lib/prisma.ts` | Exports one shared `PrismaClient` using `PrismaPg`. | Transaction-local settings must be set and used on the same interactive transaction client. Never set school context at session/connection scope on the shared pool. |
| `src/proxy.ts` | Rejects cross-origin browser mutations and blocks writes made with demo tokens; route handlers retain auth/role/school checks. | Existing API boundary control only. Not a tenant-context mechanism and not a replacement for row ownership checks. |
| `src/app/api/auth/login/route.ts` | Accepts a school selector for login resolution, loads the user by compound `schoolId + email/studentNumber`, verifies school status and credentials, then issues a session from the resolved database user. | Pre-session authentication path. Never initialize tenant context from the submitted school selector. Revalidate from the resolved account. |
| `src/app/api/auth/register/route.ts`, `src/lib/google-auth.ts` | Registration / OAuth identity linking use school selection, verification state, account lookups and transactions before or while finalizing a session. | Authentication and account-provisioning paths need a documented narrowly scoped identity-resolution policy. They cannot assume an already authenticated school transaction. |

## 2. Representative school-bound application paths

| Domain | Reviewed entry points / services | Observed scoping and unresolved tenant-context requirements |
|---|---|---|
| Gradebook / class ownership | `src/app/api/teacher/subjects/[subjectId]/route.ts` | Teacher subject reads and mutation helpers resolve Subject by `id + teacherId + schoolId`. The lock helper also locks Subject by all three identifiers. Nested categories, assessments, enrollments, scores and grade-change history inherit from the parent graph; their policy must validate the full ownership path, not just the top-level Subject. |
| Student grades | `src/app/api/student/grades/route.ts` | Enrollment reads combine the authenticated student's identity (user ID, with a legacy null-user/student-number fallback) and `subject.schoolId = student.schoolId`. Nested scores and assessment/category data inherit from Enrollment/Subject. Synthetic tests must cover both identity paths and prevent a mismatched linked user from crossing schools. |
| Teacher overview / search | `src/app/api/teacher/overview/route.ts`, `src/app/api/teacher/student-search/route.ts` | Subject and enrollment paths are scoped to teacher ID and session school; directory lookups pass the same school ID. Include all data joins and fallback roster numbers in the query-path inventory. |
| LMS student quiz access | `src/lib/lms-quiz-access.ts`, `src/app/api/lms/quizzes/[id]/attempt/route.ts`, `src/app/api/lms/quizzes/[id]/submit/route.ts` | Current helper initially fetches a quiz and its questions by quiz ID, then checks the related Subject's school against the authenticated student's school before returning data. It withholds the result from a mismatched student, but the pre-check fetch is not yet tenant-predicate-first and is a known RLS/defense-in-depth incompatibility to address before enabling policies. Attempt/submit flows additionally lock Subject with `id + schoolId`, lock Quiz/Attempt rows, and traverse Activity/Module/Enrollment. Tests must prove every relation agrees with the same school. |
| LMS activities / submissions | `src/app/api/student/activities/route.ts`, `src/app/api/submissions/route.ts`, `src/app/api/lms/classes/[classId]/activities/route.ts` | Student lists typically start from same-school Enrollment/Subject membership; mutation paths may resolve activity and class/assessment separately and use interactive transactions/row locks. Map the exact parent checks and every child write before converting these paths. |
| Class Portal Chat | `src/lib/class-chat-access.ts`, `src/app/api/class-chats/[subjectId]/messages/route.ts`, `src/app/api/portal-chat/route.ts` | Shared resolver checks teacher ownership or student's same-school enrollment before message/read-receipt queries. Message and receipt rows derive ownership through Subject and User. Route queries after access resolution are by `subjectId`; a transaction wrapper must cover both the resolver and dependent read/write, or the authorization-to-use gap remains. |
| Google Drive | `src/lib/google-drive-permissions.ts`, `src/lib/google-drive-permission-lifecycle.ts` | Helpers pass explicit `schoolId` and filter permission, enrollment and connection rows by school. The workflow also calls Google APIs and updates permission lifecycle records across multiple requests. Do not hold a PostgreSQL transaction open during external Drive calls; use short tenant-scoped DB transactions around each local read/write phase, with immutable owner/recipient/entitlement checks. Preserve the existing owner-managed permission rule: never alter a permission SAGA did not create, and never perform routine cleanup without the required owner authorization. |
| Google Chat | `src/lib/google-chat-provisioning.ts`, `src/lib/google-chat.ts` | Provisioning and roster-sync helpers take explicit `schoolId`, resolve the subject/teacher and eligible enrollments within that school, then call Google APIs and persist local Space/membership state. Treat provider calls as external side effects, and keep DB stages school-scoped. No Google Chat message bridge is in scope. |
| Live Quiz sessions | `src/app/api/lms/live-quiz/**`, `src/app/api/lms/quizzes/[id]/live-sessions/route.ts` | Session records carry direct `schoolId`; several handlers filter by session ID plus school. Participants/answers/events/outbox inherit through Session and need relation-path checks. Raw locking and mutation transactions must share one validated school context. |

## 3. Privileged and cross-school control-plane paths

| Path | Current behavior observed | Classification and required design |
|---|---|---|
| `src/app/api/tenant-management/schools/route.ts` | `requireTenantManager()` gates a platform dashboard that enumerates all schools and aggregates tenant/user/payment/enrollment counts. POST provisions a new school and initial invitation transactionally; PATCH updates a selected school's plan/status/payment. | Explicit cross-school platform control plane. Must use a distinct audited privileged capability, not an ordinary school context and not an implicit "no context means admin" bypass. |
| `src/app/api/tenant-management/schools/[schoolId]/[roster]/route.ts` | Uses `requireSchoolAdmin(schoolId)`; ordinary school admins must match that school, while a verified Tenant Manager is also permitted. Roster SQL is parameterized and filters by the route school ID. | Mixed path. For school-admin calls, derive context from the authenticated admin and require route school equality. For Tenant Manager calls, preserve the explicit privileged path and audit target school separately. |
| `src/app/api/tenant-management/schools/[schoolId]/invoices/route.ts` | Uses `requireTenantManager()`, then selects invoices for the route's school ID. | Privileged platform operation scoped to a target school, not a school-admin request. Model the authority and target school separately. |
| `src/app/api/tenant-management/schools/[schoolId]/student-directory/**`, `student-removals/**`, `portal-account/**` | School admin guard is called with route school ID; several writes use transaction locks and school-qualified raw SQL. | Mixed admin/manager flows. Ensure the effective capability is explicit and passed to the transaction API; never trust route parameter alone. |
| `src/app/api/auth/**`, `src/app/api/quick-check/route.ts` | Login, verification, invitations, registration, password recovery, identity linking and Quick Check can access identity/school data before a conventional authenticated portal session exists. | Separate authentication/system policy. Any school selection must be verified against the account/invitation/one-time proof before it becomes trusted context. |

## 4. Background, scheduled and outbox work

| Path | Current behavior observed | Classification and required design |
|---|---|---|
| `src/app/api/cron/tenant-billing-reminders/route.ts` | Bearer-`CRON_SECRET` authenticated GET scans all ISSUED invoices within the reminder window, joins each School/admin billing contact, creates per-invoice reminder rows and sends email. `vercel.json` schedules it daily at `0 9 * * *`. | Cross-school scheduled system job. A single-school request context cannot cover its initial global scan. Design a separately authenticated system capability with tightly bounded operations, or a safe per-school iteration strategy. |
| `src/app/api/cron/live-quiz-outbox/route.ts`, `src/lib/live-quiz/outbox.ts`, `src/lib/live-quiz/outbox-sql.ts` | Bearer-`CRON_SECRET` endpoint dispatches up to 25 items. Raw SQL claims rows across sessions with `FOR UPDATE SKIP LOCKED`, joins each Session to obtain `schoolId`, updates retry/published state, counts dead letters, and purges published rows older than seven days in batches up to 500. | Cross-school system worker. It is protected by a distinct bearer secret but has global table access by design. The endpoint is not present in `vercel.json` (manual/protected invocation only). Split global queue-claim authority from tenant-specific session/data access; preserve bounded batch, lease, retry and retention behavior. |
| Route-triggered post-commit work | Google Chat roster synchronization, Drive permission reconciliation and grade-verification email work are invoked from authenticated school workflows after or around local DB changes. | Not all "background" work is a cron. Record initiating actor, school, target class/recipient and whether provider calls happen before/after commit. Avoid carrying an open interactive transaction across provider/email calls. |
| Operator scripts | `scripts/audit-google-drive-access.mjs` requires an explicit school ID and its core audit accepts transaction-scoped Prisma client; `scripts/audit-google-drive-permissions.mjs` and related test scripts are operational tooling. | Operator-only, manually invoked. Keep separate from request runtime. Any future execution requires its own owner authorization and database budget; do not run against Neon in this cycle. |

## 5. Raw SQL and transaction patterns identified in source review

| Location | SQL pattern / scope | Follow-up |
|---|---|---|
| `src/app/api/teacher/subjects/[subjectId]/route.ts` | `SELECT id FROM Subject WHERE id + teacherId + schoolId FOR UPDATE` | Good scoped lock pattern; ensure it runs after trusted context setup and use the same transaction client for every protected query. |
| `src/app/api/lms/quizzes/[id]/attempt/route.ts`, `submit/route.ts` | Locks Subject by `id + schoolId`; locks Quiz or Attempt by stable IDs plus student/quiz IDs. | Trace all related Activity/Module/Enrollment ownership predicates. The transaction must have student school context before the first protected statement. |
| `src/app/api/tenant-management/schools/route.ts` | Cross-school aggregate SQL joining Subject and Enrollment by subject ID. | Explicit control-plane SQL; require platform-admin authorization and an auditable privileged path. |
| `src/app/api/tenant-management/schools/[schoolId]/[roster]/route.ts` | CTEs and joins across User, StudentDirectory, StudentSchoolRemoval, Subject and Enrollment; each school-owned source is filtered by parameterized school ID. | Preserve parameterization and prove every join uses a same-school anchor, especially Enrollment → Subject. |
| `src/app/api/tenant-management/schools/[schoolId]/student-removals/route.ts`, `student-directory/import/route.ts`, `portal-account/route.ts` | `FOR UPDATE` locks and parameterized SELECT/CTE statements with school ID filters. | Mixed admin/manager boundary; map exact lock order and include all raw SQL in transaction-client propagation. |
| `src/lib/live-quiz/outbox-sql.ts` | Cross-school claim/update/delete/count SQL over the outbox and its parent Session. | System-worker exception; cannot be treated as an ordinary tenant-scoped query. Add synthetic authorization and tenant-hint correctness tests. |
| `src/app/api/auth/register/route.ts`, `src/lib/google-auth.ts` | School-qualified row locks/reads in pre-session identity-proof flows. | Separate auth transaction policy; only use school identity after matching it to validated proof/account data. |

All observed SQL here uses fixed SQL or parameterized Prisma tagged templates / positional parameters in the reviewed excerpts. This is not a complete injection audit.

## 6. High-priority findings before transaction-context implementation

1. **No global Prisma client inside a protected transaction.** `getSession()` itself uses the global client to validate the session; it must finish before opening the school transaction. Inside the protected callback, every database operation must use the supplied transaction client.
2. **Authorization and use must be in one boundary.** Resolvers such as `findClassChatAccess()` and `findPublishedStudentQuiz()` currently query through the global client and then callers issue follow-up queries. If only the follow-up queries are wrapped, the first ownership decision is outside the context boundary.
3. **Tenant-predicate-first lookup.** The LMS quiz helper fetches by quiz ID and loads questions before checking the Subject school. Tighten the query path so the school relationship is part of the lookup before child rows are materialized.
4. **Multi-parent agreement.** Assessment/Activity/LMS, Enrollment/Student, Quiz/Module/Subject and Chat/Author relationships must all resolve to the same school. One correctly scoped parent does not excuse an inconsistent second parent.
5. **Privileged work must be explicit.** Tenant Manager, scheduled billing and global outbox processing intentionally cross school boundaries. Missing context must never silently imply privileged access.
6. **External service boundaries.** Google Drive/Chat, email and R2 calls cannot be made atomically with PostgreSQL. Use short transactions and revalidate stable identifiers/ownership around provider effects; define safe retry/idempotency behavior.
7. **Legacy student-number matching.** Keep the intentionally null-linked fallback school-bound. Verify no code path converts a student-number match into an unscoped cross-school account lookup.
8. **Historical file/permission state.** This cycle must not delete historical R2 objects, discard legacy metadata, or revoke owner-managed Google Drive permissions as incidental tenant hardening.

## 7. Remaining Phase 0 work

This is a representative, evidence-backed first pass, not proof that every Prisma callsite is mapped. Still required:

- Build a complete list of Prisma imports and tenant-owned model operations across `src/app`, `src/lib`, `src/components` server actions, cron handlers, scripts and tests.
- Trace every API that accepts an ID (subject, enrollment, assessment, activity, quiz, attempt, file, announcement, permission) from request parameter to authorized parent and final read/write.
- Identify all raw SQL callsites beyond those listed above, including health/maintenance and migration/operator-only scripts.
- Map write transactions that span multiple model families and establish stable parent-first lock order.
- Trace Drive file access/download endpoints, Blob/R2 object metadata, attachment entitlements and Google token lookup paths.
- Review all global Tenant Manager endpoints and all per-school administrator routes for explicit capability semantics.
- Verify every cron, outbox, deferred callback, scheduled job and retry path. Current source review found the daily billing cron and a separately protected but unscheduled Live Quiz outbox endpoint.
- Produce a route/model coverage matrix and mark exceptions before implementing the transaction helper.

## 8. Safety boundary

No Neon resource, database endpoint, Production query, migration, DDL/DML, role/grant/RLS change, environment edit, deployment or workflow dispatch was used for this register. It is based on GitHub source inspection only.
