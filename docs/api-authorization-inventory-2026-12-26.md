# SAGA API authorization inventory

**Snapshot:** `main` at `4712d3043e25c03d0714bcfbe534eea0139285b8`  
**Inventory date:** 2026-12-27  
**Scope:** source-tree inventory of Next.js Route Handlers; this is not a claim that every branch has had live adversarial integration coverage.

## Size and route families

The repository contains **128** API Route Handler files under `src/app/api` in this snapshot. A filename scan found no dedicated `actions.ts` / `action.ts` modules, and the earlier exact-string scan did not surface `"use server"` directives beneath `src/app`. Treat that as a bounded source-search result, not proof that inline Server Actions or page-local mutations do not exist; the complete Server Action and mutation-call-site scan remains open.

| Route family | Handler files |
|---|---:|
| `/api/activities/` | 2 |
| `/api/auth/` | 15 |
| `/api/calendar/` | 1 |
| `/api/class-chats/` | 5 |
| `/api/cognix/` | 2 |
| `/api/content-images/` | 1 |
| `/api/cron/` | 2 |
| `/api/health/` | 1 |
| `/api/integrations/` | 1 |
| `/api/lms/` | 25 |
| `/api/media/` | 1 |
| `/api/portal/` | 1 |
| `/api/portal-chat/` | 1 |
| `/api/profile/` | 6 |
| `/api/quick-check/` | 1 |
| `/api/school-announcements/` | 1 |
| `/api/schools/` | 1 |
| `/api/student/` | 12 |
| `/api/submissions/` | 5 |
| `/api/teacher/` | 29 |
| `/api/tenant-management/` | 15 |
| **Total** | **128** |

## Required authorization model by family

The route path is not itself authority. Each handler must derive the principal from a server-verified session/token and apply object-level authorization before reading or mutating tenant data.

| Family | Principal / scope to enforce | Required negative cases |
|---|---|---|
| `auth` | Public authentication endpoints only; preserve email enumeration resistance, origin/body/rate limits, one-time token consumption, and role-specific issuance. OAuth callbacks must bind state to the initiating identity/session generation and revalidate before credential persistence. | malformed/oversize request; expired/replayed OTP; disabled identity; stale session generation; cross-account OAuth state |
| `teacher` | Active teacher principal; exact `schoolId` and teacher ownership for subject/class; tab/feature gates where applicable. | teacher from another school; non-owner teacher; inactive school/subscription; demo account where denied |
| `student` | Active student principal; exact school, enrollment, subject/activity publication, attempt/submission ownership, and academic-state gates. | unenrolled student; student A→B; other school; unpublished/expired activity; demo account |
| `lms` | Role-aware authorization plus school, class owner/enrollment, quiz attempt owner, publication and grade-state validation. Preserve score/grade separation for Live Quiz game points. | cross-school class; unrelated enrollment; stale attempt; answer replay; host not owner; locked grade state |
| `class-chats`, `portal-chat`, `school-announcements` | Same-school class participants/teacher ownership; message and attachment scope must match the same subject and authorized owner. | different class/school; unrelated student; fabricated or already-linked file key; unauthorized edit/delete |
| `submissions`, `activities`, `content-images`, `media` | Authenticate, enforce school/class/attempt ownership, type/size/count limits, object-key namespace, and provider HeadObject verification before persistence/download. | mismatched size/type; foreign key prefix; object absent; unlinked or expired upload; unauthorized download |
| `tenant-management` | Tenant-manager or explicitly permitted school administrator; verify the target school on the server for every operation. Separate FCU-only audits from ordinary school-tenant scope. | teacher/student token; another school; inactive/archived school; unauthorized roster or Drive-audit action |
| `cron` | Server-only shared secret with constant-time comparison and strict method/path behavior; jobs must remain idempotent and tenant-scoped. | absent/wrong secret; public request; duplicate job event; unbounded fan-out |
| `integrations` | Signed OAuth state, exact provider redirect origin, initiating user/school and current session generation. Provider credentials stay server-only; provider grants are separate from SAGA session revocation. | forged/expired state; account switch during callback; revoked generation; wrong school/user |
| `profile` | Self-service only; exact authenticated User id and school. Password/email change and media writes require reauthentication, origin/body/rate limits. | editing another account; old password; cross-school identity; stale OTP |
| `health`, `quick-check`, `calendar`, `schools`, `cognix`, `portal` | Explicitly classify public metadata, protected metadata, health diagnostics, assistant access, and school discovery separately. Return only the minimum data appropriate for that endpoint; health must not disclose secrets or tenant records. | unauthenticated sensitive response; enumeration; cross-school information leakage |

