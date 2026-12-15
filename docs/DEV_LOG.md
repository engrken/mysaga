## 2026-12-15 — SAGA-native private attachments and Drive-folder retirement (PRE-WORK)

**Branch:** `feat/saga-native-private-attachments-20261215`  
**Base main:** `ca6c43a9284bb917b97ef6fc6dd22a90034447e5`  
**Production baseline:** `0.54.0-beta.3`; no production deployment is part of this work.  
**Status:** Repository and existing upload/download paths inspected; implementation scope recorded before application code changes.

**Current-state findings**
- Teacher lesson and activity attachments and student submissions already use direct browser-to-private-R2 uploads for files up to 3 MB, followed by SAGA ownership checks and authenticated downloads.
- Files above 3 MB are currently routed through Google Drive resumable uploads and automatically receive an `Anyone with the link · Viewer` grant.
- Activity and resource editors also expose free-form learning-material URL fields. The legacy `ClassActivity.materialUrl` is the source of the two folder references surfaced by the read-only FCU audit; SAGA does not need to create Drive folders to support an individual file attachment.
- The existing schema already supports R2, Drive, and external-link attachment records. The initial implementation can avoid a schema migration.

**Single milestone — SAGA-native individual attachments**
1. Raise the application-level private R2 direct-upload limit from 3 MB to 100 MB per file (conservative single-PUT cap; no multipart support in this stage).
2. Route new uploads up to that cap to private R2 for teacher lessons, teacher class materials, and student submissions. Do not automatically upload new files to Google Drive or create public Drive permissions.
3. Replace new editor use of free-form learning-material/folder links with individual attachment links. Reject recognizable Google Drive folder URLs in new or changed attachment references. Keep existing unchanged legacy `materialUrl` values renderable and save-safe.
4. Keep Google Drive as a transitional source for existing file records and as a user-provided individual-file link; do not remove legacy Drive models, tokens, read paths, or records.
5. Update storage setup, privacy/terms disclosures, reviewer documentation, and regression tests to describe the new limits and behavior.

**Safety boundaries**
- No database schema or migration; no Neon query, branch, or quota use.
- No Drive folder/file enumeration, permission grant/revoke, file deletion, or OAuth scope change.
- No Cloudflare bucket visibility, CORS, credential, lifecycle, or Vercel environment mutation.
- Existing Drive files, public grants, activity URLs, submissions, and student access remain unchanged.
- Files above 100 MB use a manually supplied individual-file HTTPS link; multipart/resumable R2 upload is explicitly deferred.
- No Vercel Preview or production deployment. Open one cohesive PR and run isolated GitHub Actions CI on its exact application source head. Production release requires a separate owner instruction after verification.

**Validation plan**
- Add regression tests for the 100 MB server/client cap, private-R2-first paths, no automatic new Drive upload/public-share path, Google Drive folder-link rejection, and preservation of existing legacy attachment read paths.
- Run the focused attachment/Drive tests plus the repository's required CI workflows. Record the exact checked commit and accurately distinguish CI checks from local Node 24 validation.
- Review the diff for accidental changes to grading, roster, LMS assessment, student submission replacement, and attachment authorization behavior.

**Provider reference:** Cloudflare R2 documents single-request `PUT` uploads up to 5 GiB and recommends single uploads for small/medium files (roughly under 100 MB); the application deliberately caps new uploads at 100 MB. https://developers.cloudflare.com/r2/objects/upload-objects/

---

## 2026-12-15 — PR #284 final verification and release handoff (PRE-MERGE)

**Final implementation head:** `0f19af31a0a25c23dce2967c662d595602e7bbf2`  
**Base:** `main` at `a11d84b024a77d5580d625c3117cb5257e9a20d5`.  
**Release candidate:** `0.54.0-beta.3`.  
**Status:** Code review complete; all five required CI workflows passed on the exact implementation head; PR #284 is ready for the owner-authorized merge and single production release.

