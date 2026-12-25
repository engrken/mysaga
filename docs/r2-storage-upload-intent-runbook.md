# SAGA R2 Upload-Intent and Orphan-Reconciliation Runbook

**Status:** source implementation prepared on `security/r2-upload-cleanup`; migration not applied, cleanup not activated, and no reconciliation request has been run.

## Scope

The ledger covers all six private R2 presigned-upload families:

| Purpose | Upload issuer | Database reference |
| --- | --- | --- |
| Student assignment submission | `/api/submissions/upload-url` | `ActivitySubmissionFile` (legacy single-file key is also checked) |
| Teacher activity material | `/api/teacher/activities/attachment-upload-url` | `ClassActivityAttachment` |
| LMS lesson attachment | `/api/lms/classes/[classId]/lesson-upload-url` | `LmsLessonAttachment` |
| Quiz essay response | `/api/lms/quizzes/[id]/response-upload-url` | `LmsQuizResponse.studentAnswerJson.attachments` |
| Class chat attachment | `/api/class-chats/[subjectId]/attachments/upload-url` | `ClassChatMessage` |
| Content Canvas image | `/api/lms/classes/[classId]/content-images` | `ClassActivityAttachment` or `LmsLessonAttachment` |

Each newly issued intent records the actor, school, purpose, class/attempt scope, optional sub-context, file key, expected filename/type/bytes, signed URL expiry, bucket name, normalized R2 endpoint, and lifecycle status. Upload issuers share a per-account throttle of 10 uploads per minute. Existing per-file limits and server-side `HeadObject` checks remain in place.

## Lifecycle and safety

- `PENDING`: a signed PUT was issued; no database attachment reference has been committed yet.
- `COMMITTED`: the corresponding database reference and intent status were committed in the same Prisma transaction.
- `DELETE_PENDING`: an object was replaced, discarded, or became unused; it is not deleted yet.
- `DELETING`: a bounded reconciler claimed the intent under a row lock after the grace window and checked all reference stores.
- `DELETED`: the R2 delete request succeeded.
- `MANUAL_REVIEW`: the storage destination is not pinned (legacy rows) or does not match the current endpoint/bucket. Automatic deletion is disabled.

A 24-hour grace period is applied after the presigned PUT expiry for new objects. Replacement/discard candidates also receive a 24-hour delay. The reconciler checks all attachment tables plus quiz-response and legacy-submission JSON references immediately before deletion. The row lock serializes the recheck with the database transaction that commits an upload, so a delete claim prevents a competing save from committing that object reference.

R2 deletes happen only in the reconciler. Route-level replacement and discard handlers queue an intent rather than calling `DeleteObject` directly. Failed deletes return to a retry state with a delay. Batches are limited to five objects.

## Legacy and unknown objects

Existing database-referenced R2 objects are backfilled as `isLegacy=true`, without assuming which bucket or endpoint contains them. They are retained and become `MANUAL_REVIEW` if anyone queues them for cleanup. This avoids accidentally deleting production files if the active R2 bucket setting differs from the historical one.

This migration cannot discover old unreferenced objects that have no database row and predate the ledger. Those objects require an independently reviewed Cloudflare bucket inventory or object-listing report. Do not broaden R2 credentials or add a bucket-wide delete/list permission merely to make automatic cleanup convenient.

## Manual reconciliation endpoint

The route is `POST /api/cron/r2-upload-intents`. It is intentionally not added to `vercel.json` and has no automatic schedule.

Use a dedicated `R2_UPLOAD_CLEANUP_SECRET` of at least 32 characters; do not reuse `CRON_SECRET`. The route requires the bearer value of that secret. A dry-run request is the default:

```json
{ "apply": false, "limit": 5 }
```

A dry run reports examined, referenced, eligible, deferred, and manual-review counts. It does not issue object deletes.

Actual deletion requires both:
1. `R2_UPLOAD_CLEANUP_ENABLED=true` in the function environment; and
2. an explicit request body with the exact confirmation string:

```json
{
  "apply": true,
  "confirmation": "DELETE_UNREFERENCED_R2_UPLOADS",
  "limit": 5
}
```

Do not enable that flag until the production bucket/endpoint identity, live reference inventory, migration, and dry-run output have been reviewed. No environment value has been changed in this implementation.

## Disposable PostgreSQL migration rehearsal

A manual-only GitHub Actions workflow named **R2 upload-intent migration validation** builds a minimal legacy PostgreSQL fixture containing each source table and representative records. It applies the exact migration SQL and checks the expected reference rows, metadata/classification, unpinned legacy destinations, and exclusion of a non-R2 quiz attachment. The script only accepts the workflow's PostgreSQL container ID and refuses to use a database URL.

The workflow is `workflow_dispatch` only with `contents: read`; it is not part of default tests/builds and has not been dispatched. A successful rehearsal validates the backfill SQL against its fixture, not Production row counts, Prisma migration ordering, or the rest of the application schema. Production migration execution remains a separate release decision.

## Rollout order

1. Validate the additive migration on a disposable PostgreSQL instance.
2. Review migration backfill row counts and duplicates against a read-only Production snapshot; do not run destructive cleanup during rollout.
3. Apply the migration through the approved release procedure before deploying code that references `R2UploadIntent`.
4. Confirm the effective Production R2 endpoint and bucket by variable name only, without exposing secret values.
5. Inspect Cloudflare R2 public access, CORS, versioning, lifecycle/retention rules, key permissions, and account/bucket identity. Those settings were not available to this source-only implementation.
6. Deploy the application, then use the protected endpoint in dry-run mode only.
7. Keep automatic deletion disabled until dry-run reports are understood and reviewed. No blanket lifecycle expiry should be applied to student submissions, quiz responses, class materials, or chat history.

## Known limits not closed by this change

- A universal per-school storage quota, per-user daily byte quota, and account download quota are not implemented. The current safeguards are per-file caps plus the per-account upload request throttle.
- Cloudflare bucket-wide limits, public access, CORS, object versioning, lifecycle policy, backup/restore, and credential permissions remain unverified.
- Pre-ledger orphan objects with no database reference cannot be discovered by this table-backed reconciler.
- Ledger rows are retained after object deletion; a separate retention/archival policy is still needed before introducing any purge.
- Pending uploads issued before this code is deployed do not have an intent row and must be uploaded again if the new save endpoint cannot find their intent. Existing committed records are backfilled for compatibility, but old unreferenced uploads are not.
