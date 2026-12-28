# SAGA account-wide session revocation

**Status:** Draft source implementation on `security/saga-account-session-revocation-20261228`. Not merged, not deployed, and the additive migration has not been applied to Production.

## Implemented core
- `User.sessionVersion` is additive and defaults to zero for existing and new accounts.
- Password, registration, demo, class-invitation and Google sign-in sessions carry the persisted generation in the signed SAGA cookie.
- Session reload compares the signed generation with the current User row. Legacy cookies without the claim map to generation zero; malformed or negative claims fail closed.
- The revocation endpoint requires the current password, same-origin mutation, a streamed 2 KiB JSON limit and per-account throttling.
- Password verification, generation compare-and-increment and the audit entry run in one row-locked school-principal transaction. The current browser cookie is cleared after commit.

## Remaining integrations
- Bind pending teacher/student Drive and Chat OAuth states and final credential writes to the initiating generation.
- Bind student Google identity-link callbacks to the initiating generation.
- Bind Engineering HQ delegated SAGA tokens and all bearer operations to the issuing generation.
- Review remaining session-aware API/Server Action transaction call sites.
- Add the complete OAuth and delegated-token coverage to the final consolidated regression suite.

## Release boundary
The migration is not applied to Production. Keep this feature unavailable there until reviewed and released. No test, build or workflow has been run; all testing is deferred until the development updates are complete. No SAGA Neon/Production database, secret, provider grant, R2 object/bucket, Vercel configuration, merge or deployment was changed.