## Source inventory (all 128 handlers)

- `src/app/api/activities/files/route.ts`
- `src/app/api/activities/materials/download/route.ts`
- `src/app/api/auth/class-invitation/join/route.ts`
- `src/app/api/auth/class-invitation/route.ts`
- `src/app/api/auth/confirm-email-change/route.ts`
- `src/app/api/auth/demo/route.ts`
- `src/app/api/auth/forgot-password/route.ts`
- `src/app/api/auth/google/callback/route.ts`
- `src/app/api/auth/google/class-invitation/route.ts`
- `src/app/api/auth/google/route.ts`
- `src/app/api/auth/invitation/route.ts`
- `src/app/api/auth/login/route.ts`
- `src/app/api/auth/logout/route.ts`
- `src/app/api/auth/register/route.ts`
- `src/app/api/auth/reset-password/route.ts`
- `src/app/api/auth/student-directory-request/route.ts`
- `src/app/api/auth/student-registration-name/route.ts`
- `src/app/api/calendar/holidays/route.ts`
- `src/app/api/class-chats/[subjectId]/attachments/discard/route.ts`
- `src/app/api/class-chats/[subjectId]/attachments/upload-url/route.ts`
- `src/app/api/class-chats/[subjectId]/messages/[messageId]/attachment/route.ts`
- `src/app/api/class-chats/[subjectId]/messages/route.ts`
- `src/app/api/class-chats/route.ts`
- `src/app/api/cognix/academic-assistant/route.ts`
- `src/app/api/cognix/teacher-summary/route.ts`
- `src/app/api/content-images/[id]/route.ts`
- `src/app/api/cron/live-quiz-outbox/route.ts`
- `src/app/api/cron/tenant-billing-reminders/route.ts`
- `src/app/api/health/route.ts`
- `src/app/api/integrations/google/callback/route.ts`
- `src/app/api/lms/classes/[classId]/activities/route.ts`
- `src/app/api/lms/classes/[classId]/content-images/route.ts`
- `src/app/api/lms/classes/[classId]/drive-attachment/route.ts`
- `src/app/api/lms/classes/[classId]/drive-upload-session/route.ts`
- `src/app/api/lms/classes/[classId]/lesson-upload-url/route.ts`
- `src/app/api/lms/classes/[classId]/modules/route.ts`
- `src/app/api/lms/lesson-attachments/[id]/download/route.ts`
- `src/app/api/lms/lessons/[id]/progress/route.ts`
- `src/app/api/lms/live-quiz/join/route.ts`
- `src/app/api/lms/live-quiz/sessions/[sessionId]/answers/route.ts`
- `src/app/api/lms/live-quiz/sessions/[sessionId]/control/route.ts`
- `src/app/api/lms/live-quiz/sessions/[sessionId]/events/route.ts`
- `src/app/api/lms/live-quiz/sessions/[sessionId]/feedback/route.ts`
- `src/app/api/lms/live-quiz/sessions/[sessionId]/heartbeat/route.ts`
- `src/app/api/lms/live-quiz/sessions/[sessionId]/leaderboard/route.ts`
- `src/app/api/lms/live-quiz/sessions/[sessionId]/leave/route.ts`
- `src/app/api/lms/quiz-responses/download/route.ts`
- `src/app/api/lms/quizzes/[id]/answer-release/route.ts`
- `src/app/api/lms/quizzes/[id]/attempt/route.ts`
- `src/app/api/lms/quizzes/[id]/item-analysis/route.ts`
- `src/app/api/lms/quizzes/[id]/live-sessions/route.ts`
- `src/app/api/lms/quizzes/[id]/manual-grade/route.ts`
- `src/app/api/lms/quizzes/[id]/response-upload-url/route.ts`
- `src/app/api/lms/quizzes/[id]/results/[attemptId]/route.ts`
- `src/app/api/lms/quizzes/[id]/submit/route.ts`
- `src/app/api/media/route.ts`
- `src/app/api/portal-chat/route.ts`
- `src/app/api/portal/activity-badges/route.ts`
- `src/app/api/profile/email-change/route.ts`
- `src/app/api/profile/email-status/route.ts`
- `src/app/api/profile/media/route.ts`
- `src/app/api/profile/password/route.ts`
- `src/app/api/profile/route.ts`
- `src/app/api/profile/security-otp/route.ts`
- `src/app/api/quick-check/route.ts`
- `src/app/api/school-announcements/route.ts`
- `src/app/api/schools/route.ts`
- `src/app/api/student/activities/route.ts`
- `src/app/api/student/announcements/[announcementId]/read/route.ts`
- `src/app/api/student/announcements/route.ts`
- `src/app/api/student/classes/route.ts`
- `src/app/api/student/google-drive/connect/route.ts`
- `src/app/api/student/google-drive/connection/route.ts`
- `src/app/api/student/google-identity/connect/route.ts`
- `src/app/api/student/google-identity/route.ts`
- `src/app/api/student/grades/route.ts`
- `src/app/api/student/lms/activities/route.ts`
- `src/app/api/student/lms/lessons/[lessonId]/notes/route.ts`
- `src/app/api/student/submission-monitoring/route.ts`
- `src/app/api/submissions/download/route.ts`
- `src/app/api/submissions/drive-attachment/route.ts`
- `src/app/api/submissions/drive-upload-session/route.ts`
- `src/app/api/submissions/route.ts`
- `src/app/api/submissions/upload-url/route.ts`
- `src/app/api/teacher/activities/attachment-upload-url/route.ts`
- `src/app/api/teacher/activities/drive-attachment/route.ts`
- `src/app/api/teacher/activities/drive-upload-session/route.ts`
- `src/app/api/teacher/activities/route.ts`
- `src/app/api/teacher/announcements/[announcementId]/route.ts`
- `src/app/api/teacher/google-chat/connect/route.ts`
- `src/app/api/teacher/google-chat/connection/route.ts`
- `src/app/api/teacher/google-chat/spaces/route.ts`
- `src/app/api/teacher/google-chat/subjects/[subjectId]/space/route.ts`
- `src/app/api/teacher/google-chat/subjects/[subjectId]/sync/route.ts`
- `src/app/api/teacher/google-drive/connect/route.ts`
- `src/app/api/teacher/google-drive/connection/route.ts`
- `src/app/api/teacher/hq-schedule/route.ts`
- `src/app/api/teacher/overview/route.ts`
- `src/app/api/teacher/school-announcements/[announcementId]/route.ts`
- `src/app/api/teacher/scores/route.ts`
- `src/app/api/teacher/student-search/route.ts`
- `src/app/api/teacher/subjects/[subjectId]/announcements/route.ts`
- `src/app/api/teacher/subjects/[subjectId]/assistant/route.ts`
- `src/app/api/teacher/subjects/[subjectId]/attendance/route.ts`
- `src/app/api/teacher/subjects/[subjectId]/bulk-scores/route.ts`
- `src/app/api/teacher/subjects/[subjectId]/email-verified/route.ts`
- `src/app/api/teacher/subjects/[subjectId]/grade-history/route.ts`
- `src/app/api/teacher/subjects/[subjectId]/invite/route.ts`
- `src/app/api/teacher/subjects/[subjectId]/iso-export/route.ts`
- `src/app/api/teacher/subjects/[subjectId]/roster-candidates/route.ts`
- `src/app/api/teacher/subjects/[subjectId]/route.ts`
- `src/app/api/teacher/subjects/route.ts`
- `src/app/api/teacher/submission-monitoring/route.ts`
- `src/app/api/tenant-management/google-drive-audit/legacy-pilot/route.ts`
- `src/app/api/tenant-management/google-drive-audit/readiness/route.ts`
- `src/app/api/tenant-management/google-drive-audit/route.ts`
- `src/app/api/tenant-management/payments/export/route.ts`
- `src/app/api/tenant-management/schools/[schoolId]/[roster]/route.ts`
- `src/app/api/tenant-management/schools/[schoolId]/activity/route.ts`
- `src/app/api/tenant-management/schools/[schoolId]/administrators/route.ts`
- `src/app/api/tenant-management/schools/[schoolId]/invitations/route.ts`
- `src/app/api/tenant-management/schools/[schoolId]/invoices/route.ts`
- `src/app/api/tenant-management/schools/[schoolId]/portal-account/route.ts`
- `src/app/api/tenant-management/schools/[schoolId]/settings/route.ts`
- `src/app/api/tenant-management/schools/[schoolId]/student-directory-requests/route.ts`
- `src/app/api/tenant-management/schools/[schoolId]/student-directory/import/route.ts`
- `src/app/api/tenant-management/schools/[schoolId]/student-removals/route.ts`
- `src/app/api/tenant-management/schools/route.ts`

