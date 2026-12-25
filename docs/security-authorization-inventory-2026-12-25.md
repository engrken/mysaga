# SAGA API and Server Action Authorization Inventory

**Snapshot:** `main` at `e906b6820340b1041be9d4e3d9624174484a4458`, reviewed 2026-12-25.
**Purpose:** route register and authorization-control map for the next hardening passes.
**Status:** all API route files are enumerated below; this is not a blanket security certification. Each route still needs source-level verification against its concrete data reads/writes and negative tests.

## Scope and counts

- **128 Next.js API route handlers** under `src/app/api/**/route.ts`.
- Domain breakdown: `activities` 2, `auth` 15, `calendar` 1, `class-chats` 5, `cognix` 2, `content-images` 1, `cron` 2, `health` 1, `integrations` 1, `lms` 25, `media` 1, `portal` 1, `portal-chat` 1, `profile` 6, `quick-check` 1, `school-announcements` 1, `schools` 1, `student` 12, `submissions` 5, `teacher` 29, `tenant-management` 15.
- The recursive source-tree scan found no dedicated `actions.ts`/ `action.ts` modules under `src/app`. A repository code search for the Next.js `"use server"` directive returned no matches. The two similarly named action components (`CreatePortalAccountAction.tsx`, `StudentSchoolRemovalAction.tsx`) are client components that call authenticated API routes, not server actions. Re-run the directive scan before adding any future Server Action.
- GitHub source search returned matches for `getSession()` (36 source paths), `requireRole(` (76 source paths), `requireTenantManager(` (5 paths), `requireSchoolAdmin(` (9 paths), and `findClassChatAccess(` (5 paths). These search hit counts include libraries/pages/tests as well as routes and overlap; they are not counts of secured endpoints.

## Shared authentication and authorization controls

### Session authentication: `src/lib/auth.ts`

`getSession()` verifies the signed JWT, requires a subject and verified-email claim, then reloads the account from PostgreSQL. It checks that the account still exists, is not disabled, the signed role and school ID still match the database, the identity remains verified, the school is active and subscription is current, and password/email-identity change timestamps have not invalidated the token. Demo identities are restricted to the designated demo school and are kept separate from ordinary accounts.

Session cookie properties are HttpOnly, SameSite=Lax, Secure in Production, path-wide, and expire after 7 days (45 minutes for demo). A password or identity change is used to invalidate earlier sessions. There is no database-wide session-version counter in the current `main` snapshot; account-wide revocation is therefore a separate improvement if it is required.

### Role/tenant helpers

| Helper | Guarantee | Required additional check |
| --- | --- | --- |
| `requireRole("TEACHER" | "STUDENT")` | Valid current session and broad role | Resource school ID, subject/class ownership, student enrollment/record ownership, action-specific permission |
| `requireTenantManager()` | Teacher session plus current configured tenant-manager identity | Target tenant/school scope and explicit mutation policy |
| `requireSchoolAdmin(schoolId)` | Tenant manager, or school admin whose school matches | Validate target object belongs to the supplied school; prohibit cross-school mutation |
| `findClassChatAccess(subjectId)` | Non-demo teacher owns the subject in their school, or student is enrolled in same-school subject | Message/attachment parent and conversation permission on each operation |
| `getSession()` | Fresh DB-backed identity/role/school/subscription check | It is authentication, not object authorization |

A route that calls only `requireRole("TEACHER")` is not thereby authorized to mutate every subject, class, grade, attendance record or student in that school. The subject/class/record must be fetched under the authenticated `schoolId` and (for teachers) ownership relationship before mutation.

## Route-family control map

