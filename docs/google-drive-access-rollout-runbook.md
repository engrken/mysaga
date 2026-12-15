# Google Drive Legacy Permission Audit and Restricted-Access Pilot Runbook

**Applies to:** SAGA Portal current `main` after PR #285  
**Tenant:** Filamer Christian University, Inc. (`school_fcu`)  
**Production release:** `0.55.0-beta.1`, main commit `3f6b8171a259ef3cb1f894a74e2bc31c60e406f0`  
**State:** Restricted-access foundation is deployed and its additive Neon migration is recorded as applied. The live FCU legacy-permission audit remains outstanding. This runbook is read-only until a separate pilot/remediation approval is recorded.

## 1. Safety boundary

The first audit is an operator-run, bounded inventory. It is **not** a migration, pilot, or permission-cleanup command.

The existing `audit:google-drive:legacy-readonly` script is designed to:
- Read the explicitly selected school/tenant only.
- Start its database inventory in a PostgreSQL transaction marked `READ ONLY`.
- Use Google Drive API `GET` requests only; it does not create, update or delete Drive permissions.
- Refresh an expired Google access token in memory only; it does not persist a refreshed token.
- Use at most two concurrent Drive API workers.
- Inspect at most the requested number of distinct Drive file IDs. The first FCU run should use `--max-files 100` (the script supports up to 500; do not raise the cap without a separate scope decision).
- Read at most ten permission pages per file.
- Use the existing Drive connection and OAuth scope. Do not broaden scopes to make an inaccessible legacy file appear readable.
- Avoid folder enumeration and folder creation.

**Do not** put credentials, access tokens, raw audit output, Drive file IDs, student/teacher emails, or the full report in GitHub issues, pull-request comments, chat, or other public locations. Use the production runtime's pooled database credential, not a migration/owner credential. Do not revoke or modify any permission based only on this report.

A 403/404, missing owner connection, unreadable legacy file, truncated permission listing, or unsupported reference is an unresolved review item—not evidence that the file is private or safe.

## 2. Preconditions

Run from a trusted workstation with the current repository and the Node version declared by SAGA.

- Confirm `git switch main` and `git pull --ff-only origin main` complete successfully.
- Confirm `node --version` reports Node 24.x. Do not run this operational script using Node 22.
- Keep the existing private `.env.local` outside Git. It must contain the production runtime pooled `DATABASE_URL` (or the documented `MAIN_POSTGRES_PRISMA_URL` fallback), `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, and `GOOGLE_TOKEN_ENCRYPTION_KEY`.
- Do not use `MIGRATION_DATABASE_URL`, a Neon owner connection, or an unpooled migration credential.
- Do not paste environment values into chat or commit the file.

## 3. Run the initial FCU read-only audit

Use Windows PowerShell from the repository root:

```powershell
git fetch origin
git switch main
git pull --ff-only origin main
node --version
npm ci

# dotenv/config loads the trusted local file via this path.
$env:DOTENV_CONFIG_PATH = ".env.local"

