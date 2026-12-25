# SAGA tenant-isolation model-to-route coverage

**Status:** initial code-search reference index; not a complete security sign-off  
**Source:** GitHub default-branch source search for direct Prisma `.find*` references, cross-checked against representative file contents  
**Schema baseline:** 58 Prisma models  
**Development branch:** `feature/saga-tenant-isolation-foundation-20261225`

## How to read this register

The table records representative source paths returned by model-name search. It is deliberately not represented as a complete CRUD call graph: GitHub's code search is indexed, query syntax and result limits apply, and a model can be accessed through nested Prisma includes/selects, `tx` transaction clients, create/update/upsert/delete operations, raw SQL, or helper functions. Entries that say no direct `.find*` result were returned are **not** evidence that a model is unused or safe to exclude.

Every path still needs review for: trusted principal source, owning school, parent relationship checks, cross-school denial, read and write operations, transaction boundary, and whether the code path is request, scheduled, privileged or operator-only.

## Model-to-route reference

| Prisma model | Representative source references |
|---|---|
| `School` | `src/app/api/schools/route.ts`<br>`src/app/api/auth/google/route.ts`<br>`src/app/api/auth/demo/route.ts`<br>`src/app/manage/[schoolId]/[roster]/page.tsx`<br>`src/app/api/auth/register/route.ts`<br>`src/app/api/profile/media/route.ts`<br>`src/app/api/tenant-management/schools/route.ts`<br>`src/app/[schoolId]/[page]/page.tsx`<br>`src/app/api/tenant-management/payments/export/route.ts`<br>`src/app/api/auth/login/route.ts` |
| `TenantPayment` | `src/app/api/tenant-management/payments/export/route.ts`<br>`src/app/api/tenant-management/schools/route.ts`<br>`src/app/api/tenant-management/schools/[schoolId]/invoices/route.ts` |
| `User` | `src/lib/auth.ts`<br>`src/app/api/auth/demo/route.ts`<br>`src/app/api/auth/login/route.ts`<br>`src/app/api/profile/media/route.ts`<br>`src/app/api/profile/email-change/route.ts`<br>`src/app/api/profile/security-otp/route.ts`<br>`src/lib/google-chat.ts`<br>`src/app/api/student/classes/route.ts`<br>`src/app/api/auth/class-invitation/join/route.ts`<br>`src/lib/google-drive.ts` |
| `TenantInvitation` | `src/app/api/auth/invitation/route.ts`<br>`src/app/api/auth/register/route.ts`<br>`src/app/api/tenant-management/schools/[schoolId]/invitations/route.ts` |
| `TenantInvoice` | `src/app/api/cron/tenant-billing-reminders/route.ts`<br>`src/app/api/tenant-management/schools/[schoolId]/invoices/route.ts` |
| `TenantInvoiceReminder` | `No direct .find* path returned. Known create/delete operations: src/app/api/cron/tenant-billing-reminders/route.ts` |
| `StudentDirectoryRequest` | `src/app/api/auth/student-directory-request/route.ts`<br>`src/app/api/tenant-management/schools/[schoolId]/student-directory-requests/route.ts` |
| `StudentDirectory` | `src/app/api/auth/student-registration-name/route.ts`<br>`src/app/api/quick-check/route.ts`<br>`src/lib/grade-verification-email.ts`<br>`src/app/api/auth/student-directory-request/route.ts`<br>`src/app/api/teacher/student-search/route.ts`<br>`src/app/api/teacher/overview/route.ts`<br>`src/app/api/auth/register/route.ts`<br>`src/app/api/auth/google/class-invitation/route.ts`<br>`src/app/api/teacher/subjects/[subjectId]/route.ts`<br>`prisma/seed-google-chat-reviewers.ts` |
| `StudentSchoolRemoval` | `src/lib/class-enrollment.ts`<br>`src/app/api/quick-check/route.ts`<br>`src/lib/google-auth.ts`<br>`src/app/api/auth/register/route.ts`<br>`src/app/api/auth/google/class-invitation/route.ts`<br>`src/app/api/tenant-management/schools/[schoolId]/[roster]/route.ts`<br>`src/app/api/tenant-management/schools/[schoolId]/portal-account/route.ts`<br>`src/app/api/tenant-management/schools/[schoolId]/student-removals/route.ts` |
| `Subject` | `src/lib/class-chat-access.ts`<br>`src/app/api/portal-chat/route.ts`<br>`src/app/classes/[classSlug]/page.tsx`<br>`src/app/api/teacher/subjects/route.ts`<br>`src/app/api/auth/class-invitation/route.ts`<br>`src/app/[schoolId]/classes/[classSlug]/page.tsx`<br>`src/app/api/class-chats/route.ts`<br>`src/app/api/teacher/hq-schedule/route.ts`<br>`src/app/api/teacher/overview/route.ts`<br>`src/app/api/teacher/submission-monitoring/route.ts` |
| `GradeBand` | `No direct .find* path returned. Nested access is present in the Subject graph, including src/app/api/teacher/subjects/[subjectId]/route.ts and src/app/api/student/grades/route.ts.` |
| `Enrollment` | `src/lib/lms-quiz-access.ts`<br>`src/lib/class-enrollment.ts`<br>`src/app/api/teacher/scores/route.ts`<br>`src/app/api/student/classes/route.ts`<br>`src/app/api/teacher/subjects/[subjectId]/grade-history/route.ts`<br>`src/lib/google-chat-provisioning.ts`<br>`src/app/api/quick-check/route.ts`<br>`src/lib/google-chat.ts`<br>`src/app/api/class-chats/route.ts`<br>`src/app/api/student/grades/route.ts` |
| `GradeChangeHistory` | `No direct .find* path returned. Nested read/write is present through Subject → Enrollment grade-change history`<br>`inspect src/app/api/teacher/subjects/[subjectId]/route.ts and related grade-change handlers.` |
| `GradeCategory` | `src/app/api/teacher/activities/route.ts`<br>`src/app/api/lms/classes/[classId]/activities/route.ts`<br>`nested Subject access in teacher subject and student grades routes.` |
| `Assessment` | `src/app/api/teacher/overview/route.ts`<br>`src/app/api/teacher/scores/route.ts`<br>`src/app/api/teacher/subjects/[subjectId]/assistant/route.ts`<br>`nested Subject/GradeCategory paths in the subject detail and student grade routes.` |
| `Score` | `No direct .find* path returned. Nested access is present under Enrollment and Subject`<br>`inspect teacher subject detail and student grade routes.` |
| `GradeVerificationEmailDelivery` | `src/lib/grade-verification-email.ts` |
| `AuditEvent` | `src/app/api/tenant-management/schools/[schoolId]/activity/route.ts`<br>`writes also occur in tenant provisioning and class/admin flows.` |
| `AuthThrottle` | `src/lib/rate-limit.ts` |
| `PasswordResetToken` | `src/app/api/auth/reset-password/route.ts` |
| `EmailChangeToken` | `No direct .find* path returned`<br>`account email-change flow is in src/app/api/profile/email-change/route.ts.` |
| `SecurityOtp` | `src/app/api/profile/password/route.ts`<br>`related profile/security OTP flows.` |
| `EmailVerificationChallenge` | `No direct .find* path returned`<br>`challenge consumption is part of login, registration and verification helpers such as src/lib/email-verification.ts.` |
| `BankQuestion` | `src/app/api/teacher/activities/route.ts` |
| `ClassActivity` | `src/app/api/student/activities/route.ts`<br>`src/app/api/teacher/scores/route.ts`<br>`src/app/api/activities/files/route.ts`<br>`src/app/api/submissions/route.ts`<br>`src/app/api/submissions/upload-url/route.ts`<br>`src/app/api/teacher/activities/route.ts`<br>`src/app/api/submissions/drive-attachment/route.ts`<br>`src/app/api/submissions/drive-upload-session/route.ts`<br>`src/app/api/student/submission-monitoring/route.ts` |
| `ClassActivityAttachment` | `src/app/api/content-images/[id]/route.ts`<br>`src/app/api/activities/materials/download/route.ts`<br>`src/app/api/teacher/activities/route.ts`<br>`src/app/api/lms/classes/[classId]/content-images/route.ts`<br>`plus Drive audit/readiness tooling.` |
| `ActivitySubmission` | `src/app/api/activities/files/route.ts`<br>`src/app/api/submissions/download/route.ts`<br>`src/app/api/submissions/upload-url/route.ts`<br>`src/app/api/submissions/route.ts`<br>`src/app/api/teacher/activities/route.ts`<br>`src/app/api/submissions/drive-attachment/route.ts`<br>`src/app/api/student/lms/activities/route.ts`<br>`src/app/api/submissions/drive-upload-session/route.ts` |
| `ActivityRubricEvaluation` | `No direct .find* path returned. Nested access likely occurs through ActivitySubmission rubric evaluations`<br>`inspect submission review/grading mutation routes.` |
| `ActivitySubmissionFile` | `src/app/api/submissions/download/route.ts`<br>`plus Drive audit/core tooling.` |
| `QuizAttempt` | `src/app/api/student/activities/route.ts`<br>`src/app/api/teacher/submission-monitoring/route.ts`<br>`src/app/api/teacher/activities/route.ts`<br>`src/app/api/student/submission-monitoring/route.ts`<br>`src/app/api/student/lms/activities/route.ts`<br>`src/app/api/lms/quizzes/[id]/item-analysis/route.ts`<br>`src/app/api/lms/quiz-responses/download/route.ts`<br>`src/app/api/lms/quizzes/[id]/submit/route.ts`<br>`src/app/api/lms/quizzes/[id]/attempt/route.ts`<br>`src/app/api/lms/quizzes/[id]/manual-grade/route.ts` |
| `LmsModule` | `src/app/api/lms/classes/[classId]/modules/route.ts`<br>`src/app/api/lms/quizzes/[id]/attempt/route.ts`<br>`src/app/api/student/lms/activities/route.ts`<br>`src/app/api/lms/quizzes/[id]/submit/route.ts`<br>`src/app/api/lms/classes/[classId]/activities/route.ts` |
| `LmsActivity` | `src/app/api/lms/quizzes/[id]/attempt/route.ts`<br>`src/app/api/lms/quizzes/[id]/submit/route.ts`<br>`src/app/api/lms/classes/[classId]/activities/route.ts` |
| `LmsLesson` | `src/app/api/lms/lessons/[id]/progress/route.ts`<br>`src/app/api/student/lms/lessons/[lessonId]/notes/route.ts`<br>`src/app/api/portal/activity-badges/route.ts`<br>`src/app/api/lms/classes/[classId]/activities/route.ts` |
| `LmsLessonAttachment` | `src/app/api/content-images/[id]/route.ts`<br>`src/app/api/lms/lesson-attachments/[id]/download/route.ts`<br>`src/app/api/lms/classes/[classId]/content-images/route.ts`<br>`src/app/api/lms/classes/[classId]/activities/route.ts`<br>`plus Drive audit/core tooling.` |
| `LmsLessonProgress` | `src/app/api/lms/lessons/[id]/progress/route.ts`<br>`src/app/api/student/lms/lessons/[lessonId]/notes/route.ts`<br>`src/app/api/content-images/[id]/route.ts`<br>`src/app/api/lms/lesson-attachments/[id]/download/route.ts` |
| `LmsLessonNote` | `src/app/api/student/lms/lessons/[lessonId]/notes/route.ts` |
| `LmsQuiz` | `src/lib/lms-quiz-access.ts`<br>`src/app/api/lms/quizzes/[id]/item-analysis/route.ts`<br>`src/app/api/lms/quizzes/[id]/answer-release/route.ts`<br>`src/app/api/lms/quizzes/[id]/live-sessions/route.ts`<br>`src/app/api/lms/quizzes/[id]/attempt/route.ts`<br>`src/app/api/teacher/subjects/[subjectId]/route.ts`<br>`src/app/api/lms/classes/[classId]/activities/route.ts` |
| `LmsQuizQuestion` | `src/app/api/lms/quizzes/[id]/attempt/route.ts`<br>`src/app/api/lms/quizzes/[id]/submit/route.ts` |
| `LmsQuizAttempt` | `src/app/api/lms/quizzes/[id]/item-analysis/route.ts`<br>`src/app/api/lms/quiz-responses/download/route.ts`<br>`src/app/api/lms/quizzes/[id]/submit/route.ts`<br>`src/app/api/lms/quizzes/[id]/attempt/route.ts`<br>`src/app/api/lms/quizzes/[id]/manual-grade/route.ts`<br>`src/app/api/teacher/submission-monitoring/route.ts`<br>`src/app/api/student/submission-monitoring/route.ts`<br>`src/app/api/lms/quizzes/[id]/results/[attemptId]/route.ts`<br>`src/app/api/lms/quizzes/[id]/response-upload-url/route.ts` |
| `LmsQuizResponse` | `No direct .find* path returned`<br>`nested attempt response reads/writes are handled by quiz attempt, submit, manual-grade and review routes.` |
| `GoogleChatConnection` | `src/app/api/teacher/google-chat/spaces/route.ts`<br>`src/app/api/teacher/google-chat/connection/route.ts`<br>`src/lib/google-chat.ts`<br>`src/app/api/class-chats/route.ts`<br>`src/lib/google-chat-provisioning.ts`<br>`src/app/api/teacher/google-chat/subjects/[subjectId]/sync/route.ts`<br>`src/app/api/teacher/google-chat/subjects/[subjectId]/space/route.ts` |
| `GoogleDriveConnection` | `src/app/api/teacher/google-drive/connection/route.ts`<br>`src/lib/google-drive.ts`<br>`src/app/api/teacher/activities/drive-attachment/route.ts`<br>`src/app/api/lms/classes/[classId]/drive-attachment/route.ts`<br>`src/lib/google-drive-permission-lifecycle.ts`<br>`src/app/api/teacher/activities/route.ts`<br>`src/app/api/teacher/activities/drive-upload-session/route.ts`<br>`src/app/api/lms/classes/[classId]/drive-upload-session/route.ts` |
| `GoogleDriveStudentConnection` | `src/app/api/student/google-drive/connection/route.ts`<br>`src/lib/google-drive-student.ts`<br>`src/app/api/submissions/route.ts`<br>`src/app/api/submissions/drive-attachment/route.ts`<br>`src/lib/google-drive-permission-lifecycle.ts`<br>`src/app/api/submissions/drive-upload-session/route.ts` |
| `GoogleIdentity` | `src/app/api/student/google-identity/route.ts`<br>`src/lib/google-auth.ts` |
| `GoogleDriveFilePermission` | `src/lib/google-drive-permission-lifecycle.ts`<br>`src/lib/google-drive-permissions.ts`<br>`scripts/audit-google-drive-access.mjs` |
| `GoogleChatSpace` | `src/app/api/teacher/google-chat/subjects/[subjectId]/space/route.ts` |
| `GoogleChatMembershipSync` | `src/lib/google-chat.ts` |
| `Announcement` | `src/app/api/student/announcements/route.ts`<br>`src/app/api/teacher/announcements/[announcementId]/route.ts`<br>`src/app/api/student/announcements/[announcementId]/read/route.ts`<br>`src/app/api/teacher/subjects/[subjectId]/announcements/route.ts` |
| `SchoolAnnouncement` | `src/app/api/school-announcements/route.ts`<br>`src/app/api/teacher/school-announcements/[announcementId]/route.ts` |
| `AnnouncementRead` | `No direct .find* path returned`<br>`read receipt writes are likely nested/unique-key operations in student announcement read handlers.` |
| `ClassChatMessage` | `src/app/api/class-chats/[subjectId]/messages/route.ts`<br>`src/app/api/class-chats/[subjectId]/attachments/discard/route.ts`<br>`src/app/api/class-chats/[subjectId]/messages/[messageId]/attachment/route.ts` |
| `ClassChatReadReceipt` | `No direct .find* path returned`<br>`read receipt upsert occurs in src/app/api/class-chats/[subjectId]/messages/route.ts and relationship-nested chat projections.` |
| `LmsLiveQuizSession` | `src/app/api/lms/live-quiz/join/route.ts`<br>`src/app/api/lms/quizzes/[id]/live-sessions/route.ts`<br>`src/app/api/lms/live-quiz/sessions/[sessionId]/feedback/route.ts`<br>`src/app/api/lms/live-quiz/sessions/[sessionId]/leave/route.ts`<br>`src/app/api/lms/live-quiz/sessions/[sessionId]/events/route.ts`<br>`src/app/api/lms/live-quiz/sessions/[sessionId]/heartbeat/route.ts`<br>`src/app/api/lms/live-quiz/sessions/[sessionId]/leaderboard/route.ts`<br>`src/app/api/lms/live-quiz/sessions/[sessionId]/control/route.ts`<br>`src/app/api/lms/live-quiz/sessions/[sessionId]/answers/route.ts` |
| `LmsLiveQuizParticipant` | `src/app/api/lms/live-quiz/sessions/[sessionId]/leaderboard/route.ts`<br>`src/app/api/lms/live-quiz/join/route.ts`<br>`src/app/api/lms/live-quiz/sessions/[sessionId]/leave/route.ts`<br>`src/app/api/lms/live-quiz/sessions/[sessionId]/heartbeat/route.ts`<br>`src/app/api/lms/live-quiz/sessions/[sessionId]/feedback/route.ts`<br>`src/app/api/lms/live-quiz/sessions/[sessionId]/events/route.ts`<br>`src/app/api/lms/live-quiz/sessions/[sessionId]/answers/route.ts` |
| `LmsLiveQuizAnswer` | `src/app/api/lms/live-quiz/sessions/[sessionId]/answers/route.ts` |
| `LmsLiveQuizEvent` | `src/app/api/lms/live-quiz/sessions/[sessionId]/events/route.ts`<br>`src/app/api/lms/live-quiz/sessions/[sessionId]/answers/route.ts` |
| `LmsLiveQuizOutbox` | `No direct .find* path returned`<br>`create/dispatch/claim/retry/cleanup is implemented through src/lib/live-quiz/outbox.ts and src/lib/live-quiz/outbox-sql.ts.` |
| `LmsLiveQuizFeedback` | `src/app/api/lms/live-quiz/sessions/[sessionId]/feedback/route.ts` |

