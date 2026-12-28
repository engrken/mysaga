# SAGA — transaction-scoped school context and partial LMS adoption

**Status:** partial source/CI migration tranche. Selected gradebook, submission, student-activity, LMS quiz, class-chat and Live Quiz operations on this branch now use transaction-scoped school context. This is not complete tenant isolation, does not enable RLS, and has not changed Production database configuration.

## Core primitive

- `withSchoolContextTransaction(schoolId, operation)` opens one Prisma interactive transaction and sets `app.current_school_id` using PostgreSQL `set_config(..., true)`.
- The setting name is allowlisted, the school ID is a bound parameter, and the returned/current setting is verified before the callback runs.
- All protected queries in the callback must use the supplied transaction client. A root `prisma` query escapes the transaction-local context.
- The setting is scoped to one transaction and is cleared on commit or rollback, including when a pooled connection is reused.

## Application migrations included in this branch

This PR is **not foundation-only**. The partial migration includes:
- Teacher score writes, including the previously separate non-activity branch, with Subject locking and audit writes in the same verified school transaction.
- Student assignment submission and legacy activity/quiz start-and-submit flows, retaining in-transaction enrollment and activity rechecks and keeping object-storage work outside the database transaction.
- LMS quiz access, attempts and responses, with same-school checks through the quiz/activity/module/Subject/student/enrollment chain.
- Class-chat membership/access lookups using the transaction client.
- Live Quiz student join/leave/answers/heartbeat and teacher control/session creation or recovery, preserving existing session locks, ownership checks, idempotency and state transitions.
- Live Quiz event replay/SSE, leaderboard and feedback read/write endpoints, with short school-principal transactions for each request and each later SSE database poll.
- Live Quiz participants carry their school identity and are constrained to the same-school session and User by composite foreign keys; each answer is constrained to a participant in that exact session.

## Principal validation and enforcement boundary

- `withSchoolPrincipalContextTransaction` opens the transaction, installs school context, and revalidates the ordinary teacher/student account, school membership, role, email-verification state, account status and school subscription/lifecycle using the same transaction client.
- `withSchoolPrincipalContextInTransaction` installs context and performs the same principal check inside an existing transaction, avoiding nested interactive transactions.
- Demo principals are rejected by these ordinary-principal helpers.

- Live Quiz inline wake-up dispatch now reuses the verified school-principal transaction context for every queue claim, acknowledgement and retry. Its SQL explicitly constrains the outbox row through the owning session's school.
- The cross-school cleanup/dispatch/dead-letter path is separate and is called only by the CRON_SECRET-protected outbox endpoint. Each worker DB operation carries the fixed transaction-local marker `app.current_live_quiz_outbox_worker=live-quiz-outbox-cron-v1`; provider publishing remains outside database transactions.
- This worker marker is a future RLS policy input, not an authorization mechanism by itself. No Production RLS policy or database role has been installed.

A GUC by itself does not filter Prisma or raw-SQL queries. This becomes an enforcement mechanism only when reviewed RLS policies exist and every protected query in the operation uses the supplied transaction client. Normal web-session reload now uses the signed cookie only to select a candidate `{userId, schoolId, role}`, then revalidates the user, school, account lifecycle, verification timestamps and subscription inside the school-context transaction. Public email/student-ID login now resolves one exact composite identifier in a read-only `app.current_public_login_school_id` transaction; bounded OTP completion uses the same fixed school marker in a writable transaction and updates only the previously resolved user ID/school/role. The school selector is not an authenticated principal. `EmailVerificationChallenge` remains a global identity-bootstrap table without a school key, so its binding-hash/id/attempt access still needs a dedicated policy contract before RLS enforcement. Password reset now uses a read-only token-hash candidate lookup followed by a writable context containing the exact token hash, user ID and school ID; the same transaction updates the User, claims that token and invalidates the other reset links for that user. Forgot-password issuance now binds the selected school and normalized email before locking one eligible User, then binds that exact user ID before replacing reset tokens; email delivery remains outside the transaction. Mail-failure cleanup uses the same school/email/user context and deletes only the just-issued token. Public invitation preview and registration preflight now use a read-only `app.current_public_tenant_invitation_hash` lookup keyed to the server-computed SHA-256 digest; the raw invitation token is never used as a broad query. The final invitation claim/account-creation transaction still requires a separate registration capability design. Class-invitation email join now resolves one invitation hash, one same-school student email, and then binds invitation/school/email/user markers; OTP challenge access is further restricted by its opaque challenge ID and keyed binding hash. Challenge consumption, user email verification, invitation recheck and enrollment execute in the same transaction, while Google Chat sync and session issuance remain after commit. The generic `EmailVerificationChallenge` service is still a global identity exception for other callers; public account registration/final invitation claim, Google-first class-invitation callback, recovery challenge storage outside the class-join path and Google identity-linking still need dedicated pre-session scopes. The tenant-manager uniqueness fallback is now a dedicated read-only cross-school identity capability: it installs `app.current_tenant_manager_identity=tenant-manager-identity-bootstrap-v1`, queries only the configured unique tenant-manager email, returns a boolean, and cannot be called through the ordinary school-principal helper.