## Existing controls verified in source

- The six current private R2 presigned-PUT handlers validate per-file limits, bind `ContentLength`, and SigV4-sign the `content-length` header; `tests/r2-presigned-upload-size.test.cjs` asserts the route set.
- File-finalization/download handlers verify ownership/class enrollment and use HeadObject or a short-lived signed read path where applicable.
- **PR #356 — read-only database posture audit: merged.** The catalog audit and 58-model ownership matrix are in `main`. The audit has not been run against SAGA Neon or Production; its existence is not evidence of live role, grant or RLS posture.
- **PR #357 — transaction-local school-context foundation: merged.** Selected session/bootstrap, public identity, teacher score, student submission, legacy quiz, LMS quiz, Class Chat, Live Quiz and worker paths now use context-bearing transaction helpers. The GUC is transaction plumbing, not an isolation boundary; no Production RLS policy, FORCE RLS or runtime grant reduction was installed.
- **PR #365 — account-wide session revocation: still Draft.** Six automatic Actions passed on its recorded head; the separate manual-only comprehensive session/auth/tenant validation has not been dispatched. Do not treat all-device revocation as a released Production capability. Google provider grants must still be separately revoked at Google.
- **PR #360 — guarded R2 orphan cleanup: merged.** The script is manual and dry-run-first, but it has not been executed. It requires the dedicated restricted maintenance role, exact owner-confirmed bucket name, candidate review and a maintenance window with affected writes paused.

