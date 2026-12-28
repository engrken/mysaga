# SAGA account-wide session revocation

**Status:** Implemented in source on `security/saga-account-session-revocation-20261228`. Draft only; not merged, not deployed, and the additive migration is not applied to Production.

## Behavior

- Ordinary teacher and student JWTs carry the persisted `User.sessionVersion` generation. Existing accounts start at zero.
- Normal session reload compares the signed generation with the current same-school User row. Legacy cookies without the claim map to generation zero; malformed or negative claims are rejected.
- The account menu exposes **Sign out all devices** for regular student and teacher accounts, but not demo accounts.
- The endpoint requires the current password, a same-origin POST, streamed 2 KiB JSON body cap and identity-scoped throttling.
- The account generation increments in the same row-locked school-principal transaction that verifies the password and writes the audit event. The current browser cookie is cleared after commit.
- Previously issued SAGA sessions fail their next authenticated request after the generation increments. Requests already authorized and in flight before commit are not forcibly aborted.
- Password changes continue to invalidate sessions through `passwordChangedAt`; email identity changes invalidate sessions through the signed identity timestamp and use a row-locked tenant transaction.
- Pending teacher/student Drive and teacher Google Chat OAuth states carry the initiating generation. Callbacks verify it before exchanging the code and again in the transaction that persists provider credentials.
- Student Google identity-link callbacks are bound to the same student and generation. A stale state cannot attach a Google identity after account-wide revocation.
- Engineering HQ delegated SAGA grants carry the account generation, password-change timestamp and email-identity timestamp. Every delegated request revalidates those values, teacher status and school lifecycle through a transaction-scoped principal check.

## Protected operation coverage

- Class chat and LMS quiz access helpers pass the session generation into their row-locked transaction helpers.
- Live Quiz join/control/events/feedback/heartbeat/leaderboard/leave handlers validate the exact generation inside protected transactions; outbox work is scoped to the same principal.
- Quiz attempts and Live Quiz session creation are generation-aware.
- Student activities, submissions, teacher score writes and profile email changes use generation-aware tenant transactions.

## Release and validation boundaries

The migration is additive and is **not** applied to Production. Keep this feature unavailable in Production until the migration and application release are reviewed and explicitly authorized.

A source-contract regression file, disposable PostgreSQL migration contract and manual-only GitHub Actions validation workflow are included for the later consolidated test cycle. The workflow is not triggered by pushes or pull requests and has not been dispatched. No test, build or workflow has been run in this development pass, per the owner's instruction to test only after all requested development updates are complete.

No SAGA Neon/Production database, secret, provider grant, R2 object/bucket, Vercel configuration, merge or deployment was changed.