## Isolated CI proof

The integration test uses only the existing GitHub Actions PostgreSQL 16 disposable service and refuses remote hosts. It creates a synthetic table with forced RLS and a restricted fixture role, then verifies two-school read isolation, same-school write success, cross-school write denial, missing-context denial, one-connection pool reuse and cleanup after commit/rollback.

The focused source tests cover the migrated operation groups, and the disposable PostgreSQL suites now verify the Live Quiz participant/session/student and answer/session/participant composite constraints, including a fail-closed legacy-data preflight. They do not prove every route, relation, callback, raw query or worker is tenant-safe.

## Remaining work before enforcement

- Complete the line-by-line review of all 128 API handlers, inline/page-local Server Actions, nested relation writes, raw SQL and external callbacks. The route inventory is not complete query-level proof.
- The tenant-manager uniqueness fallback now uses a read-only fixed-marker capability and has a synthetic forced-RLS test for the single configured identity row; account-link conflict behavior and the eventual restricted runtime-role grants remain part of the final enforcement gate. The generic EmailVerificationChallenge table, final registration/invitation claim/account-creation transaction, Google-first class-invitation callback, and Google identity linking still need narrowly scoped pre-session identity paths; the new public-login helper is read-only and does not complete those other flows.
- Keep tenant-manager/platform operations separate from ordinary school principals; do not allow a missing school context to become cross-school authority.
- The tenant invoice reminder cron and Live Quiz outbox now use separate fixed transaction-local worker markers after their CRON_SECRET checks. Reminder reads/reservations/cleanup and outbox claim/acknowledgement work use the transaction client; email and provider publishing remain outside DB transactions. These markers are future RLS policy inputs only, not installed policies or substitutes for the cron secret.
- Finish Google Drive/object-storage ownership review and validate all inherited or multiple-parent relationships, including Grade/Enrollment/Assessment, quiz/attempt/response, Live Quiz participant/session/answer/event/outbox and file ownership.
- Expand synthetic two-school tests to the remaining protected reads/writes, raw SQL, nested writes, parent mismatches, bootstrap, tenant-manager and worker exceptions under the restricted runtime role.

## Deliberately excluded

No RLS policy, Production migration or row write, role/grant/ownership change, SAGA Neon operation, environment or secret change, Preview deployment or Production deployment was performed. SAGA's Neon CU usage was not accessed by this tranche. Keep the PR unmerged and do not enable RLS until the remaining application and worker access paths are reviewed and validated.


## 14. Generic email-verification challenge scope (2026-12-26; source/CI only)

The generic pre-session `EmailVerificationChallenge` table remains a global identity table because it has no `schoolId`. Its ordinary issue and consume paths have now been narrowed to the existing opaque challenge capability rather than being allowed to access the table through an unscoped root Prisma client:

- Challenge issuance computes the server-side HMAC binding hash and code hash, then creates the exact row inside a transaction carrying both `app.current_public_email_challenge_id` and `app.current_public_email_challenge_binding_hash`.
- Failed mail delivery removes only that same `id + bindingHash` row under the same two-key context. Email delivery remains outside the database transaction.
- Login verification, account registration, student-directory requests, profile email changes, public quick-check, and class-invitation email join consume through the same exact two-key context. Where user/directory mutations already have an enclosing transaction, challenge consumption remains inside that transaction.
- Profile email change additionally revalidates and locks the signed-in User and School using the normal `withSchoolPrincipalContextTransaction`, including the expected session generation, through the email update, token invalidation and audit write.
- Request-time issuance no longer deletes all expired challenge rows globally. Expired-row pruning must be a separate bounded worker with its own narrowly scoped cleanup capability; do not reintroduce an all-expired-row delete into a public identity endpoint.

The disposable PostgreSQL 16 integration suite adds a synthetic challenge table with forced RLS and the restricted fixture role. It verifies visibility and mutation with the exact ID/hash pair, denial when the ID is paired with another challenge's hash, denial without either setting, and cleanup of both transaction-local values on pooled connection reuse. The existing `live-quiz-postgres-integration.yml` already runs this tenant-context integration test on its local PostgreSQL service.

**Remaining identity boundaries:** this does not complete the entire account-registration/tenant-creation transaction, Google-first invitation callback, Google identity-link bootstrap, public recovery mechanisms not yet moved to their own exact capability, or restricted Production-role grant design. These must remain separately reviewed before RLS is enabled. This tranche changes no schema, Production database policy, database grant or tenant data.


