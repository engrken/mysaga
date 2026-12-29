# SAGA existing-check failure triage — 2026-12-29

**Validation source:** Existing GitHub Actions runs for Draft PR #416; no workflow was rerun.
**Fix branch:** `security/overnight-saga-session-check-fixes-20261229`, based on the recorded PR #416 head.

## Findings and source-aligned test fixes

- Dependency security run `52449867067`: the email-challenge test called the transaction-client consumer directly but expected the consumer itself to install public tenant context. Production callers own the scoped transaction wrapper. The test now exercises consumption through that exact context wrapper and verifies creation/consumption/failed-delivery cleanup use the same opaque ID and binding hash.
- Learning workspace regression run `52449867077`, Google Chat integration run `52449867037`, and class messenger run `52449867014`: existing tests expected pre-refactor Google OAuth state field access and the former student enrollment helper. The implementation now binds the session generation through a normalized principal object and uses `enrollVerifiedStudentInTransaction(tx, ...)`. Assertions now reflect those guarded contracts.
- The account-session test also assumed an unqualified SQL column reference; the implementation correctly qualifies the User row as `u."sessionVersion"`. A teacher-subject assertion had over-escaped regex metacharacters; both test expectations were corrected.

## Guardrails

- These commits change test assertions only; no production behavior was weakened to satisfy the tests.
- The code paths continue to require session-version equality, active school/account state, row locking, and transaction-scoped writes.
- No SAGA Neon access, GitHub Actions dispatch/rerun, CircleCI, merge, migration, R2 mutation or deployment occurred.
- Existing failed results remain the recorded CI state until the final coordinated validation run is explicitly started after implementation freeze.
