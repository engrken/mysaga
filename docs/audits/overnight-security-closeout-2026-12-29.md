# SAGA overnight security closeout — 2026-12-29

**Branch:** `security/overnight-closeout-20261229`  
**Base:** current `main` reviewed at `3b716912775d56ea42337b41dd620ca928196cc5`  
**Purpose:** implementation readiness and release-gate record. This is not a Production certification.

## Phase status matrix

| Phase item | Current status | Remaining gate |
|---|---|---|
| Next.js upgrade | Current main is on Next.js 16.5.3; no additional version bump identified in this review. | Run final build/test on frozen branch. |
| Vercel Node runtime | Project runtime and repository engine are Node 24.x. | No runtime change needed. |
| R2 upload-size enforcement | Six presigned PUT routes bind validated `ContentLength` and sign it. | Final validation and quota design. |
| R2 bucket configuration | **Blocked:** `R2_BUCKET_NAME` is absent from Vercel Production/Preview inventory. | Owner must confirm exact bucket name; provider token/bucket/lifecycle review unavailable. |
| R2 orphan cleanup | Dry-run-first, paginated, bounded, reference-aware and privilege-gated implementation hardened on overnight branch. | Tests not run; no R2/Neon execution; active-draft gate and exact bucket still required. |
| Account-wide session revocation | Implemented in Draft PR #416; test fixes isolated on a PR-head branch. | Migration not applied; rerun final checks only after freeze. |
| Authorization inventory | 11 high-risk paths reviewed. | 128 API handlers and nested side effects remain. |
| Quotas, lifecycle, recovery | Design/release gates documented. | Aggregate quotas, provider lifecycle review and restore rehearsal remain open. |

## Current implementation stack

- **Draft PR #416:** account-wide session revocation. The additive `User.sessionVersion` migration, JWT generation check, password-confirmed same-origin revocation route, account-scoped throttle, audit event and session-cookie clearing are implemented in source. Not merged, deployed or validated on the exact head.
- **Merged PR #356/#357/#360:** read-only database posture audit, selected transaction-local tenant-context paths, and dry-run-first R2 orphan cleanup utility. Their existence does not prove Production database role/RLS posture or Cloudflare bucket configuration.
- **R2:** six presigned PUT routes bind validated `ContentLength` and sign the content-length header. Finalization verifies stored objects. Orphan inventory streams eligible objects page-by-page and keeps a seven-day grace period, explicit namespace allowlist, fresh bounded per-page reference recheck and 1,000-delete ceiling. The dedicated BYPASSRLS maintenance role must be non-owner/non-superuser and is now rejected if it has persistent table write privileges, owns user relations/functions/types/extensions, can create in user schemas, can execute user-schema SECURITY DEFINER functions, or can write sequences. Cleanup has not been executed. The cleanup reference query includes `ClassActivityAttachment` and `LmsLessonAttachment`, the saved-content `fileKey` records used by Content Canvas images. Regression coverage explicitly keeps both `content-images/lms/` and `content-images/activity/` in scope and requires both attachment tables in the reference query. The inventory now processes eligible objects incrementally instead of retaining the entire bucket candidate list in memory.
- **Server Action census:** current-main code search found no application `"use server"` directive or dedicated Server Action module. Page-local mutation calls, callbacks, workers, nested writes and raw SQL remain in scope.

## Targeted authorization review completed

The following high-risk paths were opened on current main: login, registration, forgot/reset password, Google OAuth initiation/callback, profile password/security OTP, both cron routes and the student submission upload URL. Source controls observed include streamed body caps, rate limits, school/account scoping, same-origin OAuth redirect validation, constant-time cron bearer validation, bounded outbox dispatch and signed upload ContentLength.

This sample does not close the 128-handler review. Remaining high-priority groups include teacher/student/LMS writes, Class Chat, Google Drive and Chat provider side effects, tenant-management routes, download/finalization ownership, callbacks, nested writes and raw SQL. Each route still needs method, principal, school/object/parent predicate, transaction, side-effect and positive/negative test evidence.

