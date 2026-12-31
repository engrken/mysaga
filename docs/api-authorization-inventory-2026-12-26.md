# SAGA API authorization inventory

**Baseline snapshot:** `main` at `4712d3043e25c03d0714bcfbe534eea0139285b8`  
**Reviewed security branch:** `security/saga-account-session-revocation-20261228` at `b43dae038e2cafda815e31a05b04123b8a5dd7ab`  
**Inventory date:** 2026-12-29  
**Scope:** source-tree inventory of Next.js Route Handlers; this is not a claim that every branch has had live adversarial integration coverage.

## Size and route families

The baseline snapshot contained **128** API Route Handler files. The reviewed PR #416 security branch contains **129** Route Handler files: it adds `POST /api/profile/sessions/revoke`. The branch tree has no dedicated `actions.ts` / `action.ts` modules. The earlier source search on the base branch found no `"use server"` directive in source, but the full inline Server Action census has not been re-run against every file on this PR head. Treat the absence of named action modules as a path-count observation, not proof that page-local mutations or Server Actions do not exist.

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
| `/api/profile/` | 7 |
| `/api/quick-check/` | 1 |
| `/api/school-announcements/` | 1 |
| `/api/schools/` | 1 |
| `/api/student/` | 12 |
| `/api/submissions/` | 5 |
| `/api/teacher/` | 29 |
| `/api/tenant-management/` | 15 |
| **Total** | **129** |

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

## Reviewed mutation-boundary and tenant-transaction updates

- `POST /api/submissions` rejects cross-origin mutation metadata before session/body processing. Its bounded JSON parser, uploaded-object HeadObject checks, Drive appProperties checks, and final session-generation-bound submission transaction remain in place.
- `POST /api/teacher/activities` and `DELETE /api/teacher/activities` reject cross-origin requests and enforce streamed request-body ceilings (1 MiB for activity mutations; 2 KiB for draft deletion). `PATCH /api/profile` and `POST /api/lms/quizzes/[id]/submit` reject cross-origin requests before their existing bounded readers.
- The teacher activities handler now runs GET reads through the select-only session-generation-bound read transaction; POST action writes and DELETE run through the signed school-principal transaction. Question-bank writes and Drive connection lookups are also scoped. The shared read-only transaction surface includes the legacy quiz-attempt, question-bank and score delegates needed by this route.
- `GET /api/teacher/subjects` now uses the select-only session-generation-bound read transaction. The POST/PATCH subject mutations now pass the actual signed `teacher.isDemo` state to the principal helper instead of hardcoding `false`; demo teachers are therefore rejected by the helper rather than accidentally being treated as non-demo principals. Removed the unused root Prisma import.
- R2 and Google Drive provider verification and permission operations remain outside database transactions; the final write transaction revalidates the teacher session generation. Source review found no direct root-Prisma tenant query left in this handler. These are source-level findings, not executed test or live integration results.
- `POST /api/teacher/activities/drive-upload-session` now rejects cross-origin requests, caps the streamed JSON request at 4 KiB, and resolves the exact teacher-owned class plus Google Drive connection inside the session-generation-bound select-only read transaction. OAuth token retrieval and Google resumable-session creation remain after that read transaction; no provider grants are changed.
- `PATCH` and `DELETE /api/teacher/announcements/[announcementId]` now reject cross-origin requests, PATCH uses a 16 KiB streamed body cap, and both operations perform the author/school/subject ownership lookup and mutation inside the same signed session-generation-bound principal transaction.
- `GET` and `POST` `/api/teacher/subjects/[subjectId]/announcements` now use session-generation-bound read/write transactions; POST rejects cross-origin requests and caps the streamed JSON body at 16 KiB. The shared read-only transaction surface now includes the announcement delegate.

## Source inventory (all 129 handlers on PR #416 review branch)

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
- `src/app/api/profile/sessions/revoke/route.ts`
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
- **PR #416 — account-wide session revocation: source implementation in Draft on current `main`.** The additive `User.sessionVersion` migration and generation-aware session/auth changes are not merged or deployed. No tests or workflows have been run in this development pass. The manual-only validation workflow is source-only and has not been dispatched. Do not treat all-device revocation as a released Production capability. Google provider grants must still be separately revoked at Google.
- **PR #360 — guarded R2 orphan cleanup: merged.** The script is manual and dry-run-first, but it has not been executed. It requires the dedicated restricted maintenance role, exact owner-confirmed bucket name, candidate review and a maintenance window with affected writes paused.

