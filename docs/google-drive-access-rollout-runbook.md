# Google Drive Access Audit and Restricted-Access Pilot Runbook

**Applies to:** SAGA Portal PR #278, branch `security/private-google-drive-acl-20261215`  
**Tenant:** Filamer Christian University, Inc. (`school_fcu`)  
**State:** Pre-production. The feature branch is not merged, its Prisma migration is not applied, and the live audit has not been run.

## 1. Safety boundary

This procedure is an operator-run, bounded, read-only inventory. It is not a migration or permission cleanup procedure.

The audit tool is designed to:
- Start its database inventory in a PostgreSQL transaction marked `READ ONLY`.
- Use Google Drive API `GET` requests only; it does not create, update or delete Drive permissions.
- Refresh an expired Google access token in memory only. It does not persist a refreshed access token.
- Limit the scan to the explicitly selected school, at most 500 distinct Drive file IDs, two concurrent Drive API requests, and at most ten permission pages per file.
- Use the existing `drive.file` connection scope. It does not request broader Google OAuth scopes.

**Do not** put credentials, access tokens, raw audit output, Drive file IDs, student/teacher emails, or the full report in GitHub issues, pull-request comments, chat, or other public locations. Do not run the tool with a migration/owner database credential. Do not revoke or modify any permission based only on this report.

A 403/404, missing owner connection, or unreadable legacy file is an unresolved review item—not evidence that the file is private or safe.

## 2. Run the FCU read-only audit locally

Run this in a trusted Windows PowerShell session using the repository checkout and your existing private `.env.local`. The environment file must contain the production runtime `DATABASE_URL` (or `MAIN_POSTGRES_PRISMA_URL` fallback), `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, and `GOOGLE_TOKEN_ENCRYPTION_KEY`.

Never paste these values into chat or commit the environment file. Do not use `MIGRATION_DATABASE_URL` or a database-owner credential.

```powershell
git fetch origin
git switch security/private-google-drive-acl-20261215
git pull --ff-only origin security/private-google-drive-acl-20261215
npm ci

# dotenv/config will load this trusted local file.
$env:DOTENV_CONFIG_PATH = ".env.local"

