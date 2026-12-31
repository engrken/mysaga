# SAGA account-wide session revocation

**Status:** Implemented in source on `security/saga-account-session-revocation-20261228`. Draft only; not merged, not deployed, and the additive migration is not applied to Production.

## Behavior

- Ordinary teacher and student JWTs carry the persisted `User.sessionVersion` generation. Existing accounts start at zero.
- Normal session reload compares the signed generation with the current same-school User row. Legacy cookies without the claim map to generation zero; malformed or negative claims are rejected.
- The account menu exposes **Sign out all devices** for regular student and teacher accounts, but not demo accounts.
- The endpoint requires the current password, a same-origin POST, streamed 2 KiB JSON body cap and identity-scoped throttling.
- The account generation increments in the same row-locked school-principal transaction that verifies the password and writes the audit event. The current browser cookie is cleared after commit.
- Previously issued SAGA sessions fail their next protected-principal transaction after the generation increments. A request that already acquired its protected User-row lock may finish before the credential/revocation transaction obtains its exclusive lock; requests still waiting to enter their transaction fail against the old generation after commit.
- Self-service password changes, public password-reset completion and email identity changes now also increment `User.sessionVersion` in the same exclusive principal transaction as the credential update. `passwordChangedAt` and the signed email-identity timestamp remain additional JWT checks, not the only revocation mechanisms.
- Pending teacher/student Drive and teacher Google Chat OAuth states carry the initiating generation. Callbacks verify it before exchanging the code and again in the transaction that persists provider credentials.
- Student Google identity-link callbacks are bound to the same student and generation. A stale state cannot attach a Google identity after account-wide revocation.
- Engineering HQ delegated SAGA grants carry the account generation, password-change timestamp and email-identity timestamp. Every delegated request revalidates those values, teacher status and school lifecycle through a transaction-scoped principal check.

## Protected operation coverage

- Class chat and LMS quiz access helpers pass the session generation into their row-locked transaction helpers.
- Live Quiz join/control/events/feedback/heartbeat/leaderboard/leave handlers validate the exact generation inside protected transactions; outbox work is scoped to the same principal.
- Quiz attempts and Live Quiz session creation are generation-aware.
- Student activities, submissions, teacher score writes, profile password/email changes, class enrollment, teacher subject creation/visibility, LMS quiz submissions/grading, lesson progress and student announcement-read markers use generation-aware tenant transactions.

## Release and validation boundaries

The migration is additive and is **not** applied to Production. Keep this feature unavailable in Production until the migration and application release are reviewed and explicitly authorized.

A source-contract regression file, disposable PostgreSQL migration contract and manual-only GitHub Actions validation workflow are included for the later consolidated test cycle. The workflow is not triggered by pushes or pull requests and has not been dispatched. No test, build or workflow has been run in this development pass, per the owner's instruction to test only after all requested development updates are complete.

No SAGA Neon/Production database, secret, provider grant, R2 object/bucket, Vercel configuration, merge or deployment was changed.


## Additional source coverage added 2026-12-28

- Class invitation enrollment: the join-code lookup, verified-student check, enrollment insert/link and audit event share the locked student-principal transaction. Optional Google Chat enrollment synchronization remains after commit.
- Teacher subjects: subject/class-limit checks, subject plus grade-band creation, visibility updates and audit events share the locked teacher-principal transaction. Optional Google Chat space provisioning remains after commit.
- Password changes: same-origin mutation and streamed 2 KiB request cap; password update, OTP one-use claim, token/OTP cleanup and audit event share the generation-aware principal transaction. Existing `passwordChangedAt` continues to invalidate earlier JWTs.
- Quiz submission: publication/enrollment access, answer writes, grading and linked gradebook score updates now run in the same transaction that holds the student generation.
- Lesson progress and announcement-read marker writes use the generation-aware student transaction and same-origin checks.

The source inventory is still partial at the route/action level. Other authenticated mutators, raw SQL, upload/finalization flows, remaining API handlers, worker/job paths and Server Actions must still be reviewed for in-flight serialization and object ownership. Already-issued short-lived presigned URLs or provider-issued grants are not revoked by the SAGA session generation; they remain subject to their own expiry and provider permission controls.

## 2026-12-31 — Exclusive principal lock for account-wide revocation

- Added a dedicated school-principal transaction helper that acquires the User row with `FOR UPDATE` before evaluating the current password or changing `sessionVersion`.
- Ordinary authenticated reads and mutations retain the shared `FOR SHARE` principal lock. The stronger lock is limited to this account-wide revocation operation and follows the established User-then-School lock order.
- This avoids two simultaneous revocation requests both holding shared locks and then attempting lock upgrades on the same User row. Concurrent requests serialize; a later request with the old signed generation no longer matches after the first transaction commits.
- The generation increment and audit event remain atomic. No migration, Production database, Neon resource, deployment, or workflow was used. Regression coverage was added; validation remains deferred.

## 2026-12-31 — Self-service identity writes use the exclusive User lock

- Extended the exclusive principal lock to all reviewed self-service endpoints that mutate the authenticated User row: profile details, profile image metadata, password change, and email change.
- Password/email preflight reads and unrelated protected operations retain the shared lock. The final account-row write now acquires the exclusive lock and rechecks the expected session generation before mutation.
- This aligns all identified self-row writes with account-wide session revocation and avoids shared-to-exclusive lock upgrades on the same User row.
- Added source regression coverage for the exclusive-lock helper's mandatory generation input and all four self-service mutation call sites. Validation remains deferred.

## 2026-12-31 — Credential changes advance the account session generation

- Self-service password change and email-change transactions now increment `User.sessionVersion` atomically with the credential/identity update.
- Public password-reset completion also increments the generation in the same transaction that claims the one-use reset token. This covers forced recovery and first-time student activation through one path.
- Email-change updates now include the expected role, enabled state and signed session generation in the conditional User update, in addition to the existing email/password/identity predicates.
- All three changes use the pre-existing additive generation column; no new schema migration is required. The next request carrying an older session generation is rejected by the current principal helper.
- Added a regression contract for the self-service password, email and public password-reset generation increments. Consolidated validation remains deferred.

## 2026-12-31 — Administrative identity transitions advance the target generation

- Student removal and restoration now include the locked target account's expected `sessionVersion` in the conditional User update and increment the generation atomically with disable/restore and identity timestamp changes.
- School administrator appointment/removal now reads the target teacher's current generation, includes it in the conditional update, and increments it with the entitlement change. Previously issued sessions cannot continue with a stale school-admin entitlement after the change commits.
- The target row is selected/locked or conditionally updated within the existing school-manager/admin transaction; audit events remain in the same transaction.
- Added regression contracts for both student roster transitions and school-admin entitlement changes. No DB, migration, test, workflow, secret, deployment or merge was performed.
