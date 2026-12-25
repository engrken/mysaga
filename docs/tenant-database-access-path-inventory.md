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

Public school discovery, teacher school creation, student directory verification, invitation redemption, password recovery, email verification, security OTP and auth throttling do not all begin with a normal authenticated tenant session. Classify `School`, `AuthThrottle`, and `EmailVerificationChallenge` as explicit registry/identity control-plane paths. Do not force an ordinary school context where no tenant membership exists yet.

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
