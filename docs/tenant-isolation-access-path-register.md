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


## 9. Expanded lock, raw-SQL and transaction findings

A second source-index pass plus targeted file reads identified these additional patterns:

| Location | Observed transaction / SQL behavior | Tenant-context treatment |
|---|---|---|
| `src/app/api/auth/forgot-password/route.ts` | Pre-session interactive transaction locks User by `schoolId + email`, then rotates unused reset tokens. | Authentication-system transaction. The request school selector is only a lookup key until the database row is resolved; do not trust it as an authenticated school principal. |
| `src/app/api/auth/register/route.ts` | Pre-session registration transactions verify school/account conditions and lock StudentDirectory by `schoolId + studentNumber`. | Account-provisioning path. Bind context only after invitation/verification proof and school-account matching are validated. |
| `src/app/api/submissions/route.ts` | Authenticated student upload flow preflights activity and enrollment, then transactionally locks Subject by `id + schoolId`, rechecks current Activity availability and Enrollment, and creates/updates submission state. | Good same-transaction revalidation pattern. Transaction context must be set before the lock; provider upload verification remains outside the DB transaction. |
| `src/app/api/teacher/scores/route.ts` | Teacher-scoped preflight loads Enrollment and Assessment through Subject filters using `teacherId + schoolId`; the subsequent transaction locks Subject by ID only, then rechecks ClassActivity/submission state. | Current preflight binds the intended subject to the teacher, but transaction/RLS design should make the lock itself school-aware and set context before the first SQL statement. |
| `src/app/api/lms/classes/[classId]/modules/route.ts` | Locks Subject using `id + teacherId + schoolId` before module writes. | Good scoped lock pattern; preserve parent-first ordering and use the tx client throughout. |
| `src/app/api/tenant-management/schools/[schoolId]/student-removals/route.ts` | School-admin/manager-authorized transaction locks User, StudentDirectory and StudentSchoolRemoval rows with school-qualified SQL; updates account state and removal/restoration metadata. Drive reconciliation occurs after the transaction. | Mixed admin/manager control plane. Bind the requesting admin's school for normal admins; use explicit manager capability for a different target school. Keep Drive owner-authorized reconciliation outside the transaction. |
| `src/app/api/tenant-management/schools/[schoolId]/portal-account/route.ts` | School-admin/manager-authorized transaction verifies School, removal status and StudentDirectory, creates/updates User and reset-token state, then executes an Enrollment → User linking UPDATE joined through Subject with `s.schoolId = route schoolId`. | Mixed admin/manager write flow with several models; every relation write must remain in the same school and transaction. |
| `src/app/api/tenant-management/schools/[schoolId]/student-directory/import/route.ts` | Transactional raw SQL compares and locks school-specific StudentDirectory/User/removal rows before importing. | Mixed admin/manager control plane; parameterized school filter and full transaction-client propagation required. |
| `src/app/api/tenant-management/schools/[schoolId]/[roster]/route.ts` | Reads roster/filter options through CTEs joining User, StudentDirectory, StudentSchoolRemoval, Subject and Enrollment; uses bound school ID in each tenant-owned source. | Read-only on this route, but raw SQL still needs a same-school context for school-admin requests and an explicit manager path for cross-school access. |
| `src/app/api/teacher/subjects/[subjectId]/route.ts` | Subject lock uses `id + teacherId + schoolId`; many class/grade writes occur in interactive transactions using the tx client. | Representative school-bound gradebook transaction. Inventory every PATCH branch and its nested operations before converting. |
| `src/app/api/lms/quizzes/[id]/attempt/route.ts`, `submit/route.ts`, `manual-grade/route.ts` | Raw locks cover Subject, Quiz and Attempt. Subject locks include `schoolId`; quiz/attempt locks rely on already resolved quiz/student/attempt IDs and related checks. | Put context before the first lock; test all lock paths against two schools and cross-linked parent records. |
| `src/app/api/lms/live-quiz/join/route.ts` and session mutation routes | Lock join/session rows, mutate participant/event/answer state and advance sequence values. Most session routes resolve `schoolId` and use session ownership checks. | Tenant-scoped session transactions; test join-code resolution and reconnects so the session's school is the source of truth, not a client-supplied school ID. |
| `src/app/api/tenant-management/google-drive-audit/readiness/route.ts`, `legacy-pilot/route.ts` | School-fixed operational endpoints use explicitly read-only DB transactions for readiness/snapshot work; separate pilot flow can initiate provider-side permission work. | Fixed-school operational exception, not a generic ordinary tenant route. Keep the provider-side pilot separate from DB read transactions and maintain Drive owner authorization. |
| `src/lib/google-drive-audit-core.mjs` / `scripts/audit-google-drive-access.mjs` | Operator audit starts `SET TRANSACTION READ ONLY` as first SQL statement and accepts an explicit school ID. | Operator-only read-only tools; not part of this development-cycle runtime API or the separate PR #356 Production posture audit. Never run them against Neon in this cycle. |

