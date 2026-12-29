# SAGA private R2 upload limits and orphan cleanup

**Reviewed:** 2026-12-26  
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

A new manual script, `scripts/cleanup-r2-orphan-objects.mjs`, inventories only the known current upload namespaces. It lists only the seven allowlisted prefixes, cross-checks relational references and JSON-backed quiz/submission attachment references, requires a minimum seven-day age, and defaults to dry-run. Apply mode requires an explicit `--apply`, the exact bucket name via `--confirm-bucket`, the confirmation `--confirm-no-upload-writes=NO_ACTIVE_UPLOAD_WRITES`, and a maximum delete batch of 100 objects by default (hard maximum 1,000). Each candidate is checked against the database again immediately before deletion.

The script requires `DATABASE_URL` plus `R2_CLEANUP_DATABASE_ROLE`, which must exactly match the connected PostgreSQL role. It deliberately does not fall back to `MAIN_POSTGRES_PRISMA_URL`. Before listing any object or reading references, it verifies that the role is a login role but not a superuser, database/role creator, or replication role; has `BYPASSRLS` for complete cross-tenant visibility; has no granted role memberships; does not own the database, reference tables, or schema; can connect and use the schema but cannot create database/schema objects; has SELECT on every required table; and has no INSERT/UPDATE/DELETE/TRUNCATE/REFERENCES/TRIGGER privileges on those tables. All database inspection still runs in read-only transactions. The maintenance role must be provisioned separately by an authorized database owner; this script never creates roles or grants. If the role or table checks fail, both dry-run and apply stop before the R2 listing begins.

**Important race boundary:** PostgreSQL reference checks and an R2 object deletion cannot be committed atomically across the two services. A new attachment reference could otherwise race with the delete between the final database check and the provider call. Therefore apply mode must only be used during a reviewed maintenance window after all upload/finalization/attachment writes for the affected prefixes have been paused and the exact candidate report has been reviewed. Do not run apply while teachers or students are actively uploading or submitting. The seven-day age and second database check reduce risk; they do not replace the maintenance-window requirement.

Example dry run:

```bash
node --experimental-strip-types scripts/cleanup-r2-orphan-objects.mjs
```

Example destructive invocation (do not run without an approved storage review):

```bash
node --experimental-strip-types scripts/cleanup-r2-orphan-objects.mjs --apply --min-age-hours=168 --confirm-bucket=YOUR_EXACT_BUCKET_NAME --confirm-no-upload-writes=NO_ACTIVE_UPLOAD_WRITES --max-delete=100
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

## Operational blockers and review notes

- The Vercel environment inventory currently exposes Production and Preview R2 endpoint/access-key variables, but did not list `R2_BUCKET_NAME`. The script and app fail closed until the owner confirms the exact bucket name and adds the matching server-only variable. The maintenance database URL and `R2_CLEANUP_DATABASE_ROLE` must also be supplied explicitly for a dedicated, verified read-only cross-tenant maintenance principal.
- The R2 credentials were configured as secrets. Do not retrieve or print their values. Confirm the Cloudflare API token is limited to the intended bucket and has only the required ListBucket access for the allowlisted prefixes and DeleteObject access for the manually approved cleanup task.
- Cloudflare bucket-level size limits, lifecycle configuration, retention policy, public-access state, and token scope cannot be verified through the connected Vercel/GitHub integrations. They require a Cloudflare-side read-only review.
- No automatic cron, scheduled workflow, or background cleanup is added. No object was listed or deleted during this source change.


## Lifecycle API replacement hazard (checked 2026-12-29)

Cloudflare's bucket lifecycle `PUT` endpoint replaces the complete lifecycle ruleset. Rules omitted from the request are removed, including the default rule that aborts incomplete multipart uploads after seven days. Do not submit a partial lifecycle payload or add an expiration rule without first retrieving and preserving the full current ruleset, including the incomplete-multipart abort action. An accidental replacement can silently remove that cleanup safeguard or change object retention.

The actual SAGA bucket lifecycle configuration remains unverified. No Cloudflare lifecycle API call or bucket mutation was made during this review. The current policy remains: do not expire completed objects in active attachment prefixes; use a dedicated temporary prefix only after a separately reviewed upload/finalize/promote design exists.

Provider references:
- https://developers.cloudflare.com/api/r2/buckets/lifecycle/methods/replace/
- https://developers.cloudflare.com/r2/buckets/object-lifecycles/