| Family | Routes | Primary authorization boundary |
| --- | ---: | --- |
| Auth / registration / invitations | 15 | Public routes must use strict input limits, throttling, generic account-existence responses, token expiry and one-time consumption. Authenticated account mutations must revalidate the user and current password/OTP as applicable. |
| Teacher | 29 | Teacher session plus same-school ownership of subject/class/student/announcement; separate admin/manager permissions for privileged tenant operations. |
| LMS | 25 | Teacher/student role, same-school class/module/lesson/quiz, teacher ownership, student enrollment/attempt ownership, prerequisite and publication/release state. |
| Student | 12 | Student's own account/enrollment/progress/submission/grade records; teacher-only paths must not be exposed through student bearer sessions. |
| Tenant management | 15 | Current tenant-manager or matching school-admin identity; requested `schoolId` and nested target records must match the authorized school. |
| Class Chats | 5 | `findClassChatAccess` for the subject on every route; teacher ownership or student enrollment, non-demo restriction, and message/attachment parent linkage. |
| Submissions | 5 | Student owns submission, teacher owns class/activity for review, and file key derives from saved parent record rather than client-supplied key. |
| Profile | 6 | Current session owns the account being read/updated; password/OTP changes, media ownership and session invalidation must be checked. |
| Other scoped resource routes | 14 | Activities, content images, portal chat, badges, announcements, media, quick-check, schools/calendar, Cognix, Google integration and health each need their own public-vs-authenticated contract. |
| Cron | 2 | Strong bearer secret with constant-time compare; bounded work per invocation and no user-controlled tenant override. |

The family counts above are based on top-level route directories (e.g. `auth`, `teacher`, `lms`, `student`, `tenant-management`). The remaining singleton directories are enumerated at the end and do not all represent the same authorization mode.

## Reviewed resource-sensitive patterns

### Class messaging
`src/lib/class-chat-access.ts` resolves the authenticated session and requires a non-demo teacher/student. Teachers must match `subject.schoolId` and `subject.teacherId`; students must match the same school and an enrollment record. All five class-chat routes import this helper. Attachments are checked against the message/class relationship before use.

### R2 downloads
- Submission downloads resolve the attachment/submission from the database, then call `canDownloadSubmissionFile` with the requesting user's ID, role, school, and student number and the owning class's school/teacher. Signed GET URLs expire after 180 seconds.
- Activity-material downloads re-load the class/activity, reject a teacher who does not own the subject, and use short-lived 180-second signed GETs.
- Lesson attachment downloads check same-school teacher ownership or student access/prerequisite progress before delivering the object; signed GETs expire after 180 seconds.
- Quiz-response downloads require an owned attempt (student) or same-school/teacher scope (teacher), require the key prefix to match that saved attempt/student, and require the file key to appear in the persisted answer JSON before signing the 180-second URL.
- Content-image routes re-resolve the image's lesson/activity parent, same-school relationship, teacher ownership and prerequisite state. Image retrieval rechecks the stored object size/type and caps content-image objects at 5 MiB.

### Cron and background jobs
- `/api/cron/live-quiz-outbox` delegates authorization to `isAuthorizedLiveQuizOutboxRequest`, which compares the supplied bearer secret using `timingSafeEqual`.
- `/api/cron/tenant-billing-reminders` performs an equivalent length check and constant-time comparison against `CRON_SECRET`.
- Confirm that Production `CRON_SECRET` is present and unique, not shared with Auth/R2/Google credentials. Keep cron work bounded and idempotent. Never expose secret values in logs.
- Live Quiz outbox dispatch is capped at 25 pending messages per invocation; retry state must remain durable and duplicate-safe.

## Existing regression suite coverage

The current repository includes relevant tests such as:

- `tests/auth-hardening.test.cjs`
- `tests/authentic-demo-authorization.test.cjs`
- `tests/tenant-composite-fks-postgres.test.mjs`
- `tests/tenant-invitations.test.cjs`
- `tests/tenant-operations.test.cjs`
- `tests/tenant-roster-manual-actions.test.cjs`
- `tests/tenant-student-directory-import.test.cjs`
- `tests/class-messenger.test.cjs`
- `tests/live-quiz-session-api.test.cjs`
- `tests/lms-quiz-result-review-api.test.mjs`

