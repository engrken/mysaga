# Google Drive Legacy Permission Audit and Restricted-Access Pilot Runbook

**Applies to:** SAGA Portal current `main`, including PRs #285, #286, #289 and subsequent production releases  
**Tenant:** Filamer Christian University, Inc. (`school_fcu`)  
**Production baseline:** `0.58.0-beta.1`, main commit `4b8611a337ebd9ce8d3e588fa637a1cd6d2e56b4`  
**State:** Restricted-access foundation, administrator-only detail audit, identity-readiness gate and bounded two-student grant-only pilot controls are deployed. The 15 December 2026 FCU browser audit found six legacy PDF files with direct public reader grants and inherited permission entries; it did not identify inherited-public or domain-wide grants. Two teacher-shared folder links are external references with unreadable metadata and remain owner-review items. The students' identity self-link path is now available, but the one-file/two-student grant-only pilot has not been executed. No permission changes have been made. Any legacy ACL removal requires verified recipient access and separate per-file approval.

## Current permission-retention policy — 26 December 2026

Ending a SAGA class, roster, activity, submission, or LMS entitlement does **not** authorize SAGA to change the Google Drive file's ACL. The original file owner retains control of existing provider permissions. Routine lifecycle operations now retire only the matching SAGA ledger entitlement as `PRESERVED`; they do not call the Drive permissions DELETE endpoint. `PRESERVED` records that SAGA did not change the ACL; it is not a new provider-side verification and does not prevent the file owner from independently changing access in Drive.

This applies even when a permission was originally created by SAGA. A provider ACL may be removed only after an explicit action by the original file owner through a separately authorized, per-file workflow. Reconnecting OAuth is credential maintenance, not permission-revocation consent. Student removal, roster withdrawal/transfer, class deletion, draft transitions, lesson/activity replacement/deletion, and submission replacement must leave provider ACLs unchanged.

## 1. Safety boundary

The first audit is an operator-run, bounded inventory. It is **not** a migration, pilot, or permission-cleanup command.

The existing `audit:google-drive:legacy-readonly` script is designed to:
- Read the explicitly selected school/tenant only.
- Start its database inventory in a PostgreSQL transaction marked `READ ONLY`.
- Use Google Drive API `GET` requests only; it does not create, update or delete Drive permissions.
- Refresh an expired Google access token in memory only; it does not persist a refreshed token.
- Use at most two concurrent Drive API workers.
- Inspect at most the requested number of distinct Drive file IDs. The CLI supports an initial cap of 100 and a hard maximum of 500, but it is an optional broader follow-up — the bounded production browser audit has already completed for the six currently referenced files. Do not repeat it merely to rediscover the same six-file findings.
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

## 3. Optional broader FCU CLI audit

The production browser audit has already completed for the six file IDs and two folder references currently surfaced by the administrator audit page. Do **not** rerun that browser audit unchanged. Use the CLI below only when a separately reviewed scope requires coverage beyond the browser page's six-file/two-folder cap, or after the underlying references/owner access materially change. It is not required to complete the current identity-coverage implementation.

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
4. **Withdrawal/transfer:** after an entitlement ends, SAGA marks its ledger row PRESERVED and leaves the provider ACL unchanged; a separate explicit file-owner action is required for any permission change.
5. **Owner mismatch:** a different Google Drive account reconnecting cannot revoke grants made by the original owner account.
6. **External or modified grant:** a manually-created grant, changed role, inherited grant or shared-drive grant is preserved and raised for manual review.
7. **File replacement:** replacing an LMS attachment or student submission preserves the old Drive ACL and records the ended SAGA entitlement; new-file grants remain governed by existing publish/owner controls.
8. **OAuth reconnect:** reconnecting the original owner refreshes credentials only. It does not retry, approve, or perform a Drive permission revocation.
9. **No public sharing:** newly managed uploads do not create `type=anyone` permissions.

Capture sanitized outcomes, actor/account roles, expected versus actual access, and correlation IDs. Do not record tokens or private file contents in test evidence.



