# SAGA incident response and recovery runbook

**Version:** 2026-12-29  
**Scope:** SAGA Portal source, Vercel Production, Neon PostgreSQL, Cloudflare R2, Google OAuth/Drive/Chat and GitHub Actions. This is a response procedure, not evidence of a successful restore rehearsal.

## 1. Trigger and classify

Treat any suspected cross-school read/write, unauthorized role elevation, credential exposure, account takeover, unexpected database mutation, public/private R2 exposure, or loss of academic/student data as a security incident. Record the discovery time (Asia/Manila), affected deployment SHA, route/feature, school identifiers in the private incident ticket, observed requests, and evidence source. Do not put passwords, OTPs, tokens, signed URLs, student records or raw request bodies into GitHub issues or chat.

Classify as:
- **Critical:** confirmed cross-school access, privileged account takeover, exposed credentials, destructive database/storage mutation, or broad file exposure.
- **High:** likely unauthorized access or integrity issue with scope not yet confirmed.
- **Moderate:** contained single-account incident or non-sensitive service availability event.

Escalate Critical/High incidents immediately to the platform owner and the institution's authorized data/privacy contact. Preserve relevant logs before rotation or rollback where safe.

## 2. Immediate containment

1. Stop further risky mutations. Use the narrowest affected feature gate/route capability in a controlled Production configuration change; do not disable unrelated academic workflows.
2. For an affected SAGA account, block/deactivate the account through the authorized school/platform workflow. Account-wide session revocation is implemented in source in Draft PR #416 but is not available in Production. Do not assume all-device revocation is active until its additive migration and reviewed application release are deployed and verified.
3. For an exposed Google OAuth credential/grant, separately revoke the provider grant in Google Workspace/Google Account administration and rotate only the affected SAGA server credential. SAGA session revocation does not revoke a Google-issued grant.
4. If R2 exposure is suspected, disable the affected upload/download path or restrict bucket public access only after verifying the authenticated replacement download path. Do not guess bucket names, remove owner-managed permissions, or bulk-delete objects.
5. Preserve the active Production deployment identity and affected request/error logs. Roll back only after identifying a known-good READY deployment and assessing whether a schema change would make the rollback incompatible.

## 3. Credential and session containment

- Rotate the affected Vercel secret at the provider and update only the Production variable that consumes it. Never paste the old/new value into GitHub, CI logs, tickets or source.
- Review GitHub Actions permissions and job logs; revoke/rotate a leaked GitHub token at GitHub. Keep CI jobs on least-privilege permissions and do not enable Neon preview-branch automation.
- For Google, rotate OAuth client secrets if exposed and separately review Drive/Chat grants.
- For R2, replace the scoped bucket access key only after confirming the exact Cloudflare account, bucket, permissions and which Vercel environments use it.
- Revoke the smallest affected account/session set first. Avoid broad session revocation unless the incident scope requires it.

## 4. Data and storage preservation

- **Neon:** identify the correct Production project/branch, record the current deployment SHA and migration ledger, and verify the last known good snapshot/backup before any restore. Do not create/delete branches or run migrations during containment. Use a disposable database for rehearsal; use a Production restore only with a reviewed recovery point and an explicit change window.
- **R2:** record the bucket, affected prefixes, approximate object timestamps and relevant request IDs. Confirm Cloudflare-side lifecycle/versioning/retention settings before attempting recovery. The SAGA orphan cleanup script is dry-run-first and is not an incident-response deletion tool; do not invoke `--apply` during an active incident.
- **Google Drive:** preserve owner-managed permissions. Do not automatically revoke an owner's grants as part of routine class deletion or cleanup.
- **Application data:** do not seed, reset, bulk-update or rewrite student, grade, attendance, submission or financial records while investigating.

## 5. Recovery and validation

1. Establish a clean credential set and a known-good code revision.
2. Rehearse required schema migrations against disposable PostgreSQL; confirm Production's migration ledger before any deployment. Never rewrite a migration already applied in Production to repair a failed empty-database rehearsal.
3. Restore only the affected data scope from a verified recovery point and preserve an immutable copy of pre-restore evidence. Record row/object counts and checksums where appropriate; use synthetic fixtures for authorization validation.
4. Verify two-school positive/negative access, login/OTP, role changes, account revocation, upload-size and object-owner checks, download authorization, cron authentication, and financial/academic invariants.
5. Re-enable only the features that were disabled, one at a time, after the responsible owner accepts the test evidence.

## 6. Communications and closeout

Maintain a private incident timeline with decision owner, UTC/PHT timestamps, exact deployment/database recovery point, changes made, and validation results. Notify affected institutions/users through approved channels after scope and legal/privacy obligations are assessed. Close only after the root cause, affected data scope, containment, recovery test evidence, credential rotation and follow-up controls are recorded.

## 7. Current implementation and operational limits (reviewed 2026-12-27)

### Source changes merged to `main`

