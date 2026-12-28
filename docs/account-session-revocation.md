# SAGA account-wide session revocation

## Behavior

- Ordinary teacher and student JWTs carry the persisted `User.sessionVersion` value.
- Every normal session reload compares the signed claim with the current same-school User row inside the transaction-scoped school context.
- The account menu exposes **Sign out all devices**. The action requires the current password, applies a bounded request-body limit, rejects cross-origin browser mutations, and is rate limited by account identity.
- A successful request increments `sessionVersion` and writes an audit event in the same school-principal transaction. It then clears the current browser cookie.
- All previously issued SAGA JWTs for that user fail on the next authenticated request. New login flows read the current generation before issuing a replacement JWT.
- Password changes continue to invalidate older sessions through `passwordChangedAt`; disabling an account continues to invalidate sessions through `disabledAt`.

## Security and operational boundaries

- The counter is account-scoped, not school-wide: no other user's sessions or tenant records are changed.
- The API requires the active authenticated principal and current password. Demo accounts cannot invoke it.
- The database write uses `withSchoolPrincipalContextTransaction` and the supplied transaction client; it does not use a root Prisma update.
- The operation does not revoke Google OAuth grants or Drive/Chat provider permissions. Those are separate provider-level authorizations with separate ownership controls.
- Pending teacher Drive, teacher Chat, student Drive, and student Google identity-link OAuth states carry the initiating `sessionVersion`. Their callbacks revalidate the exact generation before exchanging/persisting credentials, and repeat the check in the final school-scoped transaction. The final transaction takes a PostgreSQL `FOR SHARE` lock on the User row and rechecks active-school and subscription status, so concurrent account revocation is ordered with the connection/identity write and a callback cannot attach credentials to an inactive/expired tenant. Old states without a generation are rejected. This prevents a callback started before sign-out from attaching a new SAGA Google connection or identity afterward; it does not revoke an already-issued Google provider grant.
- The SAGA-issued Engineering HQ schedule/score-integration token is bound to the same `sessionVersion`; revoking account sessions invalidates that delegated SAGA token too. Its user, subject, roster, preview and score-write paths revalidate the teacher through transaction-scoped school context, including verified-email status, account generation, disabled status, school activation and subscription validity. Both the initial form body and bearer score JSON are byte-limited before parsing.
- Requests already authorized and in flight when the counter is incremented are not forcibly aborted; later session reloads are rejected.
- The migration is additive and defaults existing users to generation zero. No existing password hashes, user rows, provider grants, or school data are rewritten.

## Validation

Run `npm run test:identity`, `npm run type-check`, and the production build on the exact PR head. PostgreSQL migration validation must use the existing disposable GitHub Actions database only. Do not use a SAGA Neon branch or Production database for rehearsal.

## Automated validation

The comprehensive account-session/auth/tenant workflow at `.github/workflows/account-session-auth-validation.yml` remains **manual dispatch only** and has not been dispatched. Its broader legacy school-tenant migration, identity, synthetic RLS, type and lint checks remain an explicit authorization gate.

The account-session migration itself now also has automatic disposable-PostgreSQL coverage in the existing `.github/workflows/live-quiz-postgres-integration.yml` job. When the relevant session-revocation migration/source/test paths change, that existing CI job reuses its PostgreSQL 16 service (`saga_live_quiz_ci`) and runs `tests/account-session-revocation-migration.integration.test.mjs`. The test creates an isolated temporary schema in a rollback-only transaction, applies the exact additive migration, proves existing and new accounts default to generation zero, and confirms an increment persists. This adds no new workflow or database service and does not use Neon or Production credentials.

The automatic migration rehearsal does **not** replace the broader manual auth/tenant workflow, and it does **not** claim a full `prisma migrate deploy` replay of the repository's historic migration chain.

**Pre-existing migration-history gap discovered during validation:** a full clean-database `prisma migrate deploy` stops at `20261108000700_school_tenant_isolation` because it alters `StudentDirectory` before that table exists in the committed migration history. The initial migration does not create the table, and no earlier migration in the current history creates it. Pre-creating the table to emulate a legacy database then causes Prisma P3005 because the schema is no longer empty and the migration ledger has no baseline. The CI workflow therefore tests the exact target migration SQL in isolated rollback-only schemas rather than fabricating a baseline ledger or rewriting historical migrations. A separate reviewed migration-baseline reconciliation remains necessary before claiming that SAGA can provision a completely empty PostgreSQL database using migration history alone.


## Google-first class-invitation callback (2026-12-26)

The Google OAuth class-invitation path now has a separate pre-session transaction capability. Its first context is derived only from the signed OAuth state invitation hash, the selected school, Google's verified email, and the Student Number in the signed state. The callback resolves at most the matching account for that exact selector set; an existing User is bound and locked with `FOR UPDATE`, while a new User ID is generated server-side and bound before insertion. The School lifecycle row and exact invited Subject are locked through enrollment and GoogleIdentity persistence, and the approved StudentDirectory row is locked before account creation. External Google Chat/Drive synchronization and session issuance remain after commit.

This is not an ordinary authenticated-user context and does not grant school listing or arbitrary cross-tenant reads. The separate student-number GUC plus exact User ID capability must be included in future table-by-table RLS policies. No real database policy or grant is changed by this source helper.


## Automated PostgreSQL migration validation — passed 2026-12-28

The existing Live Quiz PostgreSQL integration workflow now runs the account-session migration rehearsal when the session migration, schema, route/auth source or the two session-revocation test files change. Exact-head workflow run 52268245911 passed:
- Prisma schema validation;
- the account session migration rehearsal on a disposable PostgreSQL 16 service (exact migration applied in an isolated temporary schema and rollback-only transaction);
- legacy and new user defaults at session generation zero;
- persisted generation increment behavior;
- tenant composite foreign-key PostgreSQL checks;
- transaction-local tenant context and synthetic RLS checks;
- the existing Live Quiz contract, migration and persistence tests.

The separate comprehensive \`account-session-auth-validation.yml\` workflow remains manual-only and was not dispatched. This automatic migration test does not claim a full historical migration-chain replay or verify Production data.

