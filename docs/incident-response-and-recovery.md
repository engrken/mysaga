# SAGA incident response and recovery runbook

**Version:** 2026-12-26  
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
2. For an affected SAGA account, block/deactivate the account through the authorized school/platform workflow. Once PR #365 is reviewed, merged and deployed, use the password-confirmed account-wide session revocation action and verify that the persisted session generation rejects existing tokens. Before that release is available, do not assume all-device revocation is active.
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

## 7. Recovery limitations currently known

- SAGA's R2 Vercel environment inventory did not include `R2_BUCKET_NAME`; storage operations must not proceed until the owner confirms the exact value.
- Cloudflare bucket limits, lifecycle policy, public access, versioning/retention and scoped-key permissions were not accessible through the connected tools.
- PR #356/#357/#365 and PR #360 remain separate source proposals until reviewed and released. Do not use their proposed controls as Production capabilities before their deployment is verified.
- No Production database restore, Cloudflare object operation, credential rotation, deployment rollback or incident simulation was performed while preparing this runbook.