**Implementation status:** routine lifecycle operations now set the permission ledger status to `PRESERVED` without calling the Google Drive API. There is no automatic provider-ACL deletion path. A separately authenticated owner-facing permission-change workflow remains future work; until it exists and is explicitly used, SAGA leaves the provider ACL untouched. The `PRESERVED` state records SAGA's non-intervention; it does not prove that an owner has not independently changed the ACL.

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
- This database snapshot is inventory metadata; the separately recorded browser audit is the provider-side ACL evidence for the six files.
- The two material URLs resolve to folder references. The administrator confirms they are teacher-shared folder links embedded in activity instructions, not files uploaded to SAGA. Preserve both references and classify them as external teacher-managed folders. The browser scan could not read their metadata; the original Drive owner must verify access directly if required.
- The empty permission ledger does not prove historical files have no ACLs. The browser scan independently confirmed direct public reader grants on all six file IDs.
- The earlier zero GoogleIdentity / zero student Drive connection counts are a prior database snapshot, not a current readiness measurement. An aggregate-only endpoint has been implemented on the PR #286 review branch at `/api/tenant-management/google-drive-audit/readiness`; after it is approved and deployed, the administrator page's separate **Check student identity coverage** control will query current active enrollments and verified same-school GoogleIdentity rows without calling Drive or repeating the ACL scan.
- No permission creation, update, or revocation has been authorized or performed. No folder creation or folder enumeration is required.

## 9. FCU browser audit baseline — 15 December 2026, 19:22:33 Asia/Manila

| Resource | Audit result | Disposition |
|---|---|---|
| Six pre-existing teacher-owned PDF file IDs | 6/6 scanned; 6 direct `anyone` / `reader` grants; inherited permission entries on 6/6; 0 inherited-public; 0 domain-wide | Confirmed legacy exposure. Preserve owner and unrelated grants. Provision/verify class-entitled student access before any separately approved exact direct-public removal. |
| Group Activity - ACTIVITY 2 folder link | Folder metadata unreadable; no permission entries returned | External teacher-shared link. Preserve; owner-side sharing verification only. |
| Individual Activity - ACTIVITY 1 folder link | Folder metadata unreadable; no permission entries returned | External teacher-shared link. Preserve; owner-side sharing verification only. |

Additional file-scan results: six files scanned, zero file read failures, zero owner/token/ledger mismatch findings, zero missing owner connections. The two folder metadata failures mean the folder ACLs remain unknown; they are not proof that the links are broken or private. The audit did not change any permissions.

**No-loop rule:** this browser audit is the baseline for these six files and two external folder references. Do not repeat the same six-file/two-folder audit until source references, connected owner access, student identity coverage, or permissions change. The next step is an aggregate-only active-enrollment / verified-Google-identity readiness check. A post-grant verification is a distinct operation and must verify intended recipients plus an unrelated account before an exact per-file public grant can be considered for removal.

## 10. Student identity readiness implementation — review branch only

The next implementation adds an FCU-administrator-only GET endpoint at `/api/tenant-management/google-drive-audit/readiness` and a separate **Check student identity coverage** control on the audit page. It is part of PR #286 and is not available in production until that code is approved, merged and deployed.

- The endpoint uses a PostgreSQL `READ ONLY` transaction to read distinct Drive file references from FCU class-activity attachments and active, same-school student enrollments for those classes.
- It includes every current class-roster entry, including entries with `studentUserId = null` (no SAGA portal account), as an expected recipient. Such entries block readiness. A linked Google identity counts only when it belongs to FCU and has a non-empty Google subject/email plus a verification timestamp.
- Its response contains only aggregate counts and class labels; it does not return student IDs, names, emails, Google subjects, Drive file IDs or permission IDs.
- It does not call the Google Drive API, repeat the file/folder ACL audit, grant permissions, or revoke public sharing.
- `BLOCKED_MISSING_VERIFIED_IDENTITIES` includes roster entries with no SAGA account, missing Google identity, or a non-FCU identity.
- `IDENTITIES_COMPLETE_ACCESS_NOT_YET_VERIFIED` means every roster entry has an active SAGA account and a verified same-school Google identity. It is not proof that students can open the PDFs.
- `publicPermissionRemovalAllowed` remains `false` in every response. The later grant/proof/revocation workflow is a separate implementation and approval gate.

Use this separate readiness control to monitor roster identity coverage. Do not rerun the six-file/two-folder provider audit simply to refresh student counts.


## Grant-only legacy pilot (Cycle 1 Phase 5)