- **PR #356 — read-only database posture audit:** merged. It adds a guarded catalog audit and static schema ownership inventory. The audit has not been run against SAGA Neon or Production; its presence is not evidence of the live role/grant/RLS posture.
- **PR #357 — transaction-scoped school context foundation:** merged. It supplies transaction-local context, principal revalidation helpers and selected source/CI coverage. A transaction-local GUC is not an isolation boundary by itself. No Production RLS policy, FORCE RLS, runtime grant reduction or Production migration was performed as part of this foundation.
- **PR #360 — guarded manual R2 orphan cleanup:** merged. The script is available on `main`, but it has not been executed. It requires an explicitly configured, verified restricted read-only PostgreSQL maintenance role, the exact owner-confirmed bucket name, an reviewed candidate report and a maintenance window with relevant upload/finalization writes paused. It must not be treated as an automated cleanup job.
- The current SAGA repository config disables Git-triggered Vercel deployments. A merge to `main` is not proof of a Production release; any controlled release must use the separately reviewed release process.

### Controls still awaiting release or provider verification

- **PR #416 — account-wide session revocation:** the additive `User.sessionVersion` and password-confirmed self-service revocation source remains Draft, untested and undeployed. Its migration is not applied to Production. The branch also binds six private file/media retrieval paths to the same signed account generation using a query-only delegate projection and User/School `FOR SHARE` locks. Do not assume all-device revocation is available until the PR is reviewed, merged, migrated through an authorized release and verified. The branch-scoped manual-only validation workflow has not been dispatched.
- **Tenant isolation:** selected routes use the merged transaction-context foundation, but the complete API/Server Action/page-local action/raw SQL/nested-write/callback/worker inventory and restricted-role negative tests remain open. Production RLS and least-privilege grants have not been enabled.
- **R2 provider configuration:** application-side per-file caps are 3 MiB for ordinary attachments and 5 MiB for Content Canvas/Class Chat attachments. The six private presigned-PUT handlers bind the validated `Content-Length`; finalization performs provider object verification. These controls do not establish a cross-tenant monthly quota or finite bucket storage ceiling.
- The last documented environment inventory (2026-12-26) did not expose `R2_BUCKET_NAME`. Current connected Vercel access did not resolve the SAGA project, and Cloudflare bucket/token settings are not available through the connected GitHub/Vercel view. Therefore the exact bucket name, token bucket scope, object permissions, public-access state, lifecycle, retention and versioning remain provider-side verification tasks. Do not infer them from the presence of secret variables.
- Do not add expiry rules to active attachment prefixes: permanent and abandoned complete objects share those namespaces. Cloudflare's incomplete multipart cleanup must not be confused with an expiration policy for completed objects.
- GitHub Actions review (see `docs/github-actions-security-review-2026-12-26.md`) now records explicit read-only permissions across all nine workflows, immutable SHA-pinned actions, no workflow-referenced GitHub secrets, and a branch-scoped, manual, typed-confirmation validator with no repository write permission. No workflow was dispatched.

### Recovery evidence still required

- A successful restore rehearsal has not been recorded. Backup/snapshot existence alone is not proof that the data can be restored, decrypted and reconciled.
- No SAGA Production database restore, catalog audit, Cloudflare object operation, credential rotation, deployment rollback or incident simulation was performed while preparing this runbook.
- Routine development must not create or delete SAGA Neon resources, run a live catalog audit or query Production merely to complete this checklist. Any emergency Production recovery requires its own incident decision, verified recovery point, restricted access, maintenance window and evidence trail.


## 2026-12-29 — account revocation, protected media and CI status

- Draft PR #416 contains the account session-generation migration, issuance/revalidation changes and password-confirmed all-device revocation route. These changes are not on main or Production; no session was revoked and no migration was applied.
- Six protected GET paths now perform the database authorization lookup under the same session-generation-bound school transaction: submission file, LMS lesson attachment, LMS quiz response, activity material, Content Canvas image, and activity submission/Vercel Blob file. The callback type exposes query methods only for the required Prisma delegates. Provider object reads occur after the authorization transaction. Source-contract coverage was added but not run.
- Private R2 GET URLs remain short-lived (180 seconds). A URL issued before a later session revocation may remain usable until expiry; a provider operation or response already in progress may also complete. The generation-bound transaction serializes the database authorization read, but does not cancel downstream provider work or guarantee instantaneous revocation of an in-flight request.
- Full 129-route method-by-method authorization and inline Server Action/page-local mutation census remain incomplete. No named action modules were present in the branch tree, but that is not a full negative finding.
- All nine workflow files were reviewed. The validator is now manual, branch-scoped, typed-confirmation gated, read-only and non-mutating; previously floating Google Chat actions are pinned. No workflow was run.
- Cloudflare R2 provider settings, SAGA Neon operations, tests, lint, type-check, builds, secrets, deployment and restore rehearsal remain intentionally untouched.