### Raw SQL inventory additions

The reviewed source index also surfaced `FOR UPDATE` in password recovery, class submission, teacher scoring, Live Quiz join, quiz attempt/submit/manual grading, module editing, attendance/bulk-score paths, Google OAuth identity, and outbox claiming. Tagged SQL with bound parameters is used in the inspected examples; the global outbox uses fixed SQL and positional parameters. The two existing Google Drive audit runners use a read-only transaction guard.

The source index is not a substitute for a full raw-SQL callsite search. Continue tracing every `$queryRaw`, `$queryRawUnsafe`, `$executeRaw` and `$executeRawUnsafe` use, including Prisma calls made through `tx` and helper parameters.

## 10. Mutation-path pass

The model-to-route reference has been complemented by a `.create` / `.upsert` source search. Important write families surfaced include:

- Tenant/account setup: School/User/TenantInvitation creation in registration and Tenant Manager workspace provisioning; StudentDirectory and StudentDirectoryRequest import/request paths; StudentSchoolRemoval upsert plus User disable/restore.
- Class/gradebook: Subject and Enrollment creation; GradeCategory, GradeBand, Assessment, Score and GradeChangeHistory mutations in teacher subject/score/attendance flows; GradeVerificationEmailDelivery tracking.
- Activities/submissions: ClassActivity, attachment, BankQuestion, ActivitySubmission, ActivityRubricEvaluation and ActivitySubmissionFile writes; submission replacement and file-entitlement cleanup occur across DB and provider stages.
- LMS: module/activity/lesson/attachment/quiz/question creation under class activity management; LessonProgress and LessonNote upserts; LmsQuizAttempt and LmsQuizResponse writes in attempt/submit routes.
- Integrations: Google Chat/Drive connections, student Drive connection, GoogleIdentity, GoogleDriveFilePermission and GoogleChatMembershipSync are primarily upsert/update paths; GoogleChatSpace is created during provisioning.
- Communication: Announcement and SchoolAnnouncement creation, AnnouncementRead and ClassChatReadReceipt upserts, and ClassChatMessage creation.
- Live Quiz: Session, Answer, Event and Outbox creation, Participant upsert, and Feedback creation; dispatcher mutates outbox state through cross-school raw SQL.
- System/auth: AuthThrottle upsert and token/challenge creation/deletion happen outside the ordinary portal data paths and need explicit system/auth classification.

This is still a source-search summary. Nested create/update/delete methods, `createMany`, bulk updates and deletes need their own complete route-by-route pass.


## 11. Update/delete and read-only compatibility findings

Targeted update/delete searches surfaced these additional mutation paths:

