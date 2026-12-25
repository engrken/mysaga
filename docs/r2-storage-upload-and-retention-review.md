# SAGA R2 Upload, Download and Retention Review

**Snapshot:** current `main` code reviewed 2026-12-25; fixes are on unmerged branch `security/r2-upload-cleanup`.
**Important:** values below are application-enforced route limits, not Cloudflare bucket-wide policy limits.

## Upload path matrix

| Upload class | Route | Application cap | Presigned PUT validity | Server-side confirmation |
| --- | --- | ---: | ---: | --- |
| Student assignment submission | `src/app/api/submissions/upload-url/route.ts` | 3 MiB/file | 15 min | Submission route checks object HeadObject length and exact MIME type before saving the database reference; key must match assignment + student prefix. |
| Teacher activity material | `src/app/api/teacher/activities/attachment-upload-url/route.ts` | 3 MiB/file | 15 min | Teacher activity save path checks stored object metadata and key ownership before persisting. |
| LMS lesson attachment | `src/app/api/lms/classes/[classId]/lesson-upload-url/route.ts` | 3 MiB/file | 15 min | Lesson/activity save path checks stored object length, MIME type and class/teacher key prefix. |
| Quiz essay response | `src/app/api/lms/quizzes/[id]/response-upload-url/route.ts` | 3 MiB/file; max 5 attachments; 10 MiB total per answer | 15 min | Save route verifies each object's exact length/type and attempt/student prefix; it recomputes the aggregate against supplied attachments. |
| Class-chat attachment | `src/app/api/class-chats/[subjectId]/attachments/upload-url/route.ts` | 5 MiB/file | 5 min | Message route verifies the saved subject/user key prefix, filename/type policy, exact object length and exact Content-Type. The unmerged hardening branch rejects missing Content-Type rather than treating it as optional. |
| LMS content-canvas image | `src/app/api/lms/classes/[classId]/content-images/route.ts` | 5 MiB/file | 10 min | Route validates the content-image key, metadata and object presence; the image-serving route checks object size/type and the configured 5 MiB ceiling. |

Presigned uploads bind `ContentLength` and `ContentType` into the signed PUT request. A client-side size/type check is not trusted as the authorization boundary; the final database save rechecks the object metadata and its relation to the authenticated school/class/student/attempt.

## Replacement and orphan cleanup already present

- Teacher activity replacement tracks prior R2 object keys and unused inline-image keys, and deletes only after the database transaction commits.
- Content Canvas exposes an explicit delete path for an unused pending image. It derives the storage key from the authenticated teacher, class, purpose and UUID, and refuses deletion if either supported attachment table already references that key.
- Student assignment submission saves now collect only R2 keys that pass the authenticated assignment/student prefix check. If later attachment validation or the final save transaction fails, the route checks both the legacy submission key and normalized attachment table before attempting deletion. When the database cannot confirm reference state, it retains the object.
- Class-chat message persistence and metadata failures also invoke a reference-aware cleanup check before deletion.
- Assignment submission and quiz-response storage use owner/parent key prefixes and saved database relationships. The current quiz-answer hardening branch now reconciles the prior response's attachment references against every persisted response in the same attempt, then deletes only no-longer-referenced prior keys after the answer transaction commits.
- Class Chat verifies an uploaded object before saving its message. The current hardening branch also requires exact stored Content-Type equality. These immediate cleanup checks are best-effort reference checks, not a durable upload-intent ledger that serializes every concurrent retry. There is not yet one generic, scheduled stale-upload scanner that accounts for every active form/upload intent across all prefixes.

## Quotas and lifecycle observations