## Completion gates for a route-by-route security pass

For every handler, record: HTTP methods; authentication helper; principal type; tenant source; object/parent ownership predicate; global-admin exception if any; rate/body/file bounds; mutation transaction; audit event; raw SQL and provider calls; corresponding positive and negative tests. Then exercise synthetic tenants A/B using the restricted runtime role with no tenant context, correct context, mismatched context, nested relation writes, raw SQL, rollback, pool reuse and global jobs.

Do not enable broad RLS policies, reduce Production grants, run a Production aggregate audit, or treat a static path list as proof of effective authorization until the route map and the tenant-context migration are reconciled. This source inventory is an implementation checkpoint, not a security certification.


## 2026-12-27 status clarification

This inventory remains a path list and implementation checkpoint, not a completed authorization audit. PRs #356, #357 and #360 have merged, but their source/docs/CI changes do not establish live Production database posture or Cloudflare configuration. The 128 handlers still require individual method/principal/tenant/object/parent/raw-SQL/provider/transaction/test review. Re-run a recursive Server Action search and reconcile page-local actions and nested mutations before claiming the inventory complete.


## 2026-12-30 source-tree refresh and high-risk route triage

### Current source-tree snapshot

A fresh recursive Git tree scan of the security source branch found 581 tracked paths and **128 API Route Handler files** under `src/app/api` (tree was not truncated). This confirms the previous route count remains current for this branch. It does not establish that every handler has been fully reviewed. A repository code-search query did not identify a dedicated `actions.ts` module or a source-level `"use server"` match, but GitHub code search is not a complete substitute for a local AST scan of inline actions and page-level mutations. That work remains open.

### Focused source review — findings and fixes

Reviewed representative privileged, file-delivery, assessment and worker handlers directly:

- `tenant-management/schools/[schoolId]/portal-account`: school-admin check, reauthentication, throttling, directory-row lock, student identity match, school-scoped enrollment linking and atomic audit/token writes are present. Found an unbounded `request.json()` call before provisioning validation. Replaced it with the streamed `readJsonBodyLimited` helper and a 2 KiB hard limit (413 on excess, 400 on malformed JSON). Added a source regression assertion in `tests/tenant-roster-manual-actions.test.cjs`.
- `tenant-management/schools/[schoolId]/administrators`: platform tenant-manager principal and target-school/teacher predicate plus last-admin guard and audit transaction are present. Found the same unbounded JSON parsing issue. Added a streamed 2 KiB limit and regression test in `tests/tenant-roster-manual-actions.test.cjs`.
- `tenant-management/schools/[schoolId]/settings` and `student-directory/import`: already use transaction-bound school-principal revalidation, school-row locking and bounded JSON bodies (2 KiB settings; 2 MiB import).
- `tenant-management/schools/[schoolId]/invoices`: tenant-manager context transaction, target-school lock and bounded 2 KiB body are present.
- `submissions/download`: source filters by session school, teacher ownership or student enrollment/publication, rechecks through `canDownloadSubmissionFile`, returns a short-lived signed URL and uses private/no-store and no-referrer headers. Continue validating against adversarial object-key/role/enrollment cases.
- `lms/lesson-attachments/[id]/download`: source checks school, teacher ownership or student access/progress before R2 retrieval; confirm every relation and locked lesson edge with cross-tenant negative integration tests.
- `lms/quizzes/[id]/manual-grade`: teacher-owned subject, school predicate, request body limit and row locks are present. The item-analysis handler currently performs quiz lookup, teacher ownership check and submitted-attempt aggregation as separate root Prisma queries rather than one context-bearing transaction; move this read path into a revalidated school-principal transaction before Production RLS is considered.
- `cron/tenant-billing-reminders`: constant-time CRON bearer check and dedicated tenant-billing worker context are present; verify job idempotency, upper bounds and partial mail-failure recovery in tests.
- `profile/media`: now uses `readFormDataLimited` to enforce a streamed total-body cap of 3 MiB plus 64 KiB multipart overhead before constructing a bounded Request and invoking the platform multipart parser. Oversized chunked bodies return 413. The existing 3 MiB file-size/type check and private Blob namespace remain in place. Added valid multipart and oversized chunked-body tests in `tests/request-body-limit.test.mjs`, plus route contract assertions in `tests/department-logo-media.test.cjs`.
- `tenant-management/schools/[schoolId]/portal-account` still has a cross-provider email delivery step after DB commit; failure cleanup and audit are explicit. Add tests for concurrent resend, email failure and token cleanup.

### Remaining route-level gates

This is a representative high-risk sample, not 128-handler completion. Next priority is the tenant-management/admin surface, upload and download routes, profile/security routes, quiz analytics and mutation handlers, OAuth callbacks, cron/outbox workers, raw SQL, inline Server Actions and page-local mutations. For each, record method, principal, tenant source, object/parent ownership, bounded input, transaction/context, provider access, audit event and negative tests. Production RLS remains disabled; do not infer effective authorization from the helper name or this static review.


## 2026-12-30 — second high-risk authorization remediation pass

The focused review was extended beyond the initial body-limit fixes:

- `src/app/api/lms/quizzes/[id]/item-analysis/route.ts` now runs quiz lookup, teacher/school ownership revalidation, submitted-attempt aggregation and count through one `withSchoolPrincipalContextTransaction` transaction client. The root Prisma client was removed from the route. A source regression test verifies that all four reads use `tx`, the principal identity is explicit, and the 500-attempt cap remains in place.
- The portal-account and school-administrator request-body limits remain covered by the tenant-roster test file.
- The multipart `profile/media` handler remains an open item: a streamed total-body cap must be enforced before `request.formData()`; the 3 MiB post-parse file limit alone is insufficient.

The latest feature changes require a fresh CI run on the new head. Do not treat the earlier green validation as covering this second pass.

### Multipart body hardening update

The profile media hardening gap identified in the first pass has now been addressed in source. The new helper reads the request stream under the configured byte ceiling, cancels the reader on overflow, reconstructs a bounded request with the original multipart content type/boundary, and only then invokes `formData()`. The new unit tests cover a valid form and a chunked oversized stream without relying on Content-Length. CI on the updated head is required before this is marked verified.


### Profile identity endpoint body limits — 2026-12-30

- `/api/profile/password` and `/api/profile/email-change` now parse through `readJsonBodyLimited` with a 2 KiB hard stream cap. Oversized bodies return 413 and malformed bodies return 400 before JSON parsing.
- Regression assertions were added to `tests/auth-hardening.test.cjs`; OTP and identity mutation logic was otherwise left unchanged.
- This closes the unbounded JSON parsing gap in these two profile identity routes only. It does not certify the remaining API handlers or inline Server Actions.

### Corrected completion notes

The earlier entries above describing quiz item analysis as an outstanding root-Prisma read-path issue and profile media as lacking a pre-parse multipart cap are superseded by the 2026-12-30 updates: item analysis now uses a single school-principal context transaction, and profile media now uses a streamed multipart total-body cap before parsing. Fresh CI on the latest head remains the validation gate.


### Additional profile and quiz request-body limits — 2026-12-30

- `/api/profile/security-otp` now uses a streamed 2 KiB JSON cap.
- `/api/lms/quizzes/[id]/attempt` now uses a streamed 64 KiB JSON cap to accommodate bounded free-text answer payloads while rejecting oversized chunked requests before JSON parsing.
- Both routes have regression assertions. These are focused source-level hardening changes, not completion of the full 128-handler audit.