- User/account updates: profile, media, password, email-change, login/session state, Google identity, student class-invitation linking, Tenant Manager administrator management and student removal/restoration.
- Tenant finance: invoice status/payment updates are in the school-specific invoice route; reminder create/delete is in the daily cross-school cron.
- Student roster: StudentDirectory roster reads/updates and StudentSchoolRemoval upsert/update are in the school admin roster and student-removal routes.
- Gradebook: Subject, Assessment and ClassActivity updates are concentrated in teacher subject, activity, attendance and score routes; Enrollment is created/updated/deleted in class enrollment and teacher subject flows.
- Activities/submissions: ActivitySubmission upsert and Score cleanup/update occur in submission and teacher activity/score flows; ActivitySubmissionFile and associated R2/Drive objects have separate provider lifecycle.
- LMS: LmsQuizAttempt and LmsQuizResponse updates occur in quiz attempt/submit/manual-grade routes; progress/notes use their own endpoints.
- Integrations: GoogleDriveFilePermission lifecycle updates are in `src/lib/google-drive-permission-lifecycle.ts`; Google Chat connection updates are in `src/lib/google-chat.ts`; Google Chat Space deletion/unlink paths are in `src/lib/google-chat.ts` and the teacher Space route.
- Invitation deletion is in `src/app/api/tenant-management/schools/[schoolId]/invitations/route.ts`; class activity, enrollment, score and attachment cleanup paths must retain their parent-school checks.

### Read-only transaction ordering constraint

The existing Google Drive operational readiness/audit routes and the Drive audit core use `SET TRANSACTION READ ONLY` as the **first** SQL statement in their interactive transaction. PostgreSQL requires transaction characteristics to be set before a query executes. A tenant wrapper that begins with `SELECT set_config(...)` and only then attempts `SET TRANSACTION READ ONLY` would break these read-only paths.

Therefore, the eventual transaction API must accept an explicit transaction mode:
- writable: establish transaction-local school context before protected queries;
- read-only: execute `SET TRANSACTION READ ONLY` first, then set `app.current_school_id` transaction-locally, then execute protected reads.

The context setter itself should be a parameterized fixed query on the interactive transaction client (for example `SELECT set_config('app.current_school_id', $1, true)`). It must never use session-level state.

### Security meaning of the PostgreSQL setting

A custom GUC such as `app.current_school_id` is trusted context only because the server code supplies it from a verified principal. PostgreSQL custom settings are not an authentication mechanism: any code able to issue SQL under the runtime role may be able to set a custom GUC itself. RLS using that setting can defend against omitted application filters and accidental cross-tenant queries, but does not by itself protect against arbitrary SQL execution or a compromised runtime credential. That threat boundary must be stated in the RLS design; least-privilege runtime credentials, parameterized SQL, injection prevention, and tightly controlled privileged paths remain mandatory.


## 12. Final targeted row-lock route pass