- Per-file and per-quiz-answer limits exist as documented above.
- No universal per-user/day byte quota, per-school total-storage quota, bucket-wide quota or aggregate account download quota was identified in these route handlers. Rate limits found on message sending do not constitute an upload-byte quota.
- Signed download URLs found in the inspected private file paths expire after 180 seconds. This is a short-lived access grant, not a download quota.
- The code review cannot establish Cloudflare R2 lifecycle, object versioning, retention, public-access, CORS, account-level storage caps, backup or restore policy. Those settings require Cloudflare account/bucket read access and must be exported as evidence before relying on them.
- The project-level Vercel environment inventory contains `R2_ENDPOINT`, `R2_ACCESS_KEY_ID`, and `R2_SECRET_ACCESS_KEY` for Production and Preview. `R2_BUCKET_NAME` was not visible in that project-level inventory. It may be provided through a shared environment variable; the available Vercel inspection did not expose a list of shared variable IDs. Verify the effective Production value by key name without decrypting or printing secret values.
- `BLOB_READ_WRITE_TOKEN` is a separate Vercel Blob credential, not an R2 credential. Vercel reports a readable-secret security issue on that variable; that is a configuration finding, not evidence that the token was compromised.

## Recommended next implementation chunk

1. Confirm the effective Production and Preview bucket names and whether they intentionally share a bucket. Record the bucket ID/account, region/jurisdiction, and separation model.
2. Obtain read-only Cloudflare evidence for bucket public access, CORS, object versioning/retention, lifecycle rules, and the exact permissions of each R2 key.
3. Add a durable upload-intent ledger for every direct PUT: random intent ID, key, expected bytes, type, authenticated actor, tenant/class/parent, expiry, committed-reference time, and status.
4. After the database parent transaction commits, mark the intent committed. Failed/incomplete intents should expire only after a safety window and only if no live record references their key.
5. Reconcile keys against all attachment tables and active upload intents before deletion. Keep candidate generation separate from actual deletion; require a dry-run report, bounded batch size, and a retention window.
6. Add independent per-school storage accounting and per-user upload throttles only after defining the policy and avoiding unnecessary database hot paths.
7. Define separate lifecycle prefixes for temporary uncommitted objects and permanent student/teaching records. Never apply a blanket lifecycle expiry to assignment submissions, quiz answers or class-chat history.

## Operational rule

Do not delete object candidates solely because they are old or because a matching row was not found in one table. Reconcile every supported database reference and active intent first. Do not automatically change owner-managed Google Drive permissions as part of R2 cleanup.

## 2026-12-26 implementation status — durable upload-intent ledger

This section supersedes the earlier "Recommended next implementation chunk" items concerning the ledger, commit binding, and reference-aware cleanup. Source implementation is on `security/r2-upload-cleanup`; it is not released.

- Added `R2UploadIntent` with expected object metadata, authenticated actor/school/class context, presigned URL expiry, exact endpoint/bucket, lifecycle timestamps, retry state, and a legacy marker.
- Added legacy backfill for current database references in assignment submissions, submission attachments, class activity attachments, LMS lesson attachments, class chat messages, and quiz response JSON. Legacy rows are deliberately unpinned and will not be auto-deleted.
- All six signed-upload issuers record a new intent and use a shared 10-requests-per-minute per-account upload throttle.
- Assignment, teacher activity, LMS lesson, quiz response, and class-chat message persistence commit the intent in the same database transaction as the corresponding attachment/message reference.
- Replaced immediate route-level R2 deletes with a durable 24-hour cleanup queue. A manual `POST /api/cron/r2-upload-intents` endpoint supports bounded dry-run/apply batches; deletion is gated by both a dedicated `R2_UPLOAD_CLEANUP_SECRET`, `R2_UPLOAD_CLEANUP_ENABLED=true`, and an exact confirmation phrase.
- The route is not scheduled in `vercel.json`; deletion remains disabled by default. The code does not change Cloudflare bucket settings or access keys.

**Not closed:** bucket-wide settings and effective Production bucket identity still need Cloudflare/Vercel read-only evidence; historical unreferenced objects without database rows are outside the ledger backfill; universal school byte quotas and storage accounting are not implemented; ledger retention/archival is not yet defined. See `docs/r2-storage-upload-intent-runbook.md`.