npm run audit:google-drive:legacy-readonly -- --school-id school_fcu --max-files 100 > fcu-drive-audit.json
```

The package script invokes `scripts/audit-google-drive-access.mjs`. Do not copy an old feature-branch command from earlier versions of this runbook.

The output `fcu-drive-audit.json` contains sensitive file-level metadata. Keep it local and private; do not upload or paste it. If the run fails because a connection/token is unavailable, a ledger table/schema is missing, a permission list is truncated, or an inventory cap is reached, stop and retain the raw report privately for the authorized operator. Do not work around the failure by using a more privileged database credential or broader OAuth scope.

Do not increase the file cap, add another tenant, enumerate folders, or rerun repeatedly to work around errors without reviewing the first result and approving the expanded scope.

## 4. Produce a sanitized summary

The following PowerShell-compatible Node command removes file IDs, owner/recipient email addresses, provider permission IDs, permission objects and other file-level metadata. It retains run guarantees, aggregate counts, issue codes and unresolved-reference labels.

```powershell
node -e "const fs=require('node:fs'); const r=JSON.parse(fs.readFileSync('fcu-drive-audit.json','utf8')); const out={auditVersion:r.auditVersion,generatedAt:r.generatedAt,readOnly:r.readOnly,guarantees:r.guarantees,limits:r.limits,inventory:r.inventory,findings:r.findings,items:(r.items||[]).map(x=>({scanned:x.scanned,issues:x.issues})),unresolvedReferences:(r.unresolvedReferences||[]).map(({source,issue})=>({source,issue})),coverage:r.coverage}; console.log(JSON.stringify(out,null,2))" > fcu-drive-audit-summary.json
```

Review the summary locally first. Share only `fcu-drive-audit-summary.json` after confirming it contains no identifiers or personal information. Keep the original JSON private.

## 5. Audit acceptance and stop conditions

The audit is acceptable for review only when all of the following are true:

- `readOnly` is `true`; guarantees state the database transaction is `READ ONLY`, Drive permission requests are `GET only`, token refresh is in-memory only, and no permission create/update/delete occurs.
- `inventory.truncated` is `false`.
- `inventory.attemptedDriveFileIds` equals `inventory.distinctDriveFileIds`.
- Every discovered file is accounted for as scanned or explicitly failed; no references are silently omitted.
- `inventory.permissionLedgerTablePresent` is `true` and `inventory.permissionLedgerSchemaIncomplete` is `false`. The migration is already applied; a missing table or incomplete schema is now a stop condition, not an expected pre-migration state.
- Interpret an empty permission-ledger result carefully: the table can exist while older files have no SAGA-created ledger entries. An empty ledger is not proof that the Google Drive file has no ACLs.
- Every unresolved reference and issue code has an owner/reviewer and a recorded disposition.

**Stop the pilot/remediation decision** if any of these are present or unexplained:
- Direct or inherited public permissions.
- Domain-wide or inherited permissions.
- Untracked direct user grants or ledger/provider permission mismatches.
- Shared-drive files or inherited folder access.
- Missing, ambiguous or mismatched owner identity/context.
- Owner token/connection unavailable, file metadata/permission-list read failures, or a truncated permission listing.
- Any legacy reference without a supported file ID.
- Inventory truncation or any discovered file that was not attempted.

Do not classify unreadable files or 403/404 responses as private. They require the original Drive owner to inspect the file in Google Drive or a separately approved access design. The existing Drive scope may not expose older files that were not created or opened through the integration.

## 6. Restricted-access pilot — separate approval required

The PR #285 implementation and its migration are already deployed. However, **approval to run the read-only audit does not authorize the pilot or any legacy permission change**. Do not begin the pilot until the sanitized audit findings have been reviewed, unresolved items have owners, and the owner has separately approved a pilot plan.

Use non-sensitive sample materials and test accounts only:
- One FCU teacher/Drive owner.
- One test class.
- Two enrolled test student accounts, each linked to the intended verified Google identity.
- One unrelated Google account that is not enrolled in the class.

Verify and record each case:

1. **Draft state:** class/LMS material remains a draft; neither enrolled nor unrelated student can open a protected file through SAGA.
2. **Published entitlement:** only the two enrolled identities receive the direct `user` / `reader` access required by the class. Confirm the unrelated account is denied.
3. **Multiple entitlements:** removing one of two valid SAGA entitlements does not remove provider access still required by the other.
4. **Withdrawal/transfer:** after the last applicable entitlement ends, only the exact SAGA-managed direct reader grant is eligible for cleanup.
5. **Owner mismatch:** a different Google Drive account reconnecting cannot revoke grants made by the original owner account.
6. **External or modified grant:** a manually-created grant, changed role, inherited grant or shared-drive grant is preserved and raised for manual review.
7. **File replacement:** replacing an LMS attachment or student submission reconciles access for the old and new file without disturbing unrelated recipients.
8. **Retry behavior:** in a non-production fixture, confirm a recoverable cleanup failure remains pending and retries only after the original owner reconnects.
9. **No public sharing:** newly managed uploads do not create `type=anyone` permissions.

Capture sanitized outcomes, actor/account roles, expected versus actual access, and correlation IDs. Do not record tokens or private file contents in test evidence.

## 7. Future legacy permission remediation

Any legacy remediation is a separate, explicitly approved change. It must use a verified per-file allowlist, confirm the original owner and exact provider permission ID/role/recipient, preserve unrelated and inherited permissions, and prove replacement access before an individual revocation. Never perform a bulk revoke.

The first audit and its summary are read-only. Do not run a script or command that calls Drive permissions create/update/delete as part of this procedure.

## 8. FCU database-only inventory — 15 December 2026

The current snapshot was collected using aggregate-only SQL inside an explicit PostgreSQL `READ ONLY` transaction against Neon production branch `main`. No Google Drive ACL was queried and no personal identifiers, raw URLs, file IDs, permission IDs, tokens or file contents were selected.

| FCU data source | Rows | Drive file IDs / notes |
|---|---:|---|
| Subjects | 15 | Tenant scope |
| Class activity attachments | 7 | 6 distinct Drive file IDs; one row has no Drive file ID |
| Class activity material URLs | 2 | Both match Google Drive URL patterns; no attachment file ID |
| LMS lesson attachments | 16 | No Drive file IDs or detected Google Drive URL-without-ID rows |
| Activity submissions | 0 | No FCU rows |
| Activity submission files | 0 | No FCU rows |
| Teacher Drive connections | 1 | One connected teacher/owner |
| Student Drive connections | 0 | None in this snapshot |
| Google identities | 0 | No FCU `GoogleIdentity` rows |
| Drive permission ledger | 0 | Table exists; no FCU ledger rows |

Neon showed two active branches: production `main` and the retained `pre-parent-budget-rollout-backup-2026-12-04`. No branch was created or deleted.

**Interpretation and limitations**
- The six Drive file IDs and two material URLs are database references, not findings about current Google Drive ACLs.
- The two URL-only material references are unsupported by the current file-ID-based scan and need an owner/reviewer to locate the original files safely.
- An empty permission ledger does not prove historical files have no public, direct user, domain-wide, inherited or shared-drive permissions. The migration does not reconstruct all historical provider ACLs.
- The zero GoogleIdentity count means no FCU linked Google identity rows were present in this snapshot. Validate identity linking with dedicated pilot accounts only after the read-only audit is reviewed and pilot approval is separately granted.
- The live bounded Google Drive GET-only audit remains outstanding. No permission creation, update or revocation is authorized by these counts.
- No folder creation or folder enumeration is required.
