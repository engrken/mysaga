## 2026-12-15 — Restricted FCU Google Drive file-level audit report (PRE-WORK / IMPLEMENTATION)

**Branch:** `ops/fcu-drive-audit-details-20261215`  
**Base:** production mainline commit `70d7288999e3432aa7b92496f87100db95767ed9`.  
**Release candidate:** `0.53.0-beta.1`.  
**Status:** Implementation on an isolated branch; CI and production release gates pending. The previous audit runner is already deployed as `0.52.0-beta.1`; its historical post-work note below predates that release and should not be read as the current deployment state.

### User-approved scope

After the FCU administrator completed the aggregate audit and reported six direct public permission findings plus two unresolved legacy class-material references, the owner approved a second restricted administrator-only report. This milestone is inspection-only.

### Implemented on this branch

- Added `src/lib/google-drive-audit-details.ts`, a strict allowlist serializer built from the existing read-only audit result.
- The detail response includes Drive file names, MIME types, storage location label, SAGA owner role, connected Google account, Drive owner account(s), SAGA source-reference labels, permission principal type/role, email/domain where applicable, direct-versus-inherited state, public-link discoverability, deleted markers, issue codes, and unresolved legacy reference labels.
- Explicitly omits Drive file IDs, provider permission IDs, SAGA user/record IDs, Google stable subjects, raw Drive URLs, OAuth tokens, inherited folder IDs, raw provider error messages and raw audit objects.
- Reuses the existing FCU-only, current-password-confirmed, same-origin, rate-limited POST endpoint. The details are returned only after the same active administrator authorization and password check; there is no new endpoint or broader role access.
- The browser keeps the report only in component state. The endpoint is `no-store`; no report persistence, download/export, email, or third-party transmission is added.
- The UI displays each scanned file, owner accounts, sharing permissions, source references and unresolved legacy references. It prominently warns that the report is not a permission-change tool.
- No Drive permission create/update/delete requests, no OAuth scope changes, no schema migration, no Neon branch, and no new environment variable.

### Validation and release gates

- Add regression tests for the detail serializer's disclosure allowlist and route authorization order.
- Run focused audit tests, TypeScript, lint, full application build/tests, dependency security and secret scan through GitHub Actions on the final PR head.
- Keep the change on an isolated branch and do not create a Vercel Preview deployment.
- If all checks pass, merge only as one approved mainline production release, verify Vercel READY and footer version/build ID, and check route runtime errors.
- Do not revoke or alter any of the six public permissions. The FCU administrator must review the file-level findings and approve a separate remediation plan per file.

---

## 2026-12-15 — One-time FCU Google Drive audit runner (POST-WORK; CI pending)

**Branch:** `ops/fcu-drive-audit-runner-20261215`  
**Base:** `main` at `9d416dc390f20fc00dca90eb255dd16b95e93cce`.  
**Release candidate:** `0.52.0-beta.1`.  
**Status:** Implementation committed to the isolated branch. Awaiting GitHub Actions; not merged or deployed.

### Implemented

- Extracted the existing audit into a reusable application-side core. The standalone CLI now delegates to that core and retains its private detailed JSON output for trusted operator use.
- The application runner reuses the existing pooled Prisma client and is fixed to `school_fcu`, with a six-distinct-file cap. The request cannot choose the tenant or scan limit.
- The API requires an active TEACHER session with FCU school-admin or platform tenant-manager authorization, exact same-origin JSON POST, explicit confirmation, current-password verification, and a per-identity rate limit of three attempts/runs per 15 minutes.
- The inventory uses PostgreSQL `SET TRANSACTION READ ONLY` as its first transaction statement. It uses the existing encrypted owner Drive connection. OAuth refresh is held in memory and is not persisted. Google Drive permission inspection uses GET only.
- The optional ACL ledger is inspected only after a table/column existence check and uses parameterized raw SQL in the read-only transaction. This avoids requiring PR #278's not-yet-applied Prisma model or migration.
- Bounded the route to 60 seconds, API calls to short timeouts, two concurrent Drive requests, two permission pages per file, and a 15-second inventory transaction. The same owner token promise is reused only within the current request.
- Added an aggregate-only response serializer and mobile-friendly administrator page. No file IDs, filenames, student/teacher emails, user IDs, Google subjects, provider permission IDs, per-file ACLs or detailed raw error messages are returned to the browser. No report is persisted.
- Added tests for route authorization/scope, password confirmation, rate limiting, read-only and GET-only behavior, optional ledger SQL, summary redaction, UI/CLI wiring and Node syntax checks.
- Updated the technical roadmap and release metadata to `0.52.0-beta.1`.