### File delivery authorization transaction update — 2026-12-30

- Submission file download now performs attachment/submission lookup and `canDownloadSubmissionFile` ownership verification within a single `withSchoolPrincipalContextTransaction` callback. Only the authorized object key/name leaves the transaction; signed URL creation follows commit.
- Lesson attachment download now performs attachment authorization and student prerequisite-progress lookup through the same school-principal transaction. R2 preview retrieval or signed URL creation follows commit.
- The two handlers no longer import/use root Prisma for these protected reads. Principal revalidation failures return 401.
- Added `tests/file-download-tenant-context.test.mjs` for the transaction boundary and provider-order contracts. These are source-contract tests; cross-tenant negative integration coverage remains open.


### File download test and CI correction — 2026-12-30

- Added source-contract checks for both file download routes, including transaction-bound reads, absence of root Prisma reads and provider access after authorization.
- Corrected the quiz-attempt body-cap assertion to match the route's `error(message, 413)` helper signature. The initial test failure was an assertion-shape mismatch, not a route runtime failure.
- Fresh CI on the updated head remains required; cross-tenant negative integration tests remain open.


### Profile OTP delivery cleanup and file-download typing — 2026-12-30

- Failed profile security-OTP email delivery now deletes only the OTP row created by that request, using its exact ID. This avoids broad cleanup racing with a newer code.
- Added a source regression assertion for the exact row predicate.
- CI identified a TypeScript union issue in the new lesson download transaction result; the access union now explicitly distinguishes the success and failure shapes and narrows the guarded non-null file key. Revalidate the updated head.


### Lesson download result type refinement — 2026-12-30

- Changed the transaction result to an explicit `ok` discriminant, avoiding optional-property union ambiguity and ensuring the authorized attachment record is narrowed before R2 delivery.
- Authorization behavior and transaction boundaries are unchanged; rerun type-check and production build on the updated head.


### Public Google class invitation — request cap and remaining context gap

- The unauthenticated `/api/auth/google/class-invitation` POST now enforces a streamed 4 KiB JSON cap before parsing and returns 413 for oversized input.
- At the time of this inventory checkpoint, the subsequent pre-session Subject, StudentSchoolRemoval, StudentDirectory and User reads still used root Prisma queries. This finding is superseded by the 2026-12-30 initiation transaction and synthetic PostgreSQL source coverage recorded below. Runtime validation remains deferred, so this route is not yet release-verified or ready for Production RLS.


### Lesson download union correction follow-up — 2026-12-30

- Type-check found two remaining failure branches without `ok: false` (teacher ownership mismatch and incomplete prerequisite). Both now return the explicit failure discriminator. Re-run type-check on the updated head.


### Submission download lint correction — 2026-12-30

- Replaced never-reassigned fileKey/fileName `let` declarations with `const` after CI's focused ESLint job reported `prefer-const`. No authorization or runtime behavior changed. Revalidate the new head.


### Google class-invitation initiation transaction — 2026-12-30

- `/api/auth/google/class-invitation` now performs the candidate Subject revalidation and StudentSchoolRemoval, StudentDirectory and User reads in one read-only transaction bound to the invitation digest, exact school ID and normalized student number.
- The initial invitation-hash lookup only discovers the school selector. The scoped transaction rechecks the invitation digest, school, expiry and DRAFT status before roster/account reads.
- Root Prisma data reads have been removed from this route; a source-contract test asserts the transaction and selector bindings.
- Synthetic PostgreSQL source probes for invitation-hash, school and student-number mismatch, missing student-number context, disabled-account visibility and post-commit selector cleanup are now added in the later section below. They have not been executed. Full exact-head validation remains deferred, and this focused change does not close the remaining 128-handler, Server Action, raw SQL, OAuth callback or worker inventory.

## 2026-12-30 — Google class-invitation snapshot synthetic PostgreSQL coverage

Extended the disposable tests/tenant-context-postgres.integration.test.mjs fixture to model the exact pre-session read snapshot used by POST /api/auth/google/class-invitation:

- Subject visibility now requires both the invitation hash and school selector, not the hash alone.
- Separate synthetic StudentSchoolRemoval, StudentDirectory and User-like tables require both the selected school and normalized student-number marker; restored removal rows are filtered.
- Added two-school fixtures that deliberately reuse the same student number, then assert only the selected school's records are visible.
- Added mismatched school/hash, mismatched student number, and missing student-number-context negative cases.
- Added an after-commit assertion that the new student-number selector is cleared on the same pooled backend.