The above is a register, not a statement that all tests were run during this inventory task.

## Manual review queue (do not infer authorization from naming)

1. Review all 29 teacher routes for `schoolId` + teacher/subject/class ownership at the actual query/write boundary.
2. Review all 25 LMS routes for class enrollment, quiz attempt ownership, answer/result visibility, grade release, and teacher ownership—especially live-quiz join/events/answers/control/feedback/leaderboard paths.
3. Review all 15 tenant-management routes for current tenant-manager/school-admin identity and path `schoolId` scoping. Re-check the account create/remove flows against current password/OTP and optimistic concurrency controls.
4. Review all public auth/invitation/registration endpoints for streaming byte caps, rate limits, generic responses, token entropy/expiry, one-time use, and account/tenant enumeration.
5. Verify every cron route's production secret exists, rotates independently, and has no manual/unauthenticated bypass.
6. Continue data-flow checks for raw Prisma queries, nested writes, Blob/R2 object keys, Google Drive IDs, and class relation reads. A UI control or client-supplied school/subject/file ID is never an authorization boundary.
7. Run the isolated PostgreSQL role/tenant negative matrix for each sensitive mutation group before considering a route family complete.

## Complete API route file register

### `activities` (2)

- `src/app/api/activities/files/route.ts`
- `src/app/api/activities/materials/download/route.ts`

### `auth` (15)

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

### `calendar` (1)

- `src/app/api/calendar/holidays/route.ts`

### `class-chats` (5)

- `src/app/api/class-chats/[subjectId]/attachments/discard/route.ts`
- `src/app/api/class-chats/[subjectId]/attachments/upload-url/route.ts`
- `src/app/api/class-chats/[subjectId]/messages/[messageId]/attachment/route.ts`
- `src/app/api/class-chats/[subjectId]/messages/route.ts`
- `src/app/api/class-chats/route.ts`

### `cognix` (2)

- `src/app/api/cognix/academic-assistant/route.ts`
- `src/app/api/cognix/teacher-summary/route.ts`

### `content-images` (1)

- `src/app/api/content-images/[id]/route.ts`

### `cron` (2)

- `src/app/api/cron/live-quiz-outbox/route.ts`
- `src/app/api/cron/tenant-billing-reminders/route.ts`

### `health` (1)

- `src/app/api/health/route.ts`

### `integrations` (1)

- `src/app/api/integrations/google/callback/route.ts`

### `lms` (25)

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

### `media` (1)

- `src/app/api/media/route.ts`

### `portal` (1)

- `src/app/api/portal/activity-badges/route.ts`

### `portal-chat` (1)

- `src/app/api/portal-chat/route.ts`

### `profile` (6)

- `src/app/api/profile/email-change/route.ts`
- `src/app/api/profile/email-status/route.ts`
- `src/app/api/profile/media/route.ts`
- `src/app/api/profile/password/route.ts`
- `src/app/api/profile/route.ts`
- `src/app/api/profile/security-otp/route.ts`

### `quick-check` (1)

- `src/app/api/quick-check/route.ts`

### `school-announcements` (1)

- `src/app/api/school-announcements/route.ts`

### `schools` (1)

- `src/app/api/schools/route.ts`

### `student` (12)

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

### `submissions` (5)

- `src/app/api/submissions/download/route.ts`
- `src/app/api/submissions/drive-attachment/route.ts`
- `src/app/api/submissions/drive-upload-session/route.ts`
- `src/app/api/submissions/route.ts`
- `src/app/api/submissions/upload-url/route.ts`

### `teacher` (29)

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

### `tenant-management` (15)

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

## Scope note

This register is intentionally committed separately from feature code. A future authorization fix must include a route-specific negative regression (foreign school ID, foreign subject/class/student/attempt/file key, inactive or revoked account, and insufficient role/tab) alongside the corresponding positive case.