### Files changed

- `src/lib/google-drive-audit-core.mjs` and `.d.mts` (new shared Node ESM core + typed declaration)
- `src/lib/google-drive-audit-summary.ts` (new)
- `src/app/api/tenant-management/google-drive-audit/route.ts` (new)
- `src/app/manage/google-drive-audit/page.tsx` (new)
- `src/components/GoogleDriveAuditRunner.tsx` (new)
- `scripts/audit-google-drive-permissions.mjs` (new shared-core CLI wrapper)
- `tests/google-drive-audit-runner.test.mjs` (new)
- `package.json`, `package-lock.json`, `src/data/releases.json`
- `ROADMAP.md`
- `docs/DEV_LOG.md`

### Database, environment and deployment

- No Prisma schema change, migration, seed, Neon branch or database branch was created.
- No new environment variable or secret was added.
- The production runtime uses the existing `DATABASE_URL` / pooled application Prisma client and existing Google OAuth/token-encryption settings. The only database writes related to the control plane are the existing `AuthThrottle` rate-limit counters; the audit inventory itself is in a read-only transaction.
- No Google Drive permission create/update/delete request is made. No detailed report is stored.
- No Vercel Preview or production deployment has been created. No merge to `main`.
- Footer reads the package version and Vercel commit SHA automatically. The release candidate is `0.52.0-beta.1`; deployment build ID will be the first seven characters of the deployed commit SHA.

### Validation

The first PR CI attempt passed TypeScript but reported lint issues in the initial implementation (internal navigation anchor, TypeScript suppression in the extracted core, and CommonJS test imports). These were corrected by switching the core to ESM with a typed declaration, using Next.js `Link`, converting the tests to ESM, and explicitly whitelisting summary fields. The final corrected branch head is now awaiting a fresh CI run.

CI is pending on the final branch/PR head. Do not mark the milestone complete or deploy until Prisma validation, TypeScript, lint, the complete build/test suite, dependency security and secret scan all pass. GitHub Actions uses its isolated PostgreSQL service; do not point CI at Neon.

### Next steps for the following agent

1. Open a draft PR against `main` and verify no Vercel Preview deployment is created.
2. Confirm all required GitHub Actions checks pass; repair any failures in one cohesive follow-up commit.
3. Verify PR diff includes only this audit-runner milestone plus required version/log/roadmap files; do not merge PR #278 as part of this task.
4. If all gates pass, perform one mainline production release (owner approved conditional release); verify Vercel reports READY and the footer shows v`0.52.0-beta.1` plus the correct build SHA.
5. Sign in as an authorized FCU school administrator or platform tenant manager and open `/manage/google-drive-audit`. Enter the current SAGA password and confirm the read-only scan. The route is designed to return sanitized counts only.
6. Review truncation, failed/unreadable files, public/inherited/domain grants and unresolved legacy references. Do not revoke or change any permission. Keep PR #278 and the restricted-access pilot gated on those findings.

---

# SAGA Portal Development Log

## 2026-12-15 — One-time FCU Google Drive audit runner (PRE-WORK PLAN)

**Milestone:** Cycle 1 / P0 — enable an authorized FCU administrator to run the bounded Google Drive read-only ACL audit from the production SAGA UI, without requiring a local workstation.  
**Branch:** `ops/fcu-drive-audit-runner-20261215`  
**Base:** `main` at `9d416dc390f20fc00dca90eb255dd16b95e93cce`  
**Production version before this release:** `0.51.0-beta.1`  
**Authorization:** Owner approved proceeding with a production release only if validation and safety gates pass. Do not deploy if any gate fails.