The FCU browser audit baseline from 15 December 2026 identified six pre-existing PDF file IDs with direct `anyone` / `reader` permissions and inherited permission entries. It also identified two teacher-supplied folder links that are external owner-managed references, not SAGA uploads. Do not repeat the unchanged ACL scan as a prerequisite for this pilot. Preserve those folder links and keep both folders outside file remediation.

The protected Google Drive audit page provides a separate **Legacy Drive grant-only pilot** section. Candidate discovery is a database-only, read-only lookup of up to six distinct, currently available FCU class-activity PDF references. It does not call Drive or repeat the ACL scan. The administrator selects one attachment relationship and exactly two active roster entries with an FCU Google identity whose stable subject, verified email and verification timestamp are present. Student enrollment identifiers are represented in the browser by short-lived AES-256-GCM encrypted opaque selectors, bound to the administrator who loaded the candidates, not raw SAGA student or enrollment IDs.

On submission, SAGA requires the administrator's current SAGA password and explicit confirmation. The server rechecks the class/activity/attachment relationship, active same-school student accounts, distinct verified Google identities, original teacher Drive connection and Drive metadata owner. Existing SAGA app-properties, when present, must not conflict with the FCU/class/teacher relationship. Only then does it reuse the current permission service to create individual direct `user` / `reader` grants and record the results in `GoogleDriveFilePermission` plus a sanitized `AuditEvent`.

This action is deliberately grant-only:
- One attachment; exactly two students; no bulk action.
- No `anyone` permission removal, no inherited permission change, and no folder listing.
- Existing direct user access is preserved and recorded as existing access rather than downgraded.
- Partial failures remain visible in the permission ledger; a retry is bounded and idempotent. The result labels distinguish SAGA-managed access from pre-existing direct permissions and do not call a reused SAGA permission a new grant.
- The page does not claim that a grant was tested. The owner must verify each selected student can open the file and an unrelated account cannot before any separate revocation approval.
- The two external teacher-shared folders remain preserve-and-owner-review items. They are not uploaded files and are not candidates for this operation.
- The pilot implementation is deployed in Production; the grant action has not been executed.


## Student Google identity linking before the pilot (Cycle 1 Phase 6)

The pilot's student checkboxes are disabled until the selected roster entries have a verified same-school `GoogleIdentity`. A student Drive upload connection is a separate credential record and is **not** a substitute for this identity.

Students should link their own identity while signed in to their existing SAGA account. When the reminder is released, every regular student without a linked identity will see a one-time-per-browser-session popup after SAGA checks their identity status:
1. The popup explains why the identity is needed and offers **Link Google account** or **Remind me later**.
2. **Remind me later** closes the popup for the current browser session; it may appear again in a later session while the account remains unlinked.
3. Selecting **Link Google account** starts the same student-initiated identity-only OAuth flow. Students must choose the Google account whose email exactly matches their already-verified SAGA sign-in email.
4. The popup is not shown to teachers, demo users, linked students, or when the status endpoint is unavailable. A student can always open **Account menu → Edit profile → Verified Google identity** to check/link manually.
5. After a successful callback, the identity status endpoint reports the account as linked and subsequent visits do not show the popup.

The popup is a reminder only. It does not link an account automatically, connect Google Drive, or grant a file permission.

This is a dedicated identity-only OAuth flow using the existing Google SSO callback, client configuration and `openid email profile` scopes. It does not request Drive or Chat scopes and does not connect the student's Drive upload account. It requires the original active student session at callback, a verified Google ID token, exact email equality, and conflict-free same-school Google subject linkage.

**Important isolation rule:** ordinary Google student sign-in currently runs a class-material Drive synchronization after linking an identity. The identity-only Profile action deliberately does not call that synchronization. It only writes the verified `GoogleIdentity` record and a minimal SAGA audit event. It creates no Drive permission, changes no ACL, and cannot make the pilot grant for the student automatically.

After the selected two students complete the link action, the FCU administrator should reload **Student identity readiness**. Only students whose own identity is linked and verified will become selectable. If all other students remain unlinked, the aggregate readiness gate may still correctly report that the whole roster is incomplete; the grant-only pilot itself requires only the two selected students to meet its per-action checks. Do not select different students just to make the button available, and do not use the student's Drive upload connection as an identity workaround.