npm run audit:google-drive:legacy-readonly -- --school-id school_fcu --max-files 100 > fcu-drive-audit.json
```

The run must complete with a JSON report. If it fails because a connection/token is unavailable, stop and retain the error locally for troubleshooting. Do not work around a 403/404 by broadening OAuth scopes or switching to a more privileged credential.

The output file `fcu-drive-audit.json` contains sensitive file-level metadata. Keep it local and private; do not upload or paste it.

## 3. Produce a safe summary for review

The following PowerShell-compatible Node command removes file IDs, owner/recipient email addresses, provider permission IDs, permission objects and other file-level metadata. It retains only the run guarantees, aggregate counts, issue codes, and unresolved-reference source/issue labels.

```powershell
node -e "const fs=require('node:fs'); const r=JSON.parse(fs.readFileSync('fcu-drive-audit.json','utf8')); const out={auditVersion:r.auditVersion,generatedAt:r.generatedAt,readOnly:r.readOnly,guarantees:r.guarantees,limits:r.limits,inventory:r.inventory,findings:r.findings,items:(r.items||[]).map(x=>({scanned:x.scanned,issues:x.issues})),unresolvedReferences:(r.unresolvedReferences||[]).map(({source,issue})=>({source,issue})),coverage:r.coverage}; console.log(JSON.stringify(out,null,2))" > fcu-drive-audit-summary.json
```

Review the generated summary locally first. Share only `fcu-drive-audit-summary.json` for engineering review after confirming it contains no identifiers or personal information. Keep the original JSON private.

## 4. Audit acceptance and stop conditions

The audit is complete only when all of the following are true:

- `readOnly` is `true`; the guarantees state database transaction `READ ONLY`, Drive requests `GET only`, in-memory-only OAuth refresh, and no permission create/update/delete.
- `inventory.truncated` is `false`.
- `inventory.attemptedDriveFileIds` equals `inventory.distinctDriveFileIds`.
- Every file is accounted for as scanned or explicitly failed; there are no silently omitted references.
- The permission-ledger state is understood. A missing table or incomplete schema is expected before the PR migration is applied, but must not be interpreted as an empty permission history.
- Every unresolved reference and every issue code has an owner/reviewer and a recorded disposition.

**Stop the migration/pilot decision** if any of these are present or unexplained:
- Direct or inherited public permissions.
- Domain-wide or inherited permissions.
- Untracked direct user grants.
- Shared-drive files or inherited folder access.
- Owner identity/context missing, ambiguous or mismatched.
- Owner token/connection unavailable, file metadata/permission-list read failures, or a truncated permission listing.
- Any legacy reference without a supported file ID.
- An inventory cap/truncation or a file that was not attempted.

Do not classify unreadable files or 403/404 responses as private. They require the original Drive owner to inspect the file in Google Drive or a separately approved access design. The existing `drive.file` scope may not expose older files that were not created or opened through the integration.

## 5. Restricted-access pilot (after separate rollout approval)

The pilot is a later production gate. It must not begin until PR #278 is reviewed and merged, its migration is reviewed and applied in a separately approved change, the application is deployed through the normal single-production-release process, and the audit findings are reviewed.

Use test accounts and non-sensitive sample files only:
- One FCU teacher/Drive owner.
- One test class.
- Two enrolled test student accounts, each linked to the intended verified Google identity.
- One unrelated Google account that is not enrolled in the class.

Verify and record each case:

1. **Draft state:** class/LMS material remains a draft; neither enrolled nor unrelated student can open a protected file through SAGA.
2. **Published entitlement:** only the two enrolled identities receive direct `user` / `reader` access required by the class. Confirm the unrelated account is denied.
3. **Multiple entitlements:** when the same student has two valid SAGA entitlements to one file, removing one entitlement does not remove the provider permission still required by the other.
4. **Withdrawal/transfer:** after the last applicable entitlement ends, only the exact SAGA-managed direct reader grant is eligible for cleanup.
5. **Owner mismatch:** a different Google Drive account reconnecting must not be allowed to revoke grants made by the original owner account.
6. **External or modified grant:** a manually-created grant, changed role, inherited grant or shared-drive grant is preserved and raised for manual review.
7. **File replacement:** replacing an LMS attachment or student submission file reconciles access for the old and new file without disturbing unrelated recipients.
8. **Retry behavior:** simulate a safe, recoverable cleanup failure in a non-production test fixture; confirm it remains pending and retries only after the original owner reconnects.
9. **No public sharing:** newly managed uploads must not create `type=anyone` permissions.

Capture sanitized test outcomes, actor/account roles, expected versus actual access, and relevant correlation IDs. Do not record tokens or private file contents in the test evidence.

## 6. Rollout decision record

The pilot owner must record:
- Audit run date, code commit, tenant, scan cap, distinct/attempted/scanned/failed counts, and whether the inventory was truncated.
- Aggregate finding counts and the disposition owner for every unresolved item.
- Test cases passed/failed, any manual exceptions, and rollback/containment steps.
- Explicit approval for any future per-file permission migration. This approval must not be inferred from approval to run the read-only audit.

Legacy permission cleanup is a separate change. It must use a verified per-file allowlist, confirm the original owner and exact provider permission ID/role/recipient, preserve unrelated and inherited permissions, and verify replacement access before any individual revocation. Never perform a bulk revoke.

## 7. Current known FCU preflight (database references only)

The prior production database-only preflight found six class-activity attachment rows with six distinct Drive file IDs and one teacher owner/connection. It also found two legacy class-material URLs without a supported file ID. No LMS attachment, student submission attachment, or legacy submission Drive URL rows were found in that preflight. The production permission-ledger table was absent because the feature migration has not been applied.

These are **database reference counts only**. They do not describe the current Google Drive ACLs. The live Drive audit remains outstanding.
