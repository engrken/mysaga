# SAGA private R2 upload limits and orphan cleanup

**Reviewed:** 2026-12-30  
**Status:** manual storage maintenance only; no bucket policy, lifecycle rule, credential, or object was changed.

## Current application-side limits

| Upload path | Per-file limit | Additional bound |
|---|---:|---|
| Student assignment submissions to R2 | 3 MiB | Up to 40 attachments/links on an assignment submission |
| Teacher activity materials | 3 MiB | Same class activity attachment cap |
| LMS lesson attachments | 3 MiB | Same learning-item attachment cap |
| LMS quiz essay response attachments | 3 MiB | Up to 5 files and 10 MiB combined per essay response |
| Content Canvas images | 5 MiB | JPEG, PNG, WebP and GIF; separate image namespace |
| Class Chat attachments | 5 MiB | Per attachment |

The six presigned PUT handlers bind the validated Content-Length into the SigV4 signature, and attachment-finalization handlers perform a provider HeadObject verification before saving references. Signed PUT URLs are short-lived. These are per-file/per-record controls; a cross-tenant monthly byte quota or bucket-wide storage cap has not been verified from the application code reviewed.

## Orphan inventory and cleanup

The manual script, `scripts/cleanup-r2-orphan-objects.mjs`, inventories only the known current upload namespaces. It lists only the seven allowlisted prefixes, checks relational and JSON-backed references in read-only batches of at most 1,000 listed objects, requires a minimum seven-day age, and defaults to dry-run. The scan retains only the current object page, its reference set, and at most the explicitly bounded apply batch; it does not materialize every bucket object or every database reference in memory. Apply mode requires an explicit `--apply`, the exact bucket name via `--confirm-bucket`, the confirmation `--confirm-no-upload-writes=NO_ACTIVE_UPLOAD_WRITES`, and a maximum delete batch of 100 objects by default (hard maximum 1,000). Each candidate is checked against the database again immediately before deletion. If any provider delete fails, the script still prints the partial-result report but exits non-zero; reconcile that result before continuing or starting another batch.

The script requires the dedicated `R2_CLEANUP_DATABASE_URL` plus `R2_CLEANUP_DATABASE_ROLE`, which must exactly match the connected PostgreSQL role. It never falls back to `DATABASE_URL` or `MAIN_POSTGRES_PRISMA_URL`, and it forces `sslmode=verify-full` on that connection. Before listing any object or reading references, it verifies that the role is a login role but not a superuser, database/role creator, or replication role; has `BYPASSRLS` for complete cross-tenant visibility; has no granted role memberships; does not own the database, reference tables, or schema; can connect and use the schema but cannot create database/schema objects; has SELECT on every required table; and has no INSERT/UPDATE/DELETE/TRUNCATE/REFERENCES/TRIGGER privileges on those tables. All database inspection still runs in read-only transactions. The maintenance role must be provisioned separately by an authorized database owner; this script never creates roles or grants. If the role or table checks fail, both dry-run and apply stop before the R2 listing begins.

**Important race boundary:** PostgreSQL reference checks and an R2 object deletion cannot be committed atomically across the two services. A new attachment reference could otherwise race with the delete between the final database check and the provider call. Therefore apply mode must only be used during a reviewed maintenance window after all upload/finalization/attachment writes for the affected prefixes have been paused and the exact candidate report has been reviewed. Do not run apply while teachers or students are actively uploading or submitting. The seven-day age and second database check reduce risk; they do not replace the maintenance-window requirement.

Every dry-run report includes a versioned `candidateDigest`: an order-independent SHA-256 commitment to the complete orphan-candidate key set, additionally bound to the exact bucket name, minimum-age threshold, and maximum deletion batch. Changing any of these values requires a new reviewed dry run. It does not print object keys or student/tenant file paths. Review the report counts and copy the digest. Apply mode rescans the bucket and recomputes the digest; it refuses to call the provider delete API when the candidate set differs from the reviewed dry run. The digest covers the complete candidate set, even when `--max-delete` retains only the first bounded batch. After an apply batch, run a new dry-run and review its new digest before another batch.