## Coverage summary and required reconciliation

- 58 of 58 schema model names were queried against the GitHub source index.
- 47 models had at least one direct `.find*` reference surfaced by the search; the remaining entries may be reached through nested reads/writes, unique-key methods, raw SQL, or limited indexing.
- Several large domains span many route handlers: LMS/Activities, gradebook, submissions/attachments, Google Drive, Google Chat, Portal Chat, announcements and Live Quiz.
- Route references are starting points only. They are not an exhaustive inventory of every callsite under each model.
- Before Phase 0 closes, supplement this index with searches for `.create`, `.createMany`, `.update`, `.updateMany`, `.upsert`, `.delete`, `.deleteMany`, nested writes, `$queryRaw`, `$executeRaw`, and all server actions. Then mark every direct and inherited model path as tenant-bound, control-plane, authentication/system, or explicitly privileged.
- The access-path register contains the first-pass trust boundaries, selected route/query analyses, raw SQL patterns, cron/outbox and provider side-effect classifications.


## Mutation-path search reference (`.create` / `.upsert`)

A second source-index pass searched direct `.create` and `.upsert` method references. These are representative mutation paths that must be included in the route/model review:

| Domain / model family | Mutation references surfaced |
|---|---|
| School and identity provisioning | `src/app/api/auth/register/route.ts`; `src/app/api/tenant-management/schools/route.ts`; `src/app/api/tenant-management/schools/[schoolId]/portal-account/route.ts`; `src/lib/google-auth.ts` |
| Invitations and directory | `src/app/api/tenant-management/schools/[schoolId]/invitations/route.ts`; `src/app/api/auth/student-directory-request/route.ts`; `src/app/api/tenant-management/schools/[schoolId]/student-directory/import/route.ts`; `src/app/api/tenant-management/schools/[schoolId]/student-removals/route.ts` |
| Subject, enrollment and gradebook | `src/app/api/teacher/subjects/route.ts`; `src/lib/class-enrollment.ts`; `src/app/api/auth/class-invitation/join/route.ts`; `src/app/api/teacher/subjects/[subjectId]/route.ts`; `src/app/api/teacher/scores/route.ts`; `src/app/api/teacher/subjects/[subjectId]/attendance/route.ts`; `src/app/api/teacher/activities/route.ts` |
| Activity and submission | `src/app/api/teacher/activities/route.ts`; `src/app/api/submissions/route.ts`; `src/app/api/submissions/drive-attachment/route.ts`; `src/app/api/teacher/activities/drive-upload-session/route.ts`; `src/app/api/submissions/drive-upload-session/route.ts` |
| LMS lessons, quizzes and progress | `src/app/api/lms/classes/[classId]/activities/route.ts`; `src/app/api/lms/lessons/[id]/progress/route.ts`; `src/app/api/student/lms/lessons/[lessonId]/notes/route.ts`; `src/app/api/lms/quizzes/[id]/attempt/route.ts`; `src/app/api/lms/quizzes/[id]/submit/route.ts` |
| Google Drive and Chat | `src/lib/google-drive.ts`; `src/lib/google-drive-student.ts`; `src/lib/google-drive-permissions.ts`; `src/lib/google-chat.ts`; `src/lib/google-chat-provisioning.ts` |
| Announcements and Portal Chat | `src/app/api/teacher/subjects/[subjectId]/announcements/route.ts`; `src/app/api/school-announcements/route.ts`; `src/app/api/student/announcements/[announcementId]/read/route.ts`; `src/app/api/class-chats/[subjectId]/messages/route.ts` |
| Live Quiz | `src/app/api/lms/quizzes/[id]/live-sessions/route.ts`; `src/app/api/lms/live-quiz/join/route.ts`; `src/app/api/lms/live-quiz/sessions/[sessionId]/answers/route.ts`; `src/app/api/lms/live-quiz/sessions/[sessionId]/feedback/route.ts`; `src/lib/live-quiz/outbox.ts` |
| Authentication and system state | `src/lib/rate-limit.ts`; `src/lib/email-verification.ts`; `src/app/api/auth/forgot-password/route.ts`; `src/app/api/auth/reset-password/route.ts`; `src/app/api/profile/security-otp/route.ts` |
| Scheduled billing | `src/app/api/cron/tenant-billing-reminders/route.ts` |

The write search also surfaced key alternate methods: `Score.upsert`, `ActivitySubmission.upsert`, `LmsLessonProgress.upsert`, `LmsLessonNote.upsert`, `LmsQuizResponse.upsert`, Google connection/identity/Drive-permission/Chat-membership upserts, announcement/read-receipt upserts, StudentSchoolRemoval upsert, and Live Quiz Participant upsert.

**Limit:** this pass did not enumerate every update, updateMany, delete, deleteMany, createMany, nested write or raw SQL update. No-match results must not be interpreted as no writes.
