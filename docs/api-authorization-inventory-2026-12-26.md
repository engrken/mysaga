# SAGA API authorization inventory

**Snapshot:** `main` at `3b716912775d56ea42337b41dd620ca928196cc5` (2026-12-29)  
**Inventory date:** 2026-12-29  
**Scope:** source-tree inventory of Next.js Route Handlers; this is not a claim that every branch has had live adversarial integration coverage.

## Size and route families

The repository contains **128** API Route Handler files under `src/app/api` in this snapshot. A repository-wide exact-string search on current `main` commit `3b716912775d56ea42337b41dd620ca928196cc5` found no application-source `"use server"` directive. Dedicated `actions.ts` files were not found; the two `action.ts` filename matches are UI components, not Server Actions. This closes the Server Action module census for this snapshot only. Page-local mutations, direct server-side database writes, callbacks, workers, and nested writes remain in scope.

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
- **PR #416 — account-wide session revocation: Draft.** The additive generation migration and generation-aware auth/tenant transaction changes are not merged, validated on the exact current head, or deployed. Do not treat all-device revocation as a released Production capability. Google provider grants must still be separately revoked at Google.
- **PR #360 — guarded R2 orphan cleanup: merged.** The script is manual and dry-run-first, but it has not been executed. It requires the dedicated restricted maintenance role, exact owner-confirmed bucket name, candidate review and a maintenance window with affected writes paused.

## Completion gates for a route-by-route security pass

For every handler, record: HTTP methods; authentication helper; principal type; tenant source; object/parent ownership predicate; global-admin exception if any; rate/body/file bounds; mutation transaction; audit event; raw SQL and provider calls; corresponding positive and negative tests. Then exercise synthetic tenants A/B using the restricted runtime role with no tenant context, correct context, mismatched context, nested relation writes, raw SQL, rollback, pool reuse and global jobs.

Do not enable broad RLS policies, reduce Production grants, run a Production aggregate audit, or treat a static path list as proof of effective authorization until the route map and the tenant-context migration are reconciled. This source inventory is an implementation checkpoint, not a security certification.


## 2026-12-27 status clarification

This inventory remains a path list and implementation checkpoint, not a completed authorization audit. PRs #356, #357 and #360 have merged, but their source/docs/CI changes do not establish live Production database posture or Cloudflare configuration. The 128 handlers still require individual method/principal/tenant/object/parent/raw-SQL/provider/transaction/test review. The Server Action module census is complete for the recorded snapshot; reconcile page-local mutations and nested writes before claiming the full server-side authorization inventory complete.


## 2026-12-29 overnight closeout checkpoint

- Current-main Server Action census: no application `"use server"` directive and no dedicated Server Action module found. This is a source snapshot result, not proof that no server-side mutations exist elsewhere.
- SAGA account-wide session revocation is tracked by Draft PR #416 (not the superseded #365). The migration and code remain unreleased.
- SAGA R2 cleanup remains manual, dry-run-first and not executed. Provider bucket/token/lifecycle/retention configuration is not verified.
- The 128 Route Handler paths remain a route-by-route authorization backlog. Do not call the audit complete from path counts or helper presence.
- Validation is intentionally held until implementation consolidation. No SAGA Neon, Production database, R2 object, or deployment action is permitted during this development pass.


## Targeted high-risk handler review — 2026-12-29

The following handlers were opened and reviewed directly on current `main`. This is a targeted sample, not a substitute for the full 128-file review.

| Handler | Method | Source controls observed | Remaining verification |
|---|---|---|---|
| `/api/auth/login` | POST | Streamed 16 KiB body cap; Zod validation; identity/network throttling and sign-in throttling. | Confirm same-origin behavior and negative tests for account/school switching. |
| `/api/auth/register` | POST | Streamed 16 KiB body cap; phase/role/email throttle and network throttle; registration transaction path. | Review all nested invitation, school creation, roster and identity writes against purpose-bound tenant context. |
| `/api/auth/forgot-password` | POST | Streamed 4 KiB body cap; school/email keyed throttle. | Verify enumeration-safe response and token issuance/cleanup under failure/replay. |
| `/api/auth/reset-password` | POST | Streamed 4 KiB body cap; reset-token throttle. | Verify one-time token consumption and session-generation invalidation on exact transaction. |
| `/api/auth/google/callback` | GET | State-driven sign-in/identity-link completion; provider result redirect is checked to remain same-origin; cookies are cleared on failure. | Full OAuth state replay, account-switch and session-generation negative cases remain test gates. |
| `/api/auth/google` | GET | School selector is bounded; school must be active/subscribed; sign-in initiation is throttled. | Public school lookup is intentionally pre-session; verify only minimal fields are exposed and no school enumeration endpoint is coupled. |
| `/api/profile/password` | POST | Requires current session; account-specific throttling; transaction writes an audit event. | Confirm exact origin/body/re-authentication semantics and stale-session race tests. |
| `/api/profile/security-otp` | POST | Requires current session; purpose-bound throttle. | Review OTP issue/verify pairing, purpose binding, expiry, replay and body bounds. |
| `/api/cron/live-quiz-outbox` | GET | Rejects unauthorized scheduler requests through the dedicated authorization helper; bounded dispatch batch of 25; no-store response. | Review helper's secret comparison, replay/idempotency and failure recovery. |
| `/api/cron/tenant-billing-reminders` | GET | Bearer secret uses constant-time comparison; worker transaction marker; idempotent reminder insert before email; duplicate suppression. | Confirm tenant iteration boundaries, notification failure reconciliation and no duplicate delivery on retries. |
| `/api/submissions/upload-url` | POST | Requires authenticated student role; presigned PutObject binds validated `ContentLength`. | Complete all upload/download route ownership, file-type/count/size, object-finalization and orphan cleanup cases. |

### Authorization census decision

The reviewed handlers show several strong controls already present, but this does not certify their complete behavior. Continue with the remaining teacher, student, LMS, Class Chat, tenant-management, Google Drive, raw-SQL and object-storage paths. For every write, record method, principal, school/object/parent predicate, transaction and audit side effect, plus at least one cross-school denial test. The 128-handler inventory remains **open** until that evidence is recorded.

