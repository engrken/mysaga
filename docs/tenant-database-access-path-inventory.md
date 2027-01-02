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
- PR #365 remains Draft. Its automatic checks passed on the recorded head; its manual-only comprehensive account/session/auth/tenant workflow is still outstanding.
- Production RLS, FORCE RLS, runtime privilege reduction and a two-school restricted-runtime-role acceptance suite are not enabled or certified.


## 14. School roster removal/restoration transaction (2026-12-27; source/CI only)

- `src/app/api/tenant-management/schools/[schoolId]/student-removals/route.ts` now has a streamed 8 KiB request boundary for POST and PATCH. Ordinary school administrators are revalidated through `withSchoolPrincipalContextTransaction`, with the administrator flag and current password checked inside the same transaction as the archive/restore writes.
- The platform tenant-manager path remains a deliberately separate cross-school transaction: exact actor `FOR SHARE` lock, configured/linked identity recheck, then current-password verification before roster work. Do not infer that this exception is RLS-ready; its dedicated platform capability and restricted database role remain unimplemented.
- Archive still serializes on `StudentDirectory`, then checks active removal state, then locks the matching student User. Restore still locks the removal row before the target student User. Student account disable/restore, credential-token invalidation and audit event remain atomic.
- Google Drive entitlement reconciliation remains outside the committed archive transaction. It was not invoked during this source-only change.
- Regression assertions were added to `tests/tenant-roster-manual-actions.test.cjs`. Exact source/test commit `09e4181bd848280ced024a4a3c67d09b560636fc` passed all three automatic checks: Learning Workspace regression (Prisma, LMS/learning, tenant roster/navigation, private R2 safety, release manifest, type-check, lint and Next.js production build), Secret scan and Dependency security. Follow-on commits changed only the two audit-note files; application/test files are unchanged from the validated commit.
- This closes only the administrator/password boundary on this endpoint. Student-directory bulk import, invitations, student-directory request decisions, school settings, the other authorization inventory entries, platform-manager RLS design, restricted-role two-school tests and Production RLS/grants remain open.


## 15. Bulk Student Directory import transaction (2026-12-27; source/CI only)

- `src/app/api/tenant-management/schools/[schoolId]/student-directory/import/route.ts` now parses the request stream under a 2 MiB byte cap while retaining the existing 250-row schema maximum. Oversized JSON receives 413; malformed JSON receives 400.
- Current-password verification and import writes now share one transaction. Ordinary school admins are revalidated with `withSchoolPrincipalContextTransaction` and a same-school `isSchoolAdmin` check. The platform manager remains a separate cross-school exception with locked actor/configured identity revalidation and a locked target-School active/subscription/expiry check; it is not an installed platform RLS capability.
- School import advisory locking, directory/User/removal duplicate lookups, non-overwriting `createMany(skipDuplicates: true)`, skipped-row results and the audit event remain within the transaction. Rate-limit clearing happens only after commit.
- `tests/tenant-student-directory-import.test.cjs` adds source regressions for streamed body size, principal authorization, password timing and manager exception. Existing tests still assert that import cannot create portal accounts or overwrite records.
- This is a source/CI hardening change only. Student-directory requests, invitations, settings, remaining tenant-management operations, the complete route/action/raw-SQL inventory, dedicated platform-manager capability, restricted-role two-school tests and Production RLS/grants remain open.
- The import hardening branch is stacked on the student-removal Draft branch; do not merge it independently of that base until the base branch has landed or this PR is retargeted/rebased.


- On stacked PR #397 head `13d13d0cc32ef9eedea6ab70d733529782dee974`, Dependency Security and Secret scan passed. The Learning Workspace regression did not trigger because its PR-base filter excludes this dependent branch; tenant-specific tests, type-check, lint and production build remain unverified until PR #397 is retargeted/rebased onto `main`. No manual workflow was dispatched.


## 16. Tenant invitation route authorization and acceptance serialization (2026-12-28; source/CI only)

