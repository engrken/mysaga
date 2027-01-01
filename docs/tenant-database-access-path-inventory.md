# SAGA Portal — database access-path inventory (phase 1)

**Status:** source-derived execution-path inventory to guide tenant-context adoption. It is not an exhaustive per-query audit and does not enable RLS.

**Application baseline:** `main` at `4712d3043e25c03d0714bcfbe534eea0139285b8` (2026-12-27). The source inventory contains 128 App Router API route handlers under `src/app/api`. The companion schema ownership matrix from [merged PR #356](https://github.com/engrken/mysaga/pull/356) classifies 58 Prisma models: 20 with a direct `schoolId`, 35 whose ownership is inherited through relations, and 3 root/auth/system models requiring explicit classification.

## 1. Coverage and confidence

This first pass used the recursive Git tree, schema-derived ownership matrix, targeted code search, and inspection of representative authentication, LMS, class-chat, tenant-management, raw-SQL, and cron paths.

| Surface | Source-tree result | Current conclusion |
|---|---:|---|
| API Route Handlers | 128 | Enumerated by path and grouped below. Each handler remains an individual authorization/query review item. |
| `actions.ts` / `action.ts` modules | 0 dedicated files found | SAGA is currently API-route-led. Still search for inline Server Actions before final route migration; do not infer zero server-side mutations from this filename check alone. |
| Prisma transaction/raw SQL | Multiple files and operation types | Some business workflows still transact directly; merged PR #357 added verified transaction-local context to selected boundaries, not a universal tenant-context guarantee. Targeted examples and remaining gaps are listed below. |
| Scheduled/background handlers | 2 cron routes | Both now have fixed transaction-local worker markers after CRON_SECRET validation. The marker is not an RLS policy; least-privilege worker grants and forced-RLS tests remain open. |
| Health/read-only tools | Health route and Drive audit tools | Keep operational diagnostics and owner-authorized audits separate from tenant traffic. |

This document does not claim that every Prisma call, raw SQL statement, nested write, external integration callback, page-local mutation, or inline Server Action has been enumerated. The 128 route paths are an inventory baseline only. A full call-site scan and restricted-role negative-test matrix remain prerequisites before any RLS migration.

## 2. API route inventory

| Route family | Count | Typical ownership / boundary |
|---|---:|---|
| `/api/auth/**` | 15 | Public sign-in, registration, invitations, password/email recovery, Google identity, student-directory onboarding. Some operations happen before a school tenant is established. |
| `/api/teacher/**` | 29 | Teacher-owned classes, grades, attendance, LMS content, submissions, Chat/Drive integration and school announcements. Must verify teacher and school on the resource itself. |
| `/api/student/**` | 12 | Student identity, enrollment, grades, lessons, LMS activities, announcements, Google identity/Drive, and submission monitoring. Must derive school from the authenticated user and require same-school enrollment where applicable. |
| `/api/lms/**` | 25 | Class-owned modules, quizzes, assessments, lesson progress/notes, attachments and Live Quiz. Most ownership is inherited through Subject, Activity, Enrollment, User, or Live Quiz Session relationships. |
| `/api/tenant-management/**` | 15 | School registry, roster, administrators, invitations, invoices, payments, removals and Google Drive audits. The tenant-manager identity is a platform-level cross-school authority, not an ordinary school-scoped teacher. |
| `/api/class-chats/**`, `/api/portal-chat`, `/api/school-announcements` | 7 | Group conversations and school/class boards. Resolve the owning school through Subject/Class or the school registry; do not infer from message IDs alone. |
| `/api/submissions/**` | 5 | Student-created and teacher-downloaded work; ownership may flow through Activity and Enrollment. File/object authorization must use the same verified school and class relationship. |
| `/api/profile/**` | 6 | Authenticated account and security state. User identity is school-bound, but email/password challenges require separate identity/bootstrap handling. |
| `/api/activities/**` | 2 | Shared activity file/material operations; trace through class/activity ownership. |
| `/api/cron/**` | 2 | Service-triggered cross-school processing; explicit worker boundary required. |
| Calendar, Cognix, content-image, health, Google callback, media, portal, activity badges, quick-check, and school discovery | 10 | Mixed public, operational, integration, or tenant-derived scope; individually classify before enabling policies. |
| **Total** | **128** | |

Representative high-priority files:

- LMS and gradebook: `src/app/api/teacher/scores/route.ts`, `src/app/api/student/activities/route.ts`, `src/app/api/submissions/route.ts`, `src/app/api/lms/classes/[classId]/modules/route.ts`, and `src/app/api/lms/quizzes/[id]/attempt/route.ts`.
- Live Quiz: `src/app/api/lms/live-quiz/**`, `src/app/api/lms/quizzes/[id]/live-sessions/route.ts`, and `src/lib/live-quiz/**`.
- Group chat / boards: `src/app/api/class-chats/**`, `src/lib/class-chat-access.ts`, `src/app/api/portal-chat/route.ts`, and `src/app/api/school-announcements/route.ts`.
- School/platform administration: `src/app/api/tenant-management/**` and `src/lib/auth.ts`.
- Files: `src/app/api/activities/**`, `src/app/api/submissions/**`, `src/app/api/lms/classes/**/drive-*`, `src/app/api/teacher/google-drive/**`, and `src/lib/google-drive-permissions.ts`.

## 3. Identity, tenant resolution, and bootstrap paths

### Normal teacher/student session

`src/lib/auth.ts` issues an HTTP-only signed session containing the user ID, role, and `schoolId`. On each `getSession()`, it verifies the JWT and performs a root-Prisma lookup of the user and school, rejecting mismatched role/school claims, disabled accounts, stale password/email identity state, inactive/expired school state, and invalid demo identity.

`src/proxy.ts` blocks cross-origin browser mutations and preserves the read-only demo write guard. It explicitly leaves route authentication, role checks, and school ownership to each Route Handler.

**Implication:** `getSession()` is itself a database access path. A future RLS rollout cannot simply wrap only the final page/API query; it needs an authenticated bootstrap sequence that uses the signed subject and school claim, then revalidates the user and school on the same transaction client before protected operations proceed. Never trust a client-supplied `schoolId` as the context source.

### Existing resource authorization helpers

- `src/lib/class-chat-access.ts` calls `getSession()` and then resolves the Subject separately. Both steps currently use the shared root Prisma client rather than one transaction.
- `src/lib/live-quiz/access-control.ts` expresses teacher ownership and student same-school/enrollment rules as pure predicates. Route-level reads and writes must remain in the transaction carrying the eventual RLS context.
- The existing API pattern frequently authenticates first and later queries using `schoolId` predicates. These explicit predicates remain important defense-in-depth and must not be removed when RLS is added.

### Pre-tenant and identity operations

Public school discovery, teacher school creation, student directory verification, invitation redemption, password recovery, email verification, security OTP and auth throttling do not all begin with a normal authenticated tenant session. Public login has a selected-school context; invitation preview/preflight has a token-hash-only context; password-reset completion has a token/user/school context; forgot-password issuance has school/email/user markers and a locked same-school account. The generic `EmailVerificationChallenge`, final registration/invitation claim, Google-first class-invitation callback and other pre-session state remain explicit registry/identity control-plane paths. The email-OTP class-join path now uses an exact invitation/school/email/user capability and challenge ID/binding hash. Do not force an ordinary school context where no tenant membership exists yet.

## 4. Existing transaction and raw-SQL patterns

The source already uses interactive Prisma transactions for consistency and row locking. They are useful adoption points, but most call sites start transactions directly and do not set a shared tenant context.

| Representative path | Current behavior | Tenant-context migration note |
|---|---|---|
| `src/app/api/teacher/scores/route.ts` | Locks Subject with parameterized `$queryRaw`, then reads/writes activity/submission state in the same transaction. | Put tenant context first in this existing transaction; do not create a nested one. |
| `src/app/api/submissions/route.ts` | Locks Subject and saves student submission in one transaction. | Preserve the lock/commit boundary and pass the context-bearing transaction client through the whole operation. |
| `src/app/api/student/activities/route.ts` | Locks Subject for quiz start/submission and checks grade state. | Keep the teacher/student concurrency contract and verify the same school in every raw and ORM query. |
| `src/app/api/auth/register/route.ts` | Creates or joins a school, redeems invitation/verification and creates account/enrollment. | Separate pre-tenant identity work, tenant-registry work, and the new user's school transaction; a new-school flow cannot assume a pre-existing tenant context. |
| `src/app/api/tenant-management/schools/route.ts` | Tenant manager queries aggregate school, account, enrollment and payment data across schools. | This is an explicit platform-management path, not a normal tenant transaction. |
| `src/lib/google-drive-audit-core.mjs` / `scripts/audit-google-drive-access.mjs` | Read-only catalog/data audit transaction. | Keep owner-authorized audit mode distinct; preserve read-only first-statement guarantees and do not convert it into a normal tenant write context. |

Raw SQL appears in both interactive transactions and standalone operations. Parameterized Prisma template queries reduce injection risk but do not confer tenant isolation. Every query must be classified by the underlying table's direct or inherited owner. The transaction-local context helpers in `src/lib/tenant-context.ts` are now used by selected session/bootstrap, public identity/recovery, teacher score, student submission, legacy quiz, LMS quiz, Class Chat, Live Quiz and fixed cron-worker paths after [PR #357](https://github.com/engrken/mysaga/pull/357) merged. This is still partial adoption: every remaining Route Handler, inline Server Action/page-local mutation, raw SQL statement, nested write, callback and background job must be reviewed. Context plumbing is not an isolation boundary without reviewed RLS policies and restricted runtime grants.

## 5. Scheduled and background execution

| Entry point | Current work | Required isolation model |
|---|---|---|
| `src/app/api/cron/tenant-billing-reminders/route.ts` | Authenticated cron enumerates issued invoices across schools, creates reminder rows and sends email. | Enumerate authorized schools in a bounded job, then execute tenant-row reads/writes in per-school transactions. Email must occur after the transaction commits; avoid a global tenant-data query under an ordinary school context. |
| `src/app/api/cron/live-quiz-outbox/route.ts` | Cron dispatches a queue whose rows are related to Live Quiz sessions across schools. `src/lib/live-quiz/outbox.ts` uses raw SQL claim/cleanup/status queries; the publisher receives `schoolId`. | Treat queue claiming as a system-worker operation with narrowly defined privileges. Process per-school rows for follow-up state changes, or design a reviewed worker policy that cannot be reused by request traffic. Include SKIP LOCKED, claim-token, retry, and retention behavior in tests. |
| `src/app/api/health/route.ts` | Minimal `SELECT 1` connectivity probe. | Keep it table-independent and read-only; it should not require user tenant context. |
| Google Drive audits and notification/integration callbacks | May inspect ownership, permissions, deliveries or external resource identifiers. | Keep read-only operator audits and service callbacks in explicit scopes; prove ownership from server-resolved school and parent relations before changing data or calling external APIs. |

A cron bearer secret proves that a trusted scheduler invoked the route; it does not establish a school identity or justify unlimited cross-school SQL under the request runtime role.

## 6. Global, platform, and mixed-scope paths

- `requireTenantManager()` enables cross-school management functions. A tenant-manager's authority must be explicit and auditable; the absence of `app.current_school_id` must not silently grant all-school access.
- `School` is the tenant registry/control-plane root. Public registration and school selection need narrowly allowed registry operations, while school-management changes require the platform manager.
- `AuthThrottle` and `EmailVerificationChallenge` are identity/bootstrap state with different lifecycle and keying from classroom/grade data.
- `api/health`, database audit tools, cron workers, and callback handlers must each have their own minimum table/operation scope.
- Demo principals are read-only, must remain isolated from real tenant rows, and should fail closed if any helper cannot identify their demo mode.

## 7. Transaction migration order

1. Finish the model-to-table relationship map and query/raw-SQL/nested-write scan. Resolve multi-parent cases (for example Enrollment↔Subject/User, Score↔Enrollment/Assessment, LMS quiz response/attempt chains, Live Quiz participants/answers/events/outbox, and Drive permissions).
2. Define the authenticated bootstrap API: validate signed user identity and tenant membership, then enter a transaction that sets and verifies `app.current_school_id` before any protected query. Keep identity/registry exceptions explicit.
3. Migrate small, high-confidence tenant operations first: read/write pairs whose ownership is a single Subject/User/School, then gradebook/LMS multi-parent flows, then chat/file access and integrations.
4. Migrate each cron/outbox path with an explicit worker strategy, bounded batch size, idempotency, retry, and no root-client escape from the transaction.
5. Implement a separate, audited platform-manager access path. Do not use a client-controlled `schoolId`, a broad all-school query, or a bypass-role assumption as the shortcut.
6. Test two synthetic schools under the restricted runtime role: missing context, cross-school reads/writes, mismatched parents, nested writes, raw SQL, object-download authorization, rollback, pool reuse, and global manager allowed/denied cases.
7. Only after all paths are transaction-safe, prepare additive table-by-table RLS with both `USING` and `WITH CHECK`. Review table ownership and FORCE RLS separately.

## Explicit boundary

This phase is static source inventory only. No SAGA Neon endpoint, compute, branch, query, migration, Production data, RLS policy, role/grant, environment, merge, Preview, or Production deployment was accessed or changed. The read-only audit and transaction-context foundation are now merged as PRs #356 and #357, respectively; their merge does not mean the catalog audit was run against Neon or that Production RLS/grants changed.


## 8. Second-pass transaction and relationship review (2026-12-25)

This pass inspected the authentication/bootstrap helper, representative gradebook/submission/LMS transactions, the Live Quiz session routes and outbox SQL, tenant-manager operations, and key Prisma relation definitions. It is a focused risk review, not yet a line-by-line enumeration of every Prisma call in all 128 handlers.

### Highest-priority transaction units

| Unit | Source finding | Required migration invariant |
|---|---|---|
| Session and public identity bootstrap | `getSession()` reloads User and School inside a verified school-context transaction. Public login resolves exactly one email/student-number key inside a read-only selected-school context; bounded OTP completion updates that same selected-school User inside a writable transaction. Public invitation preview/registration preflight resolves exactly one token hash inside a read-only token-scoped context. Password-reset completion binds token hash, user ID and school ID before updating User, claiming the token and invalidating sibling reset links. Forgot-password issuance binds school/email before locking one eligible User, then binds the user ID before replacing reset tokens. Email-OTP class join binds invitation hash, school, email, user, challenge ID and binding hash; challenge consumption, User verification, invitation recheck and enrollment execute in one transaction. Tenant-manager fallback has its own read-only fixed-marker boolean lookup. | Keep ordinary principal reload, unauthenticated login selector, invitation token selector, recovery issuance/completion and platform identity fallback distinct. The generic `EmailVerificationChallenge` remains a global identity table without a school key; the class-OTP caller has a dedicated row capability but that does not complete the generic table's RLS policy. Final registration/invitation claim, Google-first class-invitation callback and Google identity-linking need their own pre-session scopes. Do not turn any marker into general school or platform enumeration. |
| Grade writes | `src/app/api/teacher/scores/route.ts` preloads Enrollment and Assessment separately. The activity-backed branch uses a Subject row lock and transaction; the no-activity branch currently calls the save routine with the root Prisma client and is not transactional. | Bring both branches into a transaction-bearing tenant context. Confirm Enrollment and Assessment resolve to the same Subject and school. Preserve the existing Subject lock and audit write. |
| Assignment submissions | `src/app/api/submissions/route.ts` preflights Activity/Enrollment and storage metadata, then locks Subject and revalidates Activity/Enrollment in a transaction; R2 deletion occurs after commit. | Set context first in the existing transaction; enforce Activity.Subject = Enrollment.Subject; retain the transaction rechecks. Keep network/object-storage operations outside retried database work. |
| Legacy quiz activities | `src/app/api/student/activities/route.ts` has separate start and submit transactions with Subject locks and enrollment/attempt rechecks. | Set context in each existing transaction before tenant reads; retain lock order, attempt limits, publication/deadline checks, and score updates. |
| LMS quiz attempts | `src/app/api/lms/quizzes/[id]/attempt/route.ts` locks Subject/Quiz or Attempt/Subject, then rechecks quiz/activity/module and writes attempt/response rows. | Set context inside each existing transaction. Prove Quiz → Activity → Module → Subject, User, and optional Enrollment all agree on the same school. Keep attachment object verification outside transaction where possible. |
| Live Quiz | Join, leave, answers, control, live-session creation, and heartbeat use interactive transactions and raw SQL row locks. | Set context as the first SQL statement in each current transaction. Keep session/quiz/subject ownership aligned, preserve session lock order and answer idempotency. |
| Tenant management | `/api/tenant-management/schools` intentionally performs cross-school aggregates and changes a selected School/Payment. | Retain this as an explicit platform-manager scope, separate from ordinary school RLS. Do not treat a missing school context as permission to enumerate all schools. |

### Multi-parent relationship checks that RLS alone does not replace

- `Score` references both `Enrollment` and `Assessment`; verify that both parents belong to the same Subject.
- `ActivitySubmission` and `QuizAttempt` independently reference `ClassActivity` and `Enrollment`; verify both resolve to the same Subject.
- `ClassActivity` has a Subject and an optional Assessment; the Assessment must belong to that same Subject.
- `LmsActivity` has a Module and optional Assessment; the Assessment's Subject must equal the Module's class Subject.
- `LmsQuizAttempt` references Quiz, User, and optional Enrollment. Validate the Quiz's full Subject chain, the student's school, and the enrollment's subject/student relationship.
- `LmsQuizResponse.questionId` is a scalar without a declared relation in the Prisma model. Validate that it identifies a question in the same Quiz as its Attempt; also validate optional `sourceQuestionId` consistently.
- `LmsLiveQuizSession` already binds host User to `schoolId` with a composite relation, but the Quiz's Subject chain still needs to match the session school.
- `LmsLiveQuizParticipant` references Session and User separately; verify student school = session school.
- `LmsLiveQuizAnswer` references Session and Participant separately; verify participant.sessionId = answer.sessionId.
- `LmsLiveQuizEvent`, `LmsLiveQuizOutbox`, and `TenantInvoiceReminder` inherit tenant ownership through Session or Invoice. Policies/tests must follow the parent relationship, not assume a direct `schoolId` column exists.

Where stable composite foreign keys are practical, prefer them in addition to application checks and RLS. For polymorphic or historical relations, use explicit in-transaction validation and document the allowed semantics before adding constraints.

### System workers and control plane

- The billing-reminder cron uses a scheduler secret but scans invoices across schools and writes reminders that inherit school ownership from Invoice. Split trusted school enumeration from per-school transactions; send email after commit and preserve reminder idempotency/retry semantics.
- Live Quiz outbox claim/cleanup/dead-count operations currently use root raw SQL over a queue whose tenant is inherited through the Session. Keep queue claiming in a narrowly scoped worker capability; process any tenant-owned follow-up through the verified school's context. Preserve `FOR UPDATE SKIP LOCKED`, claim tokens, leases, retry backoff, and dead-letter behavior.
- Health checks, Google Drive owner-authorized audits, public identity/registration, School registry operations, and platform tenant-manager actions need explicit minimum privileges. A cron token or operational credential is not a tenant identity.

### Remaining work before enforcement

1. Complete the route-wide Prisma and raw-SQL call-site scan, including inline Server Actions and integration callbacks; enumerate exact callsites, not merely route families.
2. Decide and test the identity-bootstrap and separate platform-manager contracts.
3. Adapt every existing multi-step transaction in place. The context helper must be the first database statement inside that transaction; do not nest interactive transactions or leave a root-Prisma escape in the callback.
4. Add cross-parent consistency constraints or explicit checks for every direct/inherited model, including file and object-download ownership.
5. Test missing context, same-tenant access, cross-tenant read/write denial, mismatched parent references, raw SQL, nested writes, rollback/pool reuse, and the permitted platform/worker paths under restricted runtime roles.

**Status of this second-pass review:** this section records the risk inventory before the later partial Phase-2 application migrations documented in §9. The score, submission, activity, LMS, class-chat and Live Quiz transaction changes in §9 supersede the earlier no-callsite baseline only for the listed operations. Coverage remains partial; the inventory does not claim every route, action or query is migrated.


## 9. Phase-2 implementation status (2026-12-25; source/CI only)

The transaction-context foundation is now used by the following protected application units on this PR branch. Each context-bearing transaction first installs and verifies `app.current_school_id`, then revalidates the signed-in principal's user ID, role, school membership and school lifecycle on the supplied transaction client.

| Implemented unit | Transaction boundary retained |
|---|---|
| `src/app/api/teacher/scores/route.ts` | Enrollment and Assessment are resolved together; Subject is locked; both activity and non-activity score writes, Score upsert and AuditEvent now run in the same verified school transaction. |
| `src/app/api/submissions/route.ts` | Student submission flow keeps its existing Subject lock and in-transaction Activity/Enrollment rechecks; object-storage checks and cleanup remain outside the DB transaction. |
| `src/app/api/student/activities/route.ts` | Legacy quiz start and submit operations retain Subject locking, enrollment/attempt checks and score writes inside verified school transactions. |
| `src/app/api/lms/quizzes/[id]/attempt/route.ts` and `src/lib/lms-quiz-access.ts` | Quiz access, attempt start/answer operations use tenant context and revalidate the quiz/activity/module/Subject/student/enrollment ownership chain. |
| `src/lib/class-chat-access.ts` | Class-chat membership lookup now uses the supplied school-context transaction client after principal validation. |
| Live Quiz: `join`, `leave`, `answers`, `heartbeat`, `control`, `quizzes/[id]/live-sessions`, `events`, `leaderboard`, and `feedback` | Existing session locks, ownership checks, participant/session relationships, event/answer idempotency, feedback writes and protected reads stay within verified teacher/student school transactions. SSE poll/count operations open short revalidated transactions; no database transaction is held open for the stream. |
| `tests/tenant-context-core.test.mjs` | Source regression assertions cover Live Quiz routes using context, the correct principal role, explicit context-failure handling, and no root-Prisma escape in those transaction units. |

### Remaining SAGA blockers (not yet migrated)

- `src/lib/auth.ts::getSession()` uses the signed cookie only as a narrow `{userId, schoolId, role}` selector, then reloads the ordinary/demo user and school lifecycle inside `withSchoolContextTransaction`; disabled state, role/school binding, password-change time, email verification/identity-change timestamp, demo identity and subscription state are checked before returning a session. The optional configured tenant-manager fallback now uses `hasTenantManagerIdentityOwner()` under a read-only `app.current_tenant_manager_identity` scope, with a boolean-only result and synthetic forced-RLS coverage; retain it as a distinct platform identity exception.
- Public login has read-only selected-school lookup and same-school writable OTP completion; public invitation preview/preflight uses a token-hash-only context; password reset and forgot-password issuance/completion use token/user/school or school/email/user scopes. Email-OTP class join now rechecks the invitation, consumes its exact challenge, verifies the student and enrolls in one transaction under invitation/school/email/user/challenge markers; Google Chat sync remains after commit. The generic `EmailVerificationChallenge`, final registration/invitation claim, Google-first class-invitation callback, Google identity linking and other pre-session identity operations still need explicit scope design.
- Not every API route or nested relation path has been migrated. The 128-handler inventory is not a statement that all handlers are now protected by transaction context.
- School/tenant-manager operations are deliberately cross-school and need a separately audited platform-manager capability, not an ordinary school principal context.
- Tenant invoice reminder cron and Live Quiz outbox now use distinct fixed transaction-local worker markers after their CRON_SECRET checks (see §§10–11). Their markers remain source-level context plumbing until reviewed least-privilege RLS policies and worker-role grants are installed.
- Google Drive/object storage ownership, all remaining callbacks, inline actions (including page-local actions), raw SQL outside migrated paths, and complete parent-integrity coverage still need line-by-line review.
- The helper does not activate RLS. No application-wide proof exists yet that every protected database access uses the context client.

**Current implementation status:** meaningful route-level migration and focused regression coverage are present, but this remains a partial source/CI tranche. Do not enable RLS, merge for Production, or deploy until bootstrap, platform/worker exceptions, remaining routes and two-school tests have all passed the full release gate.


## 10. Live Quiz outbox worker context split (2026-12-25; source/CI only)

- Ordinary student/teacher Live Quiz requests now call the school-scoped dispatcher with the authenticated `{id, schoolId, role}` principal. Claim, mark-published and retry statements join/check the owning `LmsLiveQuizSession.schoolId`; a tenant request cannot claim or acknowledge another school's outbox row. Each database step opens a fresh school-principal transaction and revalidates the principal.
- Global retention cleanup, cross-school claim, and dead-letter aggregation are reserved for `/api/cron/live-quiz-outbox` after its timing-safe `CRON_SECRET` check. The worker path installs the fixed transaction-local `app.current_live_quiz_outbox_worker=live-quiz-outbox-cron-v1` marker for each database step.
- Queue semantics remain unchanged: bounded claim batches, `FOR UPDATE SKIP LOCKED`, lease expiry, claim-token fencing, retry backoff, terminal dead-letter handling, published-only retention cleanup and sequence-only provider wakeups. Provider network calls remain outside the database transaction.
- This is a source-level authority split and a disposable-PostgreSQL SQL regression, not an installed RLS policy. Production grants, worker-role restrictions and full two-school RLS enforcement remain open. The worker marker must be included in a separately reviewed least-privilege RLS policy before enabling enforcement.


## 11. Tenant invoice reminder worker context (2026-12-25; source/CI only)

- `/api/cron/tenant-billing-reminders` authenticates its timing-safe `CRON_SECRET` before using the fixed `app.current_tenant_billing_reminder_worker=tenant-billing-reminder-cron-v1` transaction-local marker.
- The cross-school invoice candidate read, reminder reservation insert and failed-email reservation cleanup each execute through the transaction client inside a separate short worker-context transaction. The unique `(invoiceId, daysFromDue)` key still handles concurrent duplicate runs.
- `sendPortalEmail` remains outside database transactions. Failed delivery removes the reserved reminder under the worker context, preserving the existing retry behavior.
- This separates the scheduled system capability from ordinary school principals without holding DB locks during email I/O. It is not a Production RLS policy or restricted database role; complete worker-role grants and forced-RLS tests remain required before enforcement.


## 12. Live Quiz participant and answer composite relationships (2026-12-25; source/CI only)

- `LmsLiveQuizParticipant.schoolId` is backfilled from its owning `LmsLiveQuizSession.schoolId`. A preflight aborts the migration if an existing participant's User belongs to a different school. The migration leaves legacy data unchanged if this check fails.
- Participant `(schoolId, sessionId)` now references `LmsLiveQuizSession(schoolId, id)`, and participant `(schoolId, studentId)` references `User(schoolId, id)`. The redundant school key makes the same-school rule enforceable by PostgreSQL, not just by the route.
- `LmsLiveQuizAnswer(sessionId, participantId)` references `LmsLiveQuizParticipant(sessionId, id)`, so an answer cannot bind a participant from a different session even when both records exist.
- New participants are created with the authenticated student's school ID. The disposable composite-FK test checks valid writes, legacy backfill, preflight rollback, cross-school participant rejection and cross-session answer rejection.
- This migration is not applied to Production. The Quiz-to-Subject-to-School parent chain still has application-level verification but not a complete set of school composite keys. RLS policies, runtime database-role grants and the rest of the API/query inventory remain separate enforcement work.


## 13. Live Quiz read and feedback endpoint context (2026-12-25; source/CI only)

- `events` and `leaderboard` now load their session, subject/enrollment membership, participant data and event/leaderboard aggregates through a single verified school-principal transaction. No root Prisma reads remain in either route.
- `feedback` POST validates the completed session, participant/enrollment membership and feedback upsert through one verified school-principal transaction. Feedback review GET checks the host session and loads anonymized feedback inside one such transaction.
- SSE keeps its existing short stream lifetime and PostgreSQL fallback poll. Its initial session authorization runs in a school context; each later session/count poll independently opens a short principal-validated school transaction, so no interactive transaction remains open during streaming or provider subscription.
- Source regression asserts all three routes use the verified context client and do not reference root Prisma. Production RLS, restricted DB roles, and the remaining quiz-to-subject parent-key chain are still open.


## 2026-12-27 current implementation status

- [PR #356](https://github.com/engrken/mysaga/pull/356), [PR #357](https://github.com/engrken/mysaga/pull/357) and [PR #360](https://github.com/engrken/mysaga/pull/360) are merged to `main`.
- PR #357 migrates selected access paths, including session bootstrap, public password/invitation operations, teacher score writes, submissions, legacy quiz, LMS quiz, Class Chat, Live Quiz and both scheduled worker paths. The full 128-route/API, inline Server Action/page-local mutation, nested-write, callback, Drive/object-storage and raw SQL review is still incomplete.
- PR #356's catalog audit is guarded read-only tooling; it has not been run against SAGA Neon. Do not access SAGA Neon for ordinary development while its CU limit is exhausted.
- PR #360's R2 cleanup utility has not been run. Exact bucket configuration, Cloudflare token scope, lifecycle/public-access/retention settings and the dedicated maintenance role remain unverified.
- PR #416 is the current-main source re-integration for account-wide session revocation. Its additive generation migration and generation-aware auth/tenant transaction changes remain Draft and have not been validated or deployed. All tests are deferred until the requested development updates are complete.
- Production RLS, FORCE RLS, runtime privilege reduction and a two-school restricted-runtime-role acceptance suite are not enabled or certified.


## 2026-12-28 account-session generation update (source-only)

PR #416 extends the transaction-context foundation with an account-scoped `User.sessionVersion` generation. Session reload compares the signed claim to the current User row; high-risk tenant-bound operations and provider callbacks pass that generation into row-locked school-principal transactions. This is a source implementation only. The additive migration is not applied to Production, and no session revocation action is active in Production.

Covered in the current Draft source pass: standard login/session reload and issuance paths; Google Drive/Chat/identity-link OAuth initiation and final persistence; Engineering HQ delegated token issue/use; Class Chat/LMS Quiz access helpers; Live Quiz join/session/control/events/feedback/heartbeat/leaderboard/leave; quiz attempts/session creation; student activities/submissions; teacher score mutations; profile email change; and the all-device revocation mutation itself.

Still open: complete method-by-method review of all 128 route handlers, raw SQL, nested writes, scheduled jobs, all callbacks, Server Actions/page-local mutations and less frequently used account/security endpoints. Confirm each operation's session-generation ordering and object/tenant ownership; do not infer coverage from this feature list.


## Server Action census follow-up (2026-12-29)

The current-main code-search census found no `"use server"` directive in source and no dedicated `actions.ts` / `action.ts` Server Action modules. The apparent `*Action.tsx` matches are UI components only. No inline Server Action was identified in this repository snapshot. This narrows the remaining server-side mutation census, but does not close the 128-route method-level scan, raw SQL/nested-write/callback/worker inventory or the restricted-runtime-role negative-test requirement.


## 14. 2026-12-29 account-wide session revocation integration status

- The current `main` baseline for this review is `3b716912775d56ea42337b41dd620ca928196cc5`.
- Draft PR #416 adds the persisted `User.sessionVersion` generation to signed browser sessions and revalidates it on normal session reload. Password login, registration, demo, class-invitation and Google sign-in issuance paths populate the generation.
- The account-wide sign-out action requires password confirmation, same-origin validation, a streamed 2 KiB request cap, identity-scoped throttling and a row-locked tenant transaction. The generation increment and audit event commit together; the current cookie is cleared after commit. Demo accounts are excluded.
- Pending Drive/Chat OAuth and student identity-link flows, Engineering HQ delegated grants, and selected class-chat/LMS/Live Quiz/student activity/submission/teacher score/profile transactions now carry or revalidate the initiating generation. Final consolidated review must still inspect every callback and protected transaction caller before treating this as complete.
- PR #416 supersedes the stale, unmerged PR #363 and is independent of that old branch. It remains Draft; its additive migration has not been applied to Production. No account has been revoked in Production.
- This does not close the broader authorization inventory. The 128 Route Handler files still require individual route/query/object-level review, and the inventory of inline Server Actions/page-local mutations, raw SQL, nested writes, provider callbacks, Drive/object storage, workers and backup/restore paths remains open.
- SAGA Neon remains out of scope while its CU allowance is exhausted. No Production catalog audit, RLS activation, role/grant change or database query was performed for this update.
- The consolidated validation is intentionally deferred until all development updates are complete. Do not dispatch workflows or use CircleCI during this development pass.


## 2026-12-29 — Public student quick-check identity and grade-read boundary

The public `/api/quick-check` path now has an explicit source-level transaction boundary:

- The route enforces a streamed 4 KiB JSON request cap before Zod parsing.
- The code-request phase resolves the exact school/student-number/email tuple under purpose-bound transaction-local selectors. Student-removal, StudentDirectory and existing Student account lookups use the same transaction client, with the transaction marked read-only.
- The verification phase rechecks the current removal, directory and existing-account identity in one school-scoped transaction, consumes the exact OTP using both its opaque challenge ID and keyed binding hash, and reads the student's published enrollment/grade graph through that same transaction client.
- The previous split where the challenge was consumed in one transaction and grades were fetched later through root Prisma calls has been removed. A roster/account change between verification and grade retrieval can no longer slip into a separate database transaction.
- A source-contract regression was added for the request cap, identity context, challenge scope and absence of root-Prisma student/enrollment reads. It has not been run in this development pass.

This is source-level context plumbing and transaction consistency, not an active RLS boundary. Production RLS remains disabled; transaction-local custom settings are not unforgeable against arbitrary SQL under a stolen runtime credential. Any eventual RLS rollout still requires reviewed policies, a genuinely restricted runtime role and the negative-test matrix. No SAGA Neon endpoint, compute, branch, query, migration or Production data was accessed.


## 2026-12-29 — Public identity route follow-through

Additional source-level controls were added to adjacent public identity flows:

- `/api/auth/student-directory-request` now caps JSON at 4 KiB. Its eligibility/preflight reads run in a read-only transaction scoped to the exact school ID, normalized Student ID and email. The verification phase rechecks conflicts and school eligibility, consumes only the exact OTP ID + keyed binding hash, and creates the request through the same tenant-context transaction client. Root-Prisma reads and writes were removed from the route.
- `/api/auth/class-invitation` now caps JSON at 2 KiB and delegates preview lookup to the existing exact invitation-hash, read-only capability helper instead of issuing an unscoped root-Prisma query. The join route is capped at 4 KiB.
- `/api/auth/student-registration-name` is capped at 2 KiB. It remains a separate public roster-lookup path and is still in the route-by-route tenant-scope review; the body cap is not a substitute for a dedicated tenant lookup capability.
- `/api/profile/email-change` and `/api/profile/security-otp` now enforce 4 KiB and 2 KiB streamed JSON caps respectively, with explicit 413 responses for oversized bodies.
- The source-contract manifest now covers these public identity/profile endpoints plus quick-check. No test command was run.

The complete public identity inventory is still open. Remaining public routes, account-management actions, page-local Server Actions, nested relation paths, raw SQL, asynchronous workers and backup/restore paths require a line-by-line authorization review. The current context helpers are preparatory source plumbing; Production RLS is still disabled, and arbitrary SQL under a stolen runtime credential can still forge transaction-local settings. No database, migration, workflow, build, deployment, secret or production configuration was changed.


## 2026-12-29 — Further bounded JSON and LMS principal boundaries

The same review added streamed JSON limits to the demo-session selector (2 KiB), teacher score update (2 KiB), Live Quiz join PIN (2 KiB), and LMS answer-release switch (2 KiB). The lesson-progress route already had a 2 KiB cap and was left unchanged.

The answer-release route also moved from a standalone root-Prisma transaction to `withSchoolPrincipalContextTransaction`. The signed teacher principal is revalidated and locked for the duration of the quiz lookup, class-ownership check and answer-release update; every query now uses the supplied transaction client. Invalid/revoked principal context fails closed as 401. Source-contract coverage was added, not executed.

These fixes reduce request parsing exposure and make the mutation's authorization lifetime transaction-bound. They do not close the full 128-route authorization inventory; other unbounded JSON paths and page-local Server Actions remain under review. No test/build/workflow/Neon/deployment action was performed.


## 2026-12-29 — Account security and LMS authorization follow-through

Further inspection of account-management paths found several root-Prisma reads/writes that were outside the transaction-local principal boundary even though their final mutation already revalidated the session. The following paths now use the signed school principal for the complete database sequence:

- `/api/profile/password`: account and latest eligible OTP reads, incorrect-attempt increments, password update, OTP claim/cleanup and audit event all use school-principal transactions. The six-digit OTP schema is also normalized to the intended six-digit regex.
- `/api/profile/email-change`: current-account and duplicate-email preflight queries now run inside a locked school-principal transaction; confirmation already consumes the exact challenge and changes the email in the principal transaction.
- `/api/profile/security-otp`: account verification, replacement OTP issuance and mail-failure cleanup now use school-principal transactions. If the principal is revoked while mail delivery is failing, cleanup can fail closed; the unconsumed OTP is short-lived (10 minutes) and the next issuance replaces outstanding codes.
- `/api/lms/quizzes/[id]/answer-release`: the principal transaction and 2 KiB body cap described above are retained.

Source-contract assertions now require no root-Prisma access in these three profile security routes and verify the intended transaction model. The full tests/builds remain deliberately deferred until all development edits are complete. Other unscoped profile reads and all remaining API/Server Action/page-local/raw-SQL/worker paths are still part of the open authorization inventory. Production RLS is not active.


## 2026-12-29 — Registration-name lookup and exact security-OTP lifecycle

- `/api/auth/student-registration-name` now performs its directory lookup through a dedicated read-only transaction with exact school ID, normalized student number and email selectors. The route no longer uses root Prisma for roster data. It still returns only the name after an exact registered-email match and retains its network/identity throttles plus 2 KiB request cap.
- `/api/profile/security-otp` now rechecks the account row inside the OTP-issuance transaction using the same current user, school, role, session generation, email and password hash verified by the request. If the account changed between password verification and OTP creation, issuance aborts.
- The issuance transaction returns the new OTP row ID. If mail delivery fails, cleanup now deletes only that exact ID for that user/purpose/target, rather than all matching unused OTP rows; this prevents a delayed failure from deleting a code issued by a concurrent request.
- Source-contract tests cover the dedicated read-only route scope and exact-row cleanup; not run.

The public identity surface has been further narrowed, but full route and Server Action inventory remains open. These transaction-local scope helpers are preparatory plumbing and explicit query scoping, not active Production RLS. No SAGA Neon access, migration, workflow, build or deployment was performed.


## 2026-12-29 — Profile and school-announcement mutation boundaries

- `PATCH /api/profile` now enforces a 1 MiB streamed JSON cap (preserving its bounded but relatively large grade-component configuration payload) and performs the user/profile, school letterhead and audit writes through `withSchoolPrincipalContextTransaction`. A revoked/stale principal fails closed with 401. The existing faculty-only field gate and unique Faculty ID response remain intact.
- `POST /api/school-announcements` now enforces a 96 KiB streamed JSON cap (covering the 12,000-character announcement field and JSON escaping) and creates the announcement plus audit event in one school-principal transaction. Stale teacher sessions return 401.
- Added source-contract checks in `tests/request-origin.test.mjs`; not executed.

The announcement GET is still a scoped read through the authenticated user's school filter; this entry concerns the POST mutation only. The overall 128-route review remains incomplete. No database, migration, workflow, build or deployment was performed.


## 2026-12-29 — Class Chat authorization lifetime and request caps

- Added `withClassChatAccessTransaction` to re-resolve the current non-demo teacher/student session, lock/revalidate the principal, and verify teacher-owned subject or same-school student enrollment inside the same transaction as the callback.
- Class Chat message pagination/read-receipt updates now run through that helper. Message creation and the author's read-receipt upsert are atomic and recheck same-class access under the locked principal.
- Attachment download message metadata reads and unsent-attachment linked-message checks now use the transaction helper rather than root Prisma after a point-in-time access check.
- Added streamed JSON caps: 64 KiB for message text/attachment metadata, 4 KiB for attachment upload metadata, and 2 KiB for discard references.
- Added same-origin mutation guards to message POST, attachment upload-url POST and discard POST.
- Regression assertions were added to `tests/class-messenger.test.cjs`; not executed.

The R2 HEAD verification and signed-upload/download calls remain outside database transactions by design; only provider operations occur there. A revocation after a presigned URL is issued cannot invalidate that already issued URL, so the upload-url remains short-lived (5 minutes), private and unusable as a posted message unless the account still passes the send-time transaction check. No R2 bucket/provider configuration was changed.


## 2026-12-29 — Assignment upload and platform control-plane transaction boundaries

- `POST /api/submissions/upload-url` now caps upload metadata at 4 KiB and verifies the current student principal, assignment publication/status, enrollment, grade lock and offline-submission flag inside one school-principal transaction before issuing the 15-minute signed R2 PUT URL.
- `POST /api/submissions/drive-upload-session` now caps metadata at 4 KiB and performs assignment, exact enrollment choice, offline-submission and Drive connection checks inside one school-principal transaction. Google Drive token refresh and resumable upload-session initialization happen after the DB transaction; a stale/revoked student principal fails closed with 401.
- The tenant-manager control-plane route `/api/tenant-management/schools` now uses a dedicated platform-identity context. It locks/revalidates the current teacher row against manager ID, school, current email, session generation and configured unique tenant-manager identity; the manager's own school lifecycle is also locked and checked. GET dashboard aggregation is read-only in that context; POST workspace/invitation/audit writes and PATCH tenant subscription/payment/audit writes use the contextual transaction client.
- Tenant workspace POST/PATCH now enforce same-origin mutation checks and 4 KiB / 8 KiB request limits. No root-Prisma access remains in this control-plane route.
- Class-chat attachment upload-url authorization now uses the transaction-bound class access helper; the helper rechecks the live principal and class ownership/enrollment in the transaction before signing the 5-minute R2 URL.
- Source-contract assertions were added/extended for these paths; not run.

Important boundary: transaction-local tenant settings and query predicates are explicit application controls, not active Production RLS. Production RLS remains disabled, and the current runtime credential model has not been changed. R2/Drive upload URLs are provider capabilities with short TTLs; issuing one cannot be retroactively revoked, but later database attachment/submission association still rechecks current authorization. The remaining full API/Server Action, worker, raw SQL and background access inventory is open. No SAGA Neon, provider bucket configuration, workflow, test, build, or deployment was accessed or changed.


## 2026-12-29 — Google class-invitation pre-email roster boundary

The public Google class-invitation start handler now has a two-stage, read-only lookup:

- The opaque invitation digest is resolved through the existing exact `findPublicClassInvitation` helper.
- It then revalidates the same digest, resolved school ID and normalized Student ID in a new nested transaction-local capability. Subject expiration/draft state and school lifecycle, removal status, StudentDirectory profile and existing User account are read through the same callback transaction client.
- The existing onboarding behavior remains: removed, disabled or mismatched identities fail closed; students without both a directory profile and account are sent to the standard school-approval registration fallback; eligible existing students can proceed to Google OAuth.
- The route retains its 4 KiB streamed JSON cap and invitation/network throttles and no longer imports or calls root Prisma.

The new helper uses only the existing invitation-hash, school-ID and student-number context keys and starts its transaction read-only. Added source-contract coverage, not executed. This is explicit source-level query scoping, not active RLS. The OAuth callback and later Drive permission synchronization still require their own full database/provider boundary review. No SAGA Neon, migration, workflow, build or deployment was performed.


## 2026-12-29 — Nested platform and school-administration route review

- `/api/tenant-management/schools/[schoolId]/administrators` now revalidates the configured platform manager identity and performs target-teacher lookup, last-active-school-admin count, conditional admin-flag update and audit write inside one platform-manager transaction. A configured platform identity cannot be modified from this tenant-school screen. The PATCH requires same-origin metadata and a 2 KiB body cap.
- `/api/tenant-management/schools/[schoolId]/invoices` GET is a read-only platform-manager transaction. POST creates the invoice and its audit event after the recipient lookup in the same transaction (email delivery is after commit). PATCH locks/re-reads the invoice, checks duplicate payment reference, writes invoice/payment/audit and returns the refreshed row in one platform-manager transaction. Both mutation routes require same-origin metadata and 4 KiB body caps. No root Prisma calls remain in this route.
- `/api/tenant-management/schools/[schoolId]/invitations` now uses `withSchoolAdminAuthorityTransaction`: global managers are dispatched through the configured unique manager identity context; ordinary school admins must remain in their own school and have their active teacher row revalidated with `isSchoolAdmin = true` under the principal lock. List, account-conflict lookup, invite rotation/create, revoke and audit use the contextual transaction client. Create/revoke enforce same-origin metadata and 4 KiB / 2 KiB body caps. Create plus audit and revoke plus audit are atomic. Email delivery happens after commit.
- Added source-contract assertions for school-admin/manager and invoice route boundaries and school-invitation authority. Tests not run.

These additions extend coverage of the tenant control plane and school membership management, but do not represent completion of all API/Server Action/page-local route authorization paths. Database transaction GUCs are not a substitute for Production RLS with a genuinely restricted runtime role. No DB, migration, grant, secret, workflow, build, test, or deployment was executed.


## 2026-12-29 — Source consistency corrections

A source read-back identified doubled backslashes in the email-format regular expressions used by the Google-invitation, quick-check, student-directory-request, registration-name and platform tenant-manager context validators. These were corrected to the intended JavaScript regex escapes (`\\s` and `\\.` in source text). A similar correction was made to the Google Drive upload-session MIME-type and filename-sanitization regexes. The request-origin source-contract file now asserts the exact intended patterns for the Drive session and at least one scoped email validator; its edited block was read back after correction. None of these source-contract tests has been run.

 
## 2026-12-29 — Student archive/restore route session-lock follow-through

- The school-admin/tenant-manager authority helper is now used for both archive and restore operations on `/api/tenant-management/schools/[schoolId]/student-removals`.
- The current-password query and bcrypt comparison occur inside the transaction callback after the administrator session-generation lock is acquired. All archive/restore reads, writes and audit rows use that callback transaction client. No root Prisma client is imported by this route.
- The POST/PATCH body is streamed under an 8 KiB cap and same-origin mutations are required. The external Drive permission reconciliation occurs only after the database transaction commits.
- Added a source-contract suite to `test:tenant`; not executed. No SAGA Neon/Production, CI, build, external provider configuration or deployment was accessed.

 
## 2026-12-29 — School-admin directory, roster and provisioning routes

The school-administration mutation/read tranche was moved onto `withSchoolAdminAuthorityTransaction`:

- `student-directory/import`: credential check, per-school advisory lock, scoped duplicate scans, inserts and audit write all use one transaction; origin and streamed 1 MiB cap added.
- `student-directory-requests`: scoped GET and atomic approve/reject with audit; streamed 2 KiB PATCH and same-origin check.
- `portal-account`: administrator password is revalidated inside the generation-bound transaction containing account, activation token, enrollment link and audit mutations. Email delivery happens after commit. Failure cleanup uses another authority-checked transaction.
- `settings`: tenant-scoped GET; duplicate school-name lock/check plus profile update/audit in one transaction; bounded same-origin PATCH.
- `[roster]`: roster GET and roster PATCH use the same locked authority helper. Manual student verification, directory operations, account email/verification changes, token invalidation and audit records use the callback transaction. Teacher tenant-manager protection is evaluated within the transaction, not via a separate root-Prisma helper. Email notification callbacks remain after commit.

The source-contract suite covers root-Prisma absence, authority helper usage, session generation fields, mutation origin/body limits and post-commit provider work. The suite and all existing checks remain unexecuted by instruction. Source inspection does not prove production role grants or active RLS. Full route/action/job census remains incomplete, and no Neon/Production operation was performed.

## 2026-12-30 — R2 upload issuance follow-up

Upload URL issuance for all six private R2 namespaces now checks same-origin and uses streamed JSON body limits. Content Canvas pending-image deletion received matching origin/body protections. Existing session/role and tenant-specific resource checks remain in place; this tranche does not migrate those route database reads to the new locked authority helpers, so the API authorization inventory must continue to track them for tenant-context review. No R2 provider configuration or object deletion was performed.
## 2026-12-30 — Attendance route database access-path update

- Added the teacher attendance workspace's select-only subject/category/grade-band/assessment/enrollment/score/student-directory access to the session-generation-bound school transaction surface.
- Attendance meeting creation and mark updates now use the validated principal transaction for reads, row locking, raw parameterized score upsert, writes and audit records. No root Prisma access remains in the attendance handler.
- This records the application access path only; it does not establish Production RLS behavior, restricted-role enforcement or live database posture.

## 2026-12-30 — Teacher gradebook access-path updates

- Bulk score import now locks the teacher-owned Subject before its enrollment/assessment preflight and performs validation, parameterized chunked upserts and audit writes in the session-generation-validated principal transaction.
- Grade-change history reads now use the select-only school-session transaction. Both handlers no longer use the root Prisma client for tenant-scoped operations.

## 2026-12-30 — ISO export database access-path update

- ISO grading export subject/gradebook and student-directory reads now use the select-only school-session transaction with the signed session generation. The external workbook generator is invoked only after the database transaction has completed.

## 2026-12-30 — Teacher gradebook GET database path update

- The main teacher gradebook GET now performs subject and student-directory reads through the session-generation-bound select-only transaction. PATCH/POST remain unreviewed for this change and continue as separate open paths.

## 2026-12-30 — Teacher subject PATCH tenant access-path updates

- Class identity/schedule changes, grading-sheet component updates and student grade visibility changes now use the signed session-generation-bound principal transaction; each rechecks exact teacher/school ownership after acquiring the Subject lock.
- Same-school Class ID duplicate validation is serialized by locking the School row before the Subject row.
- These three PATCH operations no longer depend on the legacy root-Prisma subject preflight. Other PATCH/POST operations are tracked separately.

## 2026-12-30 — Teacher grading-category transaction access-path update

- Category hierarchy validation now reads the locked subject, category rows and assessment/category links through the signed teacher-principal transaction; category edits/create and audit event commit together.
- The root-Prisma subject snapshot was removed from the category-creation branch and retained only for the roster-import path pending its own refactor.

## 2026-12-30 — Teacher roster import database access-path update

- School plan and seat count, target Subject state, duplicate enrollment lookup, school student-account matching, enrollment inserts and audit event now execute through the signed teacher-principal transaction.
- Post-commit Google Chat synchronization is best-effort. Roster response and directory-name enrichment use the session-generation-bound select-only transaction.

## 2026-12-30 — Teacher subject POST access-path completion checkpoint

- Category creation, student roster import and assessment creation in `POST /api/teacher/subjects/[subjectId]` now use signed session-generation-bound principal transactions for tenant validation and writes.
- Attendance assessment creation seeds initial score rows and audit event in the same transaction. Roster response reads are session-generation-bound; optional Google Chat sync remains post-commit.

## 2026-12-30 — Submitted grade correction access-path update

- Grade correction now reads current grade configuration and target enrollment scores under the locked Subject in the signed teacher-principal transaction. Enrollment change, submission-state reset, outbox supersession, grade-change history and audit event are atomic.

## 2026-12-30 — Grade recall database access-path update

- Grade recall now uses the signed teacher-principal transaction for subject lock/state read, reset to Draft/private state and audit event.

## 2026-12-30 — Teacher subject deletion database path update

- Subject metadata read is generation-bound and select-only; final DRAFT recheck, audit event and exact tenant-scoped deletion use the signed teacher-principal transaction.
- Drive/Chat provider cleanup remains before cascade deletion to preserve entitlement evidence.

## 2026-12-30 — Teacher grade submission access-path update

- Subject/category/assessment/enrollment-score reads, pending activity/review counts, DRAFT-to-SUBMITTED state transition and audit event now share the signed teacher-principal transaction.

## 2026-12-30 — Registrar verification database access-path update

- Subject state/timestamp/enrollment reads, stale confirmation check, VERIFIED transition, audit and email outbox creation now share the signed teacher-principal transaction. Notification delivery remains post-commit.

## 2026-12-30 — Teacher roster update access-path update

- Subject/roster/student account reads, enrollment update and audit now use the signed teacher-principal transaction. Drive entitlement cleanup and permission synchronization remain post-commit; directory enrichment uses the select-only school-session transaction.

## 2026-12-30 — Teacher roster removal database access-path update

- Exact Subject lock/state check, enrollment lookup, Chat membership removal, enrollment deletion and audit event now execute in the signed teacher-principal transaction. Chat membership restoration compensates failed DB commits; Drive entitlement reconciliation is post-commit.

## 2026-12-30 — Grading setup copy access-path update

- Source/target subject checks, category/grade-band reads and replacement, parent-ID remapping and audit now use the signed teacher-principal transaction with deterministic two-subject lock ordering.

## 2026-12-30 — Student remark database access-path update

- Enrollment ownership, remark update and audit event now use the signed teacher-principal transaction with the Subject row lock and current DRAFT-state validation.

## 2026-12-30 — Grading category deletion access-path update

- Category ownership, child/assessment reference checks, deletion and audit now share the signed teacher-principal transaction with Subject row lock and DRAFT-state validation.

## 2026-12-30 — Assessment deletion access-path update

- Subject lock/state check, assessment ownership and LMS/activity link reads, deletion and audit now use the signed teacher-principal transaction.

## 2026-12-30 — Grade-band access-path update

- Current grade-band IDs, ownership checks, replacement writes and audit now execute in the signed teacher-principal transaction under the Subject lock.


## 2027-01-01 — Live Neon runtime-role posture verification

Read-only catalog inspection of the Neon `main` branch (`neondb`) confirmed:

- 59 public tables; **0 tables with RLS enabled**; **0 public RLS policies**.
- The login role `saga_runtime` exists and is neither superuser nor BYPASSRLS, and cannot create databases or roles.
- Effective role-grant inspection reports SELECT on all 59 public tables and INSERT/UPDATE/DELETE on 58 public tables.
- A read-only query executed as `saga_runtime` confirmed access to representative school, student-directory and audit tables.
- The latest applied Prisma migration recorded in the database is `20261223000100_school_scoped_foreign_keys`.

This confirms that tenant isolation still depends on application authorization and transaction-bound query discipline. The runtime role is not a superuser, but its broad table grants are not a least-privilege RLS rollout. No policy, grant, role, migration, row data, or Production configuration was changed. The RLS trust model must be completed before enabling policies: a caller able to execute arbitrary SQL as the shared runtime role can set a custom GUC, so GUC-only policies are not a defense against a compromised SQL execution path.