## Completion gates for a route-by-route security pass

For every handler, record: HTTP methods; authentication helper; principal type; tenant source; object/parent ownership predicate; global-admin exception if any; rate/body/file bounds; mutation transaction; audit event; raw SQL and provider calls; corresponding positive and negative tests. Then exercise synthetic tenants A/B using the restricted runtime role with no tenant context, correct context, mismatched context, nested relation writes, raw SQL, rollback, pool reuse and global jobs.

Do not enable broad RLS policies, reduce Production grants, run a Production aggregate audit, or treat a static path list as proof of effective authorization until the route map and the tenant-context migration are reconciled. This source inventory is an implementation checkpoint, not a security certification.


## 2026-12-27 status clarification

This inventory remains a path list and implementation checkpoint, not a completed authorization audit. PRs #356, #357 and #360 have merged, but their source/docs/CI changes do not establish live Production database posture or Cloudflare configuration. The 129 handlers on the PR #416 review branch still require individual method/principal/tenant/object/parent/raw-SQL/provider/transaction/test review. Re-run a recursive Server Action search and reconcile page-local actions and nested mutations before claiming the inventory complete.


## 2026-12-28 follow-up — account-session generation and revocation (Draft PR #416)

The current-main source branch `security/saga-account-session-revocation-20261228` adds the persisted per-account session generation and the password-confirmed all-device revocation operation.

The generation is included in the signed SAGA session and compared with the current User row on normal session reload. Issuance now carries the database generation for password login (via the public login candidate), registration, demo, class-invitation and Google login. Session-generation binding also covers teacher/student Drive and teacher Chat OAuth state, student Google identity-link state/callback, Engineering HQ delegated schedule/score tokens, class chat and LMS quiz access helpers, Live Quiz session operations, quiz attempts, student activities/submissions, teacher score writes, and profile email changes.

The all-device endpoint requires the current password, same-origin mutation, a streamed 2 KiB body cap and per-account throttling; generation increment and the audit event share the row-locked school-principal transaction. It clears the current browser cookie after commit.

This does **not** establish completion of the 129-handler authorization inventory. It covers named high-risk authenticated operations that were integrated in PR #416. Remaining unclassified handlers, raw SQL and nested writes, workers, cron, public/auth exception surfaces, and inline Server Actions/page-local mutations still require the wider individual route/action review. The migration is not applied to Production; no account-wide session revocation capability is active in Production.

## 2026-12-28 second follow-up — session-generation coverage expanded to additional authenticated writes

PR #416 now also serializes the following mutations with account-wide session generation:
- `POST /api/student/classes`: invitation-code validation, current verified-student lookup, enrollment insert/link and audit event share the locked student-principal transaction; provider enrollment sync happens after commit.
- `POST /api/teacher/subjects` and `PATCH /api/teacher/subjects`: ownership/class-limit checks, subject create/visibility updates and audit events share the locked teacher-principal transaction; optional Google Chat provisioning happens after commit.
- `POST /api/profile/password`: bounded same-origin request, exact current generation, password update, OTP one-use claim, token/OTP cleanup and audit event execute in one row-locked transaction. Password-change timestamp continues to invalidate prior JWTs.
- `POST /api/lms/quizzes/[id]/submit`: quiz publication/enrollment access and attempt/response/gradebook mutations now share one transaction through `withPublishedStudentQuizTransaction`, preventing a session revocation between the access preflight and grading write.
- `POST /api/lms/lessons/[id]/progress` and `POST /api/student/announcements/[announcementId]/read`: ownership/read-window checks and progress/read-marker writes use the same generation-aware transaction; same-origin checks and a 2 KiB progress-body cap are enforced.

These are named source changes only, not proof that every authenticated mutator in the 129-handler inventory is covered. The remaining handlers, raw SQL, workers, external provider actions and Server Actions still need their separate route-by-route assessment. No tests were run.


## Server Action census update (2026-12-29)

