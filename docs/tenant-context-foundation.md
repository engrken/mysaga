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

**Remaining identity boundaries:** the final account-registration/tenant-creation transaction still needs a dedicated end-to-end pre-session context across the existing-school, invitation, and newly created-school branches. The normal Google-first class-invitation callback now has its own four-selector pre-session capability, while Google identity linking and pending Google Drive/Chat credential callbacks bind the initiating signed session generation and revalidate the exact User before credential persistence. Password recovery/reset uses its own school/email/User/token-scoped helpers. The remaining table-by-table RLS policy and restricted Production-role grant design are not complete. These must remain separately reviewed before RLS is enabled. This tranche changes no schema, Production database policy, database grant or tenant data.

## 15. Public quick-check and student-directory request scopes (2026-12-26; source/CI only)

The public student grade quick-check now uses three transaction-local selectors: selected school, normalized Student ID and normalized email. Removal/profile/account reads and published Enrollment/grade reads use a read-only transaction client. OTP consumption remains a separate writable transaction carrying the exact opaque challenge ID and HMAC binding hash. After consuming the OTP, the route re-resolves the profile/account and compares the HMAC identity binding before returning grades.

The public student-directory request endpoint now uses the same class of exact three-selector capability. Pre-verification School/teacher-readiness, StudentDirectory/User conflict and pending-request checks use a read-only transaction. Conflict RLS is intended to reveal only rows in the selected school matching the exact Student ID OR exact email; pending-request RLS is intended to reveal only the selected school/Student ID. After the email OTP is consumed inside the request's write transaction, the same scope governs conflict rechecks and the StudentDirectoryRequest insert. The future insert `WITH CHECK` must require the exact school + Student ID + email tuple.

The disposable PostgreSQL fixture exercises these selectors under a restricted test role with forced RLS, including the active-school/teacher-readiness precondition, wrong-school/wrong-email conflict denial, exact pending-request visibility, exact insert success, mismatched-email insert denial, and transaction-local setting cleanup. The application helpers are future policy inputs only; no Production RLS policy or grant has been installed.

## 16. Public account registration and new-school creation (2026-12-26; source/fixture only)

Public teacher/student registration now installs a transaction-local identity scope containing selected/prospective School ID, role, normalized email, role-specific Student ID or Faculty ID, and for a new-school teacher the normalized proposed school name and chosen final slug.

- Existing-school and StudentDirectory/removal/faculty prechecks use a read-only scoped transaction.
- Final OTP consumption and account creation reuse the same writable transaction and registration scope. The email challenge remains separately scoped by exact opaque challenge ID + HMAC binding hash.
- Tenant invitations are claimed atomically inside this transaction under the exact invitation-token hash. The claim still requires the matching invitation ID, school, unaccepted state and unexpired timestamp; failure aborts account creation.
- New-school creation retains the normalized-name advisory lock, adds a candidate-slug advisory lock, and creates only with the exact candidate School ID/name/slug present in the scope. A late slug collision fails closed rather than changing to an unbound slug.
- Student roster linking adds a nested eighth selector for the exact newly created User ID. The child Enrollment update therefore has scope inputs for School, Student ID and target User ID.
- Post-registration class invitation enrollment and follow-on student Enrollment reads use the normal session-generation row-locked school principal helper.

The disposable PostgreSQL fixture models the intended forced-RLS read and write boundaries, including same-school teacher/faculty checks, new School and first Teacher inserts, exact student create and Enrollment link, exact invitation-token visibility/one-time claim, mismatched target User-ID rejection, and transaction-local setting cleanup. The fixture is synthetic only. No Production RLS policy or database grant is installed by this work.

## 16. Remaining release gates

- Review and validate the new public account-registration scope against the full route and all schema relations; the source path now carries exact school/role/email/student/faculty/name/slug selectors and a nested new-User-ID selector for existing Enrollment linking, but no Production RLS policies or grants have been enabled.
- Finish table-by-table RLS policies and their grants under restricted Production runtime roles; do not rely on synthetic fixtures as proof of Production enforcement.
- Finish the line-by-line review of API routes, inline Server Actions, jobs, raw SQL, nested writes and object-storage ownership.
- Rehearse backup restoration in an isolated environment and prove that the intended application restore path works before any Production enforcement.

## 2026-12-27 follow-up — implementation cross-check for generic email challenges

The shared generic email-verification service has now been aligned with the exact opaque challenge capability described above. Challenge creation, consumption/attempt updates, and failed-mail cleanup use the pair `app.current_public_email_challenge_id` + `app.current_public_email_challenge_binding_hash` inside the same interactive transaction. Public quick-check no longer calls the consumer through the root Prisma client. Request-time global expired-row deletion was removed; retention cleanup remains a separate bounded worker requirement.

This closes the generic challenge-table access-path mismatch only. It does not finish the overall registration transaction, whose School/TenantInvitation/User/StudentDirectory/Enrollment writes still require a separately designed public-registration capability and two-school restricted-role tests. See [PR #390](https://github.com/engrken/mysaga/pull/390).