This is disposable PostgreSQL test source only; the test has not been executed. It does not enable Production RLS or prove any Production role/grant. The invitation snapshot helper remains read-only and every sensitive read still uses the same nested transaction client.

The account snapshot policy intentionally does not hide disabled accounts. The scoped User read must be able to return the disabled flag so the initiation route can provide its explicit `account-disabled` denial; tenant selectors restrict which record may be read, while account lifecycle state is validated by the application. The synthetic fixture now includes a disabled, same-school account and asserts it remains visible only under its exact student-number selector.

The snapshot RLS probes also bind the invitation digest to the selected school and student number for all roster/account-like tables. A negative case supplies a different invitation hash while keeping the otherwise-correct school and student selectors and verifies no StudentSchoolRemoval, StudentDirectory or candidate User row is returned. The disabled-account fixture remains visible only under the exact invitation/school/student-number scope so the application can issue its explicit account-disabled response.


## 2026-12-30 follow-up — student Google identity status read

- `GET /api/student/google-identity` now reads `GoogleIdentity` through `withSchoolPrincipalContextTransaction`, which revalidates the active student principal and school lifecycle on the same transaction client.
- The record lookup constrains both `userId` and `schoolId`; demo/stale principals fail closed, and the endpoint continues to return only a masked Google email with private no-store response headers.
- A source-contract test was added. It has not been run; this patch does not enable RLS or certify Production role/grant enforcement.
- The related `/api/student/google-drive/connection` GET/DELETE operations are now transaction-bound in this follow-up; demo accounts receive an empty/idempotent response without a database lookup. Local deletion removes only CLEAR's stored token/connection row and does not revoke Google grants or alter owner-managed Drive permissions.


## 2026-12-30 follow-up — public Quick Check identity and grade scope

- `POST /api/quick-check` now reads removal, StudentDirectory and candidate User data through one read-only transaction bound to `app.current_public_quick_check_school_id` and `app.current_public_quick_check_student_number`. The former root-Prisma lookups were removed.
- The verification callback binds those same selectors plus the exact email-challenge ID and HMAC binding hash, re-reads the current identity data, recomputes the binding including `emailIdentityChangedAt`, then consumes and confirms the OTP before any grade lookup.
- The Serializable transaction performs the Enrollment/Subject/grade-band/category/assessment/score read via the supplied transaction client. The one-time challenge update and grade lookup commit or roll back together.
- The public request body is streamed and capped at 4 KiB before JSON parsing; oversized chunked bodies return 413.
- Added source-contract tests and a disposable forced-RLS PostgreSQL test with cross-school same-student-number fixtures, exact challenge selectors, unconsumed challenge and missing-context negative cases. These tests have not been executed.
- This closes the identified root-Prisma data-read gap for this endpoint at source level only. The GUC markers are not authenticated database identity by themselves; Production RLS, trusted context issuance, restricted runtime-role grants and the broader route/Server Action/raw-SQL/worker review remain open. No Production database or SAGA Neon access was used.

## 2026-12-31 — Student Google Drive OAuth callback transaction boundary

The student Google Drive OAuth callback now treats its signed `uid`/`sid` state as a candidate selector only. It performs a transaction-bound preflight before provider token exchange, then repeats the account/school checks after the external exchange in the same school-context transaction that reads and upserts the connection. The transaction holds a shared lock on the exact Student and School rows, rejects disabled/unverified accounts, inactive/expired schools and active student-removal records, and serializes concurrent connection claims for the same tenant/student with an advisory lock.

This closes the source-level gap where the account could be disabled or removed during the external provider round-trip and the callback could still persist tokens. The current #418 base predates the sessionVersion schema from #416; that claim must be integrated and passed into the OAuth state in the final restack before the callback can also reject a session-generation revocation that occurs while Google is processing the authorization.

## 2026-12-31 — Student Google Drive token refresh persistence boundary

Access-token refresh is an external provider round-trip, so its result is now persisted only after a fresh school-context transaction. The callback rechecks the Student row, school lifecycle and active removal status, reloads the exact connection and then uses a conditional update bound to the connection ID, tenant/student, Google subject, expected refresh-token ciphertext and previous expiry. A concurrent refresh that commits first causes a stale compare-and-set to miss; the callback then returns the newer token from the still-matching connection or fails closed if the connection changed/disappeared. No root Prisma write remains in the refresh function.

This is application/source coverage only. It does not revoke Google-side grants and does not claim that already-authorized in-flight file requests are forcibly aborted.