## Session revocation security contract

- JWT generation is read from the persisted user row during normal session resolution.
- Missing legacy generation claims map to zero; malformed/negative values are rejected.
- Revocation requires current password, same-origin POST, a streamed 2 KiB body cap and identity-scoped throttling.
- The persisted generation increments conditionally in the school-principal transaction, and an audit event is inserted in that transaction.
- All previously issued sessions fail on their next authenticated request after commit; already-authorized in-flight requests are not forcibly aborted.
- Google OAuth/provider grants are separate and must be revoked with Google when required.
- The additive migration is not applied to Production; all-device revocation is not a Production capability yet.

## R2 storage and cleanup release gates

1. Obtain read-only confirmation of the actual bucket name, account/bucket scope of the access token, public-access configuration, versioning, lifecycle and retention.
2. Never expose or print access-key values. Confirm only credential identity/scope through provider metadata.
3. Read the complete lifecycle ruleset before any replacement. Cloudflare lifecycle PUT replaces the full ruleset; omitted rules can remove incomplete-multipart cleanup.
4. Do not apply completed-object expiration to active attachment prefixes.
5. Keep orphan cleanup dry-run-first, age-gated, prefix-allowlisted and reference-aware. Execute only with an explicitly restricted maintenance identity, exact bucket confirmation and an approved maintenance window.
6. Define and enforce aggregate tenant storage quotas and download budgets; per-file size limits do not establish a monthly or per-tenant quota.

## Vercel runtime and R2 environment review

- Read-only Vercel project metadata confirms the SAGA production project `faculty-grade-portal` uses Node `24.x`, matching SAGA `package.json`, and its configured default function region is `sin1`. The repository disables Git-triggered deployments; no deployment setting was changed.
- The Vercel environment-variable inventory exposes `R2_ENDPOINT`, `R2_ACCESS_KEY_ID` and `R2_SECRET_ACCESS_KEY` for Production and Preview, but **`R2_BUCKET_NAME` is absent** (and there are no hidden Production environment entries). `src/lib/r2.ts` requires this variable. Treat R2 upload/download/cleanup operations as configuration-blocked until the owner confirms the exact bucket name and adds it through an approved configuration change. Do not infer the bucket from the endpoint or expose credential values.
- Provider-side token scope, actual bucket public access, versioning, lifecycle rules, object lock/retention and multipart cleanup were not available through the inspected project metadata. These remain external release gates.

## Database and recovery boundary

- SAGA Neon CU usage is exhausted; no Neon query, branch, compute, role or migration work is permitted for this development cycle.
- Transaction-local tenant context is not a database isolation boundary by itself. Production RLS/FORCE RLS and runtime grant reduction remain disabled/unverified.
- The incident runbook exists; a successful restore/decryption/reconciliation rehearsal has not been recorded.
- Do not run the SAGA catalog audit against Neon while the CU limit is exhausted. Use source analysis and disposable local/test PostgreSQL only when final validation is authorized.

## Workflow and release boundary

- No CircleCI use.
- Do not manually dispatch or rerun GitHub workflows before the implementation freeze.
- Pushes to already-open PR #416 can automatically trigger pull-request checks. No further changes should be pushed to that branch before the coordinated validation window.
- Previous automatic checks are an exception, not final validation; they need triage in the final cycle.
- No production deployment, migration, R2 object mutation, credential rotation, paid service or merge is authorized by this note.

## Work still required before sign-off

1. Finish the route-by-route authorization matrix for all 128 handlers and their nested data/provider operations.
2. Reconcile inline/page-local database writes, callbacks, worker jobs, raw SQL and file lifecycle paths.
3. Complete aggregate upload/download quota design without touching R2 or Neon.
4. Obtain Cloudflare provider-side bucket/token/lifecycle verification.
5. Freeze the exact SAGA/CLEAR branch heads; run one coordinated test, lint, type-check, build and disposable PostgreSQL validation cycle; triage failures.
6. Review, merge and deploy only after the exact combined commits pass and the relevant production-sensitive gates are independently approved.