A repository-wide GitHub code search on current `main` commit `3b716912775d56ea42337b41dd620ca928196cc5` returned no source file containing the literal `"use server"` directive. The exact filename searches returned zero `actions.ts` files; the two `action.ts` filename hits were UI component files (`CreatePortalAccountAction.tsx` and `StudentSchoolRemovalAction.tsx`), not Server Action modules. On this source snapshot, no Next.js Server Action modules or inline Server Action directives were found.

This closes the Server Action census item only. It does **not** complete the authorization audit: the 129 Route Handlers still require method-by-method principal, tenant/object/parent, transaction, raw SQL, provider side-effect and positive/negative test review. Direct server-side database writes in loaders, helpers, jobs, callbacks and maintenance paths must still be inventoried independently. Re-run the search after any future `"use server"` addition.


## 2026-12-29 branch reconciliation — account session revocation

The PR #416 review branch currently contains 129 Route Handler files, compared with 128 on its recorded base snapshot. The additional handler is:

- `POST /api/profile/sessions/revoke` — authenticated non-demo teacher/student self-service; rejects cross-origin requests; streams at most 2 KiB of JSON; applies identity-scoped attempt throttling; verifies the current password; checks the exact user, school, role and session generation inside `withSchoolPrincipalContextTransaction`; compare-and-increments the persisted `sessionVersion`; writes the audit event in the same transaction; and clears the current cookie after commit.

The source-contract suite `tests/account-session-revocation.test.mjs` checks the route, session-generation issuance/revalidation, key protected mutation paths and manual-only workflow contract. The separate migration integration test is skipped unless explicitly enabled in CI and refuses remote database hosts. Neither test has been run during this development pass, by design.

The PR branch file tree has no named `actions.ts` or `action.ts` module. The earlier base-branch code-search census reported no inline `use server` directive in source, but a new exhaustive content scan of every current branch source file has not been completed. Accordingly, inline Server Actions and page-local mutation paths remain an explicit inventory limitation, not a completed negative finding. The wider 129-route method-by-method authorization review also remains open.


## 2026-12-29 — R2 download authorization follow-through (Draft PR #416)

Four protected R2 GET handlers now use `withSchoolSessionReadContextTransaction` for their database authorization lookup:

- `GET /api/submissions/download` — exact submission/file, activity school, teacher ownership or student enrollment identity, and download-policy check.
- `GET /api/lms/lesson-attachments/[id]/download` — exact lesson attachment, published/available lesson, class enrollment or teacher ownership, and prerequisite completion.
- `GET /api/lms/quiz-responses/download` — exact quiz attempt, school/teacher or student ownership, expected object-key prefix and matching attachment in the response JSON.
- `GET /api/activities/materials/download` — exact activity attachment, publication/availability, teacher ownership or current enrollment.

The helper binds the signed session's exact school/user/role/session generation to the same transaction that revalidates and shared-locks the User and School rows. A concurrent revocation must wait for the database authorization read to finish; this does not revoke an already-issued signed URL or stop a provider read/response already in progress. Its callback is SELECT-only by contract; PostgreSQL cannot combine a READ ONLY transaction with the required `FOR SHARE` locks, so source callers must preserve the no-write invariant. Signed R2 reads remain short-lived (180 seconds) after authorization; already-issued URLs can remain usable until expiry and are not synchronously revoked by a later session-generation increment.

The Content Canvas image and activity submission/Vercel Blob retrieval paths were subsequently migrated in this PR branch; other remaining R2 media/download handlers still need individual transaction-bound review. This is a targeted improvement, not completion of the full 129-route authorization inventory. Source-contract coverage was added; tests remain deferred.


## 2026-12-29 — Query-only transaction surface for protected R2 downloads

The session-bound helper now exposes a TypeScript transaction projection containing only `findFirst`, `findUnique`, `findMany` and `count` methods for the nine delegates used by submission, lesson attachment, quiz response, activity material, Content Canvas image, activity-file and enrollment authorization. Mutation methods are absent from the callback type. The helper still uses a normal transaction to permit the `FOR SHARE` locks that serialize against session revocation; it must not be changed to PostgreSQL READ ONLY mode. Six protected file/media retrieval handlers use this restricted projection. Source assertions were updated; validation remains deferred.


## 2026-12-29 — Additional media retrieval paths bound to session generation

The query-only helper coverage now includes two more protected media paths:

