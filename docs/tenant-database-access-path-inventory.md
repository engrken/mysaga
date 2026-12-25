# SAGA Portal — database access-path inventory (phase 1)

**Status:** source-derived execution-path inventory to guide tenant-context adoption. It is not an exhaustive per-query audit and does not enable RLS.

**Application baseline:** `main` at `e02e96151c414846fea411a56ff3062d3da45fbc` (2026-12-23). The source tree contains 128 App Router API route handlers under `src/app/api`. The companion schema ownership matrix is in the still-open [PR #356](https://github.com/engrken/mysaga/pull/356): 58 Prisma models (19 direct `schoolId`, 36 relation-inherited, and 3 root/auth/system models).

## 1. Coverage and confidence

This first pass used the recursive Git tree, schema-derived ownership matrix, targeted code search, and inspection of representative authentication, LMS, class-chat, tenant-management, raw-SQL, and cron paths.

| Surface | Source-tree result | Current conclusion |
|---|---:|---|
| API Route Handlers | 128 | Enumerated by path and grouped below. Each handler remains an individual authorization/query review item. |
| `actions.ts` / `action.ts` modules | 0 dedicated files found | SAGA is currently API-route-led. Still search for inline Server Actions before final route migration; do not infer zero server-side mutations from this filename check alone. |
| Prisma transaction/raw SQL | Multiple files and operation types | Existing transactions are local workflow boundaries, not a common tenant-context boundary. Targeted examples are listed below. |
| Scheduled/background handlers | 2 cron routes | Both cross tenant boundaries and need explicit worker design. |
| Health/read-only tools | Health route and Drive audit tools | Keep operational diagnostics and owner-authorized audits separate from tenant traffic. |

This document does not claim that every Prisma call, raw SQL statement, nested write, external integration callback, or inline server action has been enumerated. A full call-site scan is a remaining task before any RLS migration.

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

Raw SQL appears in both interactive transactions and standalone operations. Parameterized Prisma template queries reduce injection risk but do not confer tenant isolation. Every query must be classified by the underlying table's direct or inherited owner. The new helper in `src/lib/tenant-context.ts` is foundation plumbing only; no application call site uses it yet.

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

This phase is static source inventory only. No SAGA Neon endpoint, compute, branch, query, migration, Production data, RLS policy, role/grant, environment, merge, Preview, or Production deployment was accessed or changed. The existing read-only audit PR and transaction-context PR remain separate Draft work until reviewed.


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


## 14. Public registration scope follow-up (2026-12-25; development branch; CI pending)

- Added an HMAC-bound public-registration context distinct from ordinary school principals. Read-only teacher/student preflight queries use a transaction whose first SQL statement is `SET TRANSACTION READ ONLY`.
- Registration OTP issue, exact challenge consumption, invitation claim, account/school creation and student-directory linkage use the exact registration binding; invitation claim re-reads and checks the token-bound invitation in its own context.
- Student profile values are loaded from the locked StudentDirectory row inside the final transaction. Post-registration enrollment discovery uses a revalidated student principal, and class-invite enrollment uses the exact invitation/school/email/user capability. The `StudentSchoolRemoval` state is also rechecked in the final account-creation transaction to close a removal-after-preflight race.
- The new context is a transaction-local marker, not enforcement by itself. No Production RLS policy or runtime grant changed. The generic email-challenge table remains a separate identity-control-plane model; other issuers and consumers need separately reviewed capabilities before RLS enforcement.
- This branch has not yet been built or tested. It must not be merged or deployed until targeted tests, full TypeScript check, production build and disposable two-school restricted-role tests pass on the exact head.

## 15. Google identity and Google-first class invitation boundaries (2026-12-25; development branch; CI pending)

- **Google login bootstrap:** normal Google sign-in resolves a single candidate under a keyed, read-only `app.current_public_google_login_binding_hash` marker derived from the school ID, Google subject and verified Google email. Account lifecycle and identity-subject conflicts are revalidated, and identity creation/update is performed in a verified school-principal transaction.
- **Google-first class invitation:** OAuth initiation resolves the live invitation hash using the exact public-invitation scope, then checks removal state, directory email and existing account through a read-only school + Student ID context. No school/user enumeration is exposed.
- **Callback scope:** the callback revalidates live draft invitation/school state and student-removal state, locks the exact StudentDirectory row, then uses invitation hash + school + email + Student ID and finally the exact User ID context for GoogleIdentity conflict checks/upsert and transaction-bearing enrollment. Email/Google Chat/Drive provider work stays outside the transaction.
- **Identity-only account linking:** explicit student Google identity linking, its audit event, and the profile identity status lookup now use a current school-principal transaction. The flow continues to request only `openid email profile`; it does not grant or revoke Drive file ACLs. Optional Chat membership sync remains after commit.
- **Drive sync cooldown:** the one-student cooldown claim for class-material Drive synchronization now uses the verified student principal transaction. Teacher roster identity matching for a Student ID change is resolved inside the same subject-locked transaction that writes the enrollment association; Drive reconciliation/sync remains post-commit and school identity is checked before sync.
- **Remaining limitations:** public Google candidate GUCs are future RLS selectors, not authorization without corresponding policies. The initial public candidate queries still depend on a narrow exact identifier supplied by signed OAuth state / validated Google identity; Production RLS needs explicit policies that only allow the intended school-subject/email lookup and exact Student-ID lookup, with no broad school or identity enumeration. The overall API/raw-SQL/worker inventory, tenant-manager exception and Drive ownership/callback paths still need full review.
- The new helper/source changes and tests are on `security/public-registration-context-20261225`; the branch has not run exact-head tests, TypeScript, lint, production build or restricted-role two-school PostgreSQL validation. No Production policy/grant/database changes or deployment were made.
## 17. Public email verification, student-directory request and Quick Check (2026-12-25; development branch; CI pending)

- **EmailVerificationChallenge:** the generic issuer now installs only the opaque challenge ID and keyed HMAC binding, inserts one row, and on mail failure deletes only that exact row. It does not sweep other users' expired challenges. Login and email-change consumers install the same exact challenge selectors on the same transaction as the corresponding school-scoped User update.
- **Login:** the existing read-only public login candidate remains exact school + email/Student ID. OTP consumption and email verification mutation now use the school-specific login GUC and exact challenge ID/binding GUC in one transaction.
- **Profile email change:** account/duplicate lookups use `withSchoolPrincipalContextTransaction`; final old-email + new-email OTP verification, user email update, reset-token invalidation and audit event all use the same verified principal transaction, with the exact challenge row nested as a separate purpose selector.
- **Public student directory request:** candidate discovery is read-only and exact on purpose `directory-request`, school, Student ID and email. The write transaction rechecks directory/account conflicts and pending requests before storing only a pending `StudentDirectoryRequest`; it never creates a User or StudentDirectory row.
- **Public Quick Check:** candidate discovery is read-only and exact on purpose `quick-check`, school, Student ID and email. Before returning grades, the handler rechecks live StudentSchoolRemoval, StudentDirectory and verified account/email state, then consumes the exact challenge and queries only published subject enrollments within the same transaction.
- **Limitations:** all public GUCs are selectors/plumbing pending policies. Future RLS policies must limit candidate reads to exact school + identifier combinations and purpose, with no broad enumeration. Quick Check grade queries must remain constrained by the same school and published-subject predicates. Public candidate contexts must not authorize writes outside their stated purposes.
- This branch's latest source/tests have not run exact-head regression, TypeScript, lint, production build or disposable two-school restricted-role checks. No Production RLS, grants, database mutation or deployment was made.
## 18. Tenant Manager identity exception (2026-12-25; source review)

- The only deliberate cross-school identity ownership check in this tranche is `hasTenantManagerIdentityOwner(configuredEmail)`. It starts a read-only transaction (`SET TRANSACTION READ ONLY` first), binds the fixed purpose GUC `app.current_tenant_manager_identity = tenant-manager-identity-bootstrap-v1`, performs a unique `tenantManagerEmail` lookup, and returns only `boolean`.
- The caller validates that the configured identity comes from the designated tenant-manager environment setting and that the principal is a TEACHER. If an account already owns the configured platform identity, another school teacher whose email merely matches the configured address is not promoted to tenant manager.
- This is a narrow platform identity exception, not cross-school data access: no user ID, name, school ID, account details or list is exposed. Future RLS must explicitly allow only this purpose-bound boolean claim check and keep it read-only; a matching GUC alone is not enforcement.
- No source change was required for this review; Production policies and grants remain unchanged.

## 19. Public student-registration name lookup (2026-12-25; development branch; validation pending)

- Replaced the root-Prisma `StudentDirectory.findUnique` in `/api/auth/student-registration-name` with `findPublicStudentRegistrationNameCandidate`.
- The helper adds the dedicated `registration-name` purpose to the existing public student identity context and opens a read-only transaction. Its selectors bind the exact school ID, normalized Student ID and normalized registered email. The lookup selects only `fullName` and `email`, compares the email inside the transaction and returns only the name.
- The route's response shape, 404 behavior, private/no-store cache headers and request/network throttling are unchanged. Global `AuthThrottle` rows remain a platform authentication-control-plane concern handled by `lib/rate-limit.ts`; they are not student-directory or school-owned records and require their own least-privilege RLS/grant classification.
- Added source regression coverage and extended the disposable PostgreSQL RLS fixture. The synthetic restricted role sees only the exact school + Student ID + email match, cannot read private columns, and sees no row without all four purpose/identity selectors.
- This is context plumbing and a synthetic policy test, not a Production policy. The exact-head tests, TypeScript, lint, production build and full restricted-role suite remain pending. No SAGA Neon resource, Production data, policy/grant, deployment or GitHub Actions workflow was accessed or changed.

## 20. Native Class Chat same-transaction membership and message ownership (2026-12-25; development branch; validation pending)

- Added `withClassChatAccessTransaction` alongside the existing class-chat guard. It revalidates the current non-demo teacher/student principal and exact class permission inside the same `withSchoolPrincipalContextTransaction` used by its callback: teachers must own the Subject; students must have a same-school enrollment by user ID or the permitted legacy unlinked Student Number.
- Migrated class index reads for teacher-owned Subjects and student Enrollments to school-principal transactions. Google Chat connection metadata lookup and GoogleChatSpace URI updates are also school-scoped; URI updates additionally bind the exact Subject/School/teacher relation. Google token acquisition and provider requests remain outside database transactions, and Google Chat is not used as the Portal Chat message store.
- Migrated message pagination/cursor validation, message reads, message creation and read-receipt upserts to the same class-membership transaction. The existing latest-page-only read-receipt semantics, 50-message page size, cursor validation, send/read throttles and response format remain unchanged.
- Unsent attachment ownership/message-link checks and sent attachment lookup now run in the same class-membership transaction. R2 HeadObject/DeleteObject/GetObject and presigned URL generation remain outside DB transactions; the existing per-user key prefix, MIME validation, file-size check, safe content disposition and cache/referrer controls are preserved.
- Added source regression coverage for these contexts, no root Prisma access in migrated class-chat endpoints, the preserved group-only class ownership model, and separation from Google Chat messaging.
- Future RLS must join ClassChatMessage and ClassChatReadReceipt to Subject using the exact school scope and current user identity, with teacher-owned or enrolled-student access. The current ClassChat schema uses scalar Subject/User references and does not yet carry a composite school key on the message/receipt; the ownership chain therefore still needs a reviewed composite-FK/RLS design. GoogleChatSpace and GoogleChatMembershipSync must remain constrained by their composite `(schoolId, subjectId)` and `(schoolId, teacherId)` relations. A transaction-local selector alone is not enforcement.
- The source regressions, TypeScript, lint, production build and disposable two-school restricted-role suite have not been run on this exact head. No SAGA Neon resource, Production RLS/grant/data, migration, deployment, Google Chat request, object-storage operation or GitHub Actions workflow was invoked or changed.

## 21. Student LMS lesson progress and personal notes (2026-12-25; development branch; validation pending)

- Added `src/lib/student-lms-access.ts` with a reusable school-principal transaction wrapper for ordinary students and a same-transaction lesson access resolver. It revalidates the active student/school membership, requires a published LESSON under a published module in the exact school, and verifies enrollment by the current user ID or permitted legacy unlinked Student Number.
- Lesson prerequisite completion is read from `LmsLessonProgress` using the same transaction and exact student ID. Progress updates additionally require the lesson availability window to have opened; existing demo/feature-flag write gates, completion-trigger rules (manual, 90% scroll, or video), monotonic scroll position and response shape remain unchanged.
- Migrated `/api/lms/lessons/:id/progress` lesson lookup, prerequisite check, prior progress read and progress upsert to one student/school context transaction.
- Migrated `/api/student/lms/lessons/:lessonId/notes` lesson/prerequisite checks and note GET/UPSERT/DELETE to one student/school context transaction per request. HTML sanitization and the 50,000-character limit remain.
- Added source regressions to the existing Student Portal test suite for the principal context, exact enrollment chain, same-client prerequisite/progress/note access, and absence of direct root-Prisma access in these endpoints. No student records were read or changed during this development pass.
- Future RLS must restrict LmsLesson/LmsActivity/LmsModule to published class content within the current school and only when the principal has a matching Enrollment; LmsLessonProgress and LmsLessonNote must be further constrained to `studentId = current user ID`. Prerequisite progress must remain within the same student identity. The app context helper is not a substitute for those policies.
- Source tests, type-check, lint, production build and restricted-role two-school PostgreSQL tests have not been executed on this exact head. No SAGA Neon resource, Production policy/grant/data, migration, deployment or GitHub Actions workflow was accessed or changed.

## 22. Student lesson attachment delivery and prerequisite enforcement (2026-12-25; development branch; validation pending)

- Replaced root-client `LmsLessonAttachment` and `LmsLessonProgress` reads in `/api/lms/lesson-attachments/:id/download` with one school-scoped transaction. Ordinary students/teachers use `withSchoolPrincipalContextTransaction`, which revalidates their current school membership; the existing demo-school flow remains a separate school-context path after the signed demo session has been validated by `getSession`.
- The attachment lookup remains bound to the exact attachment ID, `CLOUDFLARE_R2` storage provider, non-null file key, lesson activity type, teacher-owned subject or student same-school enrollment, and (for students) published module/activity plus the available-at window. The student prerequisite progress check now uses the same transaction client.
- Provider operations (R2 GetObject, byte streaming, signed download URL generation) remain outside the database transaction. Existing inline PDF/DOCX restrictions, range response handling, safe filename/content disposition, no-store headers, no-sniff and same-origin protections are preserved. Attachment keys containing a traversal segment or backslash are rejected.
- Added a source regression to the Student Dashboard test suite asserting the school-principal wrapper, exact attachment/prerequisite transaction reads, and that R2 provider access occurs only after the database access block.
- Future RLS must constrain LmsLessonAttachment through its LmsLesson → LmsActivity → LmsModule → Subject parent chain and current school/teacher or student Enrollment identity. LmsLessonProgress must be constrained to the exact current student ID and prerequisite lesson. The demo-school read path needs a separate, explicit school-scoped read-only policy/role; it must not inherit ordinary active student/teacher grants.
- The new source test, TypeScript, lint, production build and restricted-role two-school fixture have not been run on this exact head. No R2 objects were accessed or changed, no SAGA Neon or Production policies/grants/data were touched, and no deployment or GitHub Actions workflow was triggered.

## 23. Content Canvas image delivery (2026-12-25; development branch; validation pending)

- Replaced direct root-Prisma reads in `/api/content-images/:id` with a school-context transaction wrapper. Ordinary teacher/student sessions use `withSchoolPrincipalContextTransaction`; the existing validated demo-school session retains a separate school-context path.
- Saved LMS lesson-image lookup, teacher ownership/student enrollment, lesson publication/availability, prerequisite completion and the final class-activity image lookup/enrollment check now execute through the transaction client. Unsaved teacher preview continues to require the exact teacher-owned Draft Subject and derives the R2 object key server-side from purpose/class/teacher/image ID.
- Cloudflare R2 HeadObject/GetObject and byte retrieval remain outside the database transactions. Existing image MIME allowlist, 5 MB cap, content-type verification, size verification, safe inline filename, no-store, no-sniff and restrictive content-security headers remain.
- Added a source regression to the Student Portal suite asserting the school transaction paths, teacher/student/lesson ownership checks, absence of root Prisma and separation of DB authorization from R2 provider access.
- Future RLS must constrain LmsLessonAttachment and ClassActivityAttachment through their parent lesson/activity/module/subject relations and current school/teacher or student Enrollment identity; student prerequisite reads must be bound to the same student. The demo-school path requires its own read-only restricted role/policy. Unsaved Draft image preview must allow only the current teacher and exact draft subject/purpose; it must not grant access to saved content or unrelated object keys.
- Source tests, TypeScript, lint, production build and restricted-role two-school tests have not been run on this exact head. No R2 objects were accessed or modified, and no SAGA Neon, Production policy/grant/data, migration, deployment or GitHub Actions workflow was changed.

## 24. Teacher Content Canvas image upload and cleanup authorization (2026-12-25; development branch; validation pending)

- The class-scoped Content Canvas upload URL route now resolves its teacher-owned Subject through `withSchoolPrincipalContextTransaction` instead of root Prisma. It preserves the non-demo teacher gate, Activities write flag, exact Draft requirement, and the existing file-type/5 MB/presigned upload behavior.
- Pending-image cleanup now checks both LmsLessonAttachment and ClassActivityAttachment on one school-principal transaction, each additionally constrained through the exact target Subject, School and teacher. R2 object deletion occurs only after the transaction confirms that the key is not linked to saved content.
- Added a source regression in the Student Portal test suite for the principal transaction, exact Subject ownership filters, both saved-image lookups, external R2 operations, and absence of root-Prisma access.
- Future RLS must constrain lesson images through Lesson → Activity → Module → Subject and activity images through ClassActivity → Subject, with the current `schoolId` and `teacherId`. The pending-image deletion capability must not be usable to remove a key linked to any saved lesson/activity or another teacher's class.
- Source tests, TypeScript, lint, production build and restricted-role database tests have not been run on this exact head. No R2 object operation, SAGA Neon resource, Production policy/grant/data, migration, deployment or GitHub Actions workflow was invoked.

## 25. Teacher LMS and Class Activity upload-session authorization (2026-12-25; development branch; validation pending)

- Migrated the six class-scoped upload endpoints for lesson files and Class Activity materials (R2 presigned URL, Google Drive attachment verification, and Google Drive resumable-session initialization) from direct root-Prisma Subject/GoogleDriveConnection lookups to `withSchoolPrincipalContextTransaction`.
- Each route revalidates the signed-in, non-demo TEACHER principal, the exact Subject ID, School ID and teacher ownership, and the current DRAFT grade-state before returning provider upload instructions or accepting a Drive attachment identity. Drive connection lookup, where needed, is performed in the same school-scoped transaction.
- R2 presigned URL creation, Google Drive token retrieval, Drive metadata calls and resumable-upload initialization remain outside the DB transaction. Existing file-size limits, file types, appProperties checks (`sagaSchoolId`, `sagaClassId`, `sagaTeacherId`, and the activity-material purpose), provider error mapping, and response shapes remain unchanged. No Google Drive ACL/sharing permission mutation was added.
- Added a source regression to the existing Content Canvas test suite for all six routes, their school/teacher/Draft selector checks, scoped Google Drive connection reads, provider boundaries, no root Prisma calls and absence of Drive permissions mutation.
- Future RLS must constrain Subject reads to exact `schoolId` + teacher ID and the DRAFT write/upload prerequisite; GoogleDriveConnection must be constrained by `(schoolId, teacherId)`. The provider itself remains a separate external authorization system and its permissions must not be broadened by the database capability.
- The source test, TypeScript, lint, production build and restricted-role school-isolation suite have not been run on this exact head. No Drive/R2 provider call, SAGA Neon resource, Production policy/grant/data, migration, deployment or GitHub Actions workflow was invoked.

## 26. Class Activity material and assignment-submission file delivery (2026-12-25; development branch; validation pending)

- Replaced root-Prisma reads in `/api/activities/materials/download` and `/api/submissions/download` with verified school transactions. Ordinary teacher/student sessions use `withSchoolPrincipalContextTransaction`; the pre-existing validated demo-school session remains on a distinct school-context path.
- Activity material download now resolves the exact ClassActivityAttachment, parent Subject/School, teacher ownership or student enrollment, publication time and `availableAt` window in one transaction. Student enrollment is rechecked through `tx.enrollment` before any R2 bytes or URL are returned.
- Assignment submission download now resolves either the exact ActivitySubmissionFile → ActivitySubmission → ClassActivity → Subject chain or the direct ActivitySubmission row, including the enrollment and subject ownership fields used by `canDownloadSubmissionFile`, inside the same transaction. Teacher downloads remain restricted to the class owner; student downloads remain restricted to the enrolled student identity (user ID or permitted legacy Student Number) in the same school.
- R2 GetObject/presigned URL generation remains outside the DB transaction. Existing private/no-store headers, 180-second signed URL lifetime, safe content disposition, and activity-material inline PDF/DOCX range preview behavior remain unchanged.
- Added source regressions to the existing activity-attachment suite for transaction wrappers, full parent/enrollment checks, lack of root Prisma, and provider operations after authorization.
- Future RLS must join ClassActivityAttachment and ActivitySubmission/File rows through their exact parent relations to Subject/School. Submission-file policies must bind the current role, teacher owner or student enrollment, not simply school ID; demo-school reads require their own restricted SELECT policy. The school context GUC is not itself enforcement.
- Source regressions, TypeScript, lint, production build and restricted-role two-school PostgreSQL tests have not been executed on this exact head. No R2 object, SAGA Neon resource, Production policy/grant/data, migration, deployment or GitHub Actions workflow was accessed or changed.

## 27. Teacher Activities read API (2026-12-25; development branch; validation pending)

- Migrated the complete GET side of `/api/teacher/activities` from root Prisma to one `withSchoolPrincipalContextTransaction` per non-demo teacher request; the existing validated demo-teacher path uses a separate school-context transaction. The teacher session is resolved before opening the DB transaction and the same verified principal is reused throughout the request.
- The transaction now covers recent submissions; exact Subject/School/teacher validation; quiz statistics and submitted attempts; submission cursor validation, submission records, roster and quiz attempts; class activity rows; teacher question-bank items/topics; and assessment score counts. The Subject ownership check and all dependent reads use the same PostgreSQL snapshot.
- Preserved the GET response shapes, 10-row recent list, 50 activity/200 bank limits, 30-row submission page, cursor behavior, quiz-statistics calculation, Canvas HTML sanitization, hidden private R2 URLs, attachment serialization and score-count predicates. POST/DELETE mutations and the shared attachment verification helper remain separate work and were not folded into this GET-only change.
- Added a source regression to the existing Activity Workspace suite asserting the read transaction, the query-client usage for every GET mode, one pre-transaction teacher authentication, and the absence of root Prisma in the GET function. The test also explicitly records that write endpoints remain separate for their own migration.
- Future RLS must constrain ClassActivity, ActivitySubmission, QuizAttempt, Enrollment, Score and Subject to the same `schoolId` and exact `teacherId`; BankQuestion must bind the current teacher ID. This API's read-only route transaction does not authorize teacher writes or permit cross-school question-bank access.
- The source test, TypeScript, lint, production build and restricted-role school-isolation tests have not been run on this exact head. No teacher data was queried/changed during this development pass; no SAGA Neon, Production policy/grant/data, migration, deployment or GitHub Actions workflow was touched.

## 28. Teacher LMS class Learning read API (2026-12-25; development branch; validation pending)

- Migrated GET `/api/lms/classes/:classId/activities` to one school transaction per request. The teacher session is resolved before the transaction; ordinary teachers use `withSchoolPrincipalContextTransaction`, while the existing validated demo-teacher read path remains on `withSchoolContextTransaction`.
- The transaction validates the exact Subject ID with current `schoolId` and `teacherId` and reads the complete module/activity/quiz/lesson/assessment graph from `tx.lmsModule.findMany` within the same database snapshot. The attempt ID filter is applied to nested quiz attempts as before.
- Preserved the class grade-status response, module/activity order, nested question and attempt payloads, lesson progress counts, assessment score counts, attachment ordering, content-image filtering, BigInt-to-number conversion and response shape. No mutation or provider operation was moved as part of this GET-only change.
- Added a source regression in the existing Activity Workspace suite asserting principal resolution before the transaction, demo read-context preservation, current subject ownership, same-client module graph reads and no root Prisma access in GET.
- Future RLS must constrain Subject by current teacher and School, LmsModule by exact Subject, LmsActivity and related Quiz/Lesson/Assessment by exact module/subject ancestry, and attempt/progress rows by the appropriate current teacher/student identity. A broad school-only classId read must not expose another teacher's module graph within the same school.
- The source regression, TypeScript, lint, production build and restricted-role PostgreSQL suite have not been run on this exact head. No SAGA Neon, Production policy/grant/data, migration, deployment or GitHub Actions workflow was changed.

## 29. Teacher class-list read API (2026-12-25; development branch; validation pending)

- Migrated GET `/api/teacher/subjects` from the root Prisma client to a school transaction. Non-demo teachers use `withSchoolPrincipalContextTransaction`; the validated demo-teacher read path remains separately scoped with `withSchoolContextTransaction`.
- The class-list query now runs through `tx.subject.findMany` with the existing teacher ID + school ID filters, academic-year/term selection, ordering and enrollment count. POST class creation and PATCH grade visibility remain separate write paths and were not altered.
- Added a source regression to the existing class-navigation suite asserting the principal transaction, exact school/teacher scope, demo path and absence of root Prisma in GET.
- Future RLS must constrain Subject by both current School and teacher ID; enrollment counts must not leak membership from another class or another school. Demo reads remain a separate constrained capability.
- The source test, TypeScript, lint, production build and restricted-role PostgreSQL suite have not run on this exact head. No Production policy/grant/data, migration, deployment, or GitHub Actions workflow was touched.

## 30. Student published LMS workspace read API (2026-12-25; development branch; validation pending)

- Migrated GET `/api/student/lms/activities` to one school transaction per request. Ordinary students use `withSchoolPrincipalContextTransaction`; the existing validated demo-student read path uses `withSchoolContextTransaction`.
- Enrollment identity resolution, published module/activity graph, the current student's quiz attempts, lesson progress, prerequisite progress, and optional assignment/legacy quiz submission-status lookups now all use the same transaction client. The query remains constrained by the current Student ID, Student Number fallback where permitted, and school ID.
- Preserved the class and academic-year/term filters, enrollment deduplication preference for the current user ID, module ordering, publication/availability filters, attempt limits, lesson attachments/progress shape, submission-status key construction, topic-insight calculations, HTML sanitization, and response contract.
- Added source regression coverage to the Student Dashboard suite for the principal/school transaction, student identity binding, core query set, optional submission-status branch and no root Prisma access.
- Future RLS must constrain Enrollment by the exact Student principal plus School; LmsModule/LmsActivity/LmsLesson by published class ancestry and enrollment; QuizAttempt/LmsLessonProgress/prerequisite progress to the current Student ID; and ActivitySubmission status to the enrolled student's own submission rows. A school-wide read is not a substitute for student ownership.
- The source regression, TypeScript, lint, production build and restricted-role two-school tests have not run on this exact head. No student records were read or changed during this development pass; no SAGA Neon, Production policy/grant/data, migration, deployment or GitHub Actions workflow was touched.

## 31. Teacher Subject creation and grade-visibility mutations (2026-12-25; development branch; validation pending)

- Migrated teacher POST `/api/teacher/subjects` duplicate Class ID lookup, School plan read, class-count check, Subject + nested GradeBand creation and audit-event insert to one school transaction. The transaction revalidates the authenticated teacher principal; demo-school handling remains a separate school-context path.
- Google Chat Space provisioning remains post-commit and optional. Provider failure still returns a successful SAGA class creation with a non-provisioned status; it does not roll back the Subject or GradeBand records.
- Migrated teacher PATCH grade-visibility changes to one school transaction: all selected Subjects are loaded with the current teacher + School filters, the request fails atomically if any selected ID is not owned, and the `isPublished` update plus audit-event batch are committed together.
- Preserved validation, plan-based class count, class-ID uniqueness precheck, term normalization, GradeBand defaults, audit wording, response bodies/statuses and no-store response headers. Existing DB uniqueness constraints remain the final race defense for a duplicate Class ID.
- Added a source regression to the existing class-navigation suite for the helper, exact Subject/School/teacher selectors, all read/write delegates within the same transaction callback, audit writes and post-commit Google Chat provisioning.
- Future RLS must restrict Subject/GradeBand insert and update to current teacher + School membership, plan-capacity reads to the caller's own School row, and audit-event writes to the same verified actor. Google Chat provisioning has a separate provider authorization boundary and must not silently broaden Drive/Chat ACLs.
- Source regressions, TypeScript, lint, production build and restricted-role two-school tests remain unrun on this exact head. No Google Chat provider call, SAGA Neon, Production policy/grant/data, migration, deployment or GitHub Actions workflow was invoked.