- The invitation list, creation and revocation handlers now use a shared transaction helper. Ordinary local admins go through `withSchoolPrincipalContextTransaction` plus an in-transaction school-admin recheck. A platform manager is handled as a separate cross-school exception with locked actor identity, configured/linked identity revalidation and locked target-School lifecycle validation.
- GET reads pending invitations through the authorized transaction. POST validates role authority inside the transaction, applies a 2 KiB streamed JSON limit, locks the same-school/email invitation key, checks for an existing account, and commits pending-invitation replacement, new invitation and audit event together. Email remains post-commit.
- DELETE uses a bounded request body, locks the target pending invitation row `FOR UPDATE`, and commits deletion plus audit event together. Accepted/non-pending invitations cannot be revoked through this action.
- Public registration now obtains the same school/email advisory key before claiming an invitation, serializing invitation acceptance against admin-side pending-invitation replacement.
- Regression coverage was added in `tests/tenant-invitations.test.cjs`. This route's source changes do not complete the separate dedicated platform-manager RLS capability. Student-directory request decisions, school settings, the remaining handler/Server Action/raw-SQL inventory, restricted-role two-school tests and Production RLS/grants remain open.
- Branch `security/saga-school-invitations-transaction-auth-20261228` is stacked on the student-directory import Draft PR (#397), itself stacked on student removal (#396). Review and merge only in dependency order, after the base PRs are validated and landed or after appropriate retarget/rebase.


- PR #398's exact source/test commit `066a3d5c87ecfa0edc866885c08d9e2943d3e8ce` passed automatic Dependency Security and Secret Scan. The Learning Workspace regression workflow did not run because its PR-base filter excludes the stacked target; tenant tests, type-check, lint and production build still require validation after retarget/rebase to `main`.


## 17. Student Directory request review transaction and directory-write serialization (2026-12-28; source/CI only)

- GET and PATCH on `student-directory-requests` now use transaction-bound actor revalidation and a locked active target School. Local school admins use the school-principal helper; platform managers remain a separate locked configured-identity cross-school exception.
- PATCH has a streamed 2 KiB request boundary. It locks the pending request row `FOR UPDATE`; rejection and audit or approval, directory creation and audit commit atomically.
- Approval shares the school advisory key `student-directory-import:${schoolId}` with bulk CSV import. Conflict locks follow StudentDirectory → StudentSchoolRemoval → User, and approval rejects an active archive record.
- The archive route now acquires the same directory-write advisory lock before its existing StudentDirectory → StudentSchoolRemoval → User lock sequence. This prevents approval/import/archive interleaving over the same school directory operation.
- Regression checks in `tests/student-directory-request.test.cjs` are part of the full test chain. Automatic Dependency Security and Secret Scan passed on source/test head `eba0a88bf4f284d61d034ada037ac576d769c76d`; the Learning Workspace workflow excludes this dependent PR base, so tenant tests, type-check, lint and build still require validation after retarget/rebase to `main`.
- StudentDirectory manual creation from the tenant roster, other tenant-management endpoints, complete raw-SQL and Server Action inventory, dedicated platform-manager RLS design, restricted-role two-school acceptance and Production RLS/grants remain open.


## 18. School profile settings transaction (2026-12-28; source/CI only)

- GET and PATCH for the school profile route now use transaction-bound admin revalidation. Ordinary local admins use the school-principal capability; the platform manager remains a distinct cross-school exception with locked identity verification.
- The platform manager can continue updating profile metadata for inactive workspaces; the target School row is locked. Local school admins remain restricted by the principal helper's active/subscription checks.
- PATCH has a streamed 2 KiB body limit. The profile update and audit event commit together. Duplicate school-name validation is now inside the same transaction under an advisory key shared with new school creation and existing-school-name registration.
- Source assertions were added to `tests/tenant-operations.test.cjs`, part of `npm run test:tenant`. The exact pre-rebase source/test commit `c7f22cfccdaf7dcfa671c56abb5d0ff8905ab9ac` passed automatic Dependency Security and Secret Scan; the new parent is the latest #399 head `913418a9d6480182ea17ce47ae8da26e7f3a6149`. The stacked PR still needs the full tenant test/type-check/lint/build gates after a main-targeting validation run.
- Other tenant-management reads/writes, the remaining Server Action/raw-SQL inventory, dedicated platform-manager capability, restricted-role two-school testing and Production RLS/grants remain open.


## 19. Tenant roster manual mutation transaction (2026-12-28; source/CI only)

- PATCH for the tenant roster route now has a streamed 2 KiB body limit and transaction-bound current-password proof. Ordinary school admins are revalidated through the school-principal helper; the platform manager remains a separate locked configured-identity exception with a locked active target School.
- All student PATCH mutations acquire `student-directory-import:${schoolId}`, the same school advisory key used by import, directory-request approval and archive. Class-only directory creation, directory edits, manual verification and student-account edits therefore serialize with those other write paths.
- Mutation conflict locks follow StudentDirectory → StudentSchoolRemoval → User. Active archives block student edits/verification, disabled users cannot be manually verified, and restored accounts cannot bypass OTP by using the manual verification or account-edit controls.
- Current-password throttle clearing follows transaction commit. Existing email notices remain post-commit. Regression checks were added to `tests/tenant-roster-manual-actions.test.cjs`.
- The roster GET read handler still uses root Prisma queries after a preflight authorization check; its transaction-bound read context remains open and should be audited separately. This PR covers the PATCH write boundary only.
- Automatic regression/type-check/lint/build checks for this stacked PR remain pending because the Learning Workspace workflow filters on target base branch. No live SAGA database, migration, RLS policy/grant, provider resource, deployment or manual workflow was used.


## 20. Tenant roster read transaction (2026-12-28; source/CI only)

- GET for the tenant roster route now runs teacher roster reads, student filter-option queries and combined student roster SQL through one transaction with revalidated administrator context. The GET handler contains no root-Prisma data read.
- Local school admins use `withSchoolPrincipalContextTransaction` and an exact in-transaction school-admin recheck. The platform manager is a separate cross-school exception with locked active/verified actor, configured/linked identity validation and target-School lifecycle lock.
- Teacher protected-manager identity is resolved through the transaction client. Filter options, response shapes, class-only/archived rows, restored OTP markers, surname ordering and page-size behavior are preserved.
- Regression assertions were added to `tests/tenant-roster-manual-actions.test.cjs`. Source review passed; the stacked branch still requires the full tenant regression, type-check, lint and production build after its dependency chain is landed or on a main-targeting validation branch.
- GET read-side and PATCH write-side hardening are now separated into PR #402 and PR #401 for review. Other raw SQL/Server Action inventory items, dedicated platform-manager capability, restricted-role two-school testing and Production RLS/grants remain open.


## 21. Integrated validation of tenant-management security stack (2026-12-28)

- The combined source/test tree for PRs #396–#402 passed the main-targeted validation-only PR #403 on head 4002b276c366b3e82b743f94fa65cfedffae4b4f.
- All three workflows passed: Learning Workspace regression, Dependency Security and Secret Scan. Learning Workspace included Prisma validation, full LMS/learning and tenant test chain, Class Workspace navigation regression, private R2 safety tests, release manifest/version tests, TypeScript, lint and Next.js production build.
- The first run on the prior validation head exposed an invalid over-escaped regex in the added Student Directory request regression. The test was corrected using direct string/ordering assertions; the refreshed combined tree then passed all workflows.
- PR #403 is a Draft validation-only umbrella and must not be merged. Actual changes remain in PRs #396–#402 and retain their individual review/dependency order. The aggregate result certifies the combined tree at the stated head; it does not itself authorize merging or deployment.
- No live SAGA database, Neon resource, production data, migration, RLS, provider resource, deployment or manual workflow was used.


## 22. Tenant invoice and payment transaction boundary (2026-12-28; source/CI only)

- Invoice GET/POST/PATCH now share a transaction helper that locks and revalidates the platform tenant-manager User row, including configured/linked manager identity. The linked-owner fallback uses the dedicated transaction-local manager-identity read scope; it does not constitute an installed cross-school RLS policy.
- Each handler locks the target School row before invoice reads/writes. The invoice route has no root-Prisma school, invoice or payment access.
- POST/PATCH use streamed JSON bodies capped at 2 KiB. Invoice create+audit is one transaction; email is post-commit. PATCH locks the exact invoice row `FOR UPDATE`, serializes school/payment-reference checking, and atomically changes invoice status, creates an optional payment record and records its audit event.
- The Decimal PHP amount handling and unique `(schoolId, reference)` database constraint remain in place. The source regression was added to `tests/tenant-billing-money.test.cjs`; full CI for the invoice changes is pending.
- The existing #396–#402 combined stack has passed the main-targeted full validation run recorded in §21. This section's invoice changes are later and must pass a subsequent validation run. Tenant-level activity reads, global school list/plan/payment paths, complete platform-manager database/RLS policy design, and two-school restricted-role tests remain separate.


## 23. Global tenant school operations transaction (2026-12-28; source/CI only)

- GET, POST and PATCH for `/api/tenant-management/schools` now use the shared transaction-bound platform-manager helper, including exact actor ID/email/school binding, role/enabled/verified state and configured/linked manager identity validation.
- School dashboard lists and aggregates now use the single transaction client; output metrics, teacher and recent-payment selections, Decimal formatting and response shape remain unchanged.
- Workspace creation has a streamed 2 KiB body cap and uses the normalized school-name advisory lock before duplicate lookup, School creation, initial admin invitation and audit. Email dispatch occurs after commit.
- Plan/subscription PATCH has a streamed 2 KiB body cap, locks the target School row `FOR UPDATE`, keeps the self-suspension guard inside the lock, and commits status/plan/expiry change, optional payment record and audit together. Payment-reference locking uses the same key namespace as invoice transitions.
- Existing payment and invoice references remain protected by the database unique constraint. Regression assertions were added to `tests/tenant-billing-money.test.cjs`.
- Source review passed. The combined #396–#402 stack had a full main-targeted passing validation run, but the later invoice (#408) and global-school (#409) changes still need a new full test/type-check/lint/build validation on their final combined head. This remains source/CI work only; no SAGA Production RLS or restricted runtime database role is enabled.
- Global school activity/billing export paths, other cross-school platform-manager operations, raw SQL/Server Action completeness, dedicated platform-manager capability policy and two-school restricted-role acceptance tests remain separate.


## 24. Tenant activity history and platform payment export read transaction (2026-12-28; source/CI only)

- School activity history GET now uses either a revalidated local school-principal transaction or the locked cross-school platform-manager transaction. It preserves the previous audit filter, score exclusion, school-entity event inclusion, ordering, 20-row pagination and response.
- Platform payment CSV export now uses the platform-manager transaction helper, binding current manager ID/email/school and configured identity. If a school filter is provided, its School row is locked/read before payment retrieval inside the same transaction.
- The export preserves the 10,000-row cap, 413 refusal, CSV-safe cell escaping/formula neutralization, UTF-8 BOM and existing response headers. Neither handler now reads through root Prisma.
- Regression assertions were added to `tests/tenant-billing-money.test.cjs`. Full validation of the later #408/#409/#410 stack is still required; the earlier #407 integrated run only certified #396–#402.
- Other cross-school platform routes, remaining raw SQL/Server Action coverage, a dedicated least-privilege platform-manager RLS capability, Production RLS/grants and restricted-role two-school acceptance tests remain open.


## 25. FCU Google Drive audit and readiness read transaction (2026-12-28; source/CI only)

- The FCU audit POST endpoint now authenticates using transaction-bound local school-admin or platform-manager identity, including an in-transaction current-password comparison and a 2 KiB streamed request limit.
- Database inventory is collected via exported `readInventoryFromTransaction` while the authenticated school/manager transaction is open. The remote Google Drive GET scan is split into `runGoogleDrivePermissionAuditFromInventory` and only runs after that transaction commits. The existing standalone audit runner still wraps its database inventory in PostgreSQL `SET TRANSACTION READ ONLY`.
- The FCU student identity readiness endpoint now reads attachments/enrollments via local-principal or platform-manager transaction context. It sends no Drive API requests and changes no permissions.
- The legacy grant-only pilot endpoint was not modified. No reader grants, permission revocations, public/anyone permissions, token persistence or remote provider changes were performed. The owner-managed Drive permission safeguards remain unchanged.
- Regression tests cover the authenticated read-only API boundaries and distinguish them from the standalone CLI database-level read-only transaction.
- This source/test branch is stacked behind PR #410. The latest full main-targeted green validation still applies only to #396–#402; invoice, global school, activity/export and Drive-audit changes (#408–#411) need a subsequent combined validation.
- The wider Drive grant-only pilot write path, other cross-school operations and Production RLS/two-school restricted-role design remain separate. This work does not enable RLS or a restricted runtime DB role.


## 26. Integrated stack validation and test-harness corrections (2026-12-28)

- The full PR #396–#411 stack was evaluated by a separate draft validation-only main-targeted PR #413 at source head `89831cd3d117e40a6031492d65197b27416dd7bc`.
- Prisma schema validation and LMS/learning-workspace tests completed successfully. The broader Learning Workspace and Google Chat integration workflows both stopped on syntax errors in test assertions: over-escaped RegExp literals in `tests/tenant-billing-money.test.cjs` and `tests/google-drive-audit-runner.test.mjs`.
- The assertions have been corrected to use literal source checks. Dependency Security, Secret Scan and Live Quiz PostgreSQL integration were green on the initial aggregate run; complete regression, TypeScript, lint and Next.js build remain unverified until a fresh run on the corrected head.
- #413 is tied to the pre-fix head and is validation-only. A replacement validation branch/PR must run against the corrected PR #411 head; neither validation PR may be merged or deployed.
- This is source/CI-only work. No SAGA Neon/Production DB, migration, RLS/grant, R2/Cloudflare, Vercel setting, secret or Google Drive permission mutation was made.


## 27. SAGA activity-query source contract correction (2026-12-28)

The PR #414 aggregate regression run passed Prisma schema validation and the Learning Management/Workspace regression tests, then exposed a source-contract assertion scoped too narrowly: it searched inside the activity route's GET function for `transaction.auditEvent.findMany`, although the handler correctly delegates that query to `listSchoolActivity(transaction, schoolId, page)`.

The test now inspects the extracted helper for:
- actor school scope and exclusion of score events;
- school-entity event inclusion;
- deterministic `createdAt`/ID ordering and `pageSize + 1`;
- the GET handler's manager/admin transaction branches and helper invocation with the transaction client;
- the absence of root-Prisma reads in the route.

This correction changes the regression test only, not the endpoint implementation. The integrated run must be repeated on the corrected commit before calling TypeScript, lint and build complete.


## 28. FCU Drive audit guard test refreshed for canonical authorization (2026-12-28)

The integrated SAGA regression run passed the LMS/workspace tests and the activity-query transaction assertions, then failed the FCU Drive audit endpoint source contract because it still expected a direct `getSession()` call and inline role checks. The endpoint now uses `requireSchoolAdmin(SCHOOL_ID)`; that shared guard supplies the current administrator identity, after which the endpoint branches into tenant-manager or school-principal transaction validation and reads the FCU inventory through the transaction client.

The source contract now checks:
- canonical FCU school-admin guard, fixed school ID and bounded six-file scope;
- both validated transaction paths and the exact active, verified school-principal predicate;
- origin, current-password and explicit-confirmation controls;
- bounded 2 KiB JSON body parser and identity rate-limit;
- transaction-derived inventory passed to the read-only Drive audit core;
- no direct `getSession()`, root-Prisma read or unbounded request JSON.

This corrects a stale test assumption and does not loosen authorization. The current main-targeted validation must run again at the updated head.


## 29. FCU Drive source contract now follows the canonical admin path (2026-12-28)

The integrated test subsequently failed on a second obsolete assertion in `tests/google-drive-audit-runner.test.mjs`: it expected direct `getSession()`, inline role conditions, and a root-Prisma Drive inventory call. These are no longer the implementation contract.

The endpoint uses `requireSchoolAdmin(SCHOOL_ID)`, then:
- branches between the tenant-manager and school-principal transaction helpers;
- verifies active and email-verified school-principal state within the transaction;
- checks the current password while the corresponding tenant identity is locked;
- reads the inventory through `readInventoryFromTransaction(transaction, ...)`;
- calls the read-only Drive API audit only after the DB transaction returns.

The test now verifies those exact invariants, alongside origin validation, explicit confirmation, bounded request-body handling, rate limiting, and the lack of direct-session/root-Prisma access. No application authorization or endpoint behavior was weakened.


## 30. Drive inventory helper declaration contract fixed (2026-12-28)

The SAGA aggregate regression stages passed before TypeScript identified a declaration mismatch: `google-drive-audit-core.mjs` exports `readInventoryFromTransaction` and `runGoogleDrivePermissionAuditFromInventory`, but `google-drive-audit-core.d.mts` only declared the original top-level runner. The route's transaction-derived inventory calls were therefore invisible to TypeScript even though the runtime module exports were present.

Added declarations for both functions, a bounded `GoogleDriveAuditInventory` shape and a return type of `RawGoogleDriveAuditReport`. The inventory reader accepts an opaque transaction object from the caller; the read-only runner consumes the materialized inventory and performs Drive API work without opening another Prisma transaction or mutating persisted data. Regression coverage now verifies both runtime and declaration exports exist.


## 31. Integrated SAGA stack validation passed (2026-12-28)

Draft-only main-targeted validation PR #414 ran the full dependency-ordered SAGA stack through PR #411 at head `fdfbfe3bd2d06eaac4c76f1290cb05ac237e3583`. All five required workflows passed:

- Learning Workspace regression: Prisma validation, LMS/Workspace tests, Class Workspace navigation, private R2 upload/orphan cleanup tests, release-manifest checks, TypeScript, lint, Next.js production build.
- Google Chat integration validation: schema/migration checks on isolated PostgreSQL, OAuth scope contracts, Google Drive/Learning upload contracts, TypeScript, full application build/test suite.
- Live Quiz PostgreSQL integration.
- Dependency Security.
- Secret Scan.

The corrected activity-history and FCU Drive source contracts passed on the validated head. The declaration file now exposes the actual transaction-owned inventory reader and in-memory audit runner exported by the shared ESM core. Validation was performed through GitHub's normal PR checks; no manual workflow dispatch/rerun or production/database/provider write was used. PR #414 remains a non-mergeable Draft validation surface, and the reviewable source PRs remain open Drafts in dependency order.


## 32. R2 enforcement and account-wide session validation status (2026-12-28)

SAGA's application-side R2 upload enforcement is implemented and regression-tested:
- six private presigned PUT routes bind the exact approved ContentLength and SigV4-sign the content-length header;
- attachment finalization verifies the provider object with HeadObject before persisting references;
- per-file caps are 3 MiB for ordinary attachments and 5 MiB for Content Canvas/Class Chat, with existing per-record caps retained;
- orphan cleanup PR #360 is merged but manual-only; dry-run defaults on, the exact bucket name and restricted cross-tenant maintenance role are mandatory, candidate age is at least seven days, and apply mode requires upload/finalize writes paused plus explicit confirmation.

No monthly tenant quota or finite bucket-wide cap is proven by these controls. Cloudflare token bucket scope, lifecycle, retention, versioning, public access and finite bucket ceiling still require provider-side read-only verification. Do not add active-prefix expiration rules; complete and abandoned attachment objects share those prefixes.

PR #365 adds account-wide session-generation revocation and the User.sessionVersion migration. Six automatic CI workflows pass, but .github/workflows/account-session-auth-validation.yml is intentionally manual-only and was not dispatched. The PR remains Draft pending owner-reviewed comprehensive validation; no session was revoked in Production.


## 33. GitHub Actions controls in the SAGA security cycle (2026-12-28)

The nine checked-in SAGA workflows now declare explicit permissions, use immutable action SHAs and do not use `pull_request_target`. The Google Chat integration actions were pinned and the checkout step disables persisted Git credentials. One dedicated lockfile-remediation workflow retains `contents: write`, restricted to `security/dec-2026-hardening`; this exception is required for that narrowly scoped workflow and is not used by ordinary PR validation. A source-contract test verifies these conditions in CI.

This is workflow-source evidence only. Repository/organization rulesets, branch protections, GitHub environments, organization/repository secrets, runner isolation and external token scopes still need an authorized settings review.
## 26. Legacy FCU Drive pilot candidate read transaction (2026-12-28; source/CI only)

- The candidate-list GET for the legacy FCU Drive pilot now uses validated local school-admin or platform-manager transaction context. Local admins are revalidated against their exact active/verified FCU teacher membership and school-admin flag; platform managers are identity-locked and the FCU School row is locked.
- Attachment and enrollment candidate reads are transaction-client-only. File cap, per-class entitlement expansion, student eligibility, token issuance, masked Google account details and candidate output are unchanged.
- GET calls no Google Drive API and performs no permission changes. The POST grant-only pilot action is intentionally untouched by this PR and remains a separately scoped write path.
- Regression coverage was added in `tests/google-drive-audit-runner.test.mjs`. The branch is stacked on #411; automatic and full combined validation are pending. No Drive grant/revoke/provider side effect was executed.
- The grant-only pilot POST still has a separate transaction-bound authorization/provider-operation hardening requirement; this section is not a claim that the POST write path is fully audited. Owner-managed permissions and no-public/anyone permission safeguards remain unchanged.


## 27. Legacy FCU Drive pilot grant-only POST transaction boundary (2026-12-28; source/CI only)

- The POST now requires the FCU school-admin capability and uses a streamed 8 KiB JSON limit. It verifies current password and revalidates either local FCU school-admin or configured platform-manager identity in the same transaction.
- Before granting, the transaction locks the FCU attachment/activity/subject/teacher and Drive connection, plus exactly two signed-token Enrollment/User/GoogleIdentity selections. Both students must remain active, verified and distinct. The route rechecks the owner connection and selected student identities immediately before creating the pending grant intents.
- Two transaction-client `PENDING` permission-ledger intents are committed before the provider write. The selected Drive PDF owner is read/verified first; only the two user-selected reader grants are attempted. There is no writer permission, no permission deletion, no public/anyone sharing and no owner-managed grant revocation.
- This pilot path uses an in-memory Drive access-token refresh and transaction-client ledger lookup/ACTIVE/FAILED updates. The existing root-Prisma permission wrapper remains for other callers, but is no longer invoked by the legacy pilot route. If final ledger persistence fails after a provider write, the PENDING intent remains visible for follow-up; no automatic revoke is attempted.
- The grant audit event is transaction-bound. Regression checks cover bounded body, password revalidation, exact row locks, PENDING-before-provider ordering and the no-revocation/public-sharing safeguards.
- No Drive API or permission action was executed during this code change. The combined stack still requires a new main-targeted test/type-check/lint/build validation after PR #412 and this grant tranche are finalized.
- Other callers of the shared root-Prisma grant wrapper, additional cross-school operations, Production RLS/grants and restricted-role two-school tests remain open.


## 28. FCU pilot grant retry and lock refinement (2026-12-28; source/CI only)

- Owner GoogleDriveConnection token and identity fields are now selected from the same `FOR SHARE` row lock. The two Enrollment/student/GoogleIdentity rows are locked in deterministic Enrollment ID order.
- Existing permission intents are reset to PENDING with current validated owner/recipient/class metadata on retry, while retaining prior permission ID and SAGA-managed ownership metadata. Final success/failure status is recorded via transaction-client helpers.
- Provider error details are not stored raw in the permission ledger. A failed post-provider database update leaves the pending intent visible. The flow does not revoke or roll back pre-existing Drive access.
- Regression coverage for the owner lock, deterministic enrollment lock order and retry metadata is included in `tests/google-drive-audit-runner.test.mjs`.
## 2026-12-27 follow-up — school administrator mutation boundary

The platform-manager-only `PATCH /api/tenant-management/schools/[schoolId]/administrators` path now has a bounded 2 KiB streamed JSON body, with oversized bodies rejected as 413. The role mutation no longer uses a teacher record read before the transaction: it acquires the school-level advisory lock, selects the exact same-school TEACHER row `FOR UPDATE`, and checks the configured platform-manager identity against that locked row and the same transaction before changing school-admin status. The last-admin count, conditional exact-row update, and audit write remain in the same transaction.

A source regression is included in `tests/tenant-roster-manual-actions.test.cjs` and the existing `test:tenant` suite. This closes the preflight/mutation race for this endpoint only. The wider tenant-management review and a separate restricted-role/platform-manager RLS capability remain open; no Production RLS policy or database privilege has been enabled.


Tracking correction: the first attempt, [PR #393](https://github.com/engrken/mysaga/pull/393), was closed without merge because it was based on an older branch head. The rebased implementation is in [Draft PR #394](https://github.com/engrken/mysaga/pull/394) on current `main` (`3b716912775d56ea42337b41dd620ca928196cc5`). Exact-head CI remains pending until the updated branch reports checks.
## 2026-12-27 follow-up — student portal account provisioning authority

`POST /api/tenant-management/schools/[schoolId]/portal-account` now caps streamed JSON at 2 KiB and verifies the administrator's current password in the same transaction as student provisioning. For a normal school administrator, the route uses `withSchoolPrincipalContextTransaction`, which holds the verified User/School principal locks; inside that callback it rechecks that the exact actor remains an active, verified TEACHER with `isSchoolAdmin=true`. Account creation or pending-account refresh, activation token rotation, enrollment linking and the audit event then share that transaction.

The platform tenant-manager route remains a separately implemented cross-school exception. It locks and rechecks the exact manager row and configured/linked manager identity in its transaction, but the dedicated platform-manager context for eventual restricted-role RLS is still an open design requirement. SMTP remains post-commit; failed-delivery cleanup continues to target only the exact activation-token hash.

Source regression coverage is added to `tests/tenant-roster-manual-actions.test.cjs`. This improves the school-admin revocation boundary for account provisioning only; it is not a full route-by-route authorization certification.


Tracking: [Draft PR #395](https://github.com/engrken/mysaga/pull/395) contains this source/CI-only hardening. The new exact-head test/build checks are pending; do not treat this route as Production-hardened until the PR is reviewed and released.


Validation correction for [PR #395](https://github.com/engrken/mysaga/pull/395): the first Learning Workspace workflow reached the tenant route contract test and failed only because the assertion used a stale variable name. The implementation's variable is `managerIdentityValid`; the test now matches it. This is a test assertion correction, not evidence of a passing rerun. Type-check/build and the remaining workflow steps must still complete successfully.


## Next prioritized tenant-management review — student removal and bulk import

Two adjacent privileged operations remain open after the student portal-account change in [PR #395](https://github.com/engrken/mysaga/pull/395):

1. `src/app/api/tenant-management/schools/[schoolId]/student-removals/route.ts` calls `verifyManagerPassword`, which reads the actor password hash via root Prisma before the remove/restore transaction. A school-admin revocation can race that preflight. Revalidate the same active school-admin principal and verify its password in the transaction that archives/restores the student. Keep the Google Drive entitlement reconciliation after commit.
2. `src/app/api/tenant-management/schools/[schoolId]/student-directory/import/route.ts` also checks the actor password via root Prisma before its import transaction. Move current-admin verification into the same transaction as directory inserts and audit. Apply a streamed byte cap sized for up to 250 schema-bounded rows (not the 2 KiB cap used by small JSON operations).

Both routes retain a deliberate platform tenant-manager cross-school path today; design and test that separately instead of treating it as an ordinary school principal. These are identified follow-ups, not completed fixes.


Final validation update for [PR #395](https://github.com/engrken/mysaga/pull/395): the corrected Learning Workspace run passed through Prisma validation, all scheduled regression suites, R2/release checks, TypeScript, lint and Next.js production build. Secret Scan and Dependency Security also passed. The checks ran on source/test commit `c15fb7fb1af347a1c25446753b2e18467248e434`; a compare against current PR head showed only later documentation changes, with no application/test source changes after the checked commit. PR #395 remains Draft pending focused review and is not merged/released.