- `GET /api/content-images/[id]` — one session-bound authorization transaction covers lesson-image lookup, prerequisite completion, class-activity image lookup, enrollment/publication checks and teacher-only draft-class preview identity. R2 HEAD/GET calls occur after the transaction, using the server-derived object key and the existing 5 MiB object-size/MIME checks.
- `GET /api/activities/files` — the class/activity ownership check and stored submission-file metadata match now run in the same generation-bound transaction; the private Vercel Blob read occurs after authorization.

The source-contract test now checks all six protected R2/Vercel Blob retrieval routes for the query-only transaction helper and absence of root-Prisma model access. The helper type exposes only the query methods required by those handlers. This remains a targeted media tranche, not a completed audit of all 129 Route Handlers.


## 2026-12-29 — media retrieval reconciliation

The session-bound query-only authorization projection was extended from the four primary R2 downloads to also cover `GET /api/content-images/[id]` and `GET /api/activities/files`. The former checks lesson/activity ownership, enrollment/publication, prerequisites and teacher draft-preview ownership before an R2 metadata/byte read. The latter checks teacher class ownership or student enrollment/publication and matches the stored file metadata before a private Vercel Blob read. The current six-path tranche is not the complete media or 129-route audit; remaining handlers still require individual review. A session revocation that occurs after the authorization transaction commits can still race with downstream provider access or response delivery, so these checks do not promise instantaneous cancellation of an in-flight request.

 
## 2026-12-29 — Student archive/restore authorization tranche

The two methods in `/api/tenant-management/schools/[schoolId]/student-removals` now use the session-generation-bound school-admin/tenant-manager authority helper. Administrator password verification and the target-school archive/restore queries, account/token invalidation and audit event use the same transaction client. Both POST/PATCH enforce same-origin metadata and a streamed 8 KiB request-body cap. Google Drive permission-entitlement reconciliation remains post-commit. A source-contract test was added and wired to `test:tenant`; validation remains deferred. This is one additional reviewed mutation pair, not completion of the 129-handler authorization inventory.

 
## 2026-12-29 — Additional school administration route tranche

The following school-admin operations now use `withSchoolAdminAuthorityTransaction` instead of root-Prisma operations outside the signed generation boundary:

- Student directory bulk import: the administrator password check, per-school import advisory lock, duplicate scans, inserts and audit event share one transaction. POST now has same-origin protection and a 1 MiB streamed body cap (the schema remains capped at 250 rows).
- Student directory request list/decision: GET runs under the current admin authority; PATCH keeps request status transitions, duplicate checks, directory creation and audit atomic, with same-origin and 2 KiB body cap.
- Student portal-account provisioning: the account/activation-token/enrollment/audit transaction revalidates the acting administrator and verifies the current password inside that transaction. Activation email is delivered post-commit; failure cleanup is re-authorized and scoped to the exact account/token.
- School settings: GET/PATCH use the administrator authority helper; duplicate-name lock/check, settings update and audit are atomic. PATCH uses same-origin and a 4 KiB streamed body cap.
- Student and teacher rosters: GET reads and PATCH manual verification, directory edit, account identity/verification changes and token invalidation use the transaction client under the admin lock. Tenant-manager protection is checked in that same transaction. PATCH uses same-origin and an 8 KiB streamed body cap; notices are post-commit.
- The prior student archive/restore tranche is retained and now sits alongside these school-admin routes.

Added `tests/tenant-school-admin-routes-security.test.mjs` and kept it in `test:tenant`. Source read-back confirmed the edited routes no longer import/call root Prisma and that provider email/Drive work is outside the database transaction. These contract checks have not been executed. This is a meaningful increase in reviewed route coverage, not completion of the full 129 Route Handler inventory or Server Action/page-local mutation census.

## 2026-12-30 — R2 upload URL mutation controls

All six private R2 presigned upload URL handlers now have same-origin mutation validation and streamed bounded JSON parsing: assignment upload, teacher activity attachment, LMS lesson attachment, LMS quiz response attachment, Content Canvas image upload, and Class Chat attachment. Content Canvas pending-image DELETE now also checks origin and uses the same 4 KiB bounded reader. The existing signed Content-Length contract remains on every presigned PUT.

