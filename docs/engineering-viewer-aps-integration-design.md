# SAGA Portal — Autodesk Platform Services Integration Design

**Status:** Architecture proposal only — not implementation authorization  
**Roadmap:** Cycle 4, Phase B (DWG/DXF engineering viewer)  
**Tracking:** [Issue #307](https://github.com/engrken/mysaga/issues/307), parent [Issue #305](https://github.com/engrken/mysaga/issues/305)  
**Production baseline:** `cc70b385c534ad9322b1887534f0fd543566a0eb`, Vercel deployment `dpl_2bcR4Y5yX4sLMBqGU9ZyAxXqMTv3` (`READY`)  
**Application version:** `0.56.0-beta.1`

## 1. Decision summary

SAGA should use Autodesk Platform Services (APS) Model Derivative to create browser-viewable derivatives for authorized DWG/DXF lesson attachments, with Autodesk Viewer used only after SAGA has authorized the attachment.

The design's non-negotiable security decision is that **a browser-visible APS Viewer token is not the tenant authorization boundary**. Autodesk documents that a `viewables:read` token can read viewables across the app's APS-owned objects; it is not automatically restricted to one OSS object or bucket. SAGA therefore defaults to a server-side derivative proxy that re-authorizes every asset request against the signed-in SAGA user, school, class, attachment and derivative record. Direct Viewer token delivery is not accepted unless a future proof demonstrates per-attachment isolation and passes cross-tenant tests. See the Autodesk [Viewer proxy security guidance](https://aps.autodesk.com/blog/proxying-forge-viewer).

Phase B recommends an asynchronous pipeline:

1. SAGA authorizes an exact attachment ID using the existing lesson-access rules.
2. A durable job records the attachment fingerprint and requests source transfer.
3. A server-only integration streams the private source from R2 or Google Drive into an app-owned APS OSS bucket.
4. APS Model Derivative runs a translation job asynchronously.
5. APS sends `extraction.finished`; SAGA verifies the signed callback, correlates it to the job, then verifies the manifest.
6. SAGA marks a derivative ready only after the manifest and expected output are verified.
7. The Viewer loads through a SAGA-authorized proxy; every proxy request is checked against the active viewer session and the same attachment entitlement.

This is not a commitment to use Vercel for long-running conversion workers. The transfer/worker topology and Viewer proxy must pass a resource-feasibility proof under the existing Vercel Hobby and Neon constraints before implementation.

## 2. Current SAGA facts and boundaries

The current LMS attachment model is `LmsLessonAttachment`, with `id`, `lessonId`, `fileName`, `fileKey`, `fileUrl`, `driveFileId`, `storageProvider`, `fileType`, `fileSize` and `createdAt`. The record links through `LmsLesson` and `LmsActivity` to the class/subject and school. It does not currently contain APS translation state, an immutable content hash or a derivative manifest identifier.

The existing R2 lesson-attachment download route performs SAGA session and role checks, then checks lesson publication/availability, school, class ownership or student enrollment, and lesson prerequisite locks before reading a private object. The inline PDF/DOCX path currently materializes the object body as bytes. A CAD transfer must **not** reuse that whole-object buffering approach for large drawings: it needs a bounded, backpressure-aware stream and an explicit size/time limit.

The existing Google Drive lesson attachment flow validates the teacher's school/class ownership and checks SAGA app properties (`sagaSchoolId`, `sagaClassId`, `sagaTeacherId`) before associating a Drive file. A `webViewLink` is a user-facing open link, not an authorized conversion source. Conversion must resolve the persisted Drive file ID from the trusted attachment record, obtain the correct school/teacher Google connection server-side, re-check the SAGA ownership/access policy, and fetch file bytes through the authenticated Drive API.

Current constraints:

- R2 is used for smaller lesson files; larger teacher uploads use the existing Drive resumable-upload path. Do not inherit Drive's provider upload maximum as SAGA's CAD conversion size limit.
- Current engineering preview props are default-off and no current caller enables them.
- Existing private PDF byte-range and DOCX rendering behavior must remain unchanged.
- External shared links are not SAGA-owned attachment sources and are categorically excluded from APS conversion.
- Do not create a public source URL or grant `anyone:reader` access to make APS fetch a source.
- No new schema, migration, APS secret, storage mutation, provider call, paid usage, feature enablement or production deployment is part of this design.

## 3. Proposed sequence

```mermaid
sequenceDiagram
  participant U as Teacher / Student
  participant S as SAGA LMS
  participant DB as SAGA metadata
  participant W as Worker / transfer service
  participant A as APS OSS + Model Derivative
  participant H as SAGA webhook
  participant V as SAGA Viewer proxy

  U->>S: Open authorized lesson attachment
  S->>DB: Verify school, class, role, publish/availability, prerequisites
  S->>DB: Find or create job for immutable source fingerprint
  DB-->>S: Job state / existing derivative
  S-->>U: Queued or ready status (no provider credential)
  W->>DB: Claim job with lease
  W->>S: Resolve exact trusted attachment
  S-->>W: Private source stream after authorization
  W->>A: Upload source to private APS OSS
  W->>A: Submit asynchronous translation with workflow correlation
  A-->>H: extraction.finished callback
  H->>DB: Verify signature, persist/dedupe event, acknowledge
  W->>A: Fetch manifest and verify output
  W->>DB: Mark derivative ready
  U->>V: Load model using SAGA viewer session
  V->>DB: Re-check session, user and derivative/attachment binding
  V->>A: Fetch only authorized derivative asset
  A-->>V: Stream derivative bytes
  V-->>U: Stream authorized asset
```

### 3.1 Authorization must precede every source read

The browser may submit only an attachment ID to a SAGA endpoint. The server resolves the source provider, R2 key or Drive file ID, class, school and owner from the database. Reject client-supplied provider URLs, R2 keys, Drive links, APS bucket/object keys, URNs and file paths as authority.

Authorization must be identical to or stricter than the existing authenticated attachment download route:

- User session must be active and role must be the supported `TEACHER` or `STUDENT`.
- Teacher must own the class/subject and attachment must belong to that class and school.
- Student must be enrolled in the correct school/class, and the activity/module/lesson must be published and available at the current time.
- Existing locked-lesson prerequisite rules continue to apply.
- Cross-tenant, external-link, missing-record, unsupported-storage and mismatched attachment states fail closed.
- Re-check authorization when creating a viewer session and on every proxy asset request; a previously valid session does not survive enrollment removal, lesson unpublish, class reassignment or tenant suspension automatically.

For Google Drive, use the exact stored Drive file ID from the authorized attachment plus the tenant/teacher Drive connection. Verify SAGA app properties and current file ownership metadata; do not use `webViewLink` or an arbitrary URL. For R2, resolve the exact private `fileKey` from the authorized attachment and stream with the server-side R2 client.

## 4. APS resources, token scopes and Viewer boundary

Keep separate server-side credentials/functions by responsibility. Do not create one general-purpose token helper and pass its result to arbitrary code.

| Operation | APS permission indicated by current docs | Design boundary |
|---|---|---|
| Create the app-owned OSS bucket | `bucket:create` | One-time operator-controlled setup; never a request-time action. |
| Obtain an OSS signed upload URL and complete upload | `data:write` + `data:create` | Server-only; signed URL and upload key never reach the browser. Autodesk documents a 2-minute default signed URL and requires completion even for a single-part upload. |
| Create translation job and fetch its manifest | `data:read` + `data:write` | Server-only conversion worker. Do not expose this token to the Viewer. |
| Create/manage Model Derivative webhook | `data:read` + `data:write` in the current APS tutorial | Operator-controlled integration setup/health path. Webhook secret token is separate from OAuth credentials. |
| Read Viewer derivatives | `viewables:read` | Do not return this token to the browser by default. Proxy the derivative requests and keep the APS token on the server. |

Autodesk's OAuth documentation describes `viewables:read` as the Viewer scope and also documents a resource-scoped `data:read:<URN>` scope. Do not assume the resource-scoped data permission is a drop-in replacement for Viewer authorization; verify it against the current Viewer SDK and API endpoint requirements before considering it.

**Viewer isolation rule:** the default implementation must configure the Viewer to use a SAGA proxy endpoint (Autodesk documents a custom Viewer endpoint with `shouldInitializeAuth: false`) and must not send a general app-level token to the browser. The proxy must:

- Require an authenticated SAGA session and an unexpired, opaque viewer-session record bound to one user, school, attachment, source fingerprint and derivative.
- Ignore any browser attempt to substitute a different bucket, object URN, derivative URN or upstream hostname.
- Map the requested asset path to the derivative bound to that viewer session; allow only the HTTP methods, path patterns, headers and range behavior proven necessary by the SDK.
- Reject traversal, absolute URLs, alternate hosts, encoded path tricks and requests for another attachment/tenant.
- Stream upstream responses with backpressure; preserve the headers/range semantics needed by the Viewer without buffering multi-megabyte files in memory.
- Keep OAuth token, client secret, APS signed URLs and management/translation scopes server-side.
- Expire sessions promptly and re-check school/class/lesson/role eligibility rather than relying solely on a cached browser token.

Autodesk's published proxy guidance specifically warns that a `viewables:read` token is not restricted to a single object/bucket. That is why a direct token is not an acceptable default for SAGA's multi-school tenant model: https://aps.autodesk.com/blog/proxying-forge-viewer.

Vercel announced WebSocket support for Functions as generally available on 20 October 2026, but WebSocket connections still follow Function invocation limits and pricing. This does not prove that the Viewer proxy fits SAGA's Hobby plan. The implementation spike must test the actual Viewer network behavior (including any WebSocket, range, metadata and asset requests), concurrent viewers, invocation duration, memory, bandwidth and request costs. If a safe proxy cannot be delivered within the current plan and resource envelope, keep CAD preview disabled; do not fall back to a broad browser token or silently upgrade the plan.

## 5. Private APS source staging and translation

### 5.1 Bucket and object handling

- Provision an APS bucket only after separate owner approval and confirmation of the APS account/team, API enablement, region and cost model.
- Use an app-owned private OSS bucket; never make it public.
- Use random opaque object keys. Do not encode student names, student numbers, school names, class codes, original filenames or other personal data into the bucket key.
- Use a distinct environment/bucket namespace for approved production versus any separately approved test application. Do not mix tenant objects between unrelated APS apps.
- Keep the original SAGA source as canonical. The APS object is a temporary processing copy, not a new source of truth.
- The OSS bucket retention policy is selected at bucket creation and cannot later be changed. APS documents `transient` (24 hours), `temporary` (30 days) and `persistent` (until deletion/account lifecycle). Proposed default for source staging is `temporary`, with explicit early deletion after translation/validation and a 30-day expiry as a safety net. This remains an owner decision before bucket creation; do not create a bucket in Phase B.

### 5.2 Streaming upload

1. Claim a conversion job with a bounded lease.
2. Re-authorize and resolve the exact attachment on the server.
3. Check the configured SAGA CAD byte limit before opening the source stream.
4. Stream R2/Drive bytes with backpressure into a controlled upload process; compute a SHA-256 digest during transfer. Never download the entire file into a Node.js buffer.
5. Enforce content-length, actual streamed-byte, duration and abort limits; reject if source metadata changes during transfer.
6. Request an APS signed S3 upload URL server-side with the shortest practical expiry. Autodesk's default is two minutes; the upload must start before expiry, and the completion operation is required even for a single signed URL. If an upload expires, obtain a new URL using the same upload key rather than creating a duplicate upload.
7. Keep the signed URL, upload key and APS credentials out of logs, client responses and analytics.

The first implementation should have a conservative size limit determined by a dedicated transfer test, not by the provider maximum. Large files that exceed the tested limit keep the existing native-download fallback.

### 5.3 Translation and file references

- Query APS `GET /formats` at integration activation and cache the supported-format response with a bounded freshness window. The documentation table currently lists DWG and DXF outputs including SVF2, SVF, F3D and Thumbnail, but Autodesk explicitly identifies `GET /formats` as the up-to-date source. Prefer SVF2 only when the live endpoint supports it for the specific source.
- Submit a Model Derivative translation job asynchronously and persist the returned job correlation/URN before acknowledging work as submitted.
- Create the `extraction.finished` webhook before submitting jobs. Use the same environment workflow ID in the webhook's `scope.workflow` and the job's `misc.workflow`; the documented workflow ID is at most 36 characters and uses alphanumeric characters/hyphens.
- Do not set `x-ads-force: true` in normal submission or retry logic: Autodesk documents that this deletes the existing manifest and all derivatives. Default behavior (`false`) reuses the manifest and creates missing derivative formats.
- For the first release, support a self-contained DWG/DXF only. If a teacher submits a ZIP package, require one explicit root filename and validate every member. Do not resolve arbitrary external URLs, absolute paths, network shares or undeclared XRefs. Multi-file references require a later approved design that binds every referenced file to a separately authorized SAGA attachment or to the exact teacher-uploaded package.
- A callback or successful job submission is not enough to display the Viewer. Fetch the manifest and verify its final success state, expected output type, viewable node and derivative availability first.

## 6. Webhook delivery and failure recovery

Use APS `derivative / extraction.finished` as the primary completion signal; it fires when a job reaches a terminal state, including failure. The callback payload's `payload.Payload.status` must be inspected. A callback reporting completion is not proof that translation succeeded.

Callback requirements:

1. Register the webhook first and store its expected hook ID and environment workflow ID.
2. Read the raw request body bytes and validate `x-adsk-signature` using the separately configured webhook secret and HMAC-SHA1 as specified by APS. Compare signatures in constant time. Reject missing/malformed/invalid signatures before trusting or parsing the event.
3. Verify webhook ID, system, event and workflow ID against the configured values.
4. Persist the small callback event/delivery record (or durable queue message) and acknowledge with 2xx quickly. Do not fetch a large manifest, translate, or proxy derivative bytes in the callback request.
5. Use `x-adsk-delivery-id` for delivery tracking and make the job transition itself idempotent as well; correctness must not depend on an event arriving exactly once.
6. A separate worker fetches the manifest, checks URN and job correlation, validates successful derivative output, and atomically advances the state.
7. On failure, record a safe failure code and keep the original attachment downloadable. Never return APS exception text, secret-bearing headers or internal URNs to an ordinary student response.

APS documents at-least-once delivery, a 2xx acknowledgement within seven seconds, up to eight retries over 48 hours for one failed event, and webhook deactivation after five consecutive event failures. Build webhook health visibility, operator alerting and a reactivation/reconciliation procedure. A once-daily reconciliation may detect jobs with missing callbacks, but it is a backstop, not the normal completion loop.

Do not implement tight API-route polling, recursive timers or long-lived request waits. Do not assume Vercel Cron's legacy behavior will be the right future scheduler: Vercel's 16 December 2026 notice says Cron Jobs are a legacy feature and recommends Vercel Schedules for new tasks. Hobby cron jobs are limited to at most once per day; any new schedule/worker capability and its plan limits must be verified before use.

## 7. Proposed durable state and idempotency (no schema change in this phase)

The current `LmsLessonAttachment` record has no derivative/job state. A later implementation may add a separate conversion record linked to the attachment, but only after its lifecycle and query cost are reviewed. Proposed fields:

- Internal job ID and unique attachment relation.
- Source fingerprint: provider, immutable provider revision/ETag where reliable, byte length, MIME, computed SHA-256 and pipeline/profile version.
- APS source bucket/object reference and encoded source URN, stored only server-side.
- APS manifest/derivative identity and selected output profile.
- State, attempt count, next-attempt time, lease owner/expiry, created/updated/submitted/completed timestamps.
- Safe provider error category/code, not raw credentials or potentially sensitive full messages.
- Retention/cleanup state and requested deletion timestamp.
- Optional webhook delivery/inbox correlation data with dedupe keys.

Suggested unique idempotency key:

`(attachmentId, sourceFingerprint, outputProfileVersion)`

If the same attachment is opened repeatedly while the same fingerprint is queued, translating or ready, return the existing job/derivative. If source content or relevant metadata changes, the new fingerprint creates a new job; previous derivatives become eligible for a controlled cleanup after active viewer sessions expire.

Suggested state machine:

```text
QUEUED
  -> SOURCE_STAGING
  -> TRANSLATION_SUBMITTED
  -> TRANSLATING
  -> MANIFEST_VERIFY
  -> READY

SOURCE_STAGING / TRANSLATION_SUBMITTED / TRANSLATING
  -> RETRYABLE_FAILED -> QUEUED

Any nonterminal state
  -> PERMANENT_FAILED
  -> CANCELLED

READY / PERMANENT_FAILED / CANCELLED
  -> CLEANUP_PENDING
  -> DELETED
```

Use atomic claim/lease transitions and bounded retries with backoff/jitter. Classify failures:

- Retryable: 429 with `Retry-After`, transient network/5xx, temporary provider outage, incomplete manifest still processing.
- Permanent until source/configuration changes: unsupported format, corrupt package, invalid source, translation terminal failure, prohibited/oversized file, missing reference.
- Operator intervention: webhook inactive, credentials invalid/expired, account entitlement or rate sheet change, repeated quota exhaustion.

When a job submission times out after the request may have reached APS, do not blindly submit another job. First query the existing manifest using the already-uploaded object identity; reconcile the result, then decide whether a controlled resubmit is necessary. Do not use force translation in automatic retry. The state machine must support cancel/delete idempotently and ensure a stale worker cannot overwrite a newer attachment fingerprint.

## 8. Retention, deletion and offboarding

Treat three layers independently:

1. **SAGA original:** R2/Drive remains the canonical source under existing SAGA retention and ACL rules. APS cleanup must never delete or modify the original.
2. **APS OSS staging object:** temporary copy. Delete after source processing is no longer needed and use the bucket's selected automatic expiry as a safety net. Reconcile and delete abandoned partial uploads.
3. **APS derivatives/manifest:** keep only while the attachment and tenant entitlement remain valid and the approved derivative retention window is active. APS manifest deletion removes all derivatives for that source URN; therefore perform it only after checking that no active conversion/viewer session depends on that manifest.

Deletion triggers to design: attachment replacement or deletion, class/lesson deletion, tenant offboarding, school feature disable, source permission revocation, retention expiry and owner support request. Use a grace period for active viewer sessions, a durable cleanup job, and a final verification step. Cleanup failures stay visible and retryable; no silent orphaning.

Proposed starting policy (owner review required before implementation): staging source copies deleted immediately after manifest verification unless a retry requires them; otherwise 30-day OSS temporary expiry. Derivatives receive a separately approved idle-retention period and are deleted via manifest only after all dependent sessions are expired. No APS bucket policy or retention setting has been created.

## 9. Cost, quotas and kill switch

Autodesk's current published product-details page lists Model Derivative monthly included usage of 20 complex jobs, 60 simple jobs and 300,000 basic interactions, with paid token rates above those included quantities. This table is not a promise that SAGA's Autodesk account is eligible for those included units: verify the exact developer team, linked Autodesk products, current regional rate sheet, classification of SAGA's real DWG/DXF jobs, tax and billing owner before any provider call or paid tier.

Before enabling any API calls, define:

- Hard global monthly budget and a global provider disable flag; default disabled.
- Per-school daily/monthly job limits, concurrent conversion limit and maximum source bytes.
- Maximum retry count and minimum backoff; rate-limit handling must honor `Retry-After`.
- Usage ledger: tenant, attachment, source bytes, output profile, translation count, success/failure, cache hit, manifest status, Viewer proxy requests/bytes and estimated APS units.
- Alerts before thresholds; automatic fail-closed stop when the hard limit or free allowance is reached.
- Admin visibility for webhook health, queued/failed jobs and cleanup debt.
- No automatic switch to PAYG/Prepay, no credit purchase, no plan/billing change, and no customer charge without separate owner approval.

Cached derivatives are the primary cost control. Reopening the same source fingerprint must not start a new translation. Viewer asset reads are separate interactions and must also be budgeted and measured.

## 10. Test and proof matrix

All tests in this phase are synthetic/contract tests. They are not real teacher/student acceptance or proof of provider permissions.

| Area | Required cases |
|---|---|
| Source authorization | Teacher owns class; student enrolled; other school; other class; unknown role; disabled user; unavailable/unpublished lesson; locked prerequisite; removed enrollment; tenant disabled. |
| Source integrity | R2 missing key; Drive missing file; Drive app properties mismatch; source size mismatch; source changes during transfer; MIME/extension mismatch; external link; path/URL injection. |
| Streaming | Backpressure; abort; mid-stream failure; byte ceiling; timeout; incomplete upload; one-part completion; multipart resume with same upload key; no whole-file buffering. |
| Idempotency | Concurrent opens; worker lease expiry; retry after ambiguous APS POST; identical attachment fingerprint; changed source fingerprint; stale worker result. |
| APS contract | Dynamic format endpoint; unsupported source; accepted async submission; partial manifest; success manifest; failed manifest; 429/Retry-After; timeout; 5xx; force header prohibited on normal path. |
| Webhook | Valid signature; modified body; missing signature; wrong hook/workflow; repeated event; delivery duplicate; wrong URN; terminal failed status; late callback; inactive webhook; delayed/reconciled manifest. |
| Viewer proxy | Own attachment; another class; another school; changed entitlement; expired session; guessed URN/object key; path traversal; arbitrary upstream URL; range requests; HEAD; large streamed assets; concurrency; WebSocket behavior if required. |
| Retention and cost | Source staging expiry; replacement; deleted attachment; tenant offboarding; manifest deletion; cleanup retry; global budget lock; per-tenant quota; cache hit and no new translation. |
| Existing LMS behavior | PDF byte ranges, DOCX preview, attachment download and all non-CAD fallback states remain unchanged. |

Minimum security exit: automated cross-tenant proxy tests must prove that a user cannot request a different school/class attachment or APS object even when they know/guess its URN. If the proxy cannot enforce this, CAD preview remains disabled.

## 11. Implementation gates and rollback

### Gate A — architecture review (this document)

Review data flow, permissions, state machine, proxy design, transfer feasibility, retention, account pricing and open owner decisions. No provider setup.

### Gate B — implementation plan approval

Before changing code, obtain explicit approval for:
- APS app/account and API enablement owner;
- intended APS region and data-processing/privacy review;
- accepted file-size ceiling and supported initial DWG/DXF scope;
- worker/queue/runtime choice within current Vercel/Neon resource limits;
- token/scope configuration and Viewer proxy proof strategy;
- source bucket retention policy and derivative idle-retention period;
- free allowance and hard cost budget;
- whether any schema migration is justified and its rollback strategy.

### Gate C — isolated provider proof

Only after Gate B approval, implement with mocked APS tests first. A real APS sandbox credential, bucket, transfer or translation requires a distinct approval. Do not point provider tests at production school attachments.

### Gate D — protected rollout

Keep tenant feature flags off by default. Initially enable only against synthetic/specially authorized test data after security and performance gates pass. Do not enable school production access until the separate post-roadmap live-account acceptance phase is completed.

### Rollback

A global kill switch must block new source transfers, translation submissions and Viewer sessions. Existing PDF/DOCX previews and native attachment downloads remain available. Jobs stop being claimed; in-flight work is reconciled or cancelled where safe. Do not delete source attachments as part of rollback. APS cleanup is a separate idempotent task. Never automatically disable access to unrelated LMS attachments.

## 12. Open decisions (must remain explicit)

- Which Autodesk account/team owns the APS app and who controls billing?
- Which APS region meets SAGA's data-processing and residency requirements?
- What is the supported file-size cap after an end-to-end transfer benchmark?
- Can the Viewer proxy, including its required transport paths, run within Vercel Hobby's resource and cost envelope?
- Is a dedicated queue/worker required, and can it be hosted without a Vercel plan upgrade or new long-lived Neon polling?
- What derivative idle-retention period is acceptable for schools and students?
- Which files/ZIP packages and referenced drawing dependencies are included in the first release?
- What free usage allowance and hard monthly spend cap should SAGA enforce?

Until these decisions are resolved and approved, no APS integration is activated.

## 13. References

Official Autodesk documentation, checked 16 December 2026:

- [Model Derivative overview](https://aps.autodesk.com/en/docs/model-derivative/v2/overview)
- [Model Derivative REST API](https://aps.autodesk.com/en/docs/model-derivative/v2/reference/)
- [Create translation job](https://aps.autodesk.com/en/docs/model-derivative/v2/reference/http/job-POST)
- [Supported translation formats and dynamic `GET /formats`](https://aps.autodesk.com/en/docs/model-derivative/v2/overview/supported-translations)
- [OAuth scopes](https://aps.autodesk.com/en/docs/oauth/v2/overview/scopes)
- [Signed S3 upload URL and completion requirements](https://aps.autodesk.com/en/docs/data/v2/reference/http/buckets-:bucketKey-objects-:objectKey-signeds3upload-GET/)
- [OSS retention policies](https://aps.autodesk.com/en/docs/data/v2/overview/retention-policy/)
- [Model Derivative webhook tutorial](https://aps.autodesk.com/en/docs/webhooks/v1/tutorials/create-a-hook-model-derivative)
- [Webhook event delivery guarantees](https://aps.autodesk.com/en/docs/webhooks/v1/developers_guide/event-delivery-guarantees/)
- [Autodesk Viewer proxy security guidance](https://aps.autodesk.com/blog/proxying-forge-viewer)
- [Autodesk APS product details and rate sheet](https://www.autodesk.com/products/autodesk-platform-services/product-details)
- [Vercel WebSocket GA announcement, 20 October 2026](https://vercel.com/changelog/websocket-support-is-now-generally-available)
- [Vercel cron/schedule update, 16 December 2026](https://vercel.com/changelog/cron-jobs-now-support-100-per-project-on-every-plan)

## 14. Explicit non-actions in Phase B

- No Autodesk APS app, credentials, OAuth tokens, OSS bucket, upload URL, translation, manifest query, Viewer token, webhook or paid provider call.
- No billing/plan/credit purchase and no provider contract acceptance.
- No Prisma schema, migration, Neon connection/query/branch, seed or production data operation.
- No R2 upload/deletion/mutation; no Google Drive ACL/OAuth scope change, public share or source movement.
- No feature flag activation, source change, Vercel plan/configuration change, Production merge/deployment or Preview deployment.
- No real teacher/student account-level acceptance; that phase remains after the technical roadmap.
