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
- The operation does not revoke Google OAuth grants or Drive/Chat provider permissions. Those are separate account-level authorizations with separate ownership and revocation procedures.
- Requests already authorized and in flight when the counter is incremented are not forcibly aborted; later session reloads are rejected.
- The migration is additive and defaults existing users to generation zero. No existing password hashes, user rows, provider grants, or school data are rewritten.

## Validation

Run `npm run test:identity`, `npm run type-check`, and the production build on the exact PR head. PostgreSQL migration validation must use the existing disposable GitHub Actions database only. Do not use a SAGA Neon branch or Production database for rehearsal.

## Automated validation

The stacked implementation is validated by `.github/workflows/account-session-auth-validation.yml` on pull requests that touch the authentication/session surface. The workflow uses a disposable GitHub Actions PostgreSQL 16 service, applies the full migration history to that ephemeral database, runs identity/invitation/demo/Google sign-in tests and the synthetic tenant-context/RLS integration, then runs TypeScript and the repository's declared lint targets. It has only `contents: read` permissions and does not access Neon or any Production credentials.