These are upload URL issuance/request controls, not proof of provider-side bucket quotas or lifecycle settings. No external R2 configuration was inspected or changed. Orphan cleanup remains manual and dry-run-first; no automated cron deletion or provider lifecycle rule is enabled by this source change.

## 2026-12-30 — R2 upload authorization transaction follow-through

A focused review of all six private presigned-PUT URL handlers found four class-scoped routes that had size/origin controls but still used root-Prisma reads for class or attempt authorization. The teacher activity attachment and LMS lesson upload routes now perform their teacher/class lookup through `withSchoolPrincipalContextTransaction`. The LMS quiz-response route now reads the in-progress attempt, response attachment count/bytes and class grade status through the same student/session-generation-bound transaction. Content Canvas class ownership and pending-image attachment-existence checks now use the locked teacher authority transaction. Assignment uploads already used the student principal transaction; Class Chat uses its dedicated access transaction.

Added source-contract assertions for the four migrated routes, including the signed `sessionVersion` and absence of root Prisma imports. These changes close the identified root-client authorization gap for the reviewed upload issuance routes; provider upload remains outside the DB transaction and is not synchronously cancelled by a later revocation. The six-route scan is limited to the private R2 presigned-PUT handlers currently indexed in the repository and is not the complete API/Server Action audit. Tests remain deferred.


The quiz-response upload follow-through was tightened further: the handler now uses the existing `withPublishedStudentQuizTransaction` helper so quiz publication/availability, enrollment identity, the active attempt, response attachment aggregate and class grade status are checked within one student session-generation-bound transaction. This removes the prior split access/attempt transaction window. Provider URL signing remains after commit.


## 2026-12-30 — Bounded R2 inline document delivery

A second-pass review of the private R2 read routes found that the activity-material and LMS lesson-attachment inline preview handlers buffered provider response bodies with `transformToByteArray()` without first checking the provider-reported response length. Both handlers now reject missing/invalid or greater-than-3-MiB response lengths before buffering and verify the consumed byte count against the provider length. The 3-MiB ceiling matches the current upload policy for these class-material / lesson-attachment paths. Normal downloads continue to use short-lived private presigned redirects; the inline cap does not change the download path. The content-image route already applies its separate 5-MiB object limit.

The source-contract regression test now asserts the pre-buffer size check and post-buffer byte-count verification in both handlers. Provider-side bucket quotas, account-level limits, lifecycle, and token scope remain unverified and unchanged.


## 2026-12-30 — Profile media upload authorization follow-through

POST /api/profile/media now checks same-origin mutation metadata, rejects demo-account writes, and bounds the complete streamed multipart body to 3 MiB plus 64 KiB framing/field overhead before parsing FormData. The file itself remains limited to JPEG/PNG/WebP and 3 MiB. Blob creation occurs before the database transaction; the profile/school path lookup and update then run through the signed session-generation-bound school-principal transaction. Stale principal/session errors fail closed and trigger best-effort cleanup of the newly uploaded blob. The prior object is deleted only after the path update commits. This is a source change only; no Blob provider setting or object was changed, and tests remain deferred.


## 2026-12-30 — Private profile media read-path follow-through

GET /api/media no longer authorizes a Blob merely because its pathname begins with the current user's or school's namespace. It now checks the exact requested path against the currently assigned profile image or school/department logo field inside the session-generation-bound school read transaction. The path is bounded and rejects traversal/control characters; response MIME is restricted to the accepted image types and the response is private/no-store with nosniff and sandbox CSP. This closes stale-object access within a valid prefix. Source-contract coverage was added but not executed.


## 2026-12-30 — Google Drive attachment endpoint follow-through

The student and teacher Drive attachment verification endpoints now enforce same-origin mutation metadata and a 4 KiB streamed JSON body limit before parsing. Assignment/class ownership, enrollment and grade-state checks, and Drive connection lookup run through the session-generation-bound school read transaction rather than root Prisma. Provider file verification remains outside the transaction and checks SAGA appProperties for the exact school, actor, resource and purpose. Source-contract coverage was added but not run; Drive permissions and provider configuration were not changed.

## Teacher attendance route — source review checkpoint