### Planned scope

1. Reuse the existing pooled application Prisma client and the existing FCU school-admin/platform tenant-manager authentication model.
2. Add a password-confirmed, same-origin, rate-limited POST endpoint fixed to `school_fcu`; do not accept tenant IDs or scan limits from the client.
3. Extract the existing permission-audit implementation into a reusable server-side module. Preserve a PostgreSQL `READ ONLY` transaction and Drive API GET-only permission inspection. Any OAuth refresh token exchange is in-memory only and is never persisted.
4. Adapt optional permission-ledger inspection so it works against production's current schema without a generated Prisma model or schema migration. Check table/column existence before issuing ledger SQL and keep that SQL in the read-only transaction.
5. Enforce short request/transaction/API timeouts and conservative concurrency/file/page limits suitable for a Vercel Hobby function. Return only aggregate counts and issue codes. Never send file IDs, names, emails, user IDs, Google subjects, permission IDs, ACL objects, provider error details, or the raw audit report to the browser.
6. Add a mobile-friendly page for an authorized FCU administrator to confirm intent and enter their current password; do not persist the password or audit report.
7. Add regression tests covering auth gate, fixed tenant/scope, no mutation, summary redaction, timeouts and output contract.
8. Update `ROADMAP.md`, append the post-work record here, and synchronize the package/lock/release manifest version using the existing release bump scheme.

### Target files

- `src/lib/google-drive-audit-core.ts` (new reusable audit core)
- `src/lib/google-drive-audit-summary.ts` (new aggregate-only serializer)
- `src/app/api/tenant-management/google-drive-audit/route.ts` (new protected POST API)
- `src/app/manage/google-drive-audit/page.tsx` (new protected page)
- `src/components/GoogleDriveAuditRunner.tsx` (new mobile-friendly UI)
- `scripts/audit-google-drive-permissions.mjs` (retain CLI behavior, delegate to shared core)
- `tests/google-drive-audit-runner.test.cjs` (new security/regression tests)
- `package.json`, `package-lock.json`, `src/data/releases.json`
- `ROADMAP.md`
- `docs/DEV_LOG.md`

### Acceptance checklist

- [ ] Only a current, active TEACHER session with FCU school-admin rights or platform tenant-manager rights can access the page/API.
- [ ] POST requires same-origin, JSON, current password and explicit confirmation; rate limiting is enabled.
- [ ] School ID is fixed server-side to `school_fcu`; scan cap is fixed server-side.
- [ ] The first statement of the inventory transaction is PostgreSQL `SET TRANSACTION READ ONLY`.
- [ ] Drive permission inspection uses GET only; OAuth token refresh remains memory-only.
- [ ] Optional permission-ledger inspection uses guarded raw SQL only after schema detection; no Prisma schema dependency or migration.
- [ ] API response includes aggregate inventory/finding/issue counts only and is `no-store`; no raw file/identity/permission detail is sent to the browser or stored.
- [ ] Timeouts and limits bound function, database and provider calls.
- [ ] Tests cover unauthorized/invalid requests and prove the response serializer omits raw report arrays.
- [ ] GitHub Actions: Prisma validation, TypeScript, lint, full build and security/secret checks pass.
- [ ] No Neon branch, migration, seed, production SQL mutation, Vercel Preview deployment, Drive ACL mutation/revocation or merge occurs before all release gates pass.
- [ ] Footer version and release manifest are consistent; deployment build ID remains the normal Vercel commit SHA prefix.
- [ ] Production deployment, if and only if all gates pass, is one mainline release and is verified READY.

### Current known data baseline

The earlier FCU production preflight was database-reference-only: six class activity attachment rows, six distinct Drive file IDs, one teacher owner with a Drive connection, and two legacy class-material URLs without a supported file ID. No LMS or student submission Drive attachment rows were present in that preflight. The production Drive permission ledger table was not present. These are **not** findings about the live Google Drive ACLs.

---