## 2026-12-27 follow-up — implementation cross-check for generic email challenges

The shared generic email-verification service has now been aligned with the exact opaque challenge capability described above. Challenge creation, consumption/attempt updates, and failed-mail cleanup use the pair `app.current_public_email_challenge_id` + `app.current_public_email_challenge_binding_hash` inside the same interactive transaction. Public quick-check no longer calls the consumer through the root Prisma client. Request-time global expired-row deletion was removed; retention cleanup remains a separate bounded worker requirement.

This closes the generic challenge-table access-path mismatch only. It does not finish the overall registration transaction, whose School/TenantInvitation/User/StudentDirectory/Enrollment writes still require a separately designed public-registration capability and two-school restricted-role tests. See [PR #390](https://github.com/engrken/mysaga/pull/390).


## 2026-12-28 — Profile endpoint adopts principal context (source/CI only)

The self-service `PATCH /api/profile` handler now uses `withSchoolPrincipalContextTransaction` with the exact session user/school/role. User updates, Faculty ID audit, grade-sheet defaults and same-school letterhead persistence use only the callback transaction client. Demo accounts are denied persistent profile writes. The endpoint parses streamed JSON under a 256 KiB byte ceiling. This is a route-level adoption only; it does not enable RLS or replace the separate profile-image Blob/provider review.


## 2026-12-28 — Profile media adopts tenant principal boundary (source/CI only)

Profile-image and school/department-logo metadata writes now use the exact session user/school/role in `withSchoolPrincipalContextTransaction`. Blob I/O remains outside the DB transaction: upload first, commit the tenant-scoped path change, then best-effort delete the previous path. Failure cleanup targets only the new upload. Demo persistence is denied. No live Blob operation or Production policy change was performed.


The profile-media ordering regression compares the Blob upload call against the transaction invocation itself; the helper import is not treated as execution. Provider calls remain outside the tenant transaction.


The profile-media handler now reads multipart bodies under a streamed byte ceiling (3 MiB image allowance plus 64 KiB multipart overhead) before calling `formData()`. Content-Length is an optimization only; counted stream bytes enforce the limit. No body-parser dependency or provider change was added.


The profile-media byte-boundary regression also verifies decimal Content-Length parsing and checks the actual principal-transaction invocation when asserting that old Blob deletion occurs after commit.


The multipart reader returns the assembled `ArrayBuffer` directly to the Fetch Request constructor, avoiding typed-array generic ambiguity while preserving the enforced stream-size ceiling.


Profile and profile-media routes pass the session's expected `sessionVersion` into the principal helper whenever the authenticated session projection exposes it. This makes the routes compatible with the separate account-wide session-revocation foundation without introducing a dependency on its schema migration into this branch.


The profile routes reject a missing session before checking whether the session projection contains `sessionVersion`; regression coverage protects this ordering.


## 2026-12-28 — Explicit public/system access exceptions

The tenant inventory now distinguishes public catalog and platform health from tenant-owned data. The public school discovery API exposes only selected school branding/display metadata and excludes the demo school; the health probe performs only global `SELECT 1` and returns generic readiness status. The holiday feed is a bounded public provider read; private media is path-bound to the current user's profile or school logos; the SMTP diagnostic checks connection only and sends nothing. These explicit capabilities should not be forced through an ordinary school principal context, and each must retain its narrow data projection/side-effect boundary.


## 2026-12-28 — Runtime baseline and storage-provider boundary

- SAGA's lockfile and package metadata already pin Next.js `16.5.3`, the current stable release checked on 2026-12-28; stay off the `16.6.0-canary` prerelease line for production work.
- Package and connected Vercel runtime both use Node `24.x`. Vercel supports Node 24 and 26 (26 is the new-project default); retain 24 until compatibility checks justify a controlled switch.
- Flat ESLint Next presets, baseline response security headers, and global Git deployment disablement are already present.
- R2 application-side limits and dry-run-first cleanup safeguards are source-documented. The real Cloudflare bucket/access configuration remains a separate, unverified control-plane boundary and must not be inferred from environment-variable listings. No live storage call or provider setting change was made.


The profile-media Content-Length test now uses an exact source-string assertion for the decimal-digit validator, avoiding an over-escaped test regular expression.


Concurrent media replacement is serialized by locking the exact User profile-image row or same-school School branding row with `FOR UPDATE` before path replacement. This preserves safe post-commit old-object cleanup under concurrent requests; no Blob call is made while the database transaction is open.


The media route's source regression now matches its lock-based query implementation: the tests require parameterized User/School transaction reads, confirm the `FOR UPDATE` row locks precede the writes, and no longer assert the superseded non-locking find methods.