- `GET`: authenticated teacher; exact teacher + school + subject selector; all subject/roster/score/directory reads use the generation-validated select-only school transaction; private no-store response.
- `POST`: same-origin mutation; 4 KiB streamed JSON ceiling; signed teacher principal with session generation and demo-write rejection; subject/category/schedule/grade-state validation, subject row lock, assessment + initial attendance scores + audit event in one transaction.
- `PUT`: same-origin mutation; 16 KiB streamed JSON ceiling; maximum 50 unique enrollment/assessment pairs; exact subject ownership and attendance-only assessment validation in the same principal transaction as the row lock, parameterized score upsert and audit writes.
- No root Prisma client access remains in this handler. No external provider call is made. Source-contract tests were added but intentionally not executed in this development pass.

## Teacher bulk score import and grade-history route — source review checkpoint

- `POST /api/teacher/subjects/[subjectId]/bulk-scores`: same-origin mutation; 2 MiB streamed JSON cap; schema maximum 5,000 cells; duplicate pair rejection; lock exact teacher/school Subject before loading enrollments and assessments; validate exact class membership, linked-activity and attendance exclusions, score maxima and score/status exclusivity; chunked parameterized upserts and audit event share one signed session-generation-bound teacher-principal transaction. Demo writes are rejected by the principal helper.
- `GET /api/teacher/subjects/[subjectId]/grade-history`: exact enrollment + subject + teacher + school predicate; history read now uses the select-only generation-bound school transaction; private no-store response.
- Neither handler uses the root Prisma client for tenant operations. Static regression assertions were added but not executed.

## Teacher ISO workbook export — source review checkpoint

- `POST /api/teacher/subjects/[subjectId]/iso-export`: same-origin guard; 600,000-byte streamed JSON ceiling (not Content-Length-only); bounded Zod schema; exact teacher/school Subject lookup and associated categories, bands, assessments, enrollments, scores and student-directory enrichment through the select-only session-generation-bound school transaction.
- The signed Python export call occurs after the database read transaction; no database mutation is performed by this handler. The provider call and HMAC payload remain server-side. Static assertions were added but not executed.

## Main teacher gradebook route — GET method source checkpoint

- `GET /api/teacher/subjects/[subjectId]`: exact teacher/school/subject lookup and all nested category, grade-band, assessment, enrollment, score, grade-history-count and directory-name reads use the select-only session-generation-bound school transaction. Response is private/no-store.
- The route's PATCH and POST methods are explicitly **not covered** by this GET refactor; they remain open for method-by-method authorization, origin/body-limit, transaction and provider-side-effect review.

## Main teacher subject mutation ingress — source checkpoint

- PATCH and POST now reject cross-origin mutation requests and parse JSON through a streamed 512 KiB ceiling.
- **Not complete:** this large multi-operation handler still has operation-specific root-Prisma preflight reads and direct transaction blocks. Same-origin/body bounds do not replace the required signed session-generation transaction, object/parent ownership, and post-commit provider-side-effect review. Do not mark PATCH/POST complete based on this ingress change.
 
## Teacher single-score mutation — source checkpoint

- `PUT /api/teacher/scores` now rejects cross-origin mutation metadata before parsing; the existing 2 KiB streamed body ceiling and session-generation-bound principal transaction remain in place for enrollment/assessment ownership, grade-state checks, score write and audit event.

## Teacher subject PATCH operation updates — source checkpoint

- `updateSubject`: school-row lock serializes same-school Class ID uniqueness checks; Subject row lock + exact teacher/school read; draft-state and duplicate-ID checks; update + audit in the same signed principal transaction.
- `saveGradeSheetComponents`: signed principal transaction, session generation + demo rejection, Subject lock and draft-state recheck; class components, optional teacher default and audit are atomic.
- `setStudentVisibility`: signed principal transaction, Subject lock, current visibility read, update and audit atomic.
- The legacy broad root-Prisma `ownedSubjectForMutation` read was moved below these branches. Remaining PATCH branches, including grade correction, and POST operation branches remain open and must not be treated as complete.

## Teacher subject POST category operation — source checkpoint

- Category creation no longer relies on a root-Prisma subject snapshot. It locks the exact teacher/school Subject within the signed session-generation-bound principal transaction, re-reads grade state, categories and assessment links, and performs all hierarchy/weight/name/allocation validation from that current locked state.
- Pending category edits, new category creation and audit event are atomic. Demo writes are rejected by the principal helper.
- The broad subject read remains only for the separate roster-import branch; that roster operation is still open for transaction/tenant-scoping review.