**Verified workflows**
- Class Messenger validation — [run 49474704384](https://github.com/engrken/mysaga/actions/runs/49474704384) — passed.
- Dependency security — [run 49474704507](https://github.com/engrken/mysaga/actions/runs/49474704507) — passed.
- Learning Workspace regression — [run 49474704621](https://github.com/engrken/mysaga/actions/runs/49474704621) — passed, including TypeScript, lint and Next.js production compilation.
- Secret scan — [run 49474704486](https://github.com/engrken/mysaga/actions/runs/49474704486) — passed.
- Google Chat integration validation — [run 49474704439](https://github.com/engrken/mysaga/actions/runs/49474704439) — passed, including Drive/Chat contracts, TypeScript and full application build/test suite.

**Validation constraint:** Owner-approved isolated CI was used as the substitute for local Node 24 validation. Local commands were not run. Database-backed checks used isolated PostgreSQL service containers, not Neon.

**Release controls:** The PR has no unresolved review threads and is mergeable. No Preview deployment exists. Production remains on commit `a11d84b024a77d5580d625c3117cb5257e9a20d5` and version `0.54.0-beta.2` until the one approved mainline deployment completes. No Google Drive permission change, OAuth scope change, production audit run, file deletion, Neon query/branch/migration, or environment mutation is part of this release.

**Owner instruction:** The owner asked to proceed through the release gate. Use a single squash merge and allow only the linked Vercel Git integration's main-branch production build; do not create a Preview or a second manual deployment.

---

## 2026-12-15 — PR #284 permission-list truncation correction (POST-WORK)

**Branch:** `fix/fcu-drive-audit-status-20261215`  
**Review finding:** A permission list that returned a continuation token after the existing two-page cap was correctly flagged `PERMISSION_LIST_TRUNCATED`, but was incorrectly marked as fully read. That could make the overall resource status `SCANNED` even though some ACL entries remained uninspected.

**Correction implemented**
- `permissionsRead` is now true only when the permission list did not return a continuation token at the configured cap.
- The resource remains `PARTIAL` when metadata succeeds but the bounded permission list is truncated; the existing `PERMISSION_LIST_TRUNCATED` issue remains visible.
- `getGoogleDriveAuditScanStatus()` now requires all three completion flags (`scanned`, `metadataRead`, and `permissionsRead`) before returning `SCANNED`. An inconsistent `scanned: true` flag cannot override a known incomplete permission read.
- Regression tests cover the truncated/inconsistent state and confirm that the two-page cap is unchanged.

**Files changed for this correction:** `src/lib/google-drive-audit-core.mjs`, `src/lib/google-drive-audit-core.d.mts` (keeps the exported helper declaration aligned with its new input field), `tests/google-drive-audit-runner.test.mjs`, `ROADMAP.md`, `docs/DEV_LOG.md`.

**Safety:** No extra provider request or page, no altered permission cap, no extra production audit/throttle consumption, no Drive ACL mutation, no OAuth scope change, no database/schema/migration/Neon operation, no environment change, no Vercel Preview, no merge and no deployment.

**Validation — completed on final implementation head `0f19af31a0a25c23dce2967c662d595602e7bbf2`**
- All five required GitHub Actions workflows completed `success` on this exact head: Class Messenger `49474704384`; Dependency Security `49474704507`; Learning Workspace Regression `49474704621`; Secret Scan `49474704486`; Google Chat integration validation `49474704439`.
- The application workflows passed Prisma schema validation, Drive/Chat OAuth contract tests, the Google Drive audit regression suite, TypeScript, lint, the full application test/build suite and Next.js production compilation. Secret scanning and dependency audit also passed.
- Relevant database-backed CI used ephemeral isolated PostgreSQL containers; no production Neon database or branch was used.
- The owner-approved CI substitute was used because the current assistant environment does not have a checked-out repository and runs Node `v22.16.0`, while SAGA requires Node `24.x`. Local `npm ci`, type-check, lint and build were **not** executed and are not represented as local passes.
- This final implementation head is the validated source. The later documentation synchronization, if any, does not change application code, package metadata, lockfile, Prisma schema or build inputs.

---

## 2026-12-15 — PR #284 code-review correction (PRE-WORK)

**Finding:** During final code review, `listAllPermissions()` was confirmed to return `truncated: true` when a next-page token remains after the existing two-page permission cap. The caller recorded `PERMISSION_LIST_TRUNCATED` but still set `permissionsRead = true`, which allowed `scanned = true` and a misleading `SCANNED` status despite an incomplete permission inventory.

**Planned narrow correction**
1. Preserve the existing two-page cap, page size, shared concurrency, timeout, GET-only behavior and all administrator protections.
2. Treat a truncated permission list as not fully read; retain the `PERMISSION_LIST_TRUNCATED` issue and set the resource status to `PARTIAL` after successful metadata retrieval.
3. Make the exported scan-status helper require metadata and a completed permission read before returning `SCANNED`, so inconsistent state cannot be reported as complete.
4. Add focused regression tests covering truncated permission reads and the strict `SCANNED` invariant.
5. Update the roadmap and development log to reflect the review correction.
6. Rerun the applicable GitHub Actions checks on the updated code commit. No local Node 24 workstation is available; the previously approved isolated CI substitute remains in force, but all relevant checks must pass again after code changes.

**Safety:** No larger page limit, recursive scan, extra Drive request, extra throttle consumption, production audit, database query/branch/schema migration, environment mutation, Preview deployment, merge, production deployment, permission change, or file deletion. The next step is to implement this correction on the existing PR branch and keep release gated on fresh CI.
 
---

## 2026-12-15 — PR #284 verification decision: isolated CI accepted as workstation substitute

**Decision:** The owner approved using the successful isolated GitHub Actions validation as the verification substitute for the unavailable local Node 24 workstation run. This is an explicit exception to the preferred local-checkout procedure for this PR; it does **not** mean local commands were executed.

**Environment comparison**
- SAGA declares Node `24.x` in `package.json`; the Vercel production project is configured for `24.x`.
- The successful GitHub Actions runners reported Node `v24.22.3`.
- The current assistant execution container reports Node `v22.16.0` and has no checked-out repository, so it cannot faithfully execute the Node 24 local procedure.
- No application runtime or dependency requirement was changed to accommodate the assistant container.

**Accepted CI evidence on implementation commit `11a85315a01968f9b20e69f9283654b3a3c0a6c1`**
- Learning workspace regression — run `49469883845`: `npm ci`, Prisma validation, TypeScript type-check, configured lint and `npx next build` all completed successfully.
- Google Chat integration validation — run `49469883972`: `npm ci`, Prisma validation, OAuth/Drive contract tests, `npm run build` (configured application tests, lint, Next.js production build and attachment tests) completed successfully.
- SAGA class messenger validation — run `49469884154`: install, Prisma validation, class/messenger regression, TypeScript, and affected-file lint completed successfully.
- Dependency security — run `49469883970`: completed successfully.
- Secret scan — run `49469883872`: completed successfully.
- CI used isolated PostgreSQL 16 service containers where required; no production Neon URL was used.
- The five workflows all reported `completed / success` on the implementation commit. There were no PR review threads at the time of verification.

**Scope and release-safety decision**
- The implementation source commit remains `11a85315a01968f9b20e69f9283654b3a3c0a6c1`; this verification record is documentation-only and does not alter application source, package metadata, lockfile, Prisma schema, or build scripts.
- The CI substitution is accepted for PR #284 review. Do not describe it as a local build.
- No Vercel Preview deployment, production deployment, merge, Neon query/branch/migration, environment change, Drive ACL change, OAuth scope change, file deletion, or production audit run is authorized by this decision.
- Production remains on the previously verified `0.54.0-beta.2` deployment until a separate explicit production-release approval.
- After the verification-record commit, inspect the final PR head and all applicable check results. Keep the merge/deployment gate separate from review readiness.

**Following handoff:** PR #284 may move to normal review once its verification record is synchronized. If review identifies code changes, rerun the applicable CI workflows on the new code head before approval. A production release still requires owner approval and the established single-production-deployment process.

---

## 2026-12-15 — Drive audit failure classification and scan-state accuracy (PRE-WORK / POST-WORK)

**Branch:** `fix/fcu-drive-audit-status-20261215`  
**Base:** `main` at `a11d84b024a77d5580d625c3117cb5257e9a20d5`.  
**Release candidate:** `0.54.0-beta.3`.  
**Roadmap:** Cycle 1 / P0 — read-only Google Drive security audit hardening.  
**Status:** Implementation committed to the isolated branch for review; local validation is blocked by the current execution environment's inability to resolve GitHub for a source checkout. No merge or production deployment.

### Pre-work plan

The deployed v0.54.0-beta.2 audit correctly recognizes legacy folder URLs, but the latest owner-run report exposed two presentation/diagnostic gaps: metadata failures are displayed as `NOT_SCANNED` even after a Drive request was attempted, and folder failures reuse a file-specific issue code. The current Drive response parser also discards the structured provider reason, preventing differentiation between app-specific authorization, missing/no-read-access and other permission failures.

**Planned scope**
1. Preserve the FCU-only administrator route, current-password confirmation, existing three-runs-per-15-minutes throttle, read-only inventory, GET-only Drive API calls, six-file/two-folder caps and shared concurrency of two.
2. Track whether a metadata request was actually attempted, whether metadata was read, whether the permission list completed, and whether the entire resource scan succeeded.
3. Distinguish `SCANNED`, `PARTIAL`, `FAILED` and `NOT_ATTEMPTED` states, and make inventory counts use those states rather than inferring attempts from list positions.
4. Parse Google's structured error reason internally and expose only four safe categories: `APP_NOT_AUTHORIZED_TO_FILE`, `NOT_FOUND_OR_NO_READ_ACCESS`, `PERMISSION_DENIED`, `OTHER_READ_FAILURE`.
5. Replace file-specific metadata/permission read issue codes with resource-neutral codes for both files and folders; never expose raw provider reason/message.
6. Keep all Drive access read-only. Do not grant/revoke permissions, change OAuth scopes, modify Prisma schema, create Neon branches, delete files, or alter environment variables.

**Target files**
- `src/lib/google-drive-audit-core.mjs`
- `src/lib/google-drive-audit-core.d.mts`
- `src/lib/google-drive-audit-details.ts`
- `src/components/GoogleDriveAuditRunner.tsx`
- `tests/google-drive-audit-runner.test.mjs`
- `package.json`, `package-lock.json`, `src/data/releases.json`
- `ROADMAP.md`, `docs/DEV_LOG.md`

**Acceptance checklist**
- [ ] Scan state and counts distinguish complete, partial, failed and not-attempted resources.
- [ ] Failure categories are derived from structured Drive API errors and restricted to the safe allowlist.
- [ ] Folder and file failures use resource-neutral issue codes.
- [ ] No raw provider errors, file/permission IDs, URLs, checksums or tokens are added to the browser response.
- [ ] Existing FCU admin/password/throttle controls and read-only/GET-only behavior are unchanged.
- [ ] Focused regression tests, TypeScript, lint and production build pass on a clean local Node 24 checkout.
- [ ] Required GitHub CI checks pass on the final PR head.
- [ ] No Neon query, branch, migration, seed, environment mutation, Vercel Preview, merge or production deployment occurs before approval.

### Post-work implementation

- `driveGet` now retains Google's structured error reason only on the in-memory Error object; the UI receives only a safe category from the strict allowlist.
- Scan metadata is tracked separately from permission-list completion. Report states are `SCANNED`, `PARTIAL`, `FAILED` and `NOT_ATTEMPTED`; attempted counts now count actual metadata requests.
- Added separate partial-scan counters for files and folders. Read-failure findings now use resource-neutral issue codes.
- The protected detail UI displays the sanitized failure category and an explicit partial-scan explanation.
- Added unit tests for category mapping and state mapping, plus regression assertions for neutral issue codes and output redaction.
- Updated the roadmap current-state paragraph and release metadata to `0.54.0-beta.3`. The footer version is derived from package metadata; its production build identifier remains the deployed Vercel commit SHA prefix and will be assigned only by the eventual approved deployment.

**Exact files changed:** `src/lib/google-drive-audit-core.mjs`, `src/lib/google-drive-audit-core.d.mts`, `src/lib/google-drive-audit-details.ts`, `src/components/GoogleDriveAuditRunner.tsx`, `tests/google-drive-audit-runner.test.mjs`, `package.json`, `package-lock.json`, `src/data/releases.json`, `ROADMAP.md`, `docs/DEV_LOG.md`.

**Database / environment / infrastructure:** no Prisma schema or migration; no database inventory query was run during development; no Neon branch, compute, seed or write operation; no environment variable or secret change; no Drive permission mutation; no OAuth scope change; no Vercel deployment was requested. Existing production runtime audit remains read-only and GET-only.

**Validation status and next-agent handoff**
- A local workstation run of `npm ci`, `npm run type-check`, `npm run lint` and `npm run build` was not performed. The assistant container has Node `v22.16.0`, SAGA requires Node `24.x`, and there is no local repository checkout. This remains explicitly recorded as **not run locally**.
- The owner subsequently approved the isolated GitHub Actions results as the verification substitute for this PR. On implementation commit `11a85315a01968f9b20e69f9283654b3a3c0a6c1`, all five workflows passed: runs `49469883845`, `49469883972`, `49469884154`, `49469883970`, and `49469883872`. The successful build runner used Node `v24.22.3`, performed clean dependency installation, type-check, lint, the configured test suite and Next.js production compilation. Where database-backed CI validation was needed, it used isolated PostgreSQL service containers, not Neon.
- This is an owner-approved **CI substitute**, not a claim that local commands were run. The verification-record commit changes only `docs/DEV_LOG.md`; it does not change the tested application source, dependencies, lockfile, Prisma schema or build scripts.
- Recheck applicable actions and the no-Preview condition on the final PR head. If any source or build-input file changes during review, rerun the relevant CI checks on that new code head before release.
- Review the sanitized error/status output and present the release summary for separate owner approval. Do not merge, deploy, revoke permissions, delete duplicates, or widen OAuth consent without explicit authorization.
- Following milestone: once audit status/error reporting is accepted, prepare a separate design/pilot gate for restricted Drive access on new uploads and verified legacy files. Do not combine that migration with this diagnostics fix.

---

## 2026-12-15 — FCU Google Drive audit diagnostics refinement (PRE-WORK / IMPLEMENTATION)

**Branch:** `ops/fcu-drive-audit-diagnostics-20261215`  
**Base:** production mainline commit `3e7555e0486c7a74f521c136290af31fbeadf43f`.  
**Release candidate:** `0.54.0-beta.1`.  
**Scope:** read-only refinement of the existing FCU administrator-only Drive audit. No ACL remediation, file migration, permission grant/revoke, OAuth scope change, schema change or data persistence.

### Approved work

1. Preserve the existing FCU-only, active-administrator, same-origin, current-password-confirmed and rate-limited route.
2. Preserve the six-file cap, two concurrent Drive requests, two permission pages per file, GET-only Drive API use and PostgreSQL read-only inventory transaction.
3. Show each provider `permissionDetails[]` entry separately, including its permission type, role, inherited boolean and whether an inheritance source reference was returned. Never expose the inherited source ID.
4. Fetch only the documented Drive `size`, `sha256Checksum` and `md5Checksum` metadata fields for content comparison. Prefer SHA-256 and fall back to MD5 when SHA-256 is unavailable. Compare the selected checksum plus size within the scanned set; return size and match count/status only, never raw checksum or file ID. A matching pair is a deduplication candidate, not permission to delete either file.
5. For unresolved links, return only sanitized URL diagnosis enums (protocol class, supported-host class, path class, parser category and whether an `id` query parameter exists). Never return or persist the original URL or extracted identifier.
6. Extend focused regression tests and update the roadmap, release manifest and footer version using the existing release scheme.

### Safety and validation gates

- All database inventory remains within `SET TRANSACTION READ ONLY`; no schema migration or Neon branch.
- Drive requests remain GET only; no permission create/update/delete calls and no new OAuth scopes.
- No detailed report persistence, export, email or external delivery.
- Confirm the strict allowlist excludes provider IDs, raw URLs, raw checksums, tokens and raw errors.
- Run the focused Drive audit suite, TypeScript, lint and production build through GitHub Actions; also require dependency-security and secret-scan checks.
- Do not create a Vercel Preview deployment. If all gates pass, merge as one mainline production release and verify READY, footer version/build SHA and route runtime errors.
- Do not change any of the six public sharing grants. Licensing review and the restricted-access pilot remain separate gates.

### Implementation results

Pending CI and production release. Append final PR, check and deployment results after the gates complete.

---

## 2026-12-15 — Restricted FCU Google Drive file-level audit report (POST-WORK)

**Branch:** `ops/fcu-drive-audit-details-20261215`  
**Base:** production mainline commit `70d7288999e3432aa7b92496f87100db95767ed9`.  
**Release candidate:** `0.53.0-beta.1`.  
**Status:** Merged as PR #280 and deployed to production as `0.53.0-beta.1`; production deployment `dpl_2JHZ6gM8aRQHrc6dYbn5JvCsoxLp` is READY. The user completed the restricted report review; no Google Drive permissions were changed.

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

## 2026-12-15 — One-time FCU Google Drive audit runner (POST-WORK)

**Branch:** `ops/fcu-drive-audit-runner-20261215`  
**Base:** `main` at `9d416dc390f20fc00dca90eb255dd16b95e93cce`.  
**Release candidate:** `0.52.0-beta.1`.  
**Status:** Merged as PR #279 at `70d7288999e3432aa7b92496f87100db95767ed9` and deployed as `0.52.0-beta.1` (production deployment READY). All five required workflows passed on the final PR head.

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

### Post-release verification

- PR #279 is merged and production deployment is READY at version `0.52.0-beta.1`; the page and API are available at `/manage/google-drive-audit`.
- The owner ran the aggregate-only audit on 15 December 2026. It scanned six distinct Drive file IDs successfully, reported six direct public permissions and two unresolved legacy class-material URLs, and recorded no read failures.
- PR #280 subsequently added the restricted browser-only file-level report and was deployed as `0.53.0-beta.1`. The detailed output showed six link-reader grants, owner permission entries, and two unresolved legacy activity links. No ACL changes were authorized or made.
- The next engineering step is read-only diagnostic refinement; do not revoke or edit any permission as part of these audit milestones.

---

## 2026-12-15 — Canonical Google Drive folder references (PRE-WORK / IMPLEMENTATION)

**Branch:** `fix/fcu-drive-folder-audit-20261215`  
**Base:** production mainline commit `d9aae422735959da70090305156963aa8c7c37ca`.  
**Release candidate:** `0.54.0-beta.2`.  
**Status:** Implementation prepared; validation, PR review and production release are pending.

### Approved scope

1. Correct parsing for canonical `/drive/folders/{id}` URLs, account-indexed `/drive/u/{n}/folders/{id}` URLs, and the exact legacy `#folders/{id}` form. Continue validating supported Google hosts and bounded identifier syntax.
2. Treat folder IDs as a separate resource class. Inspect no more than two explicitly referenced folders per run; do not allow them to consume or displace the six-file audit cap.
3. Reuse the existing owner connection, in-memory OAuth refresh, GET-only metadata/permission inspection and strict administrator detail allowlist. Never enumerate folder contents.
4. Keep files and folders in one shared concurrency queue capped at two simultaneous Drive calls. Keep the PostgreSQL transaction read-only and preserve the existing three-runs-per-15-minutes per-identity throttle.
5. Extend regression tests for canonical, indexed, legacy-hash, invalid-host and invalid-ID URLs, plus folder/file separation and scan limits.
6. Do not modify Google Drive permissions, add OAuth scopes, migrate schema, create Neon branches, persist audit results, or create a Vercel Preview deployment.

### Validation and release gates

- Run focused Google Drive tests, TypeScript, lint, production build/regression suite, dependency security and secret scan.
- Merge only after all five existing required workflow checks pass on the final PR head.
- If all gates pass, produce one mainline production deployment and verify READY, aliases, footer version/build SHA and audit route runtime health.
- Do not run a production audit as part of deployment verification; it would consume the user's limited audit runs.
- No public permission revocation, file deletion, or duplicate cleanup is authorized by this parser correction.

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