## 2026-12-31 — Google class-invitation OAuth transaction authorization

The final Google class-invitation callback now runs in `withPublicGoogleClassInvitationContextTransaction`, which binds the invitation digest, school ID, verified Google email and normalized Student ID for the full writable transaction. School and invitation Subject rows are locked and revalidated, the approved StudentDirectory row is locked, and the exact matching/created User is locked before identity writes. The callback adds the exact User ID context before GoogleIdentity reads/upsert and enrollment; the User update is conditional on same school, role, Student ID, email and non-disabled status and checks the one-row result.

This is a transaction-context/source hardening improvement, not Production RLS evidence. The base branch still predates the account `sessionVersion` schema on PR #416; after the ordered restack, carry the generation into the OAuth state/callback so revocation during an external Google round-trip also fails closed.

## 2026-12-31 — Student Drive submission attachment and upload-session reads

The student Drive attachment-verification and resumable-upload-session routes now perform assignment, enrollment, offline-submission and student Drive-connection reads through one school-principal transaction. The helper revalidates the signed Student ID, school membership, active status, verified email and active school subscription while holding User/School shared locks; queries use the supplied transaction client only. Both endpoints stream and cap their small JSON bodies at 4 KiB.

The Google provider operation is deliberately outside the database transaction, and final submission creation still requires its own current assignment/enrollment authorization. This branch uses the compatibility principal contract without a signed `sessionVersion` until #416 is restacked, so the final merge must carry that generation into these principal calls. The added static regression has not yet been run.


## 2027-01-02 — Engineering HQ schedule request-body hardening

- The browser-facing `POST /api/teacher/hq-schedule` form now calls `readFormDataLimited` with a 4 KiB streamed total-body cap before platform multipart parsing. Oversized requests return 413; malformed/non-multipart requests return 400.
- The bearer-authenticated score request now calls `readJsonBodyLimited` with a 175,000-byte cap. This replaces the previous `request.text()` implementation, which buffered the complete body before checking its JavaScript string length.
- Both routes preserve their existing form fields, payload schema, 500-row batch ceiling, authorization, signed preview flow, and score write behavior.
- Added a source-contract regression to `tests/request-body-limit.test.mjs`, which is already included in `npm run test:identity`.
- Validation remains deferred until the development tranche is complete. The new source/test change has not been executed, type-checked, linted or built. No workflow, database, secret or deployment action was performed.


## 2027-01-02 — Additional streamed text-body limits

The request-body hardening branch now also closes two raw-text buffering gaps:

- The teacher Virtual Assistant now uses `readTextBodyLimited` with the existing 4,000-byte cap. This replaces `request.text()` and its post-buffer `raw.length` check. Oversized bodies remain 413; malformed JSON remains 400.
- Live Quiz feedback now uses `readTextBodyLimited` with the existing 6,000-byte cap. It preserves the existing empty-body 413, malformed JSON 400, and schema validation behavior while enforcing actual streamed UTF-8 bytes before buffering the complete body.
- The shared `readTextBodyLimited` helper validates Content-Length as an early hint, counts streamed bytes as authoritative, cancels on overflow, and decodes UTF-8 strictly. `readJsonBodyLimited` now reuses this helper, preserving its existing error contract.
- Regression coverage for the helper and all five capped request entry points is in `tests/request-body-limit.test.mjs`, already included by `npm run test:identity`.

These changes have not been executed in tests, type-check, lint or build. No workflow dispatch, database change or deployment is part of this source-only branch.


## 2027-01-02 — Grade notification and ISO export request limits

- Teacher grade-verification notification recipient selection now uses `readTextBodyLimited` with a 128,000-byte cap. An empty body continues to mean “use the existing default recipient scope”; oversized selection bodies return 413; malformed text/JSON returns 400. The existing 500-recipient maximum, duplicate rejection and current-enrollment check remain unchanged.
- Teacher ISO workbook export now parses through `readJsonBodyLimited` with the existing 600,000-byte request ceiling. This closes the prior chunked-body bypass of the Content-Length-only precheck; oversized bodies return 413 and malformed JSON returns 400.
- Both routes use the shared streamed-byte helper before complete input parsing. Their authorization, data selection, grade email dispatch and workbook generation paths are otherwise unchanged.
- Added source-contract coverage in `tests/request-body-limit.test.mjs`.

The full set of changes is proposed in Draft PR #422. No test/type-check/lint/build/workflow has run yet; preserve the consolidated verification gate.
