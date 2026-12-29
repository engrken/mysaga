# SAGA R2 quota, access-rate and lifecycle design

**Date:** 2026-12-29  
**Status:** Design checkpoint only. No schema, database, R2 bucket, token, lifecycle rule, or production setting was changed.

## 1. Verified current controls

- Six private R2 presigned-PUT handlers enforce their existing per-file size limits, include the approved `ContentLength` in the signed request, and sign the `content-length` header.
- The current application limits are 3 MiB for ordinary lesson/activity/submission attachments and 5 MiB for Content Canvas images and Class Chat attachments.
- Finalization paths perform provider-side object metadata checks before linking the uploaded object to an application record.
- Download routes re-check current class/enrollment/message ownership before issuing short-lived private signed reads.
- The cleanup utility is manual, dry-run-first, prefix-allowlisted and bounded. It rechecks references immediately before deletion and requires a separately configured read-only cross-tenant maintenance database principal.
- Cloudflare R2 does not provide a finite default bucket byte quota. Per-file limits do not cap total bucket growth.

## 2. Missing control: aggregate storage accounting

There is no verified school-level or account-level R2 byte quota, rolling upload allowance, or aggregate attachment-count budget in the current source inventory. Do not describe per-file limits as storage quotas.

A safe quota implementation must be a database-backed reservation ledger, not a preflight sum followed by an uncoordinated upload:

1. Authenticate and authorize the uploader; resolve the owning school and object category on the server.
2. Validate declared bytes, MIME/category policy, attachment count and current parent ownership.
3. In one short school-scoped transaction, reserve the declared bytes and one upload slot using an idempotency key. Enforce the configured school/category cap atomically; concurrent requests must not over-reserve.
4. Issue a short-lived presigned PUT only after reservation succeeds. Bind exact `ContentLength`, content type and content disposition as today.
5. On finalization, HEAD the object and compare actual length, content type, expected key, reservation owner, school, parent and expiry. Convert the reservation to committed usage in the same transaction that links the attachment.
6. On failed/expired upload, release the reservation idempotently. A sweeper may release only expired, unfinalized reservations after a provider HEAD check; it must never delete a referenced object.
7. On attachment deletion/replacement, decrement committed usage only after the application record is safely detached and the object-deletion outcome is known. Keep retryable deletion tombstones so accounting does not drift on partial failures.
8. Reconcile ledger totals against provider inventory with a read-only, paginated, prefix-scoped job. Report discrepancies; do not auto-delete or silently rewrite committed usage.

## 3. Ledger invariants

A future schema should preserve these invariants:

- Every reservation has a unique opaque ID and idempotency key, school ID, uploader ID, category/prefix, declared bytes, creation time, expiry and terminal state.
- A reservation is counted against available capacity immediately, before the presigned URL is returned.
- State transitions are monotonic: `RESERVED → COMMITTED`, or `RESERVED → EXPIRED/RELEASED`; a terminal reservation cannot be committed later.
- Committed usage is attributable to a durable attachment record and exact object key. A unique object-key constraint prevents double accounting.
- The school/category limit is read and updated under a row lock or an equivalent atomic conditional update in the same tenant transaction.
- No client-supplied school ID, object prefix, quota, byte count after upload, or ownership field is authoritative.
- Storage accounting is separate from academic record retention. Removing an attachment must not erase required academic/audit history.

## 4. Upload and download abuse controls

- Preserve per-user/per-school rate limits for upload-URL issuance, finalization, discard and download authorization. Rate-limit by authenticated principal and operation; avoid IP-only controls that penalize shared campus networks.
- Bound outstanding reservations per principal and per school to prevent URL farming.
- Keep presigned PUT expiry short and never return a public object URL.
- Re-authorize every download at request time; do not treat possession of an attachment ID or old signed URL as continuing membership.
- Keep GET signed URLs short-lived. Avoid logging signed query strings or full object keys where they could reveal private data.
- Add bounded pagination and request throttling to any future storage-inventory/reconciliation endpoint. No public bucket listing.

## 5. Lifecycle and retention policy

- Keep active attachment prefixes private and do not apply blanket expiry to completed objects. Active and abandoned complete uploads share these prefixes.
- Retain the provider's incomplete-multipart abort rule (documented default: seven days) unless Cloudflare-side inspection shows a stricter safe configuration.
- Do not automatically expire completed objects based solely on age. Delete only after the owning application record is removed under an approved retention rule, references are rechecked, and the deletion is recorded.
- Preserve object metadata and deletion tombstones long enough to support retry and audit. Align final retention durations with participating-school records policy and legal/privacy obligations; no fixed universal duration is assumed here.
- Versioning, object lock, lifecycle rules, public-access configuration and actual API-token scope must be verified in Cloudflare before any change.

## 6. Configuration and rollout decisions still required

Do not invent quota numbers or silently impose a new storage cap. Before implementation, confirm:
- Whether the quota is per school, per subscription, or both, and how shared platform-owned content is attributed.
- The actual subscription entitlements and whether schools need a grace/overage policy.
- Separate limits for ordinary attachments, inline images and chat attachments.
- Whether a rolling upload-byte allowance is needed in addition to committed storage capacity.
- The operational owner and retention period for detached objects, audit metadata and reservation tombstones.

SAGA Neon is currently at its CU limit. Therefore this design must not be turned into a migration, live schema inspection, quota query, or database-backed implementation until the database budget is available and the schema/entitlement model has been reviewed. Source-only design work is safe; database work is explicitly deferred.

## 7. Acceptance criteria for the later implementation

- Two concurrent reservations at the quota boundary cannot exceed the cap.
- Replayed idempotency keys cannot double-reserve or double-commit.
- Oversized PUTs are rejected by the signed length and finalization metadata check.
- Expired, abandoned and missing-object reservations release capacity exactly once.
- A foreign-school user cannot reserve, finalize, reconcile or download another school's object.
- Attachment detach/delete failure cannot silently corrupt committed usage.
- Reconciliation is read-only and produces a reviewable discrepancy report.
- No cleanup or expiry process deletes an object while any live application record references it.