## Teacher subject POST roster operation — source checkpoint

- Roster import now avoids the root-Prisma subject preflight. The signed principal transaction locks School then exact teacher-owned Subject, rechecks draft state and academic year, calculates school-wide seat usage against the current plan, checks duplicate enrollment IDs and matches existing student accounts within the school, then inserts roster rows and audit event atomically.
- Optional Google Chat sync runs only after commit. Response roster and student-directory display-name reads use the select-only session-generation-bound transaction.
- The assessment-creation operation remains separate and still requires transaction-bound validation and mutation review.

## Teacher subject POST assessment operation — source checkpoint

- Assessment creation now runs entirely through the signed teacher-principal transaction. It locks and re-reads the exact teacher-owned Subject and current categories, assessments and enrollments before validating category membership/leaf status, attendance schedule/date/override rules, duplicate attendance days and weight consistency.
- Assessment row, initial attendance PRESENT score rows, and audit event commit atomically. No root-Prisma query remains in the POST handler; no provider side effects are required by this operation.
- Category and roster operations in the same POST handler were also separately moved to scoped principal transactions; roster response enrichment uses the select-only read transaction.

## Teacher submitted-grade correction — source checkpoint

- `PATCH gradeChange` now performs the exact teacher/school Subject lock and current grade-state, grade-band, category, assessment and enrollment/score reads inside the signed session-generation-bound principal transaction.
- Grade calculation, unchanged/scale validation, enrollment override, return-to-Registrar status, stale verification-email outbox suppression, grade-change history and audit event commit atomically.
- This operation no longer depends on the broad root-Prisma subject preflight. Recall/delete/submit and remaining PATCH operations are not covered by this change.

## Teacher grade recall — source checkpoint

- `PATCH recallGrades` locks and re-reads the exact teacher-owned Subject through the signed session-generation-bound principal transaction; the draft-state guard, reset of grade status/public visibility/submission/verification timestamps and audit event are atomic. No root-Prisma preflight is required.

## Teacher subject deletion — source checkpoint

- Metadata read now uses the select-only session-generation-bound transaction. Drive entitlement reconciliation and Google Chat member removal remain pre-delete because cascading the Subject first would discard provider permission ownership evidence.
- Final delete locks/rechecks exact teacher/school Subject, requires DRAFT, and commits audit + exact scoped delete in the signed principal transaction. No root-Prisma tenant access remains in this branch.
- Residual operational behavior: if external cleanup succeeds but final DB deletion fails (e.g. stale session/state change), the Subject remains but provider access may already be removed; retry after reauthorization/reconciliation.

## Teacher grade submission — source checkpoint

- `PATCH submitGrades` now performs all gradebook completeness, allocation, item-weight, open-activity and pending assignment/quiz review checks against a locked subject snapshot in the signed principal transaction. Submission status and audit event are atomic.
- No root-Prisma tenant read/write remains in this operation. Registrar verification remains separate and still requires its own transaction-bound review.

## Teacher Registrar verification — source checkpoint

- `PATCH verifyGrades` locks/re-reads exact subject state and enrollment IDs inside the signed session-generation-bound principal transaction; expected submittedAt validation, VERIFIED state update, audit event and verification-email outbox creation are atomic.
- Email dispatch occurs only after commit. No root-Prisma tenant read/write remains in this operation.

## Teacher roster update — source checkpoint

- `PATCH updateEnrollment`: exact Subject lock, DRAFT state, roster target/duplicate validation, matching active student lookup, enrollment identity update and audit event use one signed principal transaction.
- Drive permission reconciliation for the old student and sync for the new student remain post-commit; directory display-name enrichment is session-generation-bound. No root-Prisma tenant read/write remains in this operation.

## Teacher roster removal — source checkpoint

- `PATCH deleteEnrollmentId`: signed principal transaction locks/rechecks DRAFT Subject, reads exact enrollment, removes Chat membership before cascade delete, then writes audit. The compensation path restores Chat membership if provider removal succeeded but the transaction fails.
- Drive entitlement cleanup runs after successful DB commit. No root-Prisma tenant read/write remains in this operation.

