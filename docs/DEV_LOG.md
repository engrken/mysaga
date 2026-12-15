## 2026-12-15 — Cycle 1 operational gate: Drive audit and restricted-access pilot runbook

**Branch:** `security/private-google-drive-acl-20261215`  
**PR:** [#278](https://github.com/engrken/mysaga/pull/278) — draft, unmerged.  
**Commit before documentation update:** `150fa98e886f712ecb422d7279015d5a8fef05eb`.

Added [Google Drive Access Audit and Restricted-Access Pilot Runbook](google-drive-access-rollout-runbook.md). It documents the Windows PowerShell execution path for the FCU-only read-only audit, private report handling, a sanitized summary command, audit acceptance/stop conditions, the restricted-access pilot cases, and the separate approval boundary for any legacy permission migration.

The CLI was checked before writing the instructions: it requires `--school-id`, defaults to a 100-file cap (the procedure explicitly uses 100), starts its database inventory in a read-only transaction, uses Drive GET requests only, refreshes access tokens in memory, and emits its JSON report to stdout. Required production runtime environment variables are read locally; no secret values are copied to GitHub or chat.

**Current gate remains unchanged:** the production audit has not been executed; the six file IDs and two unresolved legacy URLs from the earlier FCU preflight are database reference counts, not Drive ACL findings. The production permission ledger remains absent because the migration is unapplied. Do not start the restricted-access pilot or revoke any permission until the read-only audit has been run and reviewed, PR #278 and migration have separately passed approval, and a production release has been explicitly authorized.

No Neon migration/query, Vercel preview/production deployment, Drive permission mutation/revocation, or merge was performed for this documentation update.

---

## 2026-12-15 — Cycle 1 next gate: Google-first class invitation onboarding (POST-WORK)

**Implementation commit:** `49522dd0d31d4a0c43249ca2a737eef963820415`.  
**Dependency:** PR #278's stable `GoogleIdentity` and private Drive permission foundation.  
**Status:** Implemented and CI-validated on the implementation commit; PR #278 remains draft and unmerged.

### Delivered behavior

- Added a dedicated Google-first class-invitation OAuth initiation route. It accepts the invitation code and Student ID in a same-origin POST body (not a query string), validates school/class status and blocks active student-removal records.
- Requires explicit Privacy Notice and Terms acknowledgement before the OAuth redirect.
- Binds the hashed invitation code, school ID, normalized Student ID, current Terms version and both explicit consent acknowledgements to the existing signed 10-minute PKCE/nonce state. No raw invitation code, email, password, access token or StudentDirectory profile is put in state.
- Callback verifies Google signature, issuer, audience, nonce and verified-email claim before branching to the invitation path. It revalidates the invitation, tenant and roster conditions.
- New accounts require an approved StudentDirectory record and exact verified Google email match. Existing accounts must match school, Student ID, email and active student role. Disabled accounts, active removals, mismatches, duplicate records and conflicting Google identities are rejected.
- Extracted transaction-safe enrollment so new account creation, Google identity linking and class enrollment commit together.
- Google-created accounts get a cryptographically random undisclosed initial password hash; a SAGA password can be established through the existing password-reset flow. The existing email OTP/password registration fallback remains available, and now carries the Student ID forward.
- Google login requests only `openid email profile`. Chat synchronization and Drive reconciliation remain optional post-enrollment work.

### Files changed

- `src/lib/class-enrollment.ts`
- `src/lib/google-auth.ts`
- `src/app/api/auth/google/class-invitation/route.ts` (new)
- `src/app/api/auth/google/callback/route.ts`
- `src/app/api/auth/class-invitation/join/route.ts`
- `src/app/login/page.tsx`
- `tests/student-class-invite-login.test.cjs`
- `tests/google-sign-in.test.mjs`
- `docs/DEV_LOG.md`

### Database and deployment

- No Prisma schema changes or migrations were added.
- No Neon query, branch, migration, seed or connection was run.
- No Vercel preview or production deployment was created.
- No merge, production permission mutation or permission revocation occurred.
- Package/footer version remains `0.51.0-beta.1`; this is pre-production feature work.

### Validation evidence

**All five GitHub Actions workflows passed on implementation commit `49522dd0d31d4a0c43249ca2a737eef963820415`:**

- [Learning workspace regression](https://github.com/engrken/mysaga/actions/runs/49422930230) — Prisma validation, LMS/student-workspace regressions, release manifest tests, TypeScript, lint and Next.js production compilation.
- [Google Chat integration validation](https://github.com/engrken/mysaga/actions/runs/49422930219) — Prisma validation, Google Chat/Drive contract tests, TypeScript and full `npm run build` (including `test:invites` and `test:google-signin`).
- [SAGA class messenger validation](https://github.com/engrken/mysaga/actions/runs/49422930222) — schema, messenger/demo/Chat regressions, TypeScript and lint.
- [Dependency security](https://github.com/engrken/mysaga/actions/runs/49422930229) — passed.
- [Secret scan](https://github.com/engrken/mysaga/actions/runs/49422930408) — passed.

All builds and database validation ran in isolated GitHub Actions environments with temporary PostgreSQL; **no Neon database was queried or migrated**. Local commands were not run in this environment, so no local execution is claimed.

### Next Cycle 1 work

Permission lifecycle/reconciliation for withdrawal, transfer and Google-account changes, followed by the read-only legacy Drive permissions audit. Do not revoke existing public or inherited permissions during onboarding work.

---

## 2026-12-15 — Cycle 1 next gate: Google-first class invitation onboarding (PRE-WORK PLAN)

**Status:** Planned; no onboarding code changes have been made at the time of this entry.  
**Branch:** `security/private-google-drive-acl-20261215`  
**Base:** PR #278 head `433d7eade888ee2c9ed6cc9697840e01b92495c2`  
**Scope:** Extend the already-existing class invitation flow with an invitation-bound, Google-first student path. Keep the email OTP/password registration path as the compatibility fallback. This is not a general Google registration endpoint.

### Existing safeguards to preserve

- Class invitation must be a live, unexpired, draft class invitation in the correct school.
- Student ID and the selected invitation's school must be bound together; no free-form school choice may override the invitation.
- A new student account requires an approved `StudentDirectory` row and exact equality between the Google ID token's verified email and the directory email.
- Active `StudentSchoolRemoval` records must block onboarding.
- Existing accounts must match the same school, student role, Student ID and email; disabled users and conflicting accounts must be rejected.
- Google stable `sub` linking must be conflict-checked. Never overwrite an existing link to another Google account or link one Google identity to a different SAGA account in the same school.
- Revalidate invitation validity, directory row, account collisions and removal status after returning from Google; client-side preview is not authorization.
- Keep Google login scopes at `openid email profile`. Do not request Drive or Chat scopes. Google Chat remains optional; Drive file access must continue using the teacher's existing Drive connection.
- Require explicit Privacy Notice and Terms acknowledgement before the new-student Google redirect. Preserve the email OTP/password fallback and existing recovery paths.

### Planned implementation

1. Add a dedicated `/api/auth/google/class-invitation` initiation endpoint that validates the invitation, school, Student ID format, active-removal state and either an approved directory record or an existing same-school student account. If the student is not yet in the approved directory and has no account, direct them to the existing registration/directory-request fallback instead of creating an account.
2. Extend the current PKCE/nonce OAuth state with a signed, short-lived class-invitation context: school ID, hashed invite code, normalized Student ID, accepted terms version and explicit Privacy/Terms acknowledgement. Never put a raw password, access token or directory profile into OAuth state.
3. In the callback, verify Google issuer/audience/nonce/email_verified exactly as the ordinary sign-in path does, then revalidate the invite and directory/account facts in the database. Create a new student only from an approved directory row and only when Google email matches it exactly. Existing-account linking must be conflict-checked.
4. Keep user creation, GoogleIdentity linking and class enrollment atomic where feasible by extracting a transaction-safe enrollment helper from `src/lib/class-enrollment.ts`. Generate a cryptographically random inaccessible initial password hash for Google-created accounts; users can establish a SAGA password using the existing password-reset flow. Do not store or expose the generated secret.
5. Add a primary Continue with Google action to the class invitation panel, requiring Student ID and Privacy/Terms acknowledgement. Keep the existing email OTP and password registration fallback intact.
6. Add regression coverage for valid invitation, expired/revoked invite, cross-school Student ID, directory email mismatch, missing directory, active student removal, disabled account, existing identity conflict, duplicate account, no extra OAuth scopes, state replay/nonce protection and fallback availability.
7. Update the development log and the roadmap's progress note only after implementation and CI evidence are available.

### Target files

- `src/lib/google-auth.ts`
- `src/lib/class-enrollment.ts`
- `src/app/api/auth/google/class-invitation/route.ts` (new)
- `src/app/api/auth/google/callback/route.ts`
- `src/app/login/page.tsx`
- `tests/student-class-invite-login.test.cjs`
- `tests/google-sign-in.test.mjs`
- `docs/DEV_LOG.md`

Avoid schema changes unless the implementation proves they are essential. Do not apply the existing Google Drive migration or run any Neon query/branch/migration. Do not deploy or merge.

### Completion checklist

- [ ] Invitation context is validated before OAuth and signed into state.
- [ ] Callback revalidates invite, school, directory/account, and removal status.
- [ ] New students can be created only from approved directory records with exact verified Google email match.
- [ ] Existing accounts cannot be duplicated, cross-linked, disabled-account bypassed or silently relinked.
- [ ] Class enrollment and Google identity linkage are atomic with the new account where feasible.
- [ ] Terms/Privacy acknowledgement is recorded for new accounts.
- [ ] OAuth remains identity-only; no Drive or Chat scope creep.
- [ ] Existing password/OTP fallback remains available.
- [ ] Focused tests, Prisma validation, TypeScript, lint and full build pass on the final PR head.
- [ ] No Neon operations, preview deployments, production merges or production deployments occur.

### Handoff boundaries

The next remaining Cycle 1 tasks after this gate are permission lifecycle/reconciliation and the read-only legacy Drive permission audit. Existing public Drive permissions must not be revoked as part of onboarding work.

---

## 2026-12-15 — PR #278 Phase 1 validation/security review (PRE-WORK PLAN)

**Status:** Planned; no code changes for this review have been made at the time of this entry.  
**Branch:** `security/private-google-drive-acl-20261215`  
**Base:** `main` at `9d416dc390f20fc00dca90eb255dd16b95e93cce`  
**Milestone:** Complete and validate Cycle 1 Phase 1 restricted Google Drive access foundation. This is not the invitation-onboarding, lifecycle-revocation or legacy-migration milestone.

### Audit findings that define this focused correction

- The current permission uniqueness key (`schoolId + fileId + googleSubject`) allows a later class/activity/submission entitlement to overwrite the metadata for an earlier entitlement to the same file and Google account.
- The existing permission-provenance carry-forward checks only `managedBySaga`; it must also match the persisted Google Drive `permissionId` so a manually recreated external grant is not incorrectly classified as SAGA-managed.
- The class-material grant query must explicitly constrain the enrolled student to the same school as the class. The teacher must also be an active teacher in that school.
- Current GitHub Actions runs for the PR head stopped with `action_required` and have no jobs, so they are not validation passes. Investigate this CI gate; do not claim checks passed until jobs actually execute.

### Planned scope

1. Give every grant record a deterministic entitlement key representing its class activity, LMS activity, or student submission; use it in the database unique key and all upserts.
2. Preserve SAGA-managed provenance only when the current Drive permission ID matches a previously SAGA-managed record for the same file and Google subject. Reuse the provenance across multiple entitlement records only for that same provider permission ID.
3. Add explicit same-school and active-role predicates to the class-material grant query; correct pending-recipient accounting for duplicate enrollment rows.
4. Add focused regression assertions for entitlement isolation, permission-ID provenance, same-school filtering, and the existing no-public-sharing/publication-gating guarantees.
5. Review the migration and Prisma schema as a pair; no migration may be applied to Neon during this milestone.
6. Resolve the GitHub Actions `action_required` blocker where possible without creating deployment churn; report any required repository-owner action precisely.

### Target files

- `prisma/schema.prisma`
- `prisma/migrations/20261215000000_private_google_drive_access/migration.sql`
- `src/lib/google-drive-permissions.ts`
- `tests/google-drive-review.test.cjs`
- `docs/DEV_LOG.md` (this pre-work entry followed by exact post-work results)

No footer/version, environment-variable, Vercel configuration, or production data changes are planned. Do not edit the production footer version for a non-production PR.

### Additional quota review finding (added before this focused code correction)

The student Google Sign-In reconciliation path performed one enrollment lookup followed by a subject query per enrolled class. This creates avoidable N+1 database round trips during sign-in, so this same milestone will consolidate class discovery and published-material selection into one school-scoped relational query.

**Additional target:** `src/lib/google-drive-permissions.ts`  
**Additional regression:** assert the sync path uses one `subject.findMany` and no per-class `enrollment.findMany` / `subject.findFirst` lookup.  
**Guardrail:** use only the existing isolated GitHub Actions PostgreSQL service for validation; do not touch Neon.

### Completion checklist

- [ ] Permission records are unique per file + Google subject + entitlement.
- [ ] Repeated grants preserve management provenance only when the Drive permission ID is unchanged.
- [ ] Cross-school and inactive users cannot receive class-material grants.
- [ ] Student sign-in reconciliation selects enrolled classes and published Drive attachments with one school-scoped subject query, without per-class Prisma round trips.
- [ ] Static/targeted regression tests cover the corrected security boundaries.
- [ ] Prisma schema and SQL migration match exactly.
- [ ] `npm ci`, `npx prisma validate`, `npm run type-check`, lint, focused tests, and `npm run build` pass in an isolated local/CI environment.
- [ ] CI gate is green; unresolved workflow approval/permission issues are explicitly called out.
- [ ] No Neon operations, Vercel preview deployments, production merges, or production deployments occur.

### Handoff constraints

This phase may close only after validation evidence is recorded. The following remain separate follow-up gates: invitation-code-first Google registration with Student ID/StudentDirectory checks; retry/reconciliation and safe revocation for withdrawal/transfer/account changes; read-only legacy Drive inventory; and the restricted-access pilot. Never revoke existing public permissions as part of this correction.

---

# SAGA Portal Development Log

## 2026-12-15 — PR #278 Phase 1 validation/security review (POST-WORK)

**Implementation commit:** created atomically with this handoff update.  
**Base branch:** `main` remains at `9d416dc390f20fc00dca90eb255dd16b95e93cce`.  
**Milestone status:** Code-level correction implemented; validation gate remains open.

### Exact changes made

- Added a required deterministic `entitlementKey` to `GoogleDriveFilePermission` and changed uniqueness to school + file + Google subject + entitlement. Separate classes, class activities, LMS activities and submissions can now retain independent access records for the same provider file/account pair.
- Changed permission provenance to carry `managedBySaga` forward only when the current Google Drive permission ID exactly matches a previously SAGA-managed permission for the same school, file and Google subject. A manually recreated permission with a different ID is not treated as SAGA-managed.
- Added explicit same-school and active-role predicates for both the enrolled student and class teacher during class-material grant selection.
- Corrected pending student counts so duplicate enrollment rows do not inflate the count.
- Consolidated student sign-in reconciliation into one school-scoped `subject.findMany` with nested enrollment, teacher and published-material filters, removing the preceding enrollment lookup + per-class subject `findFirst` query pattern.
- Added focused static regression assertions for the compound key, deterministic entitlement types, provider-ID provenance, same-school checks, pending count and one-query sign-in reconciliation.
- Updated the initial, unapplied migration to match the Prisma schema. It remains unapplied.

### Files modified in this milestone

- `prisma/schema.prisma`
- `prisma/migrations/20261215000000_private_google_drive_access/migration.sql`
- `src/lib/google-drive-permissions.ts`
- `tests/google-drive-review.test.cjs`
- `docs/DEV_LOG.md`

### Database and environment

- Prisma schema and an existing, not-yet-applied migration file changed; **no database operation was performed**.
- No Neon branch, migration, query, or seed was run.
- No environment variables or Vercel project settings changed.
- No footer version/build change: this is a non-production feature-branch review; package version remains `0.51.0-beta.1`.
- No production merge/deployment or Drive permission modification/revocation occurred.

### Validation evidence and limitations

- Source-level transformation guards passed while constructing this update (all targeted code replacement anchors were found exactly once).
- Local `npm ci`, `npx prisma validate`, `npm run type-check`, lint, focused tests and `npm run build` have **not** been run in this environment. The repository cannot be cloned into the available local runtime because GitHub host DNS is unavailable.
- The prior `action_required`/zero-job attempts were superseded by five executable GitHub Actions workflows on commit `47f28fc5dad8ce1759db7f6cf6c536ccb4daf3e6`. All five completed successfully: [Learning workspace regression](https://github.com/engrken/mysaga/actions/runs/49352002892), [Google Chat integration validation](https://github.com/engrken/mysaga/actions/runs/49352002927), [SAGA class messenger validation](https://github.com/engrken/mysaga/actions/runs/49352002901), [Secret scan](https://github.com/engrken/mysaga/actions/runs/49352002864), and [Dependency security](https://github.com/engrken/mysaga/actions/runs/49352002935). The Google integration workflow ran Prisma validation, Google Chat and Drive regressions, TypeScript, and the full `npm run build`; the learning workspace workflow ran its regressions, TypeScript, lint and Next.js build.
- Do not mark this milestone complete or approve production rollout until schema validation, focused tests, type-check, lint and production build have actual successful results.
- Follow-up corrections after `47f28fc`: `managedBySaga` is derived once from the current provider permission ID and applied to both new and updated entitlement rows; the regression test covers both branches. The Drive test assertions were then corrected for JavaScript regex escaping. The sign-in query-budget audit is the next change in this milestone. The five successful workflow runs above validate only commit `47f28fc`; later heads require their own fresh CI results.

### Exact next steps for the next agent

1. Confirm this commit is the latest PR #278 head and inspect the full diff.
2. The earlier `action_required`/zero-job state no longer reproduces; the PR workflows execute normally. Confirm that all five workflows pass on the final PR head and record their exact SHA/run links.
3. Run `npm ci`, `npx prisma validate`, `npm run test:google-drive`, `npm run test:google-signin`, `npm run test:activity-attachments`, `npm run type-check`, `npm run lint` and `npm run build` in an isolated local/CI environment where possible. The available local runtime cannot resolve GitHub, so do not claim local commands were executed; use the isolated GitHub Actions runners for repository validation. Correct every real failure and record exact run links/commit SHA.
4. Review API permission-list semantics and run negative tests for cross-school, unenrolled, disabled and unrelated Google identities before any pilot.
5. Keep invitation-code-first onboarding, permission revocation/reconciliation, read-only legacy inventory and restricted-access pilot as separate later Cycle 1 gates.
6. Present the release review and stop for explicit owner approval. Do not merge, deploy, apply the Neon migration or revoke existing Drive permissions.

---

## 2026-12-15 — Cycle 1 Phase 1: Restricted Google Drive access foundation

**Branch:** `security/private-google-drive-acl-20261215`  
**Base:** `main` at `9d416dc390f20fc00dca90eb255dd16b95e93cce`  
**Roadmap:** `ROADMAP.md`, Cycle 1 — Google Drive security

### Scope implemented in this phase

- Added a tenant-scoped `GoogleIdentity` mapping keyed by Google's stable `sub`, with a one-to-one SAGA user link and tenant-scoped unique subject constraint.
- Extended Google Sign-In to bind an existing verified SAGA account to the verified Google subject, prefer an existing subject link if the Google email later changes, and reject cross-account identity conflicts.
- Added `GoogleDriveFilePermission` audit/lifecycle records for recipient, owner, school, class, activity, LMS activity, submission, provider permission ID, status and SAGA ownership.
- Replaced SAGA's public `Anyone with the link · Viewer` permission helper with exact Google Drive `user` / `reader` grants.
- Deferred teacher class-material permissions until the learning item is published; draft upload and draft save do not grant student access.
- Added publication-time grant paths for Class Activities and LMS lessons, plus student sign-in reconciliation for already-published class materials.
- Changed student-owned large submission uploads to grant access only to the verified class teacher Google identity (and the teacher's separate Drive identity where it differs). The submission remains saved with an explicit pending-access response if the Drive grant cannot be confirmed.
- Updated student uploader messaging, Privacy Notice, Terms, R2 setup guide and Google integration reviewer guide to describe the restricted model and distinguish legacy public links from new private grants.
- Replaced regression assertions that expected public sharing with assertions for direct recipient permissions and publication gating.

### Security boundaries

- Google Sign-In continues to request identity scopes only. Drive and Chat grants remain separate.
- A student does not need a personal Drive grant to view teacher materials; the teacher/file-owner's Drive connection grants access to the student's verified Google identity.
- SAGA does not create new public `anyone` permissions.
- Existing Drive files and permissions have not been enumerated, changed or revoked.
- Permission provisioning is idempotent at the file/Google-subject record key. Existing Google permissions are not downgraded or rewritten.
- Google permission lifecycle records are written to the feature branch only; no database migration has been applied to Neon.

### Validation and deployment

- GitHub Actions: the lifecycle implementation passed all five workflows on `ab935b674bfe9ce44a39e1d37e747fda4e3db54d`; the separate read-only audit-tool additions are awaiting CI on the current PR head.
- Prisma schema and migration validation passed in isolated CI; the feature migration remains unapplied to Neon.
- Neon database: untouched; migration not applied.
- Vercel: no preview or production deployment created.
- Production: unchanged at release commit `9d416dc390f20fc00dca90eb255dd16b95e93cce`.

### Remaining Cycle 1 gates (current status)

1. Google-first invitation onboarding: implemented and CI-validated on its application-code commit; remains part of draft PR #278.
2. Permission lifecycle/reconciliation: implemented and passed all five workflows on commit `ab935b674bfe9ce44a39e1d37e747fda4e3db54d`; identity recovery, concurrency stress testing and a bounded retry/status surface remain follow-ups.
3. Read-only legacy audit: CLI implementation is being added to PR #278. The CLI must pass CI before any owner-approved audit run. It is not yet executed against production.
4. Pilot restricted access with one teacher, one class, two linked students and an unrelated Google account. Verify enrolled recipients can open files and unrelated/cross-tenant/non-enrolled accounts cannot.
5. Only after a successful pilot, plan a reversible per-file legacy migration. Do not bulk revoke public links before replacement access has been tested for every intended recipient.

### Operational note

This phase intentionally does not promise that all existing Drive files are private. It changes the code path for new SAGA-managed uploads and documents the outstanding legacy exposure and migration gates.


---

## 2026-12-15 — Cycle 1 Phase 2: Google Drive permission lifecycle and reconciliation

**Branch:** `security/private-google-drive-acl-20261215`  
**PR:** [#278](https://github.com/engrken/mysaga/pull/278) — draft, unmerged  
**Base:** `main` at `9d416dc390f20fc00dca90eb255dd16b95e93cce`

### Scope added to the feature branch

- Added `ownerGoogleSubject` to the new Google Drive permission record and its not-yet-applied feature migration. Revocation must use the original owner’s Drive connection and verify the same stable Google subject.
- Added a tenant-scoped, exact-entitlement reconciler. It checks for other active/failed entitlements to the same file and recipient before removing a provider permission.
- For the last entitlement, it fetches the exact provider permission ID and deletes it only when the current provider object is still a direct `user` / `reader` grant for the recorded recipient email.
- Does not modify unmanaged permissions, role-changed permissions, inherited/shared-drive permissions or unknown provider grants. A permission row can be marked `REVOKED` as an entitlement even when an externally created provider permission is intentionally left unchanged.
- Wires reconciliation to student withdrawal/transfer and school-roster deactivation; class and LMS draft/delete lifecycle changes; and replacement of student-owned Drive submission files.
- Adds best-effort retry of failed SAGA-managed revocations after the original teacher/student Drive owner reconnects. A new owner Google account does not receive authority to revoke permissions created through a different owner subject.
- Returns/records pending cleanup states for student removal and roster changes. Draft/class/LMS cleanup failures remain in the permission ledger for retry. Class deletion is blocked when tracked Drive permissions cannot be safely reconciled.

### Boundaries and open review items

- Recipient Google identity changes are still fail-closed: SAGA does not silently replace a linked stable `sub`. A controlled support/recovery flow must grant and verify the new identity before old-recipient access is retired.
- This first reconciler is idempotent and retryable, but simultaneous grant/revoke races still need a dedicated concurrency stress test and, if warranted, a database lease/lock before broad production rollout.
- Retry occurs on the original owner reconnect; a bounded operator-facing retry/status surface remains a pilot follow-up.
- This code targets new SAGA-tracked permission records. It is not the read-only inventory of legacy public, inherited, shared-drive or externally-created grants.

### Operational status

- CI for the lifecycle implementation: all five GitHub Actions workflows passed on commit `ab935b674bfe9ce44a39e1d37e747fda4e3db54d`. The read-only audit CLI additions are tracked separately and await CI on the current PR head.
- Neon: untouched; the feature migration (including `ownerGoogleSubject`) has not been applied.
- Google Drive: no production permission has been enumerated, changed or revoked.
- Vercel: no preview or production deployment.
- PR #278 remains draft/unmerged; no production release authorized.


---

## 2026-12-15 — Cycle 1 Phase 3: Read-only legacy Google Drive audit tooling

**Branch:** `security/private-google-drive-acl-20261215`  
**PR:** [#278](https://github.com/engrken/mysaga/pull/278) — draft, unmerged  
**Audit CLI:** `scripts/audit-google-drive-permissions.mjs`  
**Validation status:** all five GitHub Actions workflows passed on code commit `a13e371ce278581c5e105e4342255d363d199d74`

### Audit design

- Added an explicit school-scoped CLI entry point: `npm run audit:google-drive:readonly -- --school-id <school-id> --max-files 100`. It emits a JSON report to stdout and does not run as part of application startup or a deployment.
- Inventory runs inside a PostgreSQL interactive transaction with `SET TRANSACTION READ ONLY` as its first statement. Queries are tenant-scoped and bounded. The script detects whether the feature permission-ledger table and its `ownerGoogleSubject` column exist so it can report on an old schema without requiring the unapplied migration.
- Inventory sources include class-activity attachments, LMS lesson attachments, submission attachments, legacy class material URLs, legacy submission Drive URLs, and the SAGA permission ledger when available. Missing or conflicting Drive IDs are reported, including legacy URLs whose format does not expose a file ID; these are returned as unresolved references instead of being silently skipped.
- For accessible files, the script reads Drive metadata and the permissions list, including direct `anyone`, domain, user, inherited and shared-drive permission details. It checks owner connection/metadata, ledger records, relationship mismatches, unknown direct user grants, and stale ledger revocation records.
- Uses the existing encrypted Drive connection and AES-256-GCM token format. If an access token must be refreshed, the token endpoint response is kept in memory; the script does not persist the refreshed token or change the database.
- Drive API requests use GET only. No permission create/update/delete route exists in the audit script. File count, page count and parallel requests are capped. Opaque Google subject identifiers are used internally for owner checks but removed from the report.
- The report explicitly documents coverage gaps: it does not crawl Drive URLs embedded in `ActivitySubmission.files` JSON or lesson HTML/body content, unrelated files not referenced in SAGA records, or all folder/shared-drive membership. It also does not request a broader OAuth scope.

### OAuth scope limitation

Existing SAGA Drive connections use `drive.file`. Google may refuse metadata or permission reads for older files that were not created or opened through the SAGA Drive integration. Those files must be marked inaccessible/manual-review; the audit must not interpret a 403/404 as proof that no public permission exists. A broader read-only consent design, if needed, must be reviewed and separately approved before requesting additional scope.

### Operational status

- The audit has **not** been executed against production or Neon. No live Drive permission data has been retrieved.
- The audit has **not** been executed against production or Neon. No live Drive permission data has been retrieved.
- No permission has been created, updated or deleted; OAuth token refreshes are not persisted.
- Neon: untouched; the feature migration is unapplied.
- Vercel: no preview or production deployment.
- PR #278 remains draft/unmerged. No merge, migration, rollout or legacy revocation is authorized by this code-only phase.