| Location | Source behavior confirmed | Context / review note |
|---|---|---|
| `src/app/api/student/activities/route.ts` | Student identity comes from `requireRole("STUDENT")`; activity listing and ID lookup constrain Subject to `student.schoolId` and same-school Enrollment. Start/submit transactions lock Subject by `id + schoolId`, then revalidate current Activity and Enrollment before creating/updating QuizAttempt and Score. | Strong representative student transaction pattern. Context must be established before the lock; retain the transaction-local revalidation and verify all nested gradebook writes. |
| `src/app/api/teacher/hq-schedule/route.ts` | A short-lived HMAC grant contains teacher, school, academic year and term. The handler reloads the teacher and checks the grant school equals the current User school; data scope combines `schoolId + teacherId + academicYear + term`. Write transaction locks Subject using those values and upserts Scores through parameterized raw SQL, then writes AuditEvent rows. | Special delegated/grant-based teacher flow. Keep token validation, live User-school revalidation, exact term scope, transaction lock and score row ownership together. The HMAC grant is not a substitute for current account validation. |
| `src/app/api/teacher/subjects/[subjectId]/bulk-scores/route.ts` | Preflight resolves Subject by `id + teacherId + schoolId`; transaction locks with the same three fields, re-reads Subject, executes chunked Score upsert SQL and creates audit entries. | Good parent-scoped bulk-write pattern. Include all chunks and audit writes in the same tenant transaction. |
| `src/app/api/teacher/subjects/[subjectId]/attendance/route.ts` | Read/write paths resolve Subject by `id + teacherId + schoolId`; attendance-day creation locks the same Subject, creates Assessment, creates Score rows and writes AuditEvent. Bulk attendance uses a SQL upsert for Scores under the same class lock. | Good school-scoped transactional pattern; test all createMany/bulk SQL paths and preserve Subject-first lock order. |
| `src/app/api/lms/quizzes/[id]/manual-grade/route.ts` | Transaction first locks LmsQuizAttempt by `id + quizId`, then loads the attempt with nested quiz/activity/module/subject filters for `teacherId + schoolId`, checks the resolved Subject school, locks Subject by `id + teacherId + schoolId`, then updates response/attempt and optional gradebook Score rows. | Existing role/parent checks prevent a successful cross-school teacher operation. For RLS and defense in depth, establish tenant context before the first lock and make the initial lock/find predicate tenant-aware wherever possible. |
| `src/app/api/lms/live-quiz/join/route.ts` | Student identity comes from `requireRole("STUDENT")`; join transaction first locks Session by unique `joinCodeHash`, then resolves the Session with `schoolId = student.schoolId`, checks the session Subject school and enrollment, then upserts Participant and writes Session/Event state. | Join code is a resource selector, not tenant authority. Context must come from the authenticated student before lock/query; retain session-school and enrollment checks. |

The source-index query for the literal `"use server"` did not surface a SAGA Server Action file. Treat this as a search result, not proof that all server-action or component server-side execution paths have been excluded; the complete file/tree review remains open.


## 13. Privileged-route inventory — Tenant Manager and school-admin gates

A targeted search for `requireTenantManager()`, `requireSchoolAdmin(schoolId)`, `tenantManagerIdentity()` and direct `isTenantManager` checks produced the following additional route map.

### Tenant Manager-only routes

| Route | Target scope / behavior | Context classification |
|---|---|---|
| `src/app/api/tenant-management/schools/route.ts` | Global school list, cross-school account/class/payment/enrollment aggregates; provisions new workspaces and updates selected school plan/status/payment. | Global platform control plane. Requires a separately authorized database capability. |
| `src/app/api/tenant-management/schools/[schoolId]/invoices/route.ts` | Manager reads/creates/updates invoices for the route-selected school; invoice transactions also create payment/audit records. | Platform-authorized action targeted to one school; the target is not necessarily the manager's own `schoolId`. |
| `src/app/api/tenant-management/schools/[schoolId]/administrators/route.ts` | Manager selects a teacher by `userId + schoolId`, refuses changes to a Tenant Manager identity, then uses an advisory transaction lock keyed by target school and changes school-admin status with a concurrent-admin count check. | Cross-school platform control plane with a per-target-school transaction. The manager's principal and target school must remain distinct. |
| `src/app/api/tenant-management/payments/export/route.ts` | Global Tenant Manager payment export, optionally filtered to one selected school; school filter is checked for existence before selecting payments. | Cross-school platform reporting. A query parameter selects data but is not authorization. |

### School-admin routes where Tenant Manager is also accepted