This check prevents applying against a changed inventory; it does not close the cross-service race between the final database reference check and R2 deletion. The separate pause-writes maintenance window and per-object reference recheck remain mandatory.

Example dry run:

```bash
node --experimental-strip-types scripts/cleanup-r2-orphan-objects.mjs
```

Example destructive invocation (do not run without an approved storage review):

```bash
node --experimental-strip-types scripts/cleanup-r2-orphan-objects.mjs --apply --min-age-hours=168 --confirm-bucket=YOUR_EXACT_BUCKET_NAME --confirm-no-upload-writes=NO_ACTIVE_UPLOAD_WRITES --confirm-candidate-digest=PASTE_REVIEWED_64_CHAR_SHA256_DIGEST --max-delete=100
```

The prefix allowlist intentionally excludes unrecognized/legacy namespaces. Do not add a broad bucket lifecycle expiration rule to active attachment prefixes: active and abandoned uploads share those prefixes, and referenced student/teaching materials must remain available. If Cloudflare provides a lifecycle rule for a dedicated temporary prefix, use it only after all new upload flows write to that prefix and a separately reviewed finalize/promote step moves committed objects into permanent namespaces.

## Cloudflare R2 platform ceilings and token model

Cloudflare's published R2 platform limits are substantially above SAGA's application limits: up to 5 TiB per object, single-part upload up to 5 GiB, and multipart uploads up to approximately 4.995 TiB with up to 10,000 parts. SAGA does not use those platform ceilings as its policy; it remains capped at 3 MiB for ordinary attachments and 5 MiB for Content Canvas/Chat attachments. R2 documents unlimited object count and storage per bucket, so no finite bucket byte quota was verified from the provider's default limits.

R2 Object Read & Write API tokens can be scoped to one or more specific buckets and allow reading, writing and listing objects. The application upload/download path needs object read and write access; manual orphan inventory needs listing, and any approved deletion needs object-write/delete authority. Avoid Admin Read & Write tokens for the application because they also manage buckets and configuration. The actual SAGA token's scope must be inspected in Cloudflare; Vercel's environment-variable list cannot prove it is bucket-scoped.

Cloudflare documents a default seven-day lifecycle rule that aborts incomplete multipart uploads. Its object lifecycle rules can also expire objects or transition storage classes by prefix. Do not add expiration to SAGA's active attachment prefixes because active and abandoned complete objects coexist there. The actual bucket lifecycle configuration still requires Cloudflare-side inspection; do not assume the provider default has not been customized.

Official references (checked 2026-12-26):
- R2 platform limits: https://developers.cloudflare.com/r2/platform/limits/
- R2 authentication and bucket-scoped token permissions: https://developers.cloudflare.com/r2/api/tokens/
- R2 object lifecycle behavior and prefix rules: https://developers.cloudflare.com/r2/buckets/object-lifecycles/

## 2026-12-30 — maintenance-tool hardening (source only)\n\nThe orphan inventory now checks each paginated R2 object page against the database reference set in a read-only batch. Memory use is bounded by the 1,000-object S3 page and the configured apply cap (maximum 1,000 retained candidates), rather than all old objects and all database keys. The maintenance connection now requires `R2_CLEANUP_DATABASE_URL`; it will not accidentally reuse the application's generic `DATABASE_URL`, and TLS verification is forced to `verify-full`. No database query, Neon resource, R2 listing/deletion, credential, bucket setting, workflow, test, build, or deployment was used or changed for this source update.\n\n## Operational blockers and review notes