## Teacher grading setup copy — source checkpoint

- `PATCH copyGradingFromSubjectId` locks target and source Subject rows in deterministic ID order and re-reads exact teacher/school ownership, target DRAFT/empty-assessment state and source academic year in the signed principal transaction.
- Category hierarchy remapping, grade-band replacement and audit event are atomic. No root-Prisma tenant read/write remains in this operation.

## Teacher student remark update — source checkpoint

- `PATCH remark` locks/rechecks the exact teacher-owned Subject in DRAFT, validates the enrollment, updates the remark and writes the audit event in one signed principal transaction. No root-Prisma tenant read/write remains in this operation.

## Teacher grading category deletion — source checkpoint

- `PATCH deleteCategoryId` uses the signed principal transaction to lock/recheck the teacher-owned DRAFT Subject, read the exact category and its assessment/child references, reject non-empty categories, then delete and audit atomically. No root-Prisma tenant access remains in this operation.

## Teacher assessment deletion — source checkpoint

- `PATCH deleteAssessmentId` locks/rechecks the exact teacher-owned DRAFT Subject, reads the exact assessment and both legacy/LMS activity links, rejects linked records, then deletes the assessment and writes audit atomically in the signed principal transaction. No root-Prisma tenant access remains in this operation.

## Teacher grade-band updates — source checkpoint

- `PATCH gradeBands` uses the signed principal transaction for Subject DRAFT lock, current grade-band ownership validation, update/create/delete and audit. No root-Prisma tenant access remains in the operation.

## PATCH route — remaining legacy snapshot boundary

- The broad teacher-owned subject snapshot is now loaded only within the three still-unconverted PATCH branches: grading-template replacement, assessment bulk edits and category-tree edits. Converted operations no longer perform an unnecessary root-Prisma preflight.
- These three branches remain open; do not mark the PATCH handler fully transaction-scoped until their reads and writes are moved into the signed principal transaction.


## 2026-12-31 follow-up — Teacher grading-template replacement transaction

The grading-template replacement operation in `PATCH /api/teacher/subjects/[subjectId]` has been moved to `withSchoolPrincipalContextTransaction`. It now validates the signed `sessionVersion`, locks the exact teacher/school Subject row, fetches its current category and assessment graph through the transaction client, and applies category replacement, assessment reassignment and the audit event in that same transaction. The branch no longer uses `ownedSubjectForMutation` or root Prisma. A source-contract test was added. The separate assessment-bulk-edit and category-tree-edit branches in this handler still use the legacy preflight/write pattern and remain open. No validation was run.


## 2026-12-31 follow-up — Teacher subject grading PATCH transaction coverage

The three remaining grading-structure operations in `PATCH /api/teacher/subjects/[subjectId]` are now migrated: grading-template replacement, assessment bulk edits and category-tree edits. Each runs under `withSchoolPrincipalContextTransaction`, binds the signed `sessionVersion`, locks the exact teacher/school Subject row, reads its current validation snapshot via the transaction client and commits the related writes/audit event atomically. Assessment updates retain linked Class Activity/LMS synchronization, quiz attempt protections, question-point rescaling and due-date time preservation. Category updates retain tenant membership, parent/leaf, allocation and cycle validation. The obsolete root-Prisma helper and import were removed; the route has no root-Prisma usage. Source-contract regressions were added. This is a scoped method-level improvement, not completion of the full 129-handler or Server Action/worker/raw-SQL inventory. Tests and runtime validation remain deferred.


## 2026-12-31 follow-up — LMS class activity route scope

The five methods in `src/app/api/lms/classes/[classId]/activities/route.ts` now use generation-bound select-only/read or principal write transactions. The route has no direct root-Prisma calls. POST validates class status, prerequisite lesson and Drive connection in scoped reads, rechecks prerequisites after the locked Subject row, and performs mutation/audit writes in the principal transaction. PUT delegates after a capped clone parse; PATCH/DELETE use 4 KiB request limits; POST/PUT use 2 MiB. All mutation methods enforce same-origin requests. Google/R2 provider operations remain outside transactions; the Drive token refresh persistence callback in this route uses the current principal context and a conditional compare-and-update on the exact token generation. Note: other shared Google Drive helper callers still use default persistence and remain to be inventoried. No validation was run.