| Route | Source authorization and data behavior | Context classification |
|---|---|---|
| `src/app/api/tenant-management/schools/[schoolId]/activity/route.ts` | `requireSchoolAdmin(schoolId)`; audit rows are selected through actor.schoolId and school entity reference. | Normally one-school admin context; Tenant Manager exception must be explicitly represented and scoped to requested school. |
| `src/app/api/tenant-management/schools/[schoolId]/settings/route.ts` | `requireSchoolAdmin(schoolId)`; reads/updates selected School settings and writes an AuditEvent. | Mixed admin/manager operation. Keep school-admin route target bound to principal school unless the explicit manager capability is used. |
| `src/app/api/tenant-management/schools/[schoolId]/invitations/route.ts` | `requireSchoolAdmin(schoolId)`; manages invitations for the selected school. | Mixed admin/manager path; invitation creator and invited account must remain same-school constrained. |
| `src/app/api/tenant-management/schools/[schoolId]/student-directory-requests/route.ts` | `requireSchoolAdmin(schoolId)`; reviews requests belonging to the selected school. | Mixed admin/manager path; request row and reviewer school must agree unless a separately authorized manager path is in use. |
| `src/app/api/tenant-management/schools/[schoolId]/student-removals/route.ts` | `requireSchoolAdmin(schoolId)`; reauthenticates manager/admin, locks and updates selected-school User/directory/removal rows, then runs Drive cleanup after commit. | Mixed path with sensitive account mutation. Tenant Manager cross-school action needs separate target-school capability and remains subject to original Drive-owner authorization; do not revoke owner-managed permissions. |
| `src/app/api/tenant-management/schools/[schoolId]/[roster]/route.ts` | `requireSchoolAdmin(schoolId)`; roster queries are parameterized with target school ID; teacher roster also marks Tenant Manager account protected. | Mixed read path; school admins are own-school only, Tenant Manager may inspect selected school. |
| `src/app/api/tenant-management/schools/[schoolId]/portal-account/route.ts` | `requireSchoolAdmin(schoolId)`; selected-school student account creation/activation and Enrollment linking inside one transaction. | Mixed path; parent School, directory row, student User and Enrollment link all need target school agreement. |
| `src/app/api/tenant-management/schools/[schoolId]/student-directory/import/route.ts` | `requireSchoolAdmin(schoolId)`; import transaction performs school-bound directory/account/removal reads and writes. | Mixed path; target-school identity must be explicit and every imported row stay within that school. |

### Routes granting a Tenant Manager capability while retaining the manager's own school data scope

- `src/app/api/school-announcements/route.ts` queries school announcements with `schoolId: user.schoolId`. A manager can satisfy the teacher/admin role gate for marking Important, but the read/create data is still bound to the manager's own session school. This is not a global school-announcement browser.
- `src/app/api/teacher/school-announcements/[announcementId]/route.ts` resolves an announcement by `announcementId + teacher.schoolId`. Its `canManage()` helper treats school admin, Tenant Manager or original author as a capability for editing. The row lookup remains own-school scoped.
- `src/app/api/tenant-management/google-drive-audit/route.ts`, `readiness/route.ts` and `legacy-pilot/route.ts` accept Tenant Manager or the designated school admin for a configured FCU audit school. These are fixed-school operational audit/pilot paths, not unrestricted global database administration. Read-only DB transaction ordering and Drive-owner/provider constraints remain in force; the pilot's external provider effects must not run inside read-only DB transactions.

### Auth/helper-level manager identity dependencies

- `src/lib/auth.ts` resolves Tenant Manager identity during `getSession()` using configured identity plus database-backed `tenantManagerEmail` linkage.
- `src/app/api/auth/login/route.ts`, `src/lib/google-auth.ts` and `src/app/api/profile/email-change/route.ts` use manager identity logic during account/session transitions.
- `src/app/api/tenant-management/schools/[schoolId]/[roster]/route.ts` and `administrators/route.ts` use Tenant Manager identity to protect account-management operations.

**Design gate:** The ordinary request wrapper must not attempt to encode these distinctions in a caller-settable custom GUC such as `app.is_tenant_manager`. The verified application capability and the database privilege mechanism are separate design questions. We still need a least-privilege, database-enforceable way to perform genuine cross-school manager operations without turning the ordinary runtime tenant role into a general RLS bypass.