- The Vercel environment inventory currently exposes Production and Preview R2 endpoint/access-key variables, but did not list `R2_BUCKET_NAME`. The script and app fail closed until the owner confirms the exact bucket name and adds the matching server-only variable. The dedicated maintenance URL (`R2_CLEANUP_DATABASE_URL`) and `R2_CLEANUP_DATABASE_ROLE` must also be supplied explicitly for a dedicated, verified read-only cross-tenant maintenance principal.
- The R2 credentials were configured as secrets. Do not retrieve or print their values. Confirm the Cloudflare API token is limited to the intended bucket and has only the required ListBucket access for the allowlisted prefixes and DeleteObject access for the manually approved cleanup task.
- Cloudflare bucket-level size limits, lifecycle configuration, retention policy, public-access state, and token scope cannot be verified through the connected Vercel/GitHub integrations. They require a Cloudflare-side read-only review.
- No automatic cron, scheduled workflow, or background cleanup is added. No object was listed or deleted during this source change.


## 2026-12-31 — non-decrypted Vercel environment metadata

A targeted metadata read (without requesting decrypted values) confirms Production and Preview entries exist for `R2_ENDPOINT`, `R2_ACCESS_KEY_ID` and `R2_SECRET_ACCESS_KEY`. It does not establish their correctness, bucket scope or provider permissions. The SAGA Vercel environment response was capped at 101 entries and was not a complete inventory; `R2_BUCKET_NAME` presence remains unresolved. No Cloudflare credential, endpoint value, bucket setting, Neon resource or R2 object was accessed or changed. The exact bucket, bucket-scoped token permissions, public-access setting, lifecycle/retention/versioning and finite storage controls remain Cloudflare-side review items.

## 2026-12-31 reference-coverage regression

The cleanup reference inventory was checked against the current Prisma schema:

- Direct `fileKey` holders: `ClassActivityAttachment`, `ActivitySubmission`, `ActivitySubmissionFile`, `LmsLessonAttachment`, and `ClassChatMessage`.
- JSON-backed references: `ActivitySubmission.files` and `LmsQuizResponse.studentAnswerJson.attachments`.
- Content Canvas keys use the existing `LmsLessonAttachment` and `ClassActivityAttachment` rows; they do not introduce a separate content-image reference table.

A source regression now discovers Prisma models with direct `fileKey` fields and requires the reference query to cover each one, plus both JSON attachment stores and both Content Canvas prefixes. This is intended to fail when a future schema adds a persistent R2 reference without extending the cleanup inventory.

This does not authorize cleanup execution. No SAGA Neon database, R2 bucket, object, credential, lifecycle setting or upload path was accessed or changed. The regression remains unrun under the consolidated-validation plan.

## 2026-12-31 — R2 conditional-delete capability boundary

Cloudflare's current [R2 S3 conditional operations](https://developers.cloudflare.com/r2/api/s3/conditional-operations/) documentation lists conditional headers for `CreateMultipartUpload`, `CompleteMultipartUpload`, `CopyObject`, and `PutObject`; it does not list `DeleteObject`. AWS S3's `DeleteObject` API documents an `If-Match` request field, but that AWS capability must not be assumed to be supported by the R2 S3-compatible endpoint.

Accordingly, the orphan-cleanup script does not claim an atomic ETag-conditional delete. The cross-service race remains: a DB reference check cannot be committed atomically with an R2 deletion. Apply mode must stay limited to the documented maintenance window with affected upload/finalization/reference writes paused, reviewed candidate output, a final read-only reference recheck, and a bounded deletion batch. Do not weaken these controls based on an assumed `If-Match` delete precondition.


## 2027-01-01 — destructive parameters bound to the reviewed digest

The candidate digest now also binds the exact R2 bucket, minimum-age threshold, and maximum delete batch in addition to the complete order-independent candidate-set accumulator. An apply invocation that changes any of these parameters cannot reuse the prior dry-run digest. A pure unit regression verifies that changing any bound value changes the digest and that out-of-range batch limits are rejected. No R2 listing/deletion, database operation, credential access, workflow, merge, or deployment was performed for this change.
