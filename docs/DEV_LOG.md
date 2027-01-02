## 2026-12-31 — Student Google Drive assignment routes use tenant-bound reads and bounded JSON

- Moved the assignment publication/availability/grade-state lookup, student enrollment resolution, offline-submission check and Drive connection lookup in both `/api/submissions/drive-attachment` and `/api/submissions/drive-upload-session` into one `withSchoolPrincipalContextTransaction` callback.
- The authenticated Student and School are revalidated/locked before the protected assignment and connection reads. Root Prisma no longer reads these protected models in either endpoint.
- Both small JSON payloads are streamed under a shared 4 KiB byte cap. Existing not-found, not-open, grade-lock, no-enrollment, offline-work and missing-Drive responses are preserved.
- Google Drive metadata verification and resumable-upload initialization remain external network calls after the DB transaction commits; final submission persistence retains its separate authorization check.
- Added source regression coverage for body cap, exact principal transaction, all four scoped reads and absence of root Prisma reads. Tests were not executed; generation-bound checks still await ordered #416 integration.

## 2026-12-31 — Google class-invitation callback now uses exact public tenant/user contexts

- Replaced the plain root `prisma.$transaction` in `completeGoogleClassInvitationOAuth` with `withPublicGoogleClassInvitationContextTransaction`, binding the signed invitation hash, school, verified Google email and normalized Student ID for the entire account/identity/enrollment transaction.
- The callback now locks the exact School and invitation Subject rows with `FOR SHARE`, evaluates invitation expiry after acquiring those locks, locks the approved StudentDirectory row with `FOR UPDATE`, and locks/revalidates the exact Student User row with `FOR UPDATE`.
- After resolving/creating the account, it installs the exact User ID context before GoogleIdentity reads/writes and enrollment. The conditional User update checks role, school, Student ID, email and active status and requires exactly one updated row.
- Added a source regression for tenant/user context, row-lock order, fresh invitation timestamp and no root transaction escape.
- This #418 branch still predates #416's sessionVersion schema. The final stack must integrate generation-bearing OAuth state and principal checks from #416 before claiming account-wide session-revocation coverage. No tests/build/Neon/Production DB, Google provider grant, deployment or merge was performed.
## 2026-12-31 — Student Google Drive token refresh uses tenant-checked compare-and-set

- Moved the post-refresh access-token write from root Prisma into a school-context transaction.
- Before persistence the refresh path revalidates the active, verified Student and active school, checks that no active student-removal record exists, and confirms the exact connection ID, school, student and Google subject still match.
- The update uses compare-and-set predicates for the expected refresh token and prior access-token expiry. If another request refreshed first, the later request reads and returns the newer persisted token instead of overwriting it.
- Added source regression coverage for provider call → tenant transaction → account/connection check → conditional update → concurrent-refresh fallback.
- No tests/build/Neon or Production database operation, Google grant modification, secret access, deployment or merge was performed. The #418 branch still requires #416 session-generation integration before claiming generation-bound OAuth state.
## 2026-12-31 — Student Google Drive OAuth persistence revalidates live tenant authority

- Replaced the callback's root-Prisma student/connection preflight and final upsert with school-context transactions.
- The callback checks the signed-state student before exchanging the provider authorization code, then rechecks the current Student row, email verification, disabled status, active school/subscription and active student-removal state in the same transaction that reads and upserts the Google Drive connection.
- Added transaction-scoped advisory serialization per school/student so concurrent OAuth callbacks cannot race to attach two different Google identities to the same Student.
- Provider token exchange and userinfo HTTP calls remain outside database transactions; token persistence occurs only after verified email/Drive scope and the final transaction-bound account check.
- Added source regression coverage for preflight → provider exchange → final principal transaction → connection upsert ordering and for the roster/school/advisory-lock requirements.
- This branch's User schema predates PR #416's `sessionVersion` column, so OAuth state generation revocation still requires ordered integration of #416 before claiming end-to-end generation binding. No test, build, Neon/Production DB operation, Google provider grant, deployment or merge was performed.
## 2027-01-01 — Partial R2 cleanup failure reporting

- Changed partial R2 deletion failures to set a non-zero process exit status while preserving the detailed partial-result report; added a source-contract regression and documented the operator response. No R2 operation or test execution was performed.

## 2027-01-01 — R2 orphan apply bound to a reviewed candidate inventory

- Added an order-independent, versioned SHA-256 digest for the complete orphan-candidate key set. Dry-run reports the digest without exposing object keys or student/tenant file paths.
- Apply mode now requires `--confirm-candidate-digest` from a reviewed dry run, rescans the inventory, and aborts before the first R2 delete when the candidate-set digest differs. The digest covers all candidates even when the apply batch is capped; each later batch requires a fresh dry-run review.
- Preserved the seven-day minimum age, prefix allowlist, dedicated read-only maintenance role, exact bucket and paused-upload confirmations, bounded batch, and immediate per-object reference recheck. The cross-service race still requires the documented no-upload-writes maintenance window.
- Added a source-contract regression for the digest and pre-delete guard. No test/build/Actions run, SAGA Neon access, R2 listing/deletion, environment/credential change, merge or deployment was performed; consolidated validation remains pending.

## 2026-12-31 — R2 conditional-delete capability boundary recorded

- Checked Cloudflare's current R2 S3 conditional-operation matrix against AWS S3 DeleteObject documentation.
- R2's documented conditional operations cover multipart initiation/completion, copy, and put; DeleteObject is not listed. The cleanup runbook now explicitly prohibits assuming that AWS `DeleteObject.IfMatch` is an R2-supported atomic guard.
- The documented maintenance window, paused writes, candidate review, final read-only DB reference check, age gate and bounded delete batch remain mandatory. No R2 object, bucket, token, database, workflow or deployment was accessed or changed.

## 2026-12-21 — Confirmed deletion for student private lesson notes

**Base:** `main` at `580cd6071c13d8c6026a60c4d34447ea6f3c7e2b`.
**Branch:** `fix/lms-student-note-delete-20261221`.

- Added an explicit delete action for an existing student-owned note, followed by an in-dialog confirmation. A successful deletion removes only the record matching the authenticated student and current lesson; the student can immediately create and save a replacement note.
- The DELETE endpoint repeats the existing student-role, published lesson, same-school enrollment and prerequisite access checks. It is idempotent and does not accept a client-supplied student ID.
- Teacher Student View Preview remains local-only and exposes no student-note deletion request or saved-record action.
- No Prisma schema/migration, Neon data operation, new Neon branch, R2 allocation or third-party dependency is required.
- Release candidate: `0.60.0-beta.6`. Production release remains gated on exact-head CI and one manual Production deployment from `main`.

## 2026-12-18 — Separate School/Class Announcements, Native Portal Chat and Google Chat Space management (IMPLEMENTATION IN REVIEW; draft PR #334)

**Base:** `main` at `91199f88059d219d6d6f74f1b54f03ab87df73f2`.  
**Branch:** `feat/school-announcements-portal-chat-google-space-20261218`.

### Existing-system audit

- Class announcements already use `Announcement` / `AnnouncementRead`, tenant/teacher scoped routes, draft/publish/schedule/pin/archive/expiry, and read receipts. Their required `subjectId` remains class-scoped; it must not be made nullable or reused for the school-wide board.
- Native Portal Chat already has `ClassChatMessage` and `ClassChatReadReceipt`, `findClassChatAccess`, cursor-paged GET/POST message routes, rate limiting, and private R2 upload/discard/download routes. The current visible `ClassChatsHub` instead mounts a Google Chat send-only composer. Reuse the existing native backend and switch the UI to it.
- Google Chat has separate teacher connection tokens, Space create/link/status, membership sync/removal, and manual sync management. Those are retained for Space management and external launch. The message-specific Google Chat API/UI and student-specific Chat OAuth/token storage are removed. A follow-up least-privilege pass also detects legacy teacher Chat grants containing `chat.messages.create`, blocks their use, and prevents the old over-scoped refresh token from being silently retained during reconnect.
- R2 client already reads `R2_BUCKET_NAME`, `R2_ENDPOINT`, `R2_ACCESS_KEY_ID`, and `R2_SECRET_ACCESS_KEY`; no new storage provider or environment variables should be needed.

### Implemented scope (consolidated draft PR #334)

1. **School-wide announcements:** add a distinct `SchoolAnnouncement` table/relation, school-admin/teacher write routes and same-school teacher/student read route, plus a school-wide bulletin page. Keep class `Announcement` and `AnnouncementRead` unchanged as the class board. Render safe Markdown/rich-text formatting with responsive, pinned-first announcement cards.
2. **Class announcements:** preserve teacher class CRUD/pin/archive and compiled class feed. Add the same-school enrollment-scoped student class board to a student-readable class workspace route and add a filtered class-announcement feed mode. No cross-tenant or unassigned-class access.
3. **Native Portal Chat:** add a Google-independent class list API, reuse the existing native message/read-receipt/R2 APIs, and replace the current Google message UI with a Messenger-style split-pane Portal Chat UI. Reuse pagination/throttle/access protections. Extend only safe MIME allowlists for small image/audio/video attachments, retaining existing 5 MB cap.
4. **Google Chat:** add a separate Google Chat hub with external `Open in Google Chat` links and existing teacher Space management controls. Keep existing Space routes/helpers and automatic membership syncing on enrollments. Best-effort auto-create a Space when a class is created if the teacher already has a valid Google connection; invite the enrolled verified roster after new/manual Space creation. Keep manual create/link, sync/retry, refresh, replacement/unlink tools.
5. **Detach messaging OAuth:** remove `chat.messages.create` from new teacher Google Chat OAuth and remove the separate student Chat OAuth connection/model/routes. Remove/retire the in-app Google message POST. Enforce an exact teacher scope allowlist; detect saved teacher connections still carrying the retired message scope, block their Space actions, and prevent retaining an old over-scoped refresh token when Google does not return a replacement.
6. **Navigation/privacy/help/tests:** distinguish `Portal Chat`, `Google Chat`, `School announcements`, and `Class announcements`; preserve the old `/announcements` URL as a compatibility redirect/entry point if needed. Update Privacy/Terms and fixed assistant guidance, add regression tests, and update this roadmap and dev log.

### Verification and restrictions

- Keep every read/write tenant scoped. Teachers manage their own class announcements and owned class Spaces; students read only their enrolled class notices/messages; school-board read access is only for active same-school accounts. School-wide announcement writes are limited to school admins/teachers, reads include same-school students and teachers.
- No direct database operation against Neon, no production migration execution, no seed/branch/index/extension operation, no Preview or Production deployment, no release/version/footer change, no Google Drive scope/ACL/R2 bucket/policy changes, no dependencies unless strictly necessary.
- Include additive Prisma migration(s) and verify them against disposable PostgreSQL in GitHub Actions only. Existing `R2_*` env variables remain required; do not invent `BLOB_*` names.
- Preserve public-demo isolation; demo messages/notices remain local/read-only.
- PR remains draft/unmerged pending review and explicit release approval.

### Completion criteria

School and class announcement boards are visibly distinct; native Portal Chat is fully usable without Google Chat credentials or endpoints; Portal Chat attachments use private R2; Google Chat is a separate provision/manage/invite/launch tool and has no in-app message composer; mobile split pane has no page-level horizontal overflow; regression/authorization tests, Prisma validation, type-check, lint, Next build and five applicable CI workflows pass.
 

### PR #334 initial implementation checkpoint — 19 December 2026

- The approved architecture is native SAGA Portal Chat as the canonical internal class conversation; Google Chat is separate optional class-Space provisioning, membership management and external launch only. The bidirectional bridge in PR #287 was closed as not planned.
- Consolidated draft PR: https://github.com/engrken/mysaga/pull/334. Branch: `feat/school-announcements-portal-chat-google-space-20261218`. Base `main`: `91199f88059d219d6d6f74f1b54f03ab87df73f2`.
- Initial CI exposed stale reconnect/legal-version assertions, a case-sensitive PostgreSQL `regclass` lookup and JavaScript quoting defects, unescaped JSX text, effect-driven state-update lint violations, and obsolete lint targets. The source/test issues were corrected. All five applicable exact-head GitHub Actions passed on `d4740fc10fb5600859883cfa50e94423c94e394a` on 19 December 2026: Learning Workspace (`50422444964`), SAGA Class Messenger (`50422445162`), Google Chat integration (`50422445005`), Dependency Security (`50422445039`), and Secret Scan (`50422444913`).
- Updated the public legal/help disclosures for the new architecture: Privacy Notice `2.20` (effective 19 December 2026), Terms `2026-12-19.2`, Google OAuth reviewer guide updated to teacher-only Space and membership scopes, and the fixed Virtual Assistant now distinguishes Portal Chat from external Google Chat.
- Security review found the migration could otherwise drop `GoogleChatStudentConnection` while encrypted student refresh-token records might remain. The migration now fails closed when that legacy table is non-empty; isolated PostgreSQL tests prove it aborts before schema changes, then applies only after fixture cleanup. A separate review found legacy teacher `GoogleChatConnection` records may retain `chat.messages.create`: the code now detects and blocks those saved connections, rejects new auth responses with extra scopes, and refuses to keep an old over-scoped refresh token if Google does not issue a replacement. SAGA's Disconnect action deletes local Chat tokens only; it does not invoke Google's project-wide revocation endpoint because that can invalidate the user's separate SAGA Drive grant. Teacher grant cleanup and any student grant/local-record cleanup remain separately approved Production prerequisites. No Production row count, OAuth grant, token, or database was queried or changed.
- Portal Chat v1 deliberately retains explicit manual conversation refresh (and refresh after the sender's own message). Incoming messages are not automatically pushed. Avoid recurring polling/read-receipt writes while Neon capacity is constrained; revisit bounded foreground polling only after role-balanced usage telemetry demonstrates a need. Do not add Pub/Sub, a paid realtime service or an unbounded timer.
- The UI/test follow-up passed all five required GitHub Actions on code/test head `f3561a1ad355fb0345399e2d7ddc5f9d09a1373e`: Learning Workspace `50423825924`, SAGA Class Messenger `50423825930`, Google Chat integration `50423826027`, Dependency Security `50423825950`, and Secret Scan `50423825926`. The three later branch commits changed only `ROADMAP.md` and `docs/DEV_LOG.md`; no app/test source changed after this validated code/test head.
- Code-review follow-up: after a successful latest-page read, the UI now clears that class's local unread badge. The Refresh action reloads messages first (so the API commits its read receipt), then reloads the class index so previews/unread state are recalculated. Regression assertions cover both behaviors; no polling or realtime provider was added.
- Responsive desktop/tablet/mobile review remains developer QA during implementation. Formal authenticated teacher/student acceptance is deferred until all planned implementations are complete and will be scheduled as one consolidated phase before final release; it is not a per-feature implementation gate. Production migration is separately blocked until existing student Chat OAuth grants/records are safely cleaned up and any teacher Chat grant containing the retired message scope is cleaned up under explicit approval. Google project-wide revocation may also invalidate Drive; SAGA will not invoke it automatically. The migration guard and runtime scope checks prevent silent token loss or use.
- Added R2 upload hardening: direct PUT URLs bind file length, MIME and disposition headers, expire after five minutes, and a failed HEAD size/type check triggers best-effort object deletion. Public demo Google Chat class-space metadata is also isolated; demo requests return an empty class list and the UI does not fetch live Spaces.
- Draft-only boundary: no merge, Production migration, Neon operation, Vercel Preview/Production deployment, release-version/footer bump or environment/OAuth configuration change.

---

## 2026-12-18 — PR #332 review follow-up: opt-in submission lookup (PRE-WORK PLAN — COMPLETED)

**Review finding:** The added assignment/legacy-quiz lookup runs unconditionally inside `/api/student/lms/activities`. That route is also consumed by the normal LMS workspace, which does not need Action Center submission suppression. Running two extra Prisma reads for every consumer is avoidable under the Production Neon CU-hours constraint.
**Scope:** Keep the lookup in the same authenticated route, but execute it only when the Student Action Center sends an explicit `includeSubmissionStatus=1` query parameter. Normal LMS workspace calls retain the same response shape with a false `hasSubmission` default and skip both extra reads.
**Additional regression:** Add a direct helper test proving a row is rejected when its enrollment is mapped to a different subject than its Class Activity, even if both IDs are otherwise present.
**Target files:**
1. `src/app/api/student/lms/activities/route.ts` — gate only the two existing parallel submission queries and status-key build behind the opt-in flag; preserve every query filter.
2. `src/components/student-portal/StudentActionCenter.tsx` — set the flag for the Action Center's request.
3. `tests/student-submissions.test.mjs` — verify the opt-in gate, confirm the ordinary LMS workspace does not opt in, and cover mismatched enrollment subject.
4. `docs/DEV_LOG.md` and `ROADMAP.md` — record final review correction and exact CI handoff.
**Acceptance:** completed. Default LMS endpoint calls skip both added submission-status queries; Action Center requests retain the same suppression behavior; enrollment-subject mismatch fails closed; exact-head tests, type-check, lint, Next.js build and all five GitHub workflows pass.
**Restrictions:** No merge, release-version bump, Vercel deployment, Neon operation, migration, schema/index, environment, OAuth, Drive, R2 or dependency change.


## 2026-12-18 — PR #332 final senior review and verification (POST-WORK)

**PR:** [#332 — Bound Action Center submission lookup](https://github.com/engrken/mysaga/pull/332)  
**Branch:** `perf/student-action-center-submission-lookup-20261218`  
**Base:** `main` at `c902cad1ee4c5c5f12f7a641d98429aa7e7b7357`  
**Final application/test commit:** `c119ae71d1e365a45b4f9ec4745762136f263a2b`  
**Status:** Reviewed; all five exact-head GitHub Actions workflows passed. PR remains unmerged.

### Review findings and corrective action

- The initial implementation performed the two additional legacy assignment/quiz status reads on every call to `/api/student/lms/activities`, including the separate LMS workspace consumer. That was unnecessary database work under the Neon CU-hours guardrail.
- The final implementation gates the reads behind `includeSubmissionStatus=1`. Only `StudentActionCenter` sets this parameter. The ordinary `LmsStudentActivities` workspace request does not set it, so it skips both submission-status queries.
- Existing filters remain unchanged: the student's enrollment IDs, assessment IDs in the published LMS response, enrolled subject IDs, OPEN/CLOSED class activity states, publication timestamp, `offline: false` for assignments, and non-null `submittedAt` for legacy quiz attempts. The two lookups remain parallel.
- Added a direct helper test for the enrollment-to-subject mismatch case. Such a row is rejected even when its activity has a valid assessment ID.
- The full paginated `My submissions` history endpoint/UI remains unchanged. The Action Center retains its one-request feed and existing LMS quiz-attempt/lesson progress rules.

### Exact-head CI evidence

All five workflows completed successfully on `c119ae71d1e365a45b4f9ec4745762136f263a2b`:
- [Learning workspace regression](https://github.com/engrken/mysaga/actions/runs/50286565030) — LMS/student and class navigation regressions, release tests, TypeScript, ESLint and Next.js production compilation.
- [Google Chat integration validation](https://github.com/engrken/mysaga/actions/runs/50286564930) — isolated Prisma/schema baseline and migration-contract validation, OAuth/Drive contracts, TypeScript, and full application build/test chain.
- [SAGA class messenger validation](https://github.com/engrken/mysaga/actions/runs/50286564895) — messenger/class regressions, demo checks, TypeScript and affected-file lint.
- [Dependency security](https://github.com/engrken/mysaga/actions/runs/50286564961) — passed.
- [Secret scan](https://github.com/engrken/mysaga/actions/runs/50286565015) — passed.

### Scope and remaining acceptance

- Changed application files for this review correction: `src/app/api/student/lms/activities/route.ts`, `src/components/student-portal/StudentActionCenter.tsx`, and `tests/student-submissions.test.mjs`.
- No schema/migration/index/dependency/environment/OAuth/Drive/R2/billing change. No Neon branch, database query, seed or production data operation.
- No Vercel Preview/Production deployment or project-setting change. Production remains SAGA `0.60.0-beta.3`, deployed application commit `e65b4f2`.
- No local clone/build was available; verification evidence is GitHub Actions on the exact application/test commit.
- Authenticated student acceptance remains required after school resumes: confirm previously submitted class assignments/legacy quizzes disappear from outstanding tasks, a class mismatch does not suppress work, LMS quizzes still follow their submitted-at checks, and the full paginated submission history is intact.
- **Next agent:** do not merge/deploy without the owner's explicit release approval. Before merge, re-fetch `main`, confirm PR mergeability and exact-head checks, then merge only under owner authorization. For the next Production release, follow the normal version bump and deliberate manual Vercel deployment gate.

---

r dependency change.

---

## 2026-12-18 — PR #332 matching-rule test hardening (PRE-WORK PLAN — COMPLETED)

**Milestone:** Add executable, database-independent coverage for the assessment-to-class submission matching used by the Student Action Center. This is a focused follow-up within Cycle 3 / PR #332, not a separate feature or release.
**Base branch:** `main` at `c902cad1ee4c5c5f12f7a641d98429aa7e7b7357`  
**Working branch:** `perf/student-action-center-submission-lookup-20261218`  
**Pre-work PR head:** `68bfc42ea9ea94c030ad935b1990277570ee6f88`  
**Status:** Implemented and verified; PR #332 remains open and in draft. This pre-work scope was recorded before application edits.

### Scope and target files

1. `src/lib/student-lms-submission-status.ts` (new) — extract the small pure rule that accepts submitted assessment rows only when the row's enrollment maps to the same subject as its Class Activity, and creates/checks subject-plus-assessment keys.
2. `src/app/api/student/lms/activities/route.ts` — delegate the existing status-key construction and lookup to that helper; preserve the current Prisma filters, parallel query shape, API response shape, and tenant/enrollment visibility boundaries.
3. `tests/student-submissions.test.mjs` — directly test same-class matching, same assessment in a different class, mismatched assessment, null/empty assessment, missing enrollment mapping, and merging rows from both assignment-submission and legacy-quiz sources.
4. `package.json` — include the helper in the existing strict ESLint target list if required; no dependency or script-chain changes otherwise.
5. `docs/DEV_LOG.md` and `ROADMAP.md` — record exact post-work files, verification evidence and handoff after implementation.

### Acceptance checklist

- [x] Pure helper has no Prisma, Next.js, session, or database dependency.
- [x] Same subject + same assessment is recognized as submitted.
- [x] A submission from another subject/class cannot suppress the task, even when its assessment identifier matches.
- [x] Different, null, empty, or unmapped identifiers fail closed.
- [x] Both existing legacy assignment and quiz result collections can be combined without changing their query filters.
- [x] Existing student Action Center API contract and independent full submission-history cursor API are unchanged.
- [x] Run focused Node tests, TypeScript, ESLint, and the full production build through GitHub Actions on the exact candidate head.
- [x] Keep PR #332 draft/open; no merge, Preview/Production deployment, release-version change, or production action without separate explicit approval.

### Infrastructure and release guardrails

- No Neon branch, database query/write, migration, seed, index, extension or schema operation.
- No Vercel Preview/Production build, deploy, promotion, rollback, setting or environment change.
- No OAuth, Google Drive ACL, R2, dependency, billing or student-record change.
- The implementation remains on this existing PR branch. Current Production remains SAGA `0.60.0-beta.3`; release metadata will be handled only during a separately approved release-preparation step.


## 2026-12-18 — PR #332 matching-rule test hardening (POST-WORK RESULT)

**Pre-work plan commit:** `a4c11a2d328880559046f5d3856ab78c8b26a2bf`  
**Final application/test commit:** `a18c8b354ecdc264a4ee0c6a17e4f0e1c6b220d8`  
**PR:** [#332 — Bound Action Center submission lookup](https://github.com/engrken/mysaga/pull/332)  
**Branch:** `perf/student-action-center-submission-lookup-20261218`  
**Status:** Exact-head CI passed; PR remains draft/unmerged.

### Implemented changes

- Added `src/lib/student-lms-submission-status.ts`, a pure helper with no database, Prisma, Next.js or authentication dependency. It builds submission keys only when an enrollment's mapped subject matches the Class Activity subject, then checks a subject-plus-assessment key for the LMS task.
- Updated `src/app/api/student/lms/activities/route.ts` to use the helper. The two existing assignment-submission and legacy-quiz lookups remain parallel and preserve their existing student enrollment IDs, linked assessment IDs, subject IDs, OPEN/CLOSED, publication-time, offline-submission and submitted-at filters.
- Updated `tests/student-submissions.test.mjs` with direct tests for same-class matching, cross-class isolation, a different assessment in the same class, and null/empty/unmapped identifiers. Existing API source-contract tests still verify the student-scope filters and independent full submission-history cursor endpoint.
- Added the helper to the existing `package.json` ESLint target. No package/dependency or lockfile change was made.

### CI and correction history

- The first helper candidate `46a745a0ad5fc3bae662c2a7131583f41dc81542` exposed one TypeScript narrowing error (`TS2345`) because a Boolean expression did not narrow an optional assessment ID. This candidate was not accepted as verified.
- Replaced it with an explicit early-return guard in `a18c8b354ecdc264a4ee0c6a17e4f0e1c6b220d8`. All five workflows then passed on that exact application/test head:
  - [Learning workspace regression](https://github.com/engrken/mysaga/actions/runs/50281937144) — Prisma validation, LMS/student and class-workspace regression tests, release/version tests, TypeScript, ESLint and Next.js production compile.
  - [Google Chat integration validation](https://github.com/engrken/mysaga/actions/runs/50281936992) — isolated PostgreSQL/schema and OAuth/Drive contract tests, TypeScript, and full application build/test chain.
  - [SAGA class messenger validation](https://github.com/engrken/mysaga/actions/runs/50281936925) — class/messenger regression, demo validation, TypeScript and affected-file lint.
  - [Dependency security](https://github.com/engrken/mysaga/actions/runs/50281937082) — passed.
  - [Secret scan](https://github.com/engrken/mysaga/actions/runs/50281936886) — passed.

### Files changed in this follow-up

- `src/lib/student-lms-submission-status.ts` (new)
- `src/app/api/student/lms/activities/route.ts`
- `tests/student-submissions.test.mjs`
- `package.json`
- `ROADMAP.md`
- `docs/DEV_LOG.md`

### Infrastructure, release and handoff

- No Neon operation, production/preview database connection, query, migration, seed, index, schema or extension change.
- No Vercel Preview/Production build/deployment, environment or project setting change.
- No OAuth, Google Drive ACL, R2, billing, email, dependency or student-record change.
- Production remains `0.60.0-beta.3`, deployed source commit `e65b4f28771f41f3fc17e79a4cec3f490e8509a5` (footer build label `e65b4f2`). No release-version change was made while this PR remains draft. A later approved fix release would advance the beta sequence and obtain its build SHA from the actual Vercel Production commit.
- No local clone was available in this execution environment; validation evidence is from the exact-head GitHub Actions runs above. Do not characterize CI as local execution.
- **Next agent:** keep PR #332 draft until the owner authorizes review/merge. Before any merge, recheck that `main` is still the intended base and review the final PR diff. After any separately approved Production release, defer real student acceptance until students return: verify that submitted assignments/quizzes disappear from outstanding tasks, another class's submission does not hide the task, and the independent **My submissions** history remains complete. PR #331's mobile save/retry/reader acceptance remains separately deferred until school resumes.

---

## 2026-12-18 — Student Action Center submission lookup (implemented; CI verified; PR draft)

**PR:** [#332 — Bound Action Center submission lookup](https://github.com/engrken/mysaga/pull/332)  
**Branch:** `perf/student-action-center-submission-lookup-20261218`  
**Base:** `main` at `c902cad1ee4c5c5f12f7a641d98429aa7e7b7357`  
**Validated application/test head:** `dca0dc2b93812890e0368bc2417d08a62e0eb585`  
**Status:** Open draft; no merge and no deployment.

### Audit findings

- The student Action Center loaded the LMS activity feed and then loaded the submission-history feed, sequentially requesting every additional page before rendering outstanding tasks. The number of requests grew with the student's entire submission history.
- The dashboard compared `LmsActivity.id` with `ClassActivity.id` returned by submission history. They are distinct record identifiers, so the comparison did not reliably detect a submission. The two models link through the associated `Assessment` record and its `assessmentId`.

### Implementation

- `src/app/api/student/lms/activities/route.ts` now resolves a `hasSubmission` flag for the LMS activities already fetched for the authenticated student's enrolled classes. Only assessment IDs from the returned LMS modules are considered.
- The status lookup reads non-offline `ActivitySubmission` rows and submitted legacy `QuizAttempt` rows, constrained to the student's enrollment IDs, the linked assessment IDs, enrolled subject IDs and published Class Activity states. It preserves the existing OPEN/CLOSED and `publishAt` visibility rules.
- All identity-compatible enrollment rows are considered. A row contributes only when its enrollment subject equals the linked Class Activity subject. The status set is keyed by subject and assessment, preventing another class's submission from hiding a task.
- `StudentActionCenter` now needs one LMS activity request. It no longer walks all submission-history cursors. Existing LmsQuizAttempt submitted-at checks, lesson progress/lock logic, due dates, task sorting and retry/empty/error states remain.
- The separate `StudentSubmissionMonitoring` history component and `/api/student/submission-monitoring` cursor API are unchanged.
- Regression contracts were added/updated in `tests/student-submissions.test.mjs` and `tests/student-dashboard-2.test.cjs`.

### Exact-head CI evidence

All four applicable GitHub Actions passed on application/test source head `dca0dc2b93812890e0368bc2417d08a62e0eb585`:

- [Learning workspace regression](https://github.com/engrken/mysaga/actions/runs/50270675586) — LMS/student regression suites, Class Workspace navigation tests, release/version tests, TypeScript, lint and Next.js production compilation.
- [Google Chat integration validation](https://github.com/engrken/mysaga/actions/runs/50270675582) — isolated schema and OAuth contract validation, TypeScript, and full application build/test suite.
- [Dependency security](https://github.com/engrken/mysaga/actions/runs/50270675644) — passed.
- [Secret scan](https://github.com/engrken/mysaga/actions/runs/50270675562) — passed.

### Scope and acceptance boundary

- No schema/migration, index, Neon operation, OAuth/Drive/R2, dependency, environment, billing or Vercel setting change.
- No existing submission, grade, score or submission-history record is changed or removed. No Preview or Production deployment was created.
- Authenticated student acceptance is deferred until students return to school. Verify that a previously submitted task is suppressed in the Action Center and remains present in the full submission history, including on mobile.

---

## 2026-12-18 — Cycle 3 student mobile LMS reliability (implemented; CI verified; PR draft)

**PR:** [#331 — Student LMS progress and mobile reader reliability](https://github.com/engrken/mysaga/pull/331)  
**Branch:** `fix/student-lms-mobile-reliability-20261218`  
**Base:** `main` at `c902cad1ee4c5c5f12f7a641d98429aa7e7b7357`  
**Validated application/test head:** `a9ebaad7c161854579af723a0af7920d7276f540`  
**Status:** Open draft; no merge and no deployment.

### Audit findings addressed

- Lesson completion previously changed local state before the progress endpoint had confirmed persistence. The parent callback also caught and swallowed API errors, allowing the reader to treat a failed save as successful.
- The lesson/quiz reader was appended after the full activity list without scrolling to or focusing the new reader region.
- Student grade-detail retry retained an earlier error after a successful fetch.
- DOCX preview retry retained an earlier error while reopening the preview.

### Implementation

- `src/components/lms/LessonStudentViewer.tsx`: progress writes are serialized; completion state and badge refresh are applied only after the corresponding `onProgress` promise resolves. A visible saving state, latest-payload retry and inline error state preserve a recoverable path after failure. The scroll-completion trigger is issued once per lesson selection rather than on every subsequent scroll event.
- `src/components/lms/LmsStudentActivities.tsx`: let progress API failures propagate to the reader, update local module completion only after the server confirms the save, and scroll/focus newly opened lesson/quiz regions. The behavior honors reduced-motion settings.
- `src/components/student-portal/StudentAcademicDetails.tsx`: clear an old error before retry and after successful data retrieval.
- `src/components/lms/DocumentAttachmentViewer.tsx`: clear stale DOCX preview errors from the user's explicit close/reopen action; do not set state synchronously inside the effect.
- Tests updated in `tests/activity-attachments.test.cjs`, `tests/student-dashboard-2.test.cjs`, and `tests/activity-badges.test.mjs`. The activity-badge assertion now enforces that badge refresh occurs after the awaited server completion save.

### Exact-head CI evidence

All four applicable workflows passed on application/test source head `a9ebaad7c161854579af723a0af7920d7276f540`:

- [Learning workspace regression](https://github.com/engrken/mysaga/actions/runs/50267501225) — Prisma validation, LMS/learning-workspace regression, class navigation regression, release tests, TypeScript, lint, and Next.js production compile.
- [Google Chat integration validation](https://github.com/engrken/mysaga/actions/runs/50267501221) — isolated schema and contract validation, TypeScript, and full application build/test chain (including the attachment preview tests).
- [Dependency security](https://github.com/engrken/mysaga/actions/runs/50267501211) — passed.
- [Secret scan](https://github.com/engrken/mysaga/actions/runs/50267501368) — passed.

### Scope and acceptance boundary

- No database schema or migration, Neon production operation, OAuth scope, Google Drive ACL, R2 storage, dependency, environment variable, or Vercel setting change.
- No Preview or Production deployment was created. Current Production remains SAGA `0.60.0-beta.3` at deployment `dpl_51AdFsv53SsYd6oAQ9msUHgdANPy`.
- Automated source and CI verification passed. Real authenticated student phone/tablet acceptance remains outstanding and must exercise successful progress saves, failed saves and retry, and lesson/quiz reader navigation.
- StudentActionCenter's sequential full submission-history pagination is deliberately unchanged and remains a separate performance investigation.

---

## 2026-12-18 — SAGA v0.60.0-beta.3 Production deployment completed

**Release:** `0.60.0-beta.3`  
**Merged PR:** [#330 — Flush pending score and attendance saves before exports](https://github.com/engrken/mysaga/pull/330)  
**Production commit:** `e65b4f28771f41f3fc17e79a4cec3f490e8509a5`  
**Vercel project:** `faculty-grade-portal` (`prj_g36aPe1eiSyh6yIkjrJv28tiMgE9`)  
**Production deployment:** `dpl_51AdFsv53SsYd6oAQ9msUHgdANPy` — `READY`  
**Deployment URL:** https://faculty-grade-portal-fu0j0yiql-kentbsece-7567.vercel.app  
**Production aliases:** `my.sagaportal.online`, `sagaportal.online`, `mysaga.vercel.app`, plus the two Vercel project aliases. Vercel reports `aliasError: null`.

### Pre-release review and verification

- PR #330 was reviewed against `main` at `4411615028e5728a3c6b2172d56b9dd384a72075`. It was mergeable with a clean merge state. The squash-merge commit tree exactly matched the reviewed PR head tree.
- The application/test source head `2729e95ed4cac7d089f6f39018b4f189c7aa412b` passed all five GitHub Actions workflows: Learning Workspace Regression, Google Chat Integration Validation, SAGA Class Messenger Validation, Dependency Security, and Secret Scan. The two PR commits after that tested source head were documentation-only changes to `ROADMAP.md` and `docs/DEV_LOG.md`.
- Vercel Git-triggered deployments remained disabled (`vercel.json` has `deploymentEnabled` false for `**`, `main`, and `qa-preview`). The deployment was created manually for the exact merge commit, not from a preview.

### Vercel build evidence

- Vercel reported the deployment as `READY`; Next.js 16.4.6 compiled successfully, TypeScript completed, and 84 static pages were generated.
- The production `npm run build` chain completed, including all configured test suites, lint, Next.js build and the final activity-attachment checks. The scorebook export regression tests passed.
- One non-blocking npm warning was emitted: unknown env config `cache-dir`. The build succeeded; no change to project or environment configuration was made to address it.

### Post-deployment smoke checks

- `https://my.sagaportal.online/api/health` — HTTP 200; response reported `service=saga`, `status=ok`, `database=ok`.
- `https://sagaportal.online/updates` — HTTP 200; displayed current version `0.60.0-beta.3` and deployment build `e65b4f2`.
- `https://my.sagaportal.online/login` — HTTP 200.
- Vercel runtime error query — no runtime error clusters in the sampled post-deployment period.
- Vercel runtime logs — no matching error/fatal records in the sampled 15-minute window after deployment.
- The new deployment is marked as a rollback candidate; the immediately previous Production deployment `dpl_5L5RveYBzfQ4KPrs4G7F6ZU42CTj` (`0.60.0-beta.2`) remains available as the prior production version.

### Scope / remaining manual acceptance

- No Prisma schema change or migration was included. No Neon branch, seed, schema update or application data write was performed as part of deployment. The health endpoint confirmed production database connectivity.
- No environment variable, dependency, OAuth, Google Drive ACL, R2, domain or Vercel project setting was changed during release.
- [ ] Teacher-led follow-up acceptance: test Generic and ISO final-grade PDF/Excel, Record Scores Excel and populated CSV with pending score and attendance changes; simulate a failed save and successful retry; confirm exports are blocked on failure; verify blank templates and class-roster exports remain unaffected. This requires an authenticated teacher session and was not represented as completed by the automated CI or HTTP smoke checks.**Release status:** Production is live on `0.60.0-beta.3`. The release build SHA is supplied dynamically by Vercel at runtime; `src/data/releases.json` intentionally retains `deploymentBuildId: null` rather than storing a self-referential deployment identifier.

---

## 2026-12-18 — Cycle 3 scorebook export save-boundary protection (IMPLEMENTED; CI VERIFIED)

**Implementation branch:** `fix/scorebook-export-flush-20261218`  
**Pull request:** [#330 — Flush pending score and attendance saves before exports](https://github.com/engrken/mysaga/pull/330) (OPEN, DRAFT; not merged).  
**Base:** `main` commit `4411615028e5728a3c6b2172d56b9dd384a72075`.  
**Final validated PR head:** `2729e95ed4cac7d089f6f39018b4f189c7aa412b` (includes latest-class snapshot protection, PDF loaded-class guard, export-filename regression update, and release metadata).  
**Release candidate metadata:** `0.60.0-beta.3`; the Production release remains `0.60.0-beta.2` until separately approved and deployed.

### Implemented changes

- `src/components/Portal.tsx`: converted the attendance batch flush into a promise-backed, awaitable queue with in-flight sharing, batching, requeue on failure and retained retry/status messages; added a drain helper. Updated the workbook drain to clear its timer ref after cancellation. Added a shared save gate that flushes workbook scores, then attendance, and rechecks that both queues and timers remain empty before export readiness. Added a `detailRef` synchronized on layout commit so exports use the latest committed class snapshot after the save wait; cancel if the active class changed during the wait. Added an explicit loaded-class guard for PDF export.
- The shared gate now protects Generic and ISO final-grade PDF/print, Generic and ISO final-grade Excel, Record Scores Excel, and populated score CSV. A failed save stops the export and reports a clear cancellation message. Blank score-template CSV and class-roster export remain independent.
- `src/lib/scorebook-export-guard.ts`: added the pure sequential flush/recheck helper.
- `tests/fcu-grade-format.test.cjs`: added tests for awaited sequential queue flushing, a second drain when a new edit arrives during a flush, fail-closed behavior on either queue, guards across each data-bearing export entry point, latest-snapshot use and loaded-class checks. `tests/export-filename.test.cjs`: updated its ISO export filename assertion to use the validated `exportDetail` snapshot.
- `.github/workflows/learning-workspace-regression.yml`: extended lint to include the new save-gate helper.
- `ROADMAP.md`: changed the export race from a prospective source-audit item to implemented/CI-verified work, while retaining pre-release teacher acceptance as a gate.
- Release metadata: bumped `package.json`, root `package-lock.json` version fields, and `src/data/releases.json` to `0.60.0-beta.3`; updated `tests/footer-version.test.cjs` to assert the new release. `deploymentBuildId` stays null until a real Vercel Production deployment provides the build SHA.

### Verification evidence (final validated PR head `2729e95ed4cac7d089f6f39018b4f189c7aa412b`)

All five GitHub Actions workflows on the final PR head completed successfully:

- [Learning workspace regression](https://github.com/engrken/mysaga/actions/runs/50248616823) — passed Prisma validation, `npm run test:activities`, `npm run test` (including scorebook and export-filename regressions), release-manifest tests, `npm run type-check`, `npm run lint` plus explicit lint of the new helper, and `npx next build`.
- [Google Chat integration validation](https://github.com/engrken/mysaga/actions/runs/50248616779) — passed its ISO generator tests, Prisma validation, isolated schema checks, Google Chat/Drive scope tests, TypeScript, and `npm run build` (full application build/test chain).
- [SAGA class messenger validation](https://github.com/engrken/mysaga/actions/runs/50248616768) — passed class/messenger, demo and Google Chat regression checks, TypeScript and lint.
- [Dependency security](https://github.com/engrken/mysaga/actions/runs/50248616829) — passed.
- [Secret scan](https://github.com/engrken/mysaga/actions/runs/50248616820) — passed.

Actions identified and helped correct the test timing/fixture assertions, export filename expectation, and PDF loaded-class type guard during implementation. All checks are green on the exact final head above. No local commands are claimed: this execution container could access the GitHub integration but could not resolve `github.com` for a local clone. GitHub Actions supplied the isolated CI execution instead.

### Scope and infrastructure impact

- Database schema/migrations: none.
- Neon production reads/writes, branches, seeds or migrations: none. Database checks in GitHub Actions used disposable local PostgreSQL service containers only.
- Environment variables, secrets, OAuth scopes, Google Drive ACLs, R2 objects, Vercel settings and dependencies: unchanged.
- Production deployments: none. Git-triggered Vercel deployments remain disabled.

### Acceptance and handoff

- [x] Score/attendance queue drain and export call-site gates implemented.
- [x] Focused scorebook regressions, full test chain, TypeScript, lint and Next production compilation passed in GitHub Actions.
- [x] Release metadata prepared at `0.60.0-beta.3`; actual deployment build ID deliberately unset.
- [ ] Owner/teacher acceptance: perform each PDF/XLSX/CSV export with pending scores and attendance; simulate failed save and retry; verify exports are blocked on failure and resume after successful retry; verify blank template and roster exports remain unaffected.
- [ ] Owner review and explicit approval to merge PR #330.
- [ ] Separate explicit Production deployment approval; deploy only the exact approved main commit using the manual Vercel release gate, then record the returned build SHA in the release manifest. Keep Production at `0.60.0-beta.2` until that deployment is completed.

**Next handoff:** Review PR #330 and complete the teacher-led save/export acceptance above. Do not merge or deploy until explicit owner approval. No further source changes are presently required by CI.

---

## 2026-12-18 — Cycle 3: scorebook export consistency and pending-save protection (COMPLETED; CI VERIFIED)

**Milestone:** Ensure every data-bearing scorebook export waits for pending score and attendance saves; block export when either save fails.
**Base:** `main` at `4411615028e5728a3c6b2172d56b9dd384a72075` (SAGA `0.60.0-beta.2`; Production deployment `dpl_5L5RveYBzfQ4KPrs4G7F6ZU42CTj`, `READY`).
**Working branch:** `fix/scorebook-export-flush-20261218`.
**Status:** Implementation and GitHub Actions validation complete on PR #330. PR remains OPEN/DRAFT; no merge or Production deployment has been made.

### Audit findings

- `src/components/Portal.tsx` maintains a debounced `workbookPendingRef` queue (300 ms) and `ensureWorkbookSaved()`; the guard is currently used by grade-state transitions and bulk-score import, but is not awaited by all scorebook export handlers.
- Data-bearing export entry points requiring a save-boundary audit include Generic and ISO final-grade PDF/print, Generic and ISO final-grade Excel, Record Scores Excel, and populated score CSV.
- Blank score-template CSV and roster exports must remain independent of score-save state; do not block non-data exports unnecessarily.
- Attendance has a separate pending queue and `flushAttendanceMarks()`. Its in-flight and failed states must be made awaitable without duplicate writes or weakening the existing error/retry behavior wherever an export includes attendance-derived values.
- The print effect waits for two animation frames before invoking `window.print()`; the selected print mode must not be set until required save queues have completed.
- A pending score/attendance write failure must prevent export creation, keep the existing data intact, and present a clear retryable error. Do not silently export a stale snapshot.

### Planned scope and target files

1. `src/components/Portal.tsx` — trace every export call site; add one reusable save gate for the appropriate pending score/attendance queues; preserve existing download/print UX and export data contracts.
2. `tests/fcu-grade-format.test.cjs` — extend source/behavior regression coverage for each guarded export path and verify that exports cannot start before saves resolve or after a failed save.
3. `tests/scorebook-layout.test.cjs` and/or a narrowly scoped new scorebook export-save test — add only if needed to exercise a pure helper or state machine; avoid broad test-harness refactoring.
4. `package.json` — modify only if a dedicated test command must be added to the existing test/build chains. No dependency changes planned.
5. `ROADMAP.md`, `docs/DEV_LOG.md`, `src/data/releases.json`, `package.json`, and root `package-lock.json` — reconcile roadmap, exact implementation/verification handoff and release metadata only after implementation and validation. The release version remains unchanged until the final release candidate is prepared.

### Acceptance checklist

- [x] Audit and classify all PDF, XLSX and CSV entry points, distinguishing data-bearing exports from blank templates/roster exports.
- [x] Make pending score writes awaitable; preserve batching, per-class grouping, retry and failure semantics.
- [x] Make pending/in-flight attendance writes awaitable where relevant; prevent duplicate flushes and preserve its retry behavior.
- [x] Ensure Generic/ISO PDF and XLSX, Record Scores XLSX and populated CSV wait for the required queues before snapshot generation.
- [x] Keep blank templates and roster exports unaffected unless the audit proves they include unsaved academic data.
- [x] On save failure, do not invoke print/download or generate a Blob; retain a clear error and retry path.
- [x] Add regression tests for pending, successful, in-flight, failed and retried save scenarios, including export call ordering.
- [x] Run focused scorebook tests, the applicable existing regression suite, TypeScript, ESLint and production compilation in GitHub Actions on the exact implementation source head. Local commands could not run because this container could not resolve github.com; the exact CI workflow results are linked in the implementation record below.
- [x] Update roadmap and post-work handoff with exact files, test output, database/env changes (none), and next-agent instructions.
- [x] Prepare one cohesive release metadata update using the established versioning policy; no deployment or merge until the owner explicitly approves.

### Infrastructure and release guardrails

- No Neon branch creation, migration, seed, production query or data operation is authorized or expected.
- No environment-variable, OAuth, Google Drive, R2 or Vercel project-setting changes are in scope.
- `vercel.json` disables Git-triggered deployments for all branches; keep the work on this non-production branch.
- Do not merge, deploy, promote, or change the footer/package version during the implementation phase.
- Production remains at SAGA `0.60.0-beta.2` until approval/deployment; candidate metadata is `0.60.0-beta.3`. The existing rollback deployment remains `dpl_Gu1rqbXRV7aMFp5eQQioPo3B9RW8`.

### Execution/validation note

The execution workspace could not resolve `github.com` for a local clone, so local commands were not run or claimed. GitHub Actions ran the complete validation against the implementation commit. The exact runs and their successful results are documented in the post-work implementation record appended below. All CI PostgreSQL operations used disposable Actions service containers; no production Neon connection or data was used.


---

## 2026-12-17 — Portal UI/UX modernization added to technical roadmap (PLANNING ONLY)

**Tracking:** Documentation-only branch docs/portal-ui-ux-modernization-roadmap-20261217, based on Production main commit 0ff8d1aff230956e01789afa200aaf56c086d65f.  
**Production baseline:** SAGA v0.60.0-beta.1; Vercel deployment dpl_Gu1rqbXRV7aMFp5eQQioPo3B9RW8 is READY.  
**Status:** Proposed cross-cycle workstream; no UI implementation is authorized or started.

### Feasibility and source audit

- Reviewed the uploaded HTML prototype against current source for Portal.tsx, global CSS/import order, theme synchronization, mobile navigation, teacher/student dashboards, grade helpers and exports, LMS/lesson readers, class announcements, Class Chats, backend message records, privacy/Terms regressions and Vercel deployment rules.
- Confirmed that the portal already contains real role-aware dashboards, responsive mobile navigation, a functioning scorebook, LMS readers, database-backed announcements and a live Google Chat class inbox. The prototype can inform a visual refresh, but a wholesale replacement would duplicate these systems and create unnecessary regression risk.
- Confirmed the current active desktop shell is a horizontal portal-top-nav; the prototype's fixed sidebar requires a deliberate navigation decision and must not be added beside the current top navigation as a second, conflicting shell.
- Preserved as explicit design contracts: role-specific primary links and the existing mobile More drawer; teacher/student activity badges; tenant school primary color; student appearance/layout preferences; ThemeSync and global footer theme behavior; existing route/host routing and authorization.
- The prototype's fictional tenant data, hard-coded/fake grade-conversion logic, timeout-based save indicator and client-only sample chat messages are demo-only and must not enter the live application.

### High-risk compatibility findings recorded for future phases

- **Grade status rules:** SAGA's final-grade class remarks are PASSED, FAILED, INC, NP, and DROPPED; INCOMPLETE normalizes to INC and DROPPED exports as DRP. Do not import the prototype's EXC class-final status or conflate assessment/attendance EXCUSED with a final-grade remark.
- **Save/export consistency:** the current workbook has debounced saves and a shared ensureWorkbookSaved() guard used for grade-state transitions. Source inspection did not find that guard visibly awaited in each PDF/XLSX/CSV export entry point. Record as a potential stale-export race to reproduce and test; do not describe it as a confirmed production defect.
- **Class Chats contract:** the standard live UI uses the Google Chat inbox/send-only composer and opens full history in Google Chat. Native SAGA historical-message tables/routes exist but are not displayed in the standard Class Chats UI; no reply-to/pin relation exists in the inspected schema. Any native-history, thread, reply, reaction, edit/delete or pin experience requires a separate privacy/Terms, authorization and data-model review. No Google OAuth scopes change in this UI-only workstream.
- **LMS/announcements/files:** visual work must reuse the current database-backed announcement lifecycle and lesson/submission workflows, preserving scheduled availableAt gates, tenant enrollment checks and private Drive/R2 preview/download authorization.
- **Theme/accessibility:** existing palette tests do not prove every rendered light/dark, role, tenant, disabled, focus and status combination meets contrast. Add rendered-state checks and keyboard/mobile reviews; do not rely on visual styling or static selectors alone.
- **Structural/performance risk:** Portal.tsx and globals.css are large central files. Use scoped, incremental component/style changes rather than a broad shell/CSS rewrite. Avoid adding request polling, DB queries, migrations, Neon branches, paid packages or new providers for presentation work.

### Proposed implementation sequence

1. Shared portal shell and design foundations, with a deliberate desktop navigation decision and existing mobile navigation behavior preserved.
2. Teacher/student dashboard hierarchy using current APIs, data, badges and saved student layout preferences.
3. ECR/scorebook visual polish only after save/export consistency is audited; preserve calculations, status mapping, ISO/Generic tenant headers and all export formats.
4. LMS lesson/activity/document and announcements presentation using the current secured workflows.
5. Visual-only Class Chats refinement; no change to Google Chat capabilities or OAuth scopes.

The complete phases, acceptance criteria, exclusions and release gates are documented in ROADMAP.md under **Additional cross-cycle workstream — Portal UI/UX modernization**.

### Verification and release boundary

- This was a repository/source review and documentation update only. No application component, CSS, route, API, Prisma model/migration, data, Vercel environment, OAuth scope, Google permission, billing record or production configuration was changed.
- The documentation branch is protected from Vercel Git Preview deployment by the repository's vercel.json main-only deployment rule.
- No Neon branch was created and no Neon query/write/DDL or seed operation was performed.
- No local type-check, lint, application test, production build or browser/runtime test is claimed for this documentation-only update. CI and PR review must validate the docs change.
- Phase 1 implementation remains a separate approval gate; this roadmap inclusion does not authorize UI code changes or a Production deployment.

---

## 2026-12-17 — Cycle 2 milestone re-audit: private R2 upload-URL telemetry coverage (PLANNED; NO SOURCE CHANGES)

**Tracking branch:** `feat/cycle2-student-r2-upload-telemetry-20261217` (branch name was created for the original student-only scope; this audit has expanded the planned scope to the complete existing R2 presigned-PUT route family).  
**Base:** Production `main` commit `0ff8d1aff230956e01789afa200aaf56c086d65f`.  
**Production baseline:** SAGA `0.60.0-beta.1`; Vercel deployment `dpl_Gu1rqbXRV7aMFp5eQQioPo3B9RW8` is recorded as READY.  
**Status:** Plan-only. No application code has been changed. Do not merge, deploy, or bump the release version from this branch.

### Re-audit findings and scope correction

The original plan covered only `POST /api/submissions/upload-url`. That was too narrow to call the R2 upload-URL telemetry slice complete.

The current `main` search for `PutObjectCommand` and `getSignedUrl` identifies six application route handlers that issue private R2 presigned PUT URLs:

1. `src/app/api/submissions/upload-url/route.ts` — student assignment submissions.
2. `src/app/api/teacher/activities/attachment-upload-url/route.ts` — teacher class-activity materials.
3. `src/app/api/lms/classes/[classId]/lesson-upload-url/route.ts` — LMS lesson attachments.
4. `src/app/api/lms/quizzes/[id]/response-upload-url/route.ts` — student quiz essay-response attachments.
5. `src/app/api/lms/classes/[classId]/content-images/route.ts` — Content Canvas image upload in the POST handler; this route also has a separate cleanup/delete handler that must not be changed by upload instrumentation.
6. `src/app/api/class-chats/[subjectId]/attachments/upload-url/route.ts` — Class Chats attachments.

A repository search did not find `UploadPartCommand` or `CreateMultipartUploadCommand` usage. Google Drive resumable upload sessions are a separate provider flow and are out of scope for this R2 event.

**Corrected next single milestone:** add one shared, privacy-safe telemetry contract to all six existing R2 presigned-PUT URL handlers. This is one cohesive ingress/URL-issuance milestone, not a general file-transfer instrumentation project.

### Measurement boundary

- Measure server-side request-handler/URL-issuance time and the existing auth/session, authorization/record lookup and R2 signing/preflight stages where available.
- Emit one event for every request outcome, including unauthorized, invalid input, not-found, locked/expired, rate-limited, provider failure and unexpected exception paths.
- The event measures issuance of a short-lived PUT URL only. It does **not** prove that the browser subsequently uploaded bytes or that the R2 object exists; the later direct browser-to-R2 PUT happens outside these route handlers.
- Do not add client polling, object checks, a database query, a provider call, a new upload retry or any new side effect just to improve the metric.
- Preserve each route's existing role checks, tenant/class/enrollment/attempt checks, publication and time-limit rules, grade-state gates, file-type/size/count rules, throttling, object-key construction, response shape and URL expiry.
- Preserve the existing Content Canvas POST/DELETE behavior and its preflight duplicate-object check; instrument only the presigned upload path.

### Privacy and logging contract

Use a shared allowlisted event family with a fixed route category for each of the six handlers, random request ID, role category, status/outcome, total handler duration and bounded stage durations. Route categories are static labels; no request-derived value may enter the log payload.

Never log student/teacher IDs, school/class/subject IDs, assignment/quiz/attempt/message/attachment IDs, email/student number, file name, object key, URL/signed URL, request body, MIME type, file size, provider response, access token, raw exception or stack trace. Do not pass the raw error to `console.error` in these upload handlers; represent provider failures only with a sanitized status/outcome. Avoid changing unrelated error logging outside this slice.

Wrap the whole route execution (including authentication and early returns) so every handled path emits exactly one completion event. Ensure unexpected exceptions also finalize a sanitized event before being rethrown or handled using the route's existing response contract.

### Planned target files

**Shared telemetry and six route integrations**
- `src/lib/portal-performance.ts`
- `src/app/api/submissions/upload-url/route.ts`
- `src/app/api/teacher/activities/attachment-upload-url/route.ts`
- `src/app/api/lms/classes/[classId]/lesson-upload-url/route.ts`
- `src/app/api/lms/quizzes/[id]/response-upload-url/route.ts`
- `src/app/api/lms/classes/[classId]/content-images/route.ts` (POST upload branch only)
- `src/app/api/class-chats/[subjectId]/attachments/upload-url/route.ts`

**Regression coverage**
- `tests/portal-file-delivery-observability.test.mjs` — exact allowlist, role/outcome/status mapping, exactly-once behavior, all six route integrations and sensitive-field exclusion.
- `tests/activity-attachments.test.cjs` — student submission, teacher activity and LMS lesson upload contracts.
- `tests/quiz-response-attachments.test.cjs` — student quiz response-upload authorization, limits and response behavior.
- `tests/content-canvas.test.cjs` — image-upload and cleanup behavior remains unchanged.
- `tests/class-chat-files.test.mjs` and/or existing Class Messenger regression suite — tenant access, rate limit and attachment-upload contract remain unchanged.

The existing build pipeline already runs the activity, quiz, content canvas and class-chat test families through the configured test/build scripts. Confirm actual inclusion on the checked-out package scripts; do not add duplicate test commands if already covered. The existing lint command includes the upload route directories, `src/lib/portal-performance.ts` and the telemetry test.

### Adjacent telemetry gaps — explicitly deferred, not silently considered complete

The current telemetry helper covers only:
- `src/app/api/submissions/download/route.ts` — private R2 submission download.
- `src/app/api/activities/files/route.ts` — private Vercel Blob activity-submission delivery, not R2 class-material delivery and not an R2 presigned-PUT route.

The current search identified five uninstrumented private R2 read/download paths:
- `src/app/api/activities/materials/download/route.ts` — class-activity material; does an R2 object read/check before redirecting to a short-lived signed GET URL.
- `src/app/api/lms/lesson-attachments/[id]/download/route.ts` — LMS lesson attachment; private R2 read/check plus signed GET redirect.
- `src/app/api/lms/quiz-responses/download/route.ts` — quiz response attachment; signed GET redirect.
- `src/app/api/class-chats/[subjectId]/messages/[messageId]/attachment/route.ts` — Class Chats attachment; signed GET redirect.
- `src/app/api/content-images/[id]/route.ts` — private Content Canvas image retrieval/streaming path using R2 HEAD/GET.

The read-route review also found raw `cause` logging in several of those uninstrumented R2 handlers (class materials, lesson attachments, quiz responses, Class Chats and Content Canvas images). That should be included in the separate read/download privacy-hardening review: replace raw provider exception objects with sanitized status/outcome logging, while preserving the existing client-facing error behavior. Do not mix those read handlers into the current PUT URL issuance milestone.

These form a separate follow-up milestone for R2 read/download and image-preview telemetry/privacy hardening. The broader Cycle 2 roadmap still names OAuth refresh, LMS publish and submission-review observability as future candidates; none is made complete by upload-URL telemetry. Do not expand this milestone into those unrelated route families.

### Pre-implementation checklist

- [ ] Obtain a working local checkout; verify `main` still matches the recorded base or rebase onto the latest approved main.
- [ ] Review all six current handlers and their existing authorization, validation and response contracts.
- [ ] Add a shared helper/event type without changing the existing download-event schema or prefix.
- [ ] Instrument all six presigned-PUT handlers, including early returns and exceptional paths, with exactly one completion event.
- [ ] Reuse existing query/provider results only; do not add Prisma queries or R2 calls for telemetry.
- [ ] Sanitize raw provider exception logging in the six touched upload handlers.
- [ ] Add targeted tests for all six paths and prove existing authorization, limits, throttling, Content Canvas cleanup and response payloads are unchanged.
- [ ] Run relevant suites, `npx tsc --noEmit`, configured ESLint and `npm run build` locally on the exact candidate head; require zero errors.
- [ ] Update this log with exact changes, full validation output, files modified, database/env impact and next-agent handoff.
- [ ] Keep package/footer/release version and build identifier unchanged during feature development; prepare the version bump only in the eventual approved production release batch.
- [ ] Stop before merge/Production deployment and present the complete verification summary for explicit owner approval.

### Branch / documentation coordination

- The branch was created from `main` at `0ff8d1aff230956e01789afa200aaf56c086d65f`. The GitHub compare check confirmed it is one commit ahead and zero commits behind, with only `docs/DEV_LOG.md` changed; the `main` copy of `docs/DEV_LOG.md` remains unchanged.
- PR #320 remains open as a draft and edits both `ROADMAP.md` and `docs/DEV_LOG.md` from the same base. Before creating or merging an implementation PR, reconcile/rebase after PR #320's disposition so the DEV_LOG additions and the v0.60.0 roadmap baseline are both preserved. Do not merge a stale roadmap snapshot over the newer release history.
- The main-branch `ROADMAP.md` still reports the older v0.58.0 baseline; PR #320 proposes the v0.60.0 reconciliation. Treat PR #320 as a pending documentation reconciliation, not as merged main state.

### Infrastructure and execution boundaries

- No Neon branch, connection, query, DDL, migration, seed or database write.
- No Vercel setting, environment variable, OAuth scope, Google Drive permission, R2 bucket setting or provider configuration change.
- No Vercel Preview or Production deployment; the branch remains non-main.
- No footer/package/release-manifest version change.
- A fresh local clone was retried during the re-audit but failed because the execution container could not resolve `github.com`. No local TypeScript, lint or production-build result is claimed. Do not begin source implementation until a working local checkout exists.

---
---

## 2026-12-16 — Cycle 2 private file-delivery telemetry (candidate; exact-head CI pending)

**Tracking:** Branch `fix/cycle2-file-delivery-telemetry-20261216`; based on Production `main` commit `4b8611a337ebd9ce8d3e588fa637a1cd6d2e56b4`.  
**Candidate release:** `0.59.0-beta.1`; current Production remains `0.58.0-beta.1` until this change is merged and deployed.

### Production baseline reconciliation
- PR #313 is merged as `4b8611a337ebd9ce8d3e588fa637a1cd6d2e56b4`; Production deployment `dpl_2GGoiauayfL6aJoyuxa7r5g6aSMr` is `READY` at `https://my.sagaportal.online`, version `0.58.0-beta.1`.
- Cycle 5 Phase C is complete: the role-gated Tenant Manager Manual and the internal onboarding runbook are live. The manual invoice/payment smoke test and teacher/student account acceptance remain operational gates; no financial test records were fabricated.
- Earlier Phase C planning text below is retained as historical evidence of the pre-merge plan, not current release status.

### Current milestone — privacy-safe private file-delivery telemetry
- Added `src/lib/portal-performance.ts` as a small allowlisted event helper for the R2 submission-file redirect route and the private Blob activity-file delivery route.
- Each route emits one completion event in `finally` and captures only a random request ID, role category, outcome, HTTP status, handler duration, session-resolution duration, database/record lookup duration, and provider response-setup duration.
- The payload intentionally excludes student/school/class IDs, activity/submission/attachment IDs, student numbers or emails, filenames, Blob/R2 object keys, URLs or signed URLs, provider response data, and raw exceptions.
- The file-stream route measures authorization and response setup only; it does not claim to measure the later stream transfer. The R2 route measures record lookup and signed-URL creation, not the subsequent object download.
- Removed raw provider exception logging from the instrumented R2 signing path; failures are represented by a sanitized status/outcome only.
- Added a Node 24 strip-types test for event payload allowlisting, role/outcome classification, single-finalization behavior, and both route integrations. Wired it into `test:activity-attachments` and lint. No database, permission, OAuth scope, storage, or billing behavior is changed.

### Verification and release boundary
- GitHub Actions have not yet run against the completed candidate head. Do not call this implementation validated until all required exact-head workflows pass.
- No local workstation build is claimed. The user's workstation is unavailable; remote GitHub Actions is the verification path.
- No Neon read/write, schema migration, Vercel environment change, provider permission change, billing-record change, synthetic student traffic, or Preview/Production deployment has been performed for this candidate.
- Version and release notes are prepared as `0.59.0-beta.1`; the current live footer remains v0.58.0-beta.1 until the single approved main-only deployment.

---

## 2026-12-16 — Cycle 5 Phase C — tenant manager onboarding and support manual (PR/CI pending)

**Tracking:** Cycle 5 issue [#310](https://github.com/engrken/mysaga/issues/310); branch `docs/tenant-manager-onboarding-manual-20261216`, based on Production main commit `c78a4e7d20dce514b467d4098fb5a10bbe8a6f5e`.  
**Candidate version:** `0.58.0-beta.1`; not yet merged or deployed. Current Production remains `0.57.0-beta.1`.

### Source audit and changes prepared
- Confirmed the Support Center already contains Student, Faculty and School Administrator manuals, but the platform tenant-manager duties were mixed into the school administrator guidance.
- Added a separate 12-article `tenantManagerManual` covering role boundaries, workspace intake/create, the initial seven-day single-use SCHOOL_ADMIN invitation, billing contact, profile/privacy handoff, plan entitlements, subscription status/expiry, manual payments, invoice reminders/settlement, the no-installment/no-automatic-charge boundary, audit/export handling and school-administrator handoff.
- Added an in-portal **Tenant manager** Help & guides tab shown only when the current signed-in session has `isTenantManager=true`. `Portal.tsx` passes the verified session flag; unauthorized initial tab requests reset to the normal help view. The School Administrator Manual remains a separate school-scoped guide and now explicitly says platform-wide operations belong to the designated tenant manager.
- Added internal `docs/tenant-manager-onboarding-runbook.md` with a 10-part operational procedure, completion checklist and exact code/source map.
- Added UI/content regression assertions for the tenant-manager role gate, role boundary, plan/payment limits, manual invoice behavior and the existing public/student/faculty/school-admin support paths.
- Prepared release metadata/package version `0.58.0-beta.1` in `package.json`, `package-lock.json` and `src/data/releases.json`; updated the footer release regression expectation.
- Updated `ROADMAP.md` and `docs/cycle5-revenue-onboarding-audit.md` to reflect the completed Decimal billing re-enable cutover and the Phase C onboarding milestone.

### Current Production baseline / release boundary- PR #312 is merged. Production v0.57.0-beta.1 is READY on main; the first gated release `dpl_9J9qS3mrDnn2wtcMA3CaoptEFc5s` and controlled re-enable release `dpl_EphpLgyW2g2uqEETHe2NhCjaQS1S` are both READY. The latest deployed commit is `c78a4e7d20dce514b467d4098fb5a10bbe8a6f5e`.
- Production `TENANT_BILLING_MAINTENANCE=false` has been read back from Vercel. Neon Production `TenantPayment.amount` and `TenantInvoice.amount` remain verified as `NUMERIC(12,2)`; do not rerun the migration.- No change in this branch writes Neon, creates branches, changes access/permissions, modifies billing records, or alters plan prices/entitlements. No Vercel Preview or Production deployment has been made for Phase C.
- No live teacher/student account acceptance or real invoice/payment smoke test was performed; those remain separately scheduled operational acceptance.
- The tenant-manager guide is assistance material only; it does not expand role permissions or replace server-side authorization.

### Handoff
Open the Phase C PR against `main`, run the exact-head learning, messenger, Google Chat, dependency-security and secret-scan workflows, and review the generated Support Center bundle and footer version assertion. Merge only after all required checks pass; use one main-only Production deployment and verify the footer shows the new release and that non-manager users do not see the Tenant Manager Manual. Do not create a Preview deployment.

---

## 2026-12-16 — Cycle 5 Phase B — Decimal tenant billing deployed; Production migration applied

**Tracking:** [Issue #310](https://github.com/engrken/mysaga/issues/310); [consolidated PR #312](https://github.com/engrken/mysaga/pull/312) merged to `main`.  
**Production commit:** `8f9a1d36fca5e92406067434774d205b900b4ddb`.  
**Vercel:** project `faculty-grade-portal`; Production deployment `dpl_9J9qS3mrDnn2wtcMA3CaoptEFc5s` is `READY`, aliases include `my.sagaportal.online`. Package version `0.57.0-beta.1`.  
**Neon:** project `mysaga-db` (`dawn-art-13305174`), default Production branch `main` (`br-withered-sky-b324zlc3`), database `neondb`.

### Consolidated release
- PR #312 consolidated the cancelled Autodesk CAD preview cleanup, the Cycle 5 audit, and fixed-precision tenant billing in one main release. PRs #309 and #311 were closed as superseded without separate merges/deployments.
- Existing private PDF/DOCX previews, authentication and native attachment open/download behavior were retained. The Autodesk metadata-only foundation and its resolver/test were removed. No Autodesk account, credentials, conversion, derivative, or paid API request was created.
- v0.57.0-beta.1 release metadata is in `package.json`, `package-lock.json`, and `src/data/releases.json`; the footer continues to derive the deployment build identifier from Vercel at runtime.
- CI passed on implementation/test head `0c550212f0d4b2fdc1f99a5c4b21214333fb4a03`: Learning Workspace (`49794070207`), Google Chat integration (`49794070091`), SAGA class messenger (`49794069979`), dependency security (`49794070038`), and secret scan (`49794070069`). The Google Chat run included the PostgreSQL 16 integration test which executes the actual migration against disposable schemas.
- No Vercel Preview deployment was created. The Production deployment built Prisma Client 7.10.1, passed ESLint, TypeScript and Next.js production compilation, and reached `READY`.

### Fixed-precision contract
- Tenant payments and invoices now use Prisma `Decimal @db.Decimal(12,2)` / PostgreSQL `NUMERIC(12,2)`.
- Existing PHP-only manual billing is preserved. Amounts must be positive, supplied as decimal strings, at most two decimal places, and no more than ₱10,000,000.00 per record.
- Payment/invoice values remain strings across UI/API boundaries; the server constructs Prisma Decimal values; dashboard lifetime receipts use exact integer cents; JSON/CSV and invoice/reminder email outputs format two decimals.
- Invoice settlement remains an atomic one-time PAID/VOID transition. No partial-payment/installment model, payment provider, hosted checkout, auto-charge, refund process, subscription price change or entitlement-limit change was introduced.
- The migration adds amount range checks and school-scoped uniqueness for non-NULL payment references. Multiple NULL references remain allowed. The optional direct invoice foreign key remains deferred.

### Production cutover and database verification
- Before the first deployment, Production-only Vercel variable `TENANT_BILLING_MAINTENANCE=true` was created and read back. It was present during the READY deployment, so the billing gate is enabled while the database is changed.
- After the deployment became READY, the aggregate-only pre-migration audit was repeated against Production `main` immediately before DDL. `TenantPayment` and `TenantInvoice` both still had zero rows; no invalid/sub-cent/out-of-cap amounts, blank/duplicate references, or invoice/ledger mismatches were found.
- Applied `20261216120000_tenant_billing_decimal_precision` in one transaction with a 5-second lock timeout. Its guard checks the current data again, aborts on unexpected amount/reference values, converts the two fields to `NUMERIC(12,2)`, adds range constraints and creates `TenantPayment_schoolId_reference_key`.
- Prisma migration history now records checksum `0bee7e16156882f085b66c3a13f67844e857f1a425e8ee05e397785e71882841`, `applied_steps_count=7`, with `finished_at=2026-12-16T13:23:42.112Z`.
- Post-migration schema inspection confirmed both amount columns have `data_type=numeric`, `numeric_precision=12`, `numeric_scale=2`; both range checks and the unique reference index are present.
- Post-migration aggregate verification returned payment rows 0, invoice rows 0, totals ₱0.00, invalid amounts 0 and duplicate reference groups 0. No financial rows were inserted, updated, deleted or backfilled.

### Current release boundary / next action
- Production billing maintenance is `false`; Vercel deployment `dpl_EphpLgyW2g2uqEETHe2NhCjaQS1S` for main commit `c78a4e7d20dce514b467d4098fb5a10bbe8a6f5e` is `READY`. The schema migration is applied and verified; do not run it again.
- A bounded authorized live invoice/payment smoke test and monitoring of the first real record remain operational acceptance. No financial fixture or test row was inserted into Production as part of this cutover.
- No Neon branch was created, no backup branch was changed, and no unrelated database schema or data was modified.
- Teacher/student live-account acceptance remains a post-roadmap closeout, as previously directed.

---

## 2026-12-16 — Cycle 5 Phase A — Neon Production billing audit completed (READ-ONLY)

**Tracking:** [Issue #310](https://github.com/engrken/mysaga/issues/310); documentation report [PR #311](https://github.com/engrken/mysaga/pull/311), stacked on removal PR #309.  
**Target:** Neon project `mysaga-db`, default Production branch `main` (`br-withered-sky-b324zlc3`), database `neondb`, region `aws-ap-southeast-1`.

### Aggregate-only results
- `TenantPayment`: 0 rows.
- `TenantInvoice`: 0 rows.
- Both amount columns remain `double precision` in the live Production schema.
- Meaningful >2-decimal values, non-finite values, negative/zero values, and values above the current ₱10,000,000 API cap: all 0 because no rows exist.
- Duplicate nonblank school/payment-reference groups: 0.
- Paid invoices without ledger entries, multiple linked ledger entries, amount/currency mismatches, issued invoices with ledger entries, and orphan invoice markers: all 0.
- The aggregate query output contained no school identifiers, invoice numbers, payment references, names, billing emails or notes.

### Interpretation and next gate
- There are no historical payment/invoice values to migrate or reconcile on Production `main` at this time. This does not resolve the future precision problem: Prisma `Float` / PostgreSQL `DOUBLE PRECISION` remain inappropriate as the long-term exact PHP money contract.
- Prepare a deployment-compatible Prisma Decimal / PostgreSQL `NUMERIC(12,2)` migration and decimal-string API contract. Review old/new application compatibility, rollback and release ordering before applying it.
- The existing backup branch was not queried or changed.

### Explicit non-actions
Only read-only `SELECT` aggregate statements were run. No Neon write, DDL, migration, branch creation, compute configuration change, financial record change, application code change, payment provider, Preview deployment or Production deployment occurred.

---

## 2026-12-16 — Cycle 5 Phase A revenue/onboarding repository audit (READ-ONLY)

**Tracking:** [Issue #310 — revenue foundations and school onboarding audit](https://github.com/engrken/mysaga/issues/310).  
**Audit document:** `docs/cycle5-revenue-onboarding-audit.md`.  
**Stack:** Documentation branch is based on the open cleanup PR #309 head `17e84fdcf236835eac471f34f66721c502431765`; it must follow #309 in merge order.

### Confirmed repository facts
- `TenantPayment.amount` and `TenantInvoice.amount` are Prisma `Float` / PostgreSQL `DOUBLE PRECISION`.
- Tenant billing is manual; invoice issue/settlement, payment ledger, reminders and CSV export exist; no automatic customer charging or hosted checkout was found in the reviewed path.
- Payment/invoice input passes through JavaScript `Number` and API schemas do not enforce a two-decimal scale.
- Plan limits are centralized in `src/lib/plans.ts` and enforced at teacher registration, class creation and student enrollment.
- School workspace creation issues a seven-day initial administrator invitation and establishes the billing contact.
- The current Premium price label (₱499/school/month) is a static administration UI string, not a canonical pricing/checkout catalogue.
- Subscription access checks are repeated in account registration/login/Google flows and need a consistency review before automated plan transitions.

### Proposed next gates
1. Complete the code-path audit and test inventory.
2. Obtain separate approval before any read-only aggregate Neon production data audit.
3. Approve the Decimal(12,2)/NUMERIC(12,2) migration, data reconciliation and rollback strategy before any schema or financial-code change.
4. Reconcile invoice-payment linkage and school-scoped payment-reference idempotency before automated billing.
5. Complete the tenant onboarding/support checklist.

### Explicit non-actions
No Neon operation, production-data read, schema/migration, financial-record change, payment provider, checkout, auto-charge, plan/price change, app version bump, Preview deployment or Production deployment.

---

## 2026-12-16 — Owner decision: cancel Autodesk/CAD preview and remove dormant foundation (PR #309 OPEN; FIVE WORKFLOWS PASSED)

**Decision:** The engineering-file preview programme is discontinued. Do not proceed with Autodesk Platform Services (APS), another paid CAD conversion provider, or a browser-based DWG/DXF viewer under the current roadmap.

**Removal scope:** Remove the Phase A engineering-format resolver, its disabled DWG/DXF/Visio/Packet Tracer viewer status UI and optional props, its dedicated regression test, and the associated package-script/lint hooks. Keep the existing private PDF/DOCX preview paths, external-provider access disclosure, authenticated attachment routes, and original-file download/open behavior intact.

**Already-deployed boundary:** PR #306 had previously shipped only a default-off metadata/fallback foundation. No caller enabled the capability; no CAD file was rendered; no Autodesk account, credential, token, source upload, translation, derivative, webhook, paid API call, billing change, or tenant activation was performed. This cleanup removes dormant application code rather than rolling back an external service.

**Data and release boundaries:** No Prisma schema/migration, Neon query/branch/seed, R2 object mutation, Google Drive ACL/OAuth change, app-version bump, Vercel plan change, Preview deployment, or Production deployment is part of this cleanup.

**Next development direction:** Continue with Cycle 5 — Revenue foundations and school onboarding. First audit existing entitlements, invoices/payments, monetary precision, and onboarding workflows using repository code/tests only. Do not write financial data or perform a production schema migration until the audit and migration plan are independently reviewed.

---

## 2026-12-16 — Cycle 4 Phase A engineering-format foundation (POST-WORK; FIVE WORKFLOWS PASSED)

**Base:** `main` at PR #304 squash merge `a4c396e6fdd017a30bcfe5543e6c4b337db88ebe`.  
**Branch:** `feature/cycle4-engineering-viewer-foundation-20261216`.  
**Tracking:** Issue [#305 — DWG/DXF engineering viewer foundation](https://github.com/engrken/mysaga/issues/305).

### Scope implemented
- `src/lib/engineering-file-viewer.ts`: add a pure format registry for DWG/DXF, VSD/VSDX, PKT/PKA/PKZ, PDF, DOCX and safe common image types. Require an explicit MIME match; generic `application/octet-stream` does not qualify for a CAD preview. DOCX is explicitly classified as an existing preview so the current renderer is preserved.
- Require both an explicit tenant capability flag and a server-resolved TEACHER/STUDENT role. The resolver also enforces that role allowlist at runtime; unknown/elevated roles fail closed. Missing role or entitlement defaults to disabled.
- Require a SAGA-managed R2/Drive source for a potential CAD conversion path. External links never qualify as converter input.
- Keep DWG/DXF in a not-configured fallback state; Visio and Packet Tracer have separate native-file guidance. PDF/image classifications preserve their existing preview path.
- `src/components/lms/DocumentAttachmentViewer.tsx`: accept optional entitlement/role inputs, both defaulting closed, and display a format-specific fallback only when explicitly enabled. No existing caller enables the new capability.
- `tests/engineering-file-viewer.test.mjs`: add pure tests for DWG/DXF MIME matching, default-off policy, role/tenant gating, unexpected/elevated role rejection, external-link rejection, mismatch handling, Visio/Packet Tracer distinction, unknown extensions and existing PDF/DOCX/image preview preservation.
- `package.json`: wire the new tests into the engineering activity regression, standard test/build scripts and configured lint paths.
- `ROADMAP.md`: record the Cycle 4 Phase A checkpoint and its provider/production boundary.

### Explicit non-actions
- No Autodesk APS account/credential setup, OSS upload, Model Derivative translation, Viewer token, API spend or billing change.
- No database schema/migration/query, Neon branch, seed, data operation or R2 object mutation.
- No Google Drive ACL/scope change, public sharing, OAuth change or source-file movement.
- No tenant feature activation, production merge/deployment, version bump or Preview deployment. This is a technical branch only.

### Validation
- All five GitHub Actions workflows passed on final implementation head `6c5cd2f684918569c13272fa63de3401e40ef618`:
  - Learning Workspace regression — [49753384104](https://github.com/engrken/mysaga/actions/runs/49753384104): passed TypeScript, lint and Next.js production compile.
  - Google Chat integration — [49753384518](https://github.com/engrken/mysaga/actions/runs/49753384518): passed schema, OAuth/Drive contracts, TypeScript and full application build/test suite.
  - SAGA class messenger — [49753384391](https://github.com/engrken/mysaga/actions/runs/49753384391): passed regression/demo, Google Chat, TypeScript and lint.
  - Dependency security — [49753384279](https://github.com/engrken/mysaga/actions/runs/49753384279): passed.
  - Secret scan — [49753384384](https://github.com/engrken/mysaga/actions/runs/49753384384): passed.
- The repository CI used its configured Node 24 environment. A separate local Node 24 install/test/type-check/lint/build was not performed; do not describe CI as local validation.
- Unit fixtures are not evidence of real provider access or teacher/student account-level acceptance.
- The Vercel Production build for the preceding PR #304 merge is being monitored separately; this Cycle 4 branch is excluded by the main-only deployment rule.

### Handoff
- Keep the capability disabled until a server-resolved tenant entitlement and role are wired from the correct trusted SAGA school context.
- Do not implement APS source-transfer or durable conversion orchestration until source authorization, token separation, job persistence/idempotency, derivative retention, retries, quota/cost controls and rollback are reviewed.
- Consolidate live account-level acceptance after the full technical roadmap, as directed by the owner.
  
---

## 2026-12-16 — Roadmap sequence update: account-level acceptance after technical development (OWNER DIRECTION)

**Decision:** Complete the planned technical roadmap cycles first. Consolidate live teacher/student account-level acceptance after the technical roadmap, rather than making real-account acceptance a prerequisite to starting each next technical cycle.

### How development proceeds
- Continue technical implementation with unit/regression tests, tenant/role/class/period authorization-denial tests, synthetic fixtures, provider mocks/contracts and CI production builds.
- Report these as automated/fixture validation only; do not describe them as proof of real teacher/student provider access.
- Keep live account acceptance as a distinct post-roadmap phase covering the teacher upload → publish → student preview → assignment submission/review workflow, mobile/desktop checks, tenant isolation, unrelated-account denial, Google identity linking and the bounded FCU one-file/two-student pilot.
- The technical roadmap may implement prototypes on non-main branches or behind disabled feature flags while real provider activation remains gated.

### Security constraints remain unchanged
- Do not revoke existing public or inherited Google Drive permissions until the exact intended students have verified replacement access and the owner separately approves a revocation plan.
- Do not treat the sequencing change as permission to expose an unverified access path in Production, grant broad provider permissions, or incur Autodesk conversion costs.
- Keep the current main-only Vercel release policy and Neon/branch budget controls.

### Files updated
- `ROADMAP.md`: added the owner-directed sequencing rule, moved live account acceptance out of intermediate-cycle exit criteria, clarified Cycle 1 legacy ACL security gate, and allowed Cycle 4 technical prototype work to proceed on automated evidence while keeping activation/credentials separately gated.
- Final consistency pass: Cycle 0's live smoke checklist and Cycle 1's two-student grant-only pilot are explicitly recorded as post-roadmap tasks; Cycle 1 continues now using fixture-backed positive/negative authorization tests.
- This entry records a documentation/sequence decision only; no application source, tests, dependencies, schema, migration, database, provider permissions or deployment were changed.

### Handoff
Proceed with the next technical roadmap milestone after the current PR #304. Do not pause technical development for real-account acceptance; retain the post-roadmap account-level acceptance programme and legacy ACL revocation as explicit closeout gates.

---

## 2026-12-16 — Cycle 3 external attachment clarity rebased on production main (POST-WORK; FIVE WORKFLOWS PASSED)

**PR:** [#304 — External attachment clarity and preview safety](https://github.com/engrken/mysaga/pull/304) — draft, unmerged.
**Base:** `main` at production commit `f651526c5837a85e3390a9b8644f0977bc16a383` (PR #303, version `0.56.0-beta.1`, Vercel Production deployment `dpl_qqESnrbm3Adjr7oroEUm5Rgohxtp`, `READY`).
**Branch:** `fix/lms-external-attachment-clarity-main-rebase-20261216`.
**Predecessor:** PR #292 was based on `68e83f3`, before PR #301/#303. Its 22-commit branch is not merged as-is; only the bounded external-attachment clarity work was transplanted onto current production main.

### Exact implementation
- `src/components/ClassActivities.tsx`: detect supported provider-managed links inside sanitized activity instructions and display a notice in both the student activity view and teacher student-preview.
- `src/components/lms/DocumentAttachmentViewer.tsx`: use the isolated Google Drive preview helper; label external-provider actions **Open shared link**; disclose that provider ACLs control access and SAGA cannot verify intended recipients. Drive-hosted folders do not fall through to the generic PDF iframe source.
- `src/lib/drive-link.ts`: add a metadata-only, null-safe detector for supported external-storage URLs in already-sanitized HTML. It makes no provider request.
- `src/lib/drive-preview.ts`: add a pure resolver limited to HTTPS Google Drive file/document paths or supported file-ID query paths; reject folder shares, invalid IDs, credentials, nonstandard ports and lookalike hosts.
- `tests/activity-attachments.test.cjs`: add assertions for access disclosure, the link action label and retained PDF/DOCX preview contracts, including Drive folder exclusion.
- `tests/external-storage-links.test.mjs`: cover sanitized folder links, null/empty content, supported Google Drive file/document URLs and unsafe/folder URL rejection.
- `package.json`: include the touched viewer/helper and external-link tests in the configured lint gate. No package version, dependency, or lockfile change.
- `ROADMAP.md`: update the production baseline to PR #303 / `0.56.0-beta.1`, mark #292 as a stale predecessor, and record #304 as a draft Cycle 3 follow-up.

### Validation and release boundary
- All five GitHub Actions passed on the final docs-inclusive PR head `024b44b03d80220da23c24095c95d4d83058815b`:
  - [Learning Workspace regression — run 49741405002](https://github.com/engrken/mysaga/actions/runs/49741405002): passed Prisma schema, LMS/workspace and Class Workspace regressions, release/version tests, TypeScript, lint for changed components, and Next.js production compilation.
  - [Google Chat integration validation — run 49741404947](https://github.com/engrken/mysaga/actions/runs/49741404947): passed Prisma/schema baseline, Class Chats migration presence, Google Chat OAuth contracts, Google Drive/Learning upload contracts, TypeScript, and the full application build/test suite.
  - [SAGA class messenger validation — run 49741404925](https://github.com/engrken/mysaga/actions/runs/49741404925): passed class/messenger regression tests, public demo simulation, Google Chat regression, TypeScript and affected-file lint.
  - [Dependency security — run 49741404914](https://github.com/engrken/mysaga/actions/runs/49741404914): passed.
  - [Secret scan — run 49741404955](https://github.com/engrken/mysaga/actions/runs/49741404955): passed.
- The repository CI runners use the configured Node 24 runtime. A separate local Node 24 `npm ci`, focused test invocation, type-check, lint and `npm run build` were not performed in this execution environment; do not represent CI as a local validation run.
- Vercel deployment history was checked for the feature branch and returned zero deployment records; `vercel.json` remains unchanged and main-only.
- No Prisma/schema/migration, Neon connection/query/write, branch, seed or extension operation.
- No Google Drive API request, ACL grant/revocation, OAuth scope/token change, Google Chat change, external provider call, email or R2 mutation.
- No version bump, Preview deployment, Production merge or Production deployment.
- External URL validation and UI messaging do not demonstrate provider-side recipient access. Actual teacher/student account acceptance remains separately gated until school use resumes after 3 January 2027.

### Next-agent handoff
1. PR #304 has all five workflows green on the final head; review the current diff and keep the PR unmerged until the owner explicitly authorizes a production release.
2. Do not deploy Production or create a Preview deployment for this branch.
3. Complete the consolidated teacher/student account-level acceptance phase after the planned technical roadmap cycles; include external-link/private attachment access and the separate one-file/two-student FCU legacy Drive pilot before any public ACL revocation.
4. Keep Cycle 4 Engineering File Viewer gated until private attachment access and its acceptance journey are stable; do not provision Autodesk credentials or trigger conversion costs yet.

---

## 2026-12-16 — Cycle 3: external attachment clarity and preview-path hardening (PRE-WORK PLAN)

**Base:** Production `main` at `f651526c5837a85e3390a9b8644f0977bc16a383` (PR #303 merged; Vercel Production READY as `0.56.0-beta.1`, build `f651526`).
**Predecessor:** Draft PR #292 was prepared against the older `68e83f3` mainline. This implementation will carry forward only its reviewed attachment-clarity changes on current production main; its old branch will not be merged as-is.
**Branch:** `fix/lms-external-attachment-clarity-main-rebase-20261216`.

### Objective
Finish the Cycle 3 user-facing handling of external/provider-managed attachment links while preserving the existing SAGA-authorized PDF and DOCX preview paths. Clearly tell users when SAGA cannot verify access to an externally hosted file. Keep folder links as external links, not individual file previews.

### Planned files
1. `src/components/ClassActivities.tsx` — show provider-access notices for external links embedded in student instructions and teacher student-preview instructions.
2. `src/components/lms/DocumentAttachmentViewer.tsx` — use a pure Google Drive preview URL resolver, label provider-managed links as **Open shared link**, and disclose that provider permissions control recipient access.
3. `src/lib/drive-link.ts` — add metadata-only detection for supported external-storage links in already-sanitized activity HTML.
4. `src/lib/drive-preview.ts` — add a pure, allowlisted Google Drive file/document preview resolver; do not treat folder links or unsafe/lookalike hosts as file previews.
5. `tests/activity-attachments.test.cjs` and `tests/external-storage-links.test.mjs` — cover UI disclosure, safe link handling, supported file URL shapes, folder/lookalike rejection and preservation of PDF/DOCX preview contracts.
6. `ROADMAP.md` and this log — reconcile the deployed `0.56.0-beta.1` / `f651526` baseline, mark PR #303 released, and record Cycle 3 status and the Cycle 4 access gate.

### Checklist
- [x] Confirm current-main versions of every touched file before transplanting PR #292 changes.
- [x] Implement the smallest source/test diff; do not modify grade, submission, OAuth, Drive permission or storage lifecycles.
- [x] Run the focused attachment tests and the applicable full GitHub Actions suite on the rebased branch; all five workflows passed.
- [x] Verify the main-only Vercel configuration remains unchanged; zero branch deployments returned.
- [x] Record exact commit, files, CI runs, limitations and handoff after implementation.

### Explicit boundaries
- No Prisma schema/migration, Neon connection/query/write, branch, seed or extension operation.
- No Google Drive API calls, ACL grants/revocations, OAuth scope/token changes, external-account login, R2 mutation or outbound email.
- No Vercel project/environment/plan change and no Preview or Production deployment.
- No version bump; the current production release remains `0.56.0-beta.1` until a separately approved release.
- Stop before merging to `main` or deploying Production; provide the PR and validation evidence for review.

---

## 2026-12-16 — Public Cycle 3 release notes and footer update (POST-WORK; VALIDATION PENDING)

**Branch:** `release/public-cycle3-updates-20261216`.  
**Production source recorded:** `1ff7e0709a617d2ff3964ce51450d471b2a73c5d` / deployment `dpl_3oKgpFMVxuFGmNkafcB7rHtFCF7B` (`READY`).  
**Release candidate:** `0.56.0-beta.1` (feature increment from `0.55.0-beta.1`).

### Exact changes
- `package.json` and `package-lock.json`: advanced both version fields to `0.56.0-beta.1`.
- `src/data/releases.json`: added the public feature-release summary for the December 16 Cycle 2/3 production improvements, with a concise `footerSummary`; `deploymentBuildId` remains null so the deployed build is resolved from Vercel at runtime.
- `src/components/SiteFooter.tsx`: imports the release manifest and visibly renders a linked **Latest update** teaser in the global footer, while preserving Privacy Notice, Terms, What's New navigation and the version/build link.
- `src/app/site-footer.css`: added compact desktop styling and a two-line mobile clamp for the latest-update teaser.
- `tests/footer-version.test.cjs`: replaced the old no-teaser expectation with coverage for footer visibility, link/accessibility, release/version consistency and responsive styling.
- `ROADMAP.md`: reconciled production main/deployment, PR #293–#301 status, Cycle 3 release state and the latest partial badge-telemetry sample.
- `src/app/updates/page.tsx` was inspected and did not require modification: it already renders the shared release manifest and current Vercel build identifier.

### Infrastructure and release boundary
- No database/schema/migration changes; no Neon connection, query, branch operation, seed or extension install.
- No Vercel project/environment/plan change; no Preview or Production deployment.
- No Drive ACL, OAuth scope, email, R2 or other external-provider mutation.
- This branch is non-main and must remain outside the Production deployment path. The feature version/build must not be presented as live until approved, merged and deployed.

### Validation results — GitHub Actions (all passed on corrected PR head `3a2bb2e7875e7f435d5b9716eb22ae5e851a4832`)
- [Learning workspace regression — run 49737570074](https://github.com/engrken/mysaga/actions/runs/49737570074): passed. Prisma schema, LMS/workspace regression, Class Workspace navigation, release manifest/version tests, TypeScript, configured lint and Next.js production compilation all passed.
- [Google Chat integration validation — run 49737570073](https://github.com/engrken/mysaga/actions/runs/49737570073): passed. ISO workbook tests, Prisma/main-schema checks, Google Chat OAuth contracts, Google Drive/Learning upload contracts, TypeScript and the full application build/test suite passed.
- [SAGA class messenger validation — run 49737570089](https://github.com/engrken/mysaga/actions/runs/49737570089): passed. Prisma schema, class/messenger regressions, public demo simulation, Google Chat integration regression, TypeScript and affected-file lint passed.
- [Secret scan — run 49737570094](https://github.com/engrken/mysaga/actions/runs/49737570094): passed.
- [Dependency security — run 49737570123](https://github.com/engrken/mysaga/actions/runs/49737570123): passed.
- The first run on the initial implementation head exposed a test assertion that expected optional-chaining syntax rather than the type-safe `"footerSummary" in latestRelease` check. The assertion was corrected; all five runs above are on the corrected head.
- A separate local Node 24 `npm ci`, `npm run test:release`, `npm run type-check`, `npm run lint`, and `npm run build` was **not** performed. The container had Node 22 and could not clone from GitHub due unavailable DNS. Do not describe CI as local validation.

### Release gate
- The branch and PR are not merged. No Production deployment or Preview deployment was triggered. Keep the release at `0.56.0-beta.1` pending owner approval.
- Stop before merge/deployment and obtain explicit owner approval.

### Next-agent handoff
1. Confirm the latest-update teaser fits desktop, tablet and mobile footer layouts and the full release history is navigable.
2. Run the required focused and full validation; update this entry with exact run URLs/results and any local-environment limitation.
3. Review the pending feature release `0.56.0-beta.1`, current production rollback candidate and main-only Vercel behavior.
4. Wait for explicit owner approval before merging to `main` or triggering Production deployment.

---

## 2026-12-16 — Public Cycle 3 release notes and footer update (PRE-WORK PLAN)

**Production baseline:** `main` commit `1ff7e0709a617d2ff3964ce51450d471b2a73c5d`, Vercel Production deployment `dpl_3oKgpFMVxuFGmNkafcB7rHtFCF7B` (`READY`), application version `0.55.0-beta.1`, deployed footer build `1ff7e07`.

### Objective
Publish a user-facing summary of the recently deployed Cycle 2/3 improvements through the existing global footer and `/updates` release-history page, in addition to the engineering details in GitHub documentation. Use the existing beta-feature versioning convention for the next production release.

### Planned scope and target files1. `package.json` and `package-lock.json` — advance the feature release version consistently to `0.56.0-beta.1`.
2. `src/data/releases.json` — add the public release entry for the December 16 production improvements, including a concise footer summary and runtime-derived deployment build identifier.
3. `src/components/SiteFooter.tsx` and `src/app/site-footer.css` — show a compact, accessible latest-update teaser in the global footer and link it to `/updates`; retain the legal links and version/build identification.4. `tests/footer-version.test.cjs` — replace the old no-teaser expectation with assertions for latest-update visibility, accessible navigation, release manifest/version consistency and responsive footer styling.
5. `ROADMAP.md` — reconcile the production baseline and PR #293–#301 status with the merged/deployed Cycle 3 release; record the latest partial performance sample without overstating it.
6. `docs/DEV_LOG.md` — preserve this pre-work plan and append exact post-work changes, validation evidence, infrastructure boundaries and next-agent handoff.

### Implementation checklist
- [ ] Confirm Cycle 3 PR #301 and its deployed production build; do not describe draft/stacked PRs as still open implementation work.
- [ ] Add a public-facing release entry for post-submission grade correction/Registrar resubmission, review-gated grade finalization, teacher-controlled notices, analytics reconciliation, scheduled-material visibility and submission/badge reliability.
- [ ] Surface a short latest-update summary directly in the global footer with a clear link to the full release history.
- [ ] Keep detailed technical rationale in GitHub documentation; do not expose internal PR implementation logs or sensitive identifiers in the public release page.
- [ ] Keep package, lockfile and release-manifest versions aligned.
- [ ] Run focused release/footer tests, TypeScript, lint and the full production build where a Node 24 environment is available; use repository CI as additional evidence.
- [ ] Stop before merge or production deployment and request explicit owner approval.

### Infrastructure and release boundary
- Work only on this non-main branch. The repository's main-only Vercel deployment policy must remain unchanged; no Preview deployment is wanted.
- No Neon connection/query/write, branch creation/deletion, migration, seed or extension installation.
- No Google Drive ACL, Google OAuth scope, email, R2 or other provider mutation.
- No production merge or deployment before explicit owner approval.

## 2026-12-16 — Roster-delete Chat membership rollback compensation and final cumulative validation

- The class-lock roster-delete fix removes the tracked Google Chat membership while holding the tenant-owned Subject lock, then deletes/audits the enrollment and reconciles Drive permissions after commit.
- Review identified the external-side-effect rollback case: Google Chat removal can succeed but a later database error/timeout can roll back the enrollment deletion. The route now makes a best-effort call to the existing idempotent sync routine when the transaction throws or returns a rejected deletion result, restoring the still-enrolled learner's Chat membership when possible. A regression test asserts both compensation paths.
- Final integrated application/source-test head: 8f6d54b1595d0ccfb34766e807c1a47ab4d8249b. The complete five-workflow cumulative suite passed:
  - Learning Workspace regression [49726811438](https://github.com/engrken/mysaga/actions/runs/49726811438) — passed Prisma validation, LMS/Workspace and class navigation tests, release/version checks, TypeScript, lint and Next.js production build.
  - Google Chat integration validation [49726811403](https://github.com/engrken/mysaga/actions/runs/49726811403) — passed schema/OAuth/Drive contracts, TypeScript and the full application build/test suite.
  - SAGA class messenger validation [49726811513](https://github.com/engrken/mysaga/actions/runs/49726811513) — passed regression/demo checks, Google Chat integration regression, TypeScript and lint.
  - Dependency security [49726811331](https://github.com/engrken/mysaga/actions/runs/49726811331) — passed.
  - Secret scan [49726811492](https://github.com/engrken/mysaga/actions/runs/49726811492) — passed.
- The CI run was triggered through the main-targeted PR workflow path; no Vercel Preview or Production deployment was created. #301 is to remain stacked on #299 and in draft.
- No Neon operation, Google Chat or Drive live API request, email delivery, OAuth scope change, Drive ACL change, merge or deployment was performed. Local Node 24 execution was not performed; the listed GitHub Actions runs are the validation evidence.

## 2026-12-16 — Risk-review follow-up: preserve production activity-badge request budget in PRs #299/#301

- A final risk-focused review found PR #299's Portal/API edits had been carried forward from a pre-PR-291 source snapshot. The incremental diff would have reverted production safeguards: one getSession() per badge request, redacted timing telemetry, the 15-second passive refresh cooldown, coalescing with a forced follow-up when an explicit badge event arrives during a refresh, and the removal of tab-change-triggered refreshes.
- Restored these protections in PR #299's badge endpoint and Portal effect while retaining assignment + legacy quiz + LMS quiz review counts, immediate event-driven refresh, and visible-only 60-second teacher polling. Added regression assertions for auth call count, redacted telemetry, refresh throttling/coalescing, and no tab dependency.
- PR #301 is being reconciled onto the corrected #299 tree. Its Portal file carries the new badge effect alongside the Registrar correction UI and Draft-only controls. No application behavior outside these targeted paths was intentionally changed.
- This is a review-discovered regression correction; the previously recorded five-workflow green run on d643ea4 predates this source update. Fresh cumulative validation is required on the new integrated head. No merge/deploy or Neon/provider operation is authorized by this checkpoint.

## 2026-12-16 — Cycle 3: post-submission grade correction and Registrar resubmission (DRAFT; STACKED)

**Branch:** `feat/cycle3-registrar-grade-resubmission-20261216`.  
**Initial base:** PR #299 head `46023d14af36e966f4a808bed86b2378a9e40161`, carrying PRs #293–#299 before production-base reconciliation.  
**Reconciliation target:** PR #299 branch now at `7d3a5fccf4fb349af7276cd12f33b6dd6ac52a8a`, which incorporates the reconciled #293–#298 sequence, production `main` at `da84eb25bd1880e1e7f868ec57ea0dd91aec28dc`, and the badge request-budget preservation follow-up.
**Production baseline:** `da84eb25bd1880e1e7f868ec57ea0dd91aec28dc` (PR #291 merged and deployed).  
**Application implementation head:** `344d1bee93687af39848708193c4dd00825cd007` (roster deletion lock/order fix, 20-second transaction bound, and regression test).  
**Latest validated source/test head:** `8f6d54b1595d0ccfb34766e807c1a47ab4d8249b` (includes the badge-refresh safeguard restoration, roster-delete Chat-membership compensation, and current regression assertions).

### Audit findings
- The existing **Change / history** teacher action only appeared for `VERIFIED` records. The API accepted `gradeChange` only in `VERIFIED` state and wrote the existing `GradeChangeHistory` plus an audit event.
- A successful correction left `Subject.gradeStatus` as `VERIFIED`, so SAGA continued displaying a record as final even though the grade had changed after the Registrar submission.
- Existing class status semantics already support the intended handoff: `SUBMITTED` means the record awaits the teacher's confirmation that the amended school/Registrar submission has been completed; `VERIFIED` means that confirmation has been recorded.

### Delivered implementation on this branch
- Show the audited grade-correction action for both `SUBMITTED` and `VERIFIED` records.
- Before saving, display a clear confirmation explaining that the correction returns the class to pending Registrar confirmation and that the amended grade sheet must be resubmitted through the school's official records. Cancel performs no API request.
- Require `confirmRegistrarResubmission: true` in the API payload.
- In a transaction, lock the tenant-owned `Subject` row, re-read its current status, update the selected enrollment, write the prior/new grade and reason to `GradeChangeHistory`, add an audit event, and set the subject to `SUBMITTED` with a fresh `submittedAt` and `verifiedAt: null`.
- Preserve `isPublished`; student visibility remains an independent control. Do not send email during the correction save. The existing automatic/manual verification-email preference remains associated with the subsequent **Verified to Registrar** action.
- Add regression assertions for the API confirmation requirement, transactional lock/status sequence, audit/history behavior, pending-Registrar state, and teacher confirmation UI. Also verify Registrar finalization takes the same row lock and rejects stale `submittedAt` revisions.
- No new Prisma model, schema edit or migration was added.
- The shared `lockSubjectAndReadGradeStatus` / `lockDraftSubject` helper serializes Draft-only class updates with Submit and Recall. Grade correction and Registrar verification use the same tenant-owned row lock. The verifier compares the exact `submittedAt` revision supplied by the teacher's current record, and corrections advance that revision monotonically.
- Recall is the supported route back to normal class editing after submission: it takes the class lock, moves the status to `DRAFT`, sets `isPublished = false`, and clears `submittedAt` and `verifiedAt`. The teacher then edits and submits a new grade sheet.
- The Portal disables scorebook, grading setup, roster, class-details, schedule and attendance controls for non-DRAFT records, including forms already open when status is refreshed. The holiday calendar and reusable schedule time selector also support disabled/read-only state.
- Ordinary assessment score entry, bulk imports, class remarks, attendance, roster, class identity, assessment items, grading categories/weights, and grade equivalents are writable only in `DRAFT`. The teacher API enforces the state on the server and rechecks it under a tenant-scoped `Subject` row lock inside each mutation transaction; bulk-score and attendance endpoints use the same lock/recheck sequence. `SUBMITTED` and `VERIFIED` records are read-only except for the audited individual final-grade correction and the independent grade-visibility control. Display-only grade-sheet components remain a non-academic preference.
- The transaction now re-reads the current enrollment and its scores after acquiring the class lock before calculating the previous/new grade values. This prevents concurrent corrections from writing stale prior-grade values into the audit history; a retry that repeats an already-applied value is rejected as unchanged. The new `submittedAt` value is made monotonic under the same lock (at least one millisecond later than the prior revision), so two corrections in one clock millisecond cannot reuse a revision token.
- Registrar verification now acquires the same tenant-owned `Subject` row lock, re-reads `gradeStatus` and `submittedAt`, and compares the timestamp against the value sent from the teacher's loaded class record. If a concurrent amendment has refreshed `submittedAt`, the stale verification request returns HTTP 409 and cannot finalize the amended sheet. The verification transaction still writes the audit record and email outbox only after the locked state/revision check passes.
- A further email-outbox review found that pending/failed notices tied to a previous verification revision were no longer visible after a grade correction and later re-verification. The correction transaction now marks old `PENDING` and `FAILED` deliveries `SKIPPED` with a supersession reason. It retains `SENT` history and does not overwrite already-claimed `SENDING` rows. A fresh email batch is created only by the subsequent Registrar-verification transaction.
- Added a regression test to `tests/grade-verification-email.test.cjs` verifying that outbox supersession occurs atomically after the class status update and before history/audit completion, only targets `PENDING`/`FAILED`, and leaves `SENDING` / `SENT` untouched.
- The teacher's verification request now sends `detail.submittedAt` as `expectedSubmittedAt`. A new `test:grades` regression asserts the shared lock, revision comparison, write order, stale error and client timestamp payload.
- A concurrency review found roster deletion called Google Chat membership removal and Drive-permission reconciliation before the `lockDraftSubject` transaction. Submit could win after the first Draft read, leaving the roster intact after external access had already changed. The delete flow now obtains the tenant-scoped class lock first, re-reads the enrollment, removes the cascade-linked Google Chat membership while the class lock is held, then deletes/audits the enrollment. Drive entitlement reconciliation runs only after the transaction commits successfully. Added a regression to `tests/grades.test.cjs` that asserts the ordering and the conflict path. The interactive transaction is capped at 20 seconds so the external Google Chat membership cleanup has a bounded lock window; the potentially multi-entitlement Drive reconciliation remains after commit.

### Validation and release boundary
- PR #301 remains open as a draft and is stacked on PR #299 branch fix/cycle3-review-badge-quiz-coverage-20261216, head 7d3a5fccf4fb349af7276cd12f33b6dd6ac52a8a.
- Final integrated source/test head 8f6d54b1595d0ccfb34766e807c1a47ab4d8249b passed all five cumulative GitHub Actions workflows:
  - Learning Workspace regression [49726811438](https://github.com/engrken/mysaga/actions/runs/49726811438): Prisma validation, LMS/Workspace and class navigation regressions, release/version checks, TypeScript, lint and Next.js production build.
  - Google Chat integration validation [49726811403](https://github.com/engrken/mysaga/actions/runs/49726811403): schema baseline, OAuth scope and Drive/Learning upload contracts, TypeScript and full application build/test suite.
  - SAGA class messenger validation [49726811513](https://github.com/engrken/mysaga/actions/runs/49726811513): class/messenger regression, public demo simulation, Google Chat regression, TypeScript and lint.
  - Dependency security [49726811331](https://github.com/engrken/mysaga/actions/runs/49726811331): passed.
  - Secret scan [49726811492](https://github.com/engrken/mysaga/actions/runs/49726811492): passed.
- The workflows were run using a temporary main-targeted PR base, then the base was restored to #299. The repository's Vercel policy remains main-only; no Preview or Production deployment was created.
- Local Node 24 execution was not performed in this container. These GitHub Actions runs are the validation evidence; do not report a separate local npm ci / type-check / lint / build.
- No Neon connection/query/write, migration, seed, extension install or branch operation. No live Google Chat/Drive API request, email delivery, OAuth scope or Drive ACL change. No school-account acceptance is claimed; account-level acceptance remains deferred until classes resume after 3 January 2027.
- Keep PR #301 draft. Do not merge or deploy without explicit owner approval.

### Acceptance checks still required
1. Verify Draft-only behavior for scorebook single-cell edits, bulk import, class remarks, grading setup, assessment items, roster, class details, and attendance. Confirm these paths return HTTP 409 in `SUBMITTED` / `VERIFIED`, and verify Recall returns the class to hidden `DRAFT`.
2. Correct a grade on a verified test class; confirm the prompt; verify history, `SUBMITTED` status, a newer `submittedAt`, cleared `verifiedAt`, and unchanged visibility.
3. Cancel the prompt and verify no API mutation occurs.
4. Correct another grade while the record is already `SUBMITTED`; confirm the record remains pending Registrar confirmation and both corrections remain auditable.
5. Verify the corrected official grade sheet through the school's Registrar process, then use **Verified to Registrar** and validate the existing optional email preference/outbox behavior.
6. Verify an in-flight bulk score/attendance/setup request and Submit/Recall serialize on the class lock: the edit either commits before the transition or returns a conflict without partial writes.
7. Verify wrong-teacher/cross-school access is denied and duplicate/retry attempts do not create duplicate history entries.

---

## 2026-12-16 — Cycle 3 Phase 1h: Teacher review badge coverage and refresh (RECONCILED; REVIEW)

**PR:** #299 — teacher review badge coverage and refresh (draft; stacked after PR #298).  
**Branch:** `fix/cycle3-review-badge-quiz-coverage-20261216`.  
**Base:** PR #298 final head `bf807bfa3ede42f59e74d168029809b5b3edb1eb`, carrying PRs #293–#298; Production `main` baseline `68e83f3ceacdf097458f2175a289c406ee1595d1`.  
**Scope:** Teacher pending-review badge query, badge refresh behavior, and regression coverage.

### Audit findings
- Teacher navigation's **Submissions** badge counted only ungraded, non-offline assignment submissions. However, the official grade-finalization guard in PR #295 blocks on three review sources: assignment submissions, legacy Class Activities quiz attempts and LMS quiz attempts requiring manual grading.
- As a result, the badge under-reported teacher review work and could show zero while official class-grade finalization remained blocked by an ungraded quiz.
- The legacy quiz grading action (`grade-quiz`) and LMS written-answer grading handler completed successfully but did not dispatch the Portal's local `saga:activity-badges-refresh` event. Cross-device student submissions likewise do not dispatch browser-local events to the teacher's portal.

### Delivered in this branch
- Extend the teacher badge with three disjoint database counts matching the finalization guard:
  1. non-offline assignment submissions with `gradedAt = null`, non-practice activity, scoped to teacher/school/academic period;
  2. submitted legacy quiz attempts with `gradedAt = null`, non-practice Class Activities quiz and the same subject scope;
  3. LMS quiz attempts with `status = NEEDS_MANUAL_GRADING`, non-practice LMS activity, related class/teacher/school/academic period.
- Keep previously submitted assignment work visible for review even when the activity is subsequently closed or unpublished. Do not count offline teacher-recorded work or practice activities.
- Sum the three independent source counts once each; do not count derived gradebook score rows as separate work.
- Dispatch the badge refresh after legacy quiz essay grading and LMS written-answer grading, in addition to the existing assignment and rubric grading refresh.
- Poll teacher review counts once every 60 seconds while the Portal document is visible, alongside immediate focus/visibility/local-event refreshes. Avoid overlapping refresh requests and clear the timer on effect cleanup. Student counts retain immediate refresh after student assignment submission and lesson completion.
- Update desktop and mobile accessible labels to describe submissions and quiz attempts rather than assignments alone.
- Add regression assertions for the three count sources, scope, practice exclusion, review-count summation, manual-review refresh events, accessible labels, and visible-page polling.

### Compatibility and release boundaries
- Student badge categories remain unread accessible lessons plus open, published/available assignments without a saved submission. No new student badge categories are added.
- No schema/migration, grade calculation, quiz scoring, roster, stored submission, Drive ACL/OAuth, email, or external provider change.
- PR #299 is stacked after PR #298. Release order is #293 → #294 → #295 → #296 → #297 → #298 → #299; teacher/student account acceptance remains deferred until classes resume after 3 January 2027.
- No Vercel Preview or Production deployment was performed.

### Verification status
- Badge regressions remain included in `test:student-submissions`, which is already run by the regular test and production-build scripts.
- All five GitHub Actions workflows passed on implementation/test head `9e90ae30aee9c4fa69bc3518eb9bf084f3b98e4b`: [Google Chat integration validation](https://github.com/engrken/mysaga/actions/runs/49680789243), [SAGA class messenger validation](https://github.com/engrken/mysaga/actions/runs/49680789226), [Learning Workspace regression](https://github.com/engrken/mysaga/actions/runs/49680789222), [Dependency security](https://github.com/engrken/mysaga/actions/runs/49680789252), and [Secret scan](https://github.com/engrken/mysaga/actions/runs/49680789225).
- Learning Workspace passed the student badge regressions within the full test suite, type-check, lint and Next.js production compilation. Google Chat completed the full application test/build suite; class-messenger completed its regression, type-check and lint checks. No local build/test execution is claimed.
- The implementation/test validation above predates the production-base reconciliation commit; all applicable workflows must pass again on the reconciled final PR head before any merge decision.
- No Vercel Preview or Production deployment was performed.

---

## 2026-12-16 — Cycle 3 Phase 1g: Class analytics status and attendance reconciliation (RECONCILED; REVIEW)

**PR:** #298 — class analytics status and attendance reconciliation (draft; stacked after PR #297).  
**Branch:** `fix/cycle3-class-analytics-status-reconciliation-20261216`.  
**Initial base:** PR #297 head `f053371f0046217c235177b0f916f4d585c49e92`, carrying PRs #293–#297, originally based on production `68e83f3`.  
**Reconciliation target:** PR #297 branch now at `9b961c97bb7fb24e7d9467536a4efda7b63980a1`, which incorporates PRs #293–#296 reconciled with production `main` at `da84eb25bd1880e1e7f868ec57ea0dd91aec28dc`.
**Scope:** Teacher class analytics eligibility/aggregation, shared attendance alert classification, and regression coverage.

### Audit findings
- The teacher Class Analytics filter checked literal values `INC`, `NP` and `DROPPED` without calling the shared grade remark normalizer. Legacy values `INCOMPLETE`, `NO EXAMINATION PERMIT`, `DRP` and `DROP` could consequently be included in numeric class averages, distribution bands, leading students and students-to-review even though the grade engine recognizes them as non-numeric statuses.
- The Attendance tab labels high risk as starting at 20%. The attendance summary's visible `alertLevel` classified exactly 20% as critical, but its `atRisk` boolean used a strict greater-than comparison. Class Analytics uses that boolean for its danger count and therefore disagreed with the Attendance tab at the exact boundary.

### Delivered in this branch
- Add `buildClassAnalyticsSummary` to the shared grade helper. It filters computed numeric rows using canonical `normalizeRemark`, excludes null and non-finite percentages, and calculates the class average, passing / at-risk / failing totals, leader and four mutually exclusive grade bands.
- Keep counts reconcilable: the sum of the four distribution bands equals the numeric eligible roster; passing + at-risk + failing also equals that roster.
- Add `attendanceAlertLevel` to the shared attendance helper and use it for both the Attendance tab's label and the `atRisk` boolean used by Class Analytics. Exactly 20% is now critical in both locations, matching the existing “High risk starts at 20%” message.
- Update the Class Analytics copy to “20% or more absent days.”
- Add regression cases for canonical/legacy remarks, pending and non-finite percentages, averages and grade band reconciliation, empty metrics, exact 10%/20% boundaries, and the Portal's integration with the shared helpers.

### Compatibility and release boundaries
- No grade formula, transmutation boundary, raw score, stored remark, enrollment, attendance entry, student visibility or official export behavior is changed.
- The 20% inclusive attendance boundary is already the published Attendance tab rule; this change aligns the analytics count with it.
- No schema/migration, Neon branch/data, Drive ACL/OAuth, external provider, email, Vercel environment or Production operation.
- PR #298 is stacked after PR #297. Merge order is #293 → #294 → #295 → #296 → #297 → #298; teacher/student account acceptance remains deferred until classes resume after 3 January 2027.

### Verification status
- Added unit and integration assertions to `tests/grades.test.cjs`, already included in the existing `test:grades`, regular test and production-build scripts.
- All five GitHub Actions workflows passed on implementation/test head `3ee6f8ff804e9edea8852695842215fc4e63f29f`: [Learning Workspace regression](https://github.com/engrken/mysaga/actions/runs/49678685702), [Google Chat integration validation](https://github.com/engrken/mysaga/actions/runs/49678685695), [SAGA class messenger validation](https://github.com/engrken/mysaga/actions/runs/49678685720), [Secret scan](https://github.com/engrken/mysaga/actions/runs/49678685692), and [Dependency security](https://github.com/engrken/mysaga/actions/runs/49678685690).
- Learning Workspace passed the updated grade regression suite, full test suite, TypeScript, lint and Next.js production compilation. Google Chat completed the full application build/test suite; class-messenger completed its regression, TypeScript and lint checks. No local build/test execution is claimed.
- The implementation/test validation above predates the production-base reconciliation commit; all applicable workflows must pass again on the reconciled final PR head before any merge decision.
- No Vercel Preview or Production deployment was performed.

---

## 2026-12-16 — Cycle 3 Phase 1f: Quiz analytics manual-grading reconciliation (RECONCILED; REVIEW)

**PR:** #297 — quiz analytics manual-grading reconciliation (draft; stacked after PR #296).  
**Branch:** `fix/cycle3-quiz-analytics-manual-grading-20261216`.  
**Initial base:** PR #296 head `c99ecc68baa13ae8b06dd3686e3795047a4f0c17`, carrying PRs #293–#296, originally based on production `68e83f3`.  
**Reconciliation target:** PR #296 branch now at `3ec373ec3a85e7494d587ecae382f1601dd89bf5`, which incorporates PRs #293–#295 reconciled with production `main` at `da84eb25bd1880e1e7f868ec57ea0dd91aec28dc`.
**Scope:** Quiz item-analysis calculation, teacher statistics display, and dedicated unit/regression coverage.

### Audit finding
- The teacher statistics API loads submitted `QuizAttempt` rows and passes question answers, `points`, `manualGrades` and `gradedAt` into `buildQuizStatistics`.
- A mixed quiz with an essay/short-answer item can have an automatic-only score subtotal while the attempt is still pending manual grading (`gradedAt = null`). The completed total is not known yet.
- The existing discrimination coefficient paired every submitted response with `attempt.points ?? 0`, so a pending manual-review attempt was incorrectly treated as a fully graded zero/subtotal in the item-total correlation.

### Delivered in this branch
- Keep every submitted objective response in that item's facility index, standard deviation and response count.
- Restrict the discrimination coefficient's paired item/total sample to attempts where `gradedAt` is present and `points` is non-null. Compute the paired item mean, total mean, covariance and both variances from exactly that completed sample.
- Return `discriminationAttempts` for each question and expose the number of fully graded attempts used for the coefficient in the teacher's **Question analysis** panel.
- Add `tests/activity-statistics.test.mjs` covering mixed auto/manual quizzes, partial automatic subtotals, completed item-total correlation, grading methods across retakes, score distribution totals, and empty/insufficient sample behavior.
- Wire the new test into `test:activities` and the ESLint file set.

### Compatibility and release boundaries
- Per-student class averages and configured FIRST/LAST/AVERAGE/HIGHEST behavior remain unchanged and continue using fully graded attempts only.
- Quiz answers, scoring, gradebook synchronization, submission and manual-review flows are unchanged. No official grade calculations or export formats are changed.
- No schema/migration, Neon branch/data, Drive ACL/OAuth, external provider, email, Vercel environment or Production operation.
- PR #297 is stacked after PR #296. Release order is #293 → #294 → #295 → #296 → #297; teacher/student account acceptance remains deferred until classes resume after 3 January 2027.

### Verification status
- Added dedicated unit coverage and wired it into the existing activity validation script and lint set.
- The initial CI run rejected a .ts extension in a production import when used by Node's native TypeScript test runner. The calculations were extracted into a dependency-free core module, keeping the application's existing grader import and avoiding a global TypeScript setting change.
- The next run exposed a test-fixture mismatch between answer-choice indexes and scored marks. The fixtures were corrected to convert choices into question points, matching the production grading semantics.
- All five GitHub Actions workflows then passed on implementation/test head a74c7a77377787bc6f262d683a8acdcbe424eb5d: [Learning Workspace regression](https://github.com/engrken/mysaga/actions/runs/49591412882), [Google Chat integration validation](https://github.com/engrken/mysaga/actions/runs/49591412962), [SAGA class messenger validation](https://github.com/engrken/mysaga/actions/runs/49591412731), [Dependency security](https://github.com/engrken/mysaga/actions/runs/49591412901), and [Secret scan](https://github.com/engrken/mysaga/actions/runs/49591412683).
- Learning Workspace passed the new quiz-statistics tests, broader activity suite, full test suite, TypeScript, lint and Next.js production compilation. Google Chat completed the full application build/test suite; class-messenger completed its regression, TypeScript and lint checks. No local build/test execution is claimed.
- The source/test validation above predates the production-base reconciliation commit; rerun all applicable application workflows on the reconciled final PR head before any merge decision.
- No Vercel Preview or Production deployment was performed.

---

## 2026-12-16 — Cycle 3 Phase 1e: Teacher-controlled grade-verification email switch (RECONCILED; REVIEW)

**PR:** #296 — grade notification preference switch (draft; stacked after PR #295).  
**Branch:** `feat/cycle3-grade-email-notification-switch-20261216`.  
**Initial base:** PR #295 head `87e4e71e7fed93db2180204f671792abd0f260e1`, carrying PRs #293–#295, originally based on production `68e83f3`.  
**Reconciliation target:** PR #295 branch now at `a973fb0cf1d1d97817c3786bd43f1af0c7cd01ca`, which contains PR #293 and #294 reconciled with production `main` at `da84eb25bd1880e1e7f868ec57ea0dd91aec28dc`.
**Scope:** Teacher UI control and regression coverage only; existing email-delivery API/outbox is reused unchanged.

### Audit finding
- The grade-finalization workflow already accepted `sendEmailNotifications` and could defer notices into the per-student outbox, but the Portal presented this choice as a plain checkbox.
- The choice appears after the class record is `SUBMITTED`, immediately before **Verified to Registrar**. This is intentional: the email states that grades have been verified and submitted to the Registrar, so the notice must remain coupled to the final verification action rather than the earlier grade-record submission action.

### Delivered
- Replaced the checkbox with a native checkbox rendered as an accessible on/off switch (`form-check form-switch`, `role="switch"`, `aria-checked`, and an associated label).
- The enabled state automatically emails all eligible students after successful Registrar verification.
- The disabled state completes verification without sending automatic emails. The durable delivery outbox remains available for the teacher to select recipients later through **Send student notices**.
- Clarified the switch copy to describe both outcomes and the exact timing of automatic delivery.
- Added regression assertions for the switch semantics, accessibility attributes, wording and continued manual-defer integration.
- Preserved the existing recipient rules, outbox records, retry/deduplication behavior, verification status transition and email content.

### Compatibility and release boundaries
- No grade calculation, student visibility, official export, email helper/API, SMTP configuration, email content or database behavior changed.
- No email was sent during development. No schema/migration, Neon branch/data, Drive ACL/OAuth, external provider, Vercel environment or Production operation.
- PR #296 is stacked after PR #295. Release order remains #293 → #294 → #295 → #296; account-level teacher/student acceptance remains deferred until classes resume after 3 January 2027.

### Verification status
- Added a focused regression test to `tests/grade-verification-email.test.cjs`.
- All five GitHub Actions workflows passed on implementation/documentation head `fa499721946b3bcfd088a297317df1df2ff27e27`: [Dependency security](https://github.com/engrken/mysaga/actions/runs/49587365035), [SAGA class messenger validation](https://github.com/engrken/mysaga/actions/runs/49587365116), [Google Chat integration validation](https://github.com/engrken/mysaga/actions/runs/49587365146), [Learning Workspace regression](https://github.com/engrken/mysaga/actions/runs/49587365147), and [Secret scan](https://github.com/engrken/mysaga/actions/runs/49587365126).
- The Google Chat workflow completed the full application build/test suite. Learning Workspace completed the relevant regressions, TypeScript, lint and Next.js production compilation. No local build/test execution is claimed.
- The source/test validation above predates the production-base reconciliation commit; rerun all applicable workflows on the reconciled final PR head before any merge decision.
- No Vercel Preview or Production deployment was performed.

---

## 2026-12-16 — Cycle 3 Phase 1d: Pending-review gate for official grade finalization (RECONCILED; REVIEW)

**PR:** #295 — pending-review gate for grade finalization (draft; stacked after PR #294).  
**Branch:** `fix/cycle3-pending-review-before-grade-submit-20261215`.  
**Initial base:** PR #294 branch at `2fb55cec283f19f595a04f19b40809e94f5736b1`, carrying PR #293, originally based on production `68e83f3`.  
**Reconciliation target:** PR #294 branch now at `effed218c3554e81a0dc2e7fa1a3bd9b095d5838`, which contains PR #293 reconciled with production `main` at `da84eb25bd1880e1e7f868ec57ea0dd91aec28dc`.
**Scope:** Teacher class-grade submission guard, legacy Class Activities quiz final-submit transaction, and grading regression coverage.

### Audit finding
- The teacher `submitGrades` path validated grade allocation, completed gradebook cells and the absence of open graded activities. It did not check whether submitted non-practice assignment work or written quiz responses were still awaiting review.
- A teacher could close an assignment/quiz that already had student work and then submit the class grade record while `ActivitySubmission.gradedAt` or `QuizAttempt.gradedAt` remained null. The later teacher grading actions require the class grade record to remain `DRAFT`, so that pending work could become inaccessible for grading after submission.
- The newer LMS quiz path already serializes final attempt submission with the `Subject` row lock. The legacy Class Activities `submit-quiz` path updated `QuizAttempt` and synchronized its automatic score outside that lock, leaving a race in which an already-loaded quiz could complete after official grade finalization.

### Delivered in this branch
- Under the existing `Subject` row lock, official grade submission now counts ungraded, non-offline Class Activities assignment submissions; submitted legacy quiz attempts with no `gradedAt`; and LMS quiz attempts in `NEEDS_MANUAL_GRADING`.
- Any pending review blocks official grade submission with HTTP 409 and a count of outstanding submissions. The teacher can complete grading and retry.
- Practice activities are excluded from this official grade gate; teacher-recorded offline assignment grades are excluded because the records are already graded.
- The legacy student `submit-quiz` final write now uses a transaction with the same `Subject` lock as teacher close/finalization. It rechecks the quiz is still open/published/available and before deadline, the class is still in `DRAFT` for non-practice work, the student remains enrolled, and the attempt remains active and within its time limit.
- Automatic attempt scoring and gradebook `Score` synchronization now complete inside that transaction. Written-response attempts remain pending manual grading and are therefore visible to the finalization guard.
- Added regression coverage for all three pending-review sources and for the legacy quiz final-submit lock, activity/enrollment/attempt revalidation and in-transaction score update.

### Compatibility and release boundaries
- No changes to grade formulas, weighted category calculations, equivalent conversion, rubric scoring, official export formats, grade verification email logic, or notification rules.
- No schema/migration, Neon branch/data, Google Drive scope/ACL, external provider, Vercel environment, or Production operation.
- The previous submission-close-race fix remains in PR #294 and the scheduled-availability gate remains in PR #293. PR #295 is stacked after them; merge/rebase order is #293 → #294 → #295.
- Teacher/student account-level acceptance remains deferred until classes resume after 3 January 2027.

### Verification status
- The first CI attempt caught TypeScript errors in the new legacy quiz transaction: the preflight activity projection did not select `subjectId`, and the union's failure message was inferred as optional. The transaction now uses the already validated `target.subjectId` and safe error-message/status fallbacks.
- All four applicable GitHub Actions passed on corrected source/test head `dbee1f3868ab4eac1b252aae5bfd1a28ccc97e49`: [Learning Workspace regression](https://github.com/engrken/mysaga/actions/runs/49584110291), [Google Chat integration validation](https://github.com/engrken/mysaga/actions/runs/49584110533), [Dependency security](https://github.com/engrken/mysaga/actions/runs/49584110385), and [Secret scan](https://github.com/engrken/mysaga/actions/runs/49584110288).
- Learning Workspace validation passed Prisma validation, LMS/Class Workspace regression, TypeScript, lint and Next.js production compilation. Google Chat validation passed schema baseline, Google Chat/Drive OAuth contract checks, TypeScript and the full application test/build suite.
- No local test/build execution is claimed. The source/test validation above predates the reconciled merge commit; verify the new final PR head before merge.
- No Vercel Preview or Production deployment is expected under the repository's main-only deployment policy.

---

## 2026-12-16 — Cycle 3 Phase 1c: Assignment submission close-race protection (RECONCILED; REVIEW)

**PR:** #294 — assignment submission close-race protection (draft; stacked on PR #293).  
**Branch:** `fix/cycle3-submission-close-race-20261215`.  
**Initial base:** PR #293 branch at `ae7e496518cab7a93c2583e2f651090c03b23fa7`, originally based on production `68e83f3`.  
**Reconciliation target:** PR #293 branch now at `f04ad18869e48a519b3f6c6c0e8073ad4bf5805f`, which incorporates production `main` at `da84eb25bd1880e1e7f868ec57ea0dd91aec28dc`.
**Scope:** Final student assignment submission transaction, shared assignment-availability policy helper, and focused regression coverage.

### Audit finding
- `POST /api/submissions` authenticates the student, checks same-school class enrollment and verifies each R2/Google Drive/external attachment before saving the submission.
- The final database transaction previously checked only the class `gradeStatus`. It did not re-read the assignment's live `status`, `publishAt` or `availableAt`, nor revalidate the enrollment.
- Teacher close/unpublish actions already take a row lock on the same `Subject` record before changing assignment state. Without a matching student-side lock and final recheck, an upload that began while open could be committed after the teacher closed or unpublished the assignment.

### Delivered in this branch
- Added `isAssignmentAcceptingSubmissions` to `src/lib/class-activities.ts`. It requires `status === OPEN` and inclusive publication/opening timestamps; malformed timestamps fail closed.
- Updated the final student submission transaction to acquire the `Subject` row lock using the same lock order as teacher class-activity mutations, then re-read the current assignment and revalidate the student's enrollment before the submission upsert.
- The transaction checks the current class grade state for non-practice assignments and rejects closed, draft, not-yet-published, not-yet-open, offline-recorded or no-longer-enrolled cases.
- The transaction timestamp is assigned after the lock and state recheck, so the stored `submittedAt` reflects the commit attempt rather than the earlier upload preflight.
- Added pure helper tests for open/closed/draft, publication and opening boundaries, including invalid timestamps; added regression assertions for shared row locking and live activity/enrollment rechecks before upsert.

### Compatibility and boundaries- Late work remains accepted while the teacher leaves the assignment `OPEN`; this change does not introduce a new hard rejection based on `dueAt`.
- No change to R2/Drive upload limits, upload protocols, attachment access policy, Drive scopes/ACLs, rubric scoring, grade calculations, assessment exports or notification behavior.
- No schema/migration, Neon operation, external provider mutation or production action is included.
- The PR remains stacked on PR #293 because the scheduled-opening guard and final submission guard are sequential Cycle 3 reliability fixes. Keep the dependency order intact; reconcile against the new predecessor head before a future merge.- Account-level teacher/student acceptance remains deferred until classes resume after 3 January 2027.

### Verification status
- All four applicable GitHub Actions passed on source/test head `a1e2d539ba9d6755ccecb11bff8f6d5b8833cea3`: [Learning Workspace regression](https://github.com/engrken/mysaga/actions/runs/49579280363), [Google Chat integration validation](https://github.com/engrken/mysaga/actions/runs/49579280339), [Dependency security](https://github.com/engrken/mysaga/actions/runs/49579280335), and [Secret scan](https://github.com/engrken/mysaga/actions/runs/49579280493).
- Learning Workspace included LMS/Class Workspace tests, TypeScript, lint, and Next.js production compilation. Google Chat validation included schema baseline, Google Chat/Drive OAuth contracts, TypeScript, and the full application build/test suite.
- No local test/build execution is claimed. Any later documentation-only commits must be checked on their final PR head before merge.
- No Vercel Preview or Production deployment is expected; the Vercel project remains main-only for automatic Git deployments.

---

> **Production-state correction (16 December 2026):** PR #291 is merged to production `main` at `da84eb25bd1880e1e7f868ec57ea0dd91aec28dc`; Vercel deployment `dpl_J8f64155fCrJALBn3naBWfJ8bNAH` is `READY`, with footer build `da84eb2`. Earlier entries below retain the status recorded when they were written.

## 2026-12-16 — Cycle 3 Phase 1b: Scheduled class-material availability gate (RECONCILED; REVIEW)

**Branch:** `fix/cycle3-scheduled-material-access-gate-20261215`.  
**Initial base:** Production `main` at `68e83f3ceacdf097458f2175a289c406ee1595d1`.  
**Reconciliation target:** Current production `main` at `da84eb25bd1880e1e7f868ec57ea0dd91aec28dc` (PR #291).
**Scope:** Student Class Activities feed, teacher publication-time Drive permission provisioning, student Google identity Drive synchronization, and targeted regression tests.

### Audit finding
- The student activity-list query intentionally allows a forthcoming activity card to appear before its separate `availableAt` opening time.
- The same list query also selected class-activity attachments, and the response serialized their R2 download endpoints and provider URLs without checking `availableAt`. This could disclose usable attachment URLs before the student detail endpoint allowed the activity to open.
- The post-publication teacher Drive grant query filtered on `publishAt` but not `availableAt`. The student Google identity sign-in/retry synchronization query also filtered on publication status/time but omitted `availableAt` for legacy `ClassActivity` materials. The newer LMS lesson path already applied its opening-time filter.
- The R2 download route and assignment/quiz submission actions already enforced `availableAt`; this implementation aligns the list and Drive-grant paths with those existing server-side checks.

### Delivered
- Added `filterStudentActivityAttachments`, a fail-closed helper that returns no student attachment records while `availableAt` is in the future or invalid, and preserves attachments when the time is null or due.
- Applied the helper to the student Class Activities feed. A scheduled activity card remains visible, but its attachment names, R2 routes, Google Drive URLs and external provider URLs are withheld until opening time.
- Added an `availableAt` condition to the teacher's post-publication Google Drive grant lookup.
- Added the same condition to the student's Google identity Drive permission synchronization query for legacy Class Activities. The existing LMS lesson filter remains unchanged.
- Added executable tests for before/equal/after/null/invalid availability and regression assertions covering the student feed, material download boundary and both Drive grant paths.

### Safety and release boundary
- This prevents future early URL delivery and future early SAGA-managed Drive grants. It does **not** revoke permissions that may have been granted before this fix; any retroactive permission review/revocation requires a separate approval and entitlement-safe reconciliation plan.
- No external provider link is copied, inspected or mutated. No Drive audit or folder enumeration was run.
- No Google OAuth scopes, Prisma schema, migration, Neon branch/data, Vercel environment or production code were changed.
- Actual teacher/student account-level acceptance remains deferred until classes resume after 3 January 2027. A student already signed in before the activity opens may receive its new Drive reader permission only on the next eligible Google identity sign-in permission-sync run, which uses a 15-minute cooldown. Do not solve this by calling the broad cross-class sync from the student activity/detail GET or identity-link flow; that would risk bypassing the FCU one-file/two-student grant-only pilot. A narrowly scoped, explicitly reviewed post-opening grant mechanism would be a separate follow-up if needed.

### Verification status
- The first CI attempt exposed three stale static assertions in `tests/activity-attachments.test.cjs` that still expected the previous attachment serialization expression. The implementation was retained; those assertions were updated to require the new availability helper while preserving their enrollment/download/UI contract checks.
- All four applicable GitHub Actions passed on final source/test head `b39bed6c5b5e531877d9d439c05031d6b23dbbb0`: [Learning Workspace regression](https://github.com/engrken/mysaga/actions/runs/49574551655), [Google Chat integration validation](https://github.com/engrken/mysaga/actions/runs/49574551712), [Dependency security](https://github.com/engrken/mysaga/actions/runs/49574551696), and [Secret scan](https://github.com/engrken/mysaga/actions/runs/49574551473). Learning Workspace included Prisma schema validation, LMS/class workspace regression, TypeScript, lint and Next.js production compilation; Google Chat validation included schema baseline, Chat/Drive OAuth contract tests, TypeScript and the full application build/test suite.
- The subsequent roadmap/development-log updates are documentation-only; no local build/test execution is claimed.
- PR #293 remains draft/open/unmerged for review. No Vercel Preview or Production deployment was created; the main-only deployment policy is unchanged.

### Production chronology correction
- PR #289 was subsequently merged to Production `main` at `68e83f3ceacdf097458f2175a289c406ee1595d1`; deployment `dpl_6cVYG38J2Tx9t7Mkq53oxa9NwxQA` is `READY` with the `my.sagaportal.online`, `sagaportal.online` and `mysaga.vercel.app` aliases.
- PR #290 was closed without merging and superseded by PR #291. PR #291 is now merged and deployed at `da84eb25bd1880e1e7f868ec57ea0dd91aec28dc`. PR #292 remains a separate draft/unmerged change.

---

## 2026-12-16 — Cycle 2 Phase 1 validation and handoff refresh (POST-WORK; DOCS ONLY)

**PR:** [#291 — Activity badge authorization and refresh overhead](https://github.com/engrken/mysaga/pull/291) — draft, open, unmerged.
**Source-code head audited:** `73d3505c2b88fa3ea58c279881d957be6f9ccca4`.
**Branch:** `performance/cycle2-activity-badges-post-release-20261215`.
**Production baseline:** `68e83f3ceacdf097458f2175a289c406ee1595d1`; deployed version `0.55.0-beta.1`, footer build `68e83f3`.

### Final CI verification on source-code head `73d3505`

All five GitHub Actions workflows completed successfully:
- Learning workspace regression — [run 49562918907](https://github.com/engrken/mysaga/actions/runs/49562918907): Prisma validation, LMS/workspace tests, release manifest tests, TypeScript, changed-page lint and Next.js production compilation all passed.
- Google Chat integration validation — [run 49562918928](https://github.com/engrken/mysaga/actions/runs/49562918928): schema checks, Chat/Drive OAuth contract tests, TypeScript and full application build/test suite all passed.
- SAGA class messenger validation — [run 49562919058](https://github.com/engrken/mysaga/actions/runs/49562919058): regression tests, Prisma validation, type-check and affected-file lint all passed.
- Dependency security — [run 49562918844](https://github.com/engrken/mysaga/actions/runs/49562918844): passed.
- Secret scan — [run 49562918857](https://github.com/engrken/mysaga/actions/runs/49562918857): passed.

### Local Node 24 validation — COMPLETE

Validated a clean checkout of the PR branch at commit `6c51abde44c008cf2b50dad9f9b2292500a37ae3` in an isolated Node 24 sandbox.

- Runtime: Node `v24.24.0`; npm `11.21.3`.
- `npm ci`: **PASS**; installed 614 packages and generated Prisma Client `7.10.1`. npm reported one low-severity audit finding during install; no dependency remediation was attempted in this focused milestone.
- `npm run type-check`: **PASS**, exit code 0 (`tsc --noEmit`).
- `npm run lint`: **PASS**, exit code 0 (`eslint --max-warnings=0` using the repository's configured lint target list).
- `npm run build`: **PASS**, exit code 0; the script completed the repository's regression test sequence, lint, Next.js production compilation and the post-build activity-attachment/external-link tests.
- Final `git status --porcelain`: clean; `git diff --check`: passed.
- The checkout contained no `.env` file. Both `DATABASE_URL` and `DIRECT_URL` were set only to dummy `127.0.0.1` connection strings for Prisma tooling. No Neon hostname or production credential was configured. No production database connection was made.
- This local validation does not substitute for post-merge production smoke testing; the deployment remains gated on owner approval.

### Exact changes in this continuation

- No application source, regression test, dependency manifest/lockfile, schema or migration file changed.
- Updated this handoff log to replace the previously recorded local-validation limitation with the completed Node 24 results.
- No package/lockfile/release-manifest version change; no footer version/build change.
- No Neon query, branch, migration, seed, extension, database write or environment-variable change.
- No Vercel Preview or Production deployment; no Google OAuth or Drive ACL action.

### Next-agent handoff

1. Review the final PR diff and this validation record. The PR remains draft/unmerged pending owner review and explicit release approval.
2. Do not increment the release version or change the footer build until a production release is explicitly approved. Use the actual production commit SHA for the footer build identity.
3. After a separately approved main-only deployment, collect a sufficient sample of the redacted `[saga:performance] activity-badges` events and report event count plus median/P95 `durationMs`, `sessionMs`, `enrollmentQueryMs` and `badgeQueryMs`. Phase 2 remains incomplete until real traffic is measured.
4. Do not add indexes, caching, schema changes or install `pg_stat_statements` without production evidence and separate approval.

---

## 2026-12-15 — Production release: Student Google identity linking and reminder (POST-WORK)

**PR:** [#289 — Student Google identity self-link and reminder](https://github.com/engrken/mysaga/pull/289) — merged.
**Production main SHA:** `68e83f3ceacdf097458f2175a289c406ee1595d1`.
**Vercel deployment:** `dpl_6cVYG38J2Tx9t7Mkq53oxa9NwxQA` — `READY`.
**Production domains:** `my.sagaportal.online`, `sagaportal.online`, `mysaga.vercel.app`.
**Application version/build:** `0.55.0-beta.1` / `68e83f3`.

### Final verification

All five required GitHub Actions workflows passed on final PR head `029fd0bd69545d216846fc543f1705dfd64a3062`:
- Learning workspace regression — [run 49553421952](https://github.com/engrken/mysaga/actions/runs/49553421952) — passed, including production compilation.
- Google Chat integration validation — [run 49553421960](https://github.com/engrken/mysaga/actions/runs/49553421960) — passed, including OAuth contract checks, TypeScript and the full application build/test suite.
- SAGA class messenger validation — [run 49553421985](https://github.com/engrken/mysaga/actions/runs/49553421985) — passed.
- Dependency security — [run 49553422128](https://github.com/engrken/mysaga/actions/runs/49553422128) — passed.
- Secret scan — [run 49553421959](https://github.com/engrken/mysaga/actions/runs/49553421959) — passed.

Vercel built the main commit successfully and marked the deployment READY. The deployment alias lookup for `my.sagaportal.online` resolved to this deployment with `aliasError = null`. One new Production deployment was created; the feature branch created zero Preview deployments. The prior `ebc2b9d` deployment remains the rollback candidate.

### Delivered behavior

- Every regular signed-in student whose same-school verified Google identity is not linked receives the portal popup after the status check.
- **Link Google account** invokes the existing identity-only OAuth action. **Remind me later** suppresses the reminder for the current browser-tab session; it can return in a later session until the student links the account.
- Teachers, demo accounts and linked students do not see the popup. Failure to load identity status does not interrupt portal access.
- The modal supports Escape dismissal, keyboard focus trapping, focus restoration and background-scroll locking.
- Google authorization remains limited to `openid email profile`. Identity linking does not connect student Drive, synchronize permissions, grant file access or change existing Drive ACLs.

### Operational boundary

- No Neon schema/migration/branch/data operation, Google OAuth scope expansion, Google Drive grant/revocation, public/inherited ACL mutation or production-record update occurred.
- The six-file/two-folder FCU ACL audit remains the baseline. Do not repeat it unchanged.
- Real student acceptance of the reminder/link flow and the one-file/two-student Drive access pilot are deferred until students return after 3 January 2027. A teacher/developer account cannot substitute for a student-only acceptance run.

---

## 2026-12-15 — Cycle 2 Phase 1: Activity badge request-budget optimization (POST-WORK; REPLACEMENT BRANCH)

**PR:** [#291 — Activity badge authorization and refresh overhead](https://github.com/engrken/mysaga/pull/291) — open draft, unmerged.
**Branch:** `performance/cycle2-activity-badges-post-release-20261215`.
**Base:** Deployed production main `68e83f3ceacdf097458f2175a289c406ee1595d1`.
**Supersedes:** The earlier draft PR #290 branch was based on `ebc2b9d`; PR #291 carries the same implementation onto the post-PR #289 mainline.

### Delivered

- Replaced the two role-helper calls in `/api/portal/activity-badges` with one `getSession()` resolution. It still allows only STUDENT/TEACHER, and retains database-backed account/school validation, demo responses, tenant/teacher filters, academic period filters and response contract.
- Removed `tab` from the Portal badge effect dependencies, so changing navigation tabs no longer triggers duplicate fetches.
- Added a 15-second cooldown for passive focus/visibility refreshes; explicit `saga:activity-badges-refresh` events remain forced/immediate.
- Coalesced concurrent refreshes and queue one forced follow-up if a meaningful activity event occurs while a request is already in flight.
- Extended `tests/activity-badges.test.mjs` to assert the one-session pattern, supported roles, passive cooldown and immediate/coalesced refresh behavior.
- No badge count formula or SQL query predicate changed.

### Measurement and release boundary

- Source inspection established the redundant session and refresh triggers, but no production query plan, request-volume or latency figure is claimed. Those measurements remain Phase 2; no index, cache, Prisma schema or Neon change was made.
- The replacement PR is for review/CI only. No production deployment, Preview deployment, database operation or Drive ACL mutation is included in this Cycle 2 change.
- The next development checkpoint is read-only measurement of representative badge query plans, actual request frequency and latency, followed by evidence-based review of other high-volume query paths.

---

## 2026-12-15 — Cycle 2 Phase 2: Read-only activity badge performance measurement (INCOMPLETE)

**PR:** [#291 — Activity badge authorization and refresh overhead](https://github.com/engrken/mysaga/pull/291) — open draft, unmerged.  
**Branch:** `performance/cycle2-activity-badges-post-release-20261215`.  
**Production inspected:** Neon project `mysaga-db`, branch `main`, database `neondb`; Vercel project `faculty-grade-portal` on the Hobby plan.  
**Scope:** Aggregate counts, schema/index inspection, planner estimates and available read-only telemetry. No student-level rows or submission contents were retrieved.

### Production snapshot

Aggregate row counts at inspection time:

| Table | Rows |
|---|---:|
| `Enrollment` | 201 |
| `Subject` | 21 |
| `LmsActivity` | 15 |
| `LmsModule` | 8 |
| `LmsLesson` | 15 |
| `LmsLessonProgress` | 2 |
| `ClassActivity` | 11 |
| `ActivitySubmission` | 0 |

### Query-plan findings

All plans used `EXPLAIN` with `ANALYZE` disabled. Representative statements used synthetic placeholder IDs; the planner cost is an estimate, not elapsed time.

- Student enrollment lookup: sequential scans on `Enrollment` and `Subject`, then sort/limit; estimated total cost approximately 10.01. At the observed 201 enrollment / 21 subject rows, this does not justify a new index.
- Student published-lesson lookup: existing indexes selected were `LmsActivity_type_isPublished_idx`, `LmsLesson_activityId_key` and `LmsModule_classId_orderIndex_idx`; the module published predicate remained a filter.
- Student progress lookup: uses existing unique index `LmsLessonProgress_studentId_lessonId_key`.
- Student pending-assignment count: uses `ClassActivity_subjectId_status_publishAt_idx` and `ActivitySubmission_enrollmentId_idx` for the anti-join. `ActivitySubmission` currently has zero rows.
- Teacher pending-review count: sequential scan of the small `Subject` table, existing `ClassActivity_subjectId_status_publishAt_idx`, and `ActivitySubmission_activityId_enrollmentId_key`. `ActivitySubmission` currently has zero rows.

### Telemetry limitations

- Vercel route-level invocation counts and response-time mean/P95 could not be read: the project is on the Hobby plan and the Observability API returned HTTP 402 stating Observability Plus is required (available on Pro/Enterprise). No plan, billing or observability setting was changed.
- A `activity-badges` runtime-log query over the previous 50 minutes returned no matching application log records. Runtime application logs are not access logs; this is not evidence of zero requests.
- Neon `pg_stat_statements` is not installed. The slow-query/call metrics API refused to run and said that installing the extension would write to the production database. The extension was not installed, and no call counts or historical query timings were available.
- **Hobby-compatible instrumentation added in the PR (not deployed):** `/api/portal/activity-badges` now emits one structured `[saga:performance] activity-badges` runtime event per invocation, with a random request ID, role category, outcome/status, total duration, session duration, enrollment-query duration and badge-query duration where applicable. The log deliberately excludes user/tenant/class identifiers, email, academic period, request parameters, badge counts, raw exception text, grades, submissions and OAuth material. This instrumentation is in the open PR only; it will produce production records only after a later approved `main` deployment.
- Once deployed, retained Vercel runtime records can provide an approximate request count and per-request duration sample within the plan's log-retention window. This is the preferred first collection path on Hobby; it does not provide PostgreSQL statement-call statistics.
- The production Neon branch inventory was rechecked and contains exactly two branches: `main` and `pre-parent-budget-rollout-backup-2026-12-04`. No branch was created or deleted.

### Decision and remaining work

No index, cache, SQL rewrite, schema migration or Neon change is justified by the current evidence. The tables are small, current plan shapes use existing indexes for lesson/progress and submission access, and planner estimates are not substitutes for measured workload.

**Phase 2 remains incomplete.** The new redacted badge-request event offers a Hobby-compatible route: after PR #291 is approved, merged and deployed to `main`, inspect retained runtime events and record the request count plus median/P95 `durationMs`, `sessionMs`, `enrollmentQueryMs` and `badgeQueryMs` where available. Do not claim these measurements before deployment and enough real traffic. Install `pg_stat_statements` only with explicit approval if PostgreSQL statement-call statistics are still required; a Vercel plan upgrade is not required for this application-log path.

### Safety / execution record

- Only SELECT counts, catalog/schema reads, and non-ANALYZE EXPLAIN plans were run.
- No data rows, student IDs, submissions, OAuth material or Drive resources were accessed by the measurement queries.
- No database writes, extension install, migration, index, cache, branch operation, Vercel deployment, preview deployment, environment-variable change, plan change or Drive ACL action occurred.
- The source-level redacted runtime instrumentation is committed only to the open draft; it is not deployed and has not generated production records.
- PR #291 remains draft/unmerged; production remains at `68e83f3ceacdf097458f2175a289c406ee1595d1`.

---

## 2026-12-15 — Cycle 1 Phase 6b: Unlinked student Google identity reminder (DEVELOPMENT ONLY)

**PR:** [#289 — Student Google identity self-link and reminder](https://github.com/engrken/mysaga/pull/289) — open, unmerged; extended existing identity-link work.
**Branch:** `feature/student-google-identity-link-20261215`
**Base production commit:** `ebc2b9d5fa5606fd7ffc10c936533c3958dab0e0`.
**Purpose:** Prompt all regular signed-in students without a verified same-school Google identity to complete the student-controlled identity-only flow.

### Delivered
- Added a student-only reminder component to the portal shell. It checks the authenticated `/api/student/google-identity` status endpoint and shows only when the identity is not linked.
- Teachers, demo accounts, linked students and users for whom the status endpoint fails are not shown the popup.
- The popup explains why the Google identity is requested, provides **Link Google account** and **Remind me later**, and falls back to the profile page when linking cannot yet be started.
- **Remind me later** uses a student-specific `sessionStorage` key, suppressing the popup for the current browser tab session only. It can appear again in a later session while the student remains unlinked. Successful identity linking makes subsequent status checks suppress the popup.
- Added Escape dismissal, keyboard focus trapping, focus restoration and background scroll locking. The modal does not block the portal if identity status cannot be fetched.
- The link action uses the existing identity-only connect endpoint and only `openid email profile`. The popup explicitly states that it does not connect Google Drive or grant class-file permissions.
- Added a regression test for student-only visibility, linked-status suppression, session dismissal and scope separation. Updated the rollout runbook, Google sign-in guide and roadmap.

### Release and operational boundary
- Popup plus self-link are bundled in PR #289 so students are not prompted to use a link flow that is absent from production.
- CI must pass on the final documentation-inclusive PR head before merging. This entry does not claim production deployment.
- No Google Drive ACL, sharing permission, OAuth scope, Prisma schema/migration, Neon branch/data, Vercel environment or production record was changed during implementation.
- Do not run the legacy Drive audit again just to validate this popup. Student identity status is read through the existing private status endpoint; real student acceptance and the restricted-access grant pilot remain deferred until students are available after 3 January 2027.

---

## 2026-12-15 — FCU browser Drive audit baseline and legacy resource disposition (READ-ONLY; NO ACL CHANGES)

**Production audited:** SAGA `main` / FCU tenant `school_fcu`.
**Audit page:** `/manage/google-drive-audit`.
**Completed:** 15 December 2026, 19:22:33 Asia/Manila.
**Scope:** Up to six distinct file IDs plus two separately counted folder references; max two concurrent Drive requests and two permission pages/resource.
**Execution guarantees shown by the production page:** PostgreSQL `READ ONLY`; Google Drive permission calls `GET only`; OAuth refresh in-memory only; no permission create/update/delete. Detailed report remained in administrator page memory and was not persisted by the application. This engineering log records only the sanitized evidence supplied by the authorized FCU administrator.

### Confirmed results — files
- Source records: 8.
- Distinct Drive files: 6; scanned: 6; not scanned: 0.
- All six are pre-existing teacher-owned PDF resources that predate the restricted-access roadmap implementation; they are not new uploads created by PR #285.
- Direct public `anyone` / `reader` permissions: 6 files.
- Inherited permission entries present: 6 files. The report did not classify these as inherited-public permissions.
- Inherited public permissions: 0; domain-wide permissions: 0.
- Shared-drive files: 0.
- Owner metadata mismatches: 0; missing owner connections: 0; unavailable owner tokens: 0; file read failures: 0.
- Permission-ledger metadata mismatches: 0; ledger relationship problems: 0; revoked ledger grants still present: 0.
- Two scanned entries for the Frenzel electronic-communications title matched on Drive-provided SHA-256 plus size within the scanned set. This is a review signal only; do not infer that the attachment records or Drive files can be consolidated.
- Issue counts: `DIRECT_PUBLIC_PERMISSION=6`, `INHERITED_PERMISSION_PRESENT=6`.

### Confirmed results — external folder references
- Distinct Drive folders: 2; scanned: 0; not scanned: 2.
- Folder metadata read failures: 2; issue counts: `DRIVE_RESOURCE_METADATA_READ_FAILED=2` and `FOLDER_REFERENCE_REQUIRES_SEPARATE_REVIEW=2`.
- The FCU administrator confirmed these references are teacher-shared Google Drive folders linked in activity instructions: **Group Activity - ACTIVITY 2** and **Individual Activity - ACTIVITY 1**. They are not file uploads or folders created/managed by SAGA.
- Disposition: preserve the original activity links; do not recreate, move, enumerate, or migrate folder contents. The folder ACLs remain unknown to SAGA. The connected teacher/owner must verify the sharing settings directly in Google Drive if access needs to be confirmed.

### Migration decision and no-loop rule
- No Drive permission was created, updated or revoked during this audit.
- Treat this run as the authoritative baseline for the six file IDs and two external folder references. **Do not repeat the same browser audit unchanged.** A new provider scan is justified only after an underlying reference/owner connection changes, identities have been linked and grant provisioning needs verification, a permission change has been separately authorized, or new Drive resources enter scope.
- The two folder links are permanently classified for this baseline as external teacher-managed references requiring owner-side verification. Do not reclassify them as missing SAGA uploads on subsequent reviews.
- The six file records are legacy/pre-roadmap materials. The direct public grants are confirmed exposure; preserve owner and unrelated permissions and do not remove any `anyone` grant yet.
- The next implementation adds an aggregate-only roster/verified-Google-identity coverage gate for the subjects referencing these attachments. It must not disclose student IDs/emails, create grants, or revoke permissions. If any entitled active student lacks a verified linked Google identity, the gate must report BLOCKED.
- Public permission removal remains a separate per-file operation. It is allowed only after all entitled students have valid identities, direct recipient access has been provisioned, the intended students can open each file, and an unrelated test account is denied. Inherited permissions remain untouched.

---
## 2026-12-15 — FCU Drive security audit preflight (DATABASE READ-ONLY; PROVIDER AUDIT PENDING)

**Production branch:** Neon project `mysaga-db`, branch `main` (`br-withered-sky-b324zlc3`). **Tenant:** `school_fcu` only.  
**Execution:** aggregate-only SQL inside `SET TRANSACTION READ ONLY`; no identifiers, raw URLs, file IDs or permission IDs were selected.

### Current aggregate findings
**FCU database-only inventory (15 December 2026; explicit PostgreSQL READ ONLY transaction):**
- FCU subjects: 15.
- `ClassActivityAttachment`: 7 rows, 6 distinct Drive file IDs; one row has no Drive file ID. No Drive URL-without-ID rows were found in this attachment table.
- `ClassActivity.materialUrl`: 2 populated legacy URLs, both matching Google Drive URL patterns; unsupported by the file-ID-based permission scan.
- `LmsLessonAttachment`: 16 rows, 0 Drive file IDs and 0 detected Google Drive URL-without-ID rows.
- `ActivitySubmission` and `ActivitySubmissionFile`: 0 FCU rows.
- Teacher Drive connections: 1 owner connection for 1 teacher. Student Drive connections: 0.
- `GoogleIdentity`: 0 FCU linked identity rows.
- `GoogleDriveFilePermission`: table exists; 0 FCU ledger rows (0 ACTIVE, 0 FAILED, 0 REVOKED).
- Neon `mysaga-db`: two active branches observed — production `main` and `pre-parent-budget-rollout-backup-2026-12-04`.

These are aggregate database references and connection/ledger counts only. No emails, user IDs, file IDs, permission IDs, raw URLs, OAuth tokens or file contents were selected. The empty ledger does **not** prove existing files have no direct, inherited, domain-wide or public Drive permissions. The two URL-only material references and six file IDs still require a live provider-side GET audit. No Google Drive API request was executed in this environment.

### What was not done
- No Google Drive API call was made. This environment has no connected Google Drive API tool or access to the FCU Drive-owner OAuth context and decryption environment required by `scripts/audit-google-drive-access.mjs`.
- No OAuth scope was changed; no token was decrypted, refreshed or persisted.
- No Drive permission was listed, created, updated or revoked. No folder was created or enumerated.
- No Neon data/schema write, migration, seed or branch create/delete occurred.
### Next steps
1. Run the documented `audit:google-drive:legacy-readonly` command from a trusted Node 24 workstation with the existing private `.env.local` and pooled production `DATABASE_URL`.
2. Use `--school-id school_fcu --max-files 100`; keep raw JSON private and share only a reviewed sanitized summary.
3. Treat the two URL-only references, truncated/unreadable files, and public/inherited/domain/untracked permission findings as unresolved until the original owner/reviewer records a disposition.4. Stop after the read-only provider scan. The pilot and every permission mutation require separate explicit approval.

---

## 2026-12-15 — Legacy Drive student identity readiness gate (POST-WORK; REVIEW PENDING)

**Branch / PR:** `docs/cycle1-drive-audit-readiness-20261215` / PR #286 (review branch; not merged).
**Base production commit:** `3f6b8171a259ef3cb1f894a74e2bc31c60e406f0`.
**Milestone:** Cycle 1 / P0 — add an aggregate-only student identity readiness gate before restricted access provisioning for the six confirmed legacy class-activity PDFs.

### Implementation delivered
- Added `src/app/api/tenant-management/google-drive-audit/readiness/route.ts`, an FCU-administrator-only, rate-limited GET endpoint.
- The endpoint wraps attachment-reference and active-roster reads in an explicit PostgreSQL `READ ONLY` transaction. It scopes attachment references and roster rows to `school_fcu`. It includes entries whose `studentUserId` is null (no SAGA portal account) as expected recipients and blocks readiness for them. A Google identity counts only for a linked same-school account with a Google subject, verified email, and verification timestamp.
- Added a pure aggregate helper and type declaration in `src/lib/google-drive-student-access-readiness.mjs` and `.d.mts`. The response contains counts and class labels only; it does not return student names/IDs, email addresses, Google subjects, Drive file IDs, or permission IDs.
- Added a separate **Check student identity coverage** page control. It calls the database-only GET endpoint and does not rerun the Drive ACL audit or call Google APIs.
- Reclassified the two `LEGACY_CLASS_ACTIVITY_MATERIAL_URL` folder findings in the detailed report as teacher-shared external folder links requiring owner review. The UI now tells administrators to preserve these links and verify sharing directly with the owner, rather than inferring that the folders are missing SAGA uploads.
- Extended regression tests for duplicate enrollments, distinct students, unlinked roster entries without SAGA accounts, same-school identity verification, missing identities, no-enrollment/no-file states, no PII in the response, independent read-only endpoint behavior, and folder disposition messaging.
- Added the new endpoint/helper/type files to the explicit ESLint target list in `package.json`.

### Safety boundaries
- No Google Drive API call is made by the new readiness endpoint (`driveApiRequests=0`). It does not create, update, or revoke permissions.
- No OAuth scope, Prisma schema, migration, Neon data, environment value, folder contents or Drive ACL was changed.
- `publicPermissionRemovalAllowed` is hard-coded false in the readiness result. Even 100% verified identity coverage only permits planning grant provisioning; it does not prove access.
- The six-file/two-folder provider audit result remains the baseline. No repeated provider audit was run during this implementation.
- No version/footer bump, Vercel Preview, merge to main, or production deployment was triggered.

### Verification status and handoff
- Source, route, component, helper, tests and docs were reviewed through GitHub file retrieval and diff inspection.
- GitHub Actions `validate`, `audit`, and `gitleaks` checks were triggered on the PR branch and were in progress at the time of this entry; no pass is claimed yet. Recheck the latest head before approval.
- Local `npm ci`, TypeScript, ESLint and production build were not run in this environment. The implementation must pass the repository's Node 24 CI checks before merge.
- After the code is approved and deployed, use the separate student identity readiness control. Do not rerun the Drive ACL audit solely to refresh identity counts.
- A roster entry with no SAGA account, a missing Google identity, or a non-FCU identity is a readiness blocker; it is not omitted from the denominator. The next milestone after the complete roster has linked identities is to provision direct restricted access and verify every intended student plus an unrelated account. Only then may a separately approved per-file `anyone` permission removal be designed. Never bulk-revoke, and never alter inherited permissions.

---

## 2026-12-15 — Legacy Drive student-access readiness gate (PRE-WORK PLAN)

**Milestone:** Cycle 1 / P0 — add a read-only identity-coverage gate before provisioning restricted access for the six confirmed legacy PDFs.
**Base:** the audit-baseline documentation branch `docs/cycle1-drive-audit-readiness-20261215` after the 15 December 2026 FCU browser-audit disposition update.
**Scope:** Application reporting only. Compute aggregate active-enrollment and verified Google identity coverage for subjects referenced by scanned file attachments. Clarify external teacher-shared folder findings in the existing admin report.

### Planned target files
- `src/app/api/tenant-management/google-drive-audit/route.ts` — derive referenced subject scope from file references, query active same-school student enrollments and linked verified Google identities, and return aggregate-only readiness data.
- `src/lib/google-drive-audit-summary.ts` — define the readiness response contract without exposing student IDs, emails, or Google subjects.
- `src/lib/google-drive-student-access-readiness.mjs` plus `.d.mts` — pure, testable aggregate helper.
- `src/components/GoogleDriveAuditRunner.tsx` — display class-level identity coverage and explicitly keep public-permission removal blocked; classify the two confirmed teacher-shared folder links as owner-review references rather than missing SAGA uploads.
- `tests/google-drive-audit-runner.test.mjs` — regression coverage for identity aggregation, tenant verification, and report presentation.

### Safety and acceptance rules
- No Google Drive API permission create/update/delete request; no OAuth scope change.
- No student names, SAGA IDs, Google emails, Google subjects, Drive file IDs, permission IDs, or raw URLs in the API response or browser summary.
- No permission grants or revocations; this milestone only reports identity eligibility. A complete identity count does not mean Drive access has been provisioned or verified.
- Public-permission removal remains blocked until direct student access is provisioned, tested per file, and an unrelated Google account is denied.
- The two teacher-shared folder references remain outside SAGA attachment migration; preserve links and do not enumerate folder contents.
- Do not rerun the same six-file/two-folder provider audit as part of this implementation. Use the recorded 19:22:33 Asia/Manila audit as the baseline.
- No Prisma schema/migration, Neon write, branch create/delete, Vercel Preview, production deployment, or release version/footer change.

### Verification plan
- Add unit tests for distinct active students, duplicate enrollment rows, verified same-school identities, missing identities, and empty roster.
- Add static route/UI assertions that the readiness response is aggregate-only and no ACL mutation is introduced.
- Run GitHub Actions checks on the implementation branch. Local `npm ci`, TypeScript, lint and production build cannot be claimed from this environment without a Node 24 checkout.
- Stop before merge/deployment; require review of the exact diff and checks.

---

## 2026-12-15 — Cycle 1 Drive audit-readiness documentation correction (POST-WORK)

**Working branch:** `docs/cycle1-drive-audit-readiness-20261215`  
**Source main commit:** `3f6b8171a259ef3cb1f894a74e2bc31c60e406f0`.  
**Milestone:** Cycle 1 / P0 — reconcile the restricted-Drive-access release and prepare the FCU bounded read-only legacy-permission audit.  
**Production release:** `0.55.0-beta.1`, main commit `3f6b8171a259ef3cb1f894a74e2bc31c60e406f0`, Vercel deployment `dpl_H179wCFLaqvhS7HkSeyGPjfvLuLL` (`READY`).  
**Scope:** Documentation-only; no application/runtime or database code was changed.

### Exact changes made
- `ROADMAP.md`: corrected the current stack/release baseline, PR #284/#285 merge status, PR #267 closed-without-merge state, open draft status for #224/#160, Cycle 0 release-baseline evidence, Cycle 1 deployment/migration checkpoint and the outstanding FCU audit gate.
- `docs/google-drive-access-rollout-runbook.md`: replaced stale PR #278/pre-production instructions with a current-`main` procedure; documented Node 24.x, the existing `audit:google-drive:legacy-readonly` package script, the deployed permission-ledger schema expectation, the initial 100-file cap, sanitized output, stop conditions, and separate pilot/remediation approval gates.
- `docs/DEV_LOG.md`: recorded this post-work state above the pre-work plan. The pre-work entry records the planned scope and targets before the documentation implementation.

### Verification and limits
- Rechecked the repository main SHA, PR #284/#285 status, PR #267/#224/#160 status, production Vercel deployment state, `vercel.json` main-only deployment setting, current package version/script and relevant document contents.
- Performed structural consistency checks on the revised Markdown content before writing it: current commit/version/deployment references; removal of stale PR #278/pre-migration instructions; audit safety and stop conditions; and consistency of the runbook's npm command with `package.json`.
- This environment has no local repository checkout and no GitHub network path for cloning; it provides Node `v22.16.0`, while SAGA declares Node `24.x`. Therefore `npm ci`, `tsc --noEmit`, ESLint and `npm run build` were **not run**. These Markdown-only changes are not represented as having passed local application build checks.
- No PR was created. No merge to `main`, Vercel Preview or production deployment was triggered. No version/build bump was made because no production release is being requested.
- During the documentation implementation itself, no Neon query, branch, migration, seed, schema/data write, or environment-variable change was made. The subsequent, separately recorded FCU database-only inventory below used explicit READ ONLY SQL and made no writes. No Google Drive API call or permission create/update/delete/revocation occurred. No folder creation or enumeration occurred.

### Current state and next agent instructions
1. Review this documentation branch; do not merge merely to run the audit.
2. From a trusted Node 24 workstation, update local `main`, keep the private production runtime pooled `.env.local` out of Git, and run the FCU audit exactly as documented with `--max-files 100`.
3. Keep the raw audit JSON private. Produce and review the sanitized summary; confirm the database inventory is complete and the ledger table/schema are present.
4. Assign an FCU owner/reviewer and disposition to each issue/unresolved reference. Treat 403/404, unsupported URLs, inherited/shared-drive access and truncated lists as unresolved.
5. Stop after the read-only audit. The restricted-access pilot, any permission creation/removal, and all per-file legacy remediation require separate explicit approval. Never bulk-revoke permissions.

---

## 2026-12-15 — Cycle 1 Drive audit-readiness documentation correction (PRE-WORK PLAN)

**Milestone:** Cycle 1 / P0 — reconcile the shipped restricted-Drive-access foundation with the current production state and prepare the bounded FCU read-only legacy-permission audit.
**Base:** `main` at `3f6b8171a259ef3cb1f894a74e2bc31c60e406f0` (PR #285 merged; production deployment READY).
**Working branch:** `docs/cycle1-drive-audit-readiness-20261215`.
**Release version:** `0.55.0-beta.1` remains unchanged; this documentation-only change is not a production release.
**Scope:** Documentation only. No Prisma, application runtime, OAuth, Drive ACL, environment, or release-manifest changes.

### Planned target files
1. `ROADMAP.md` — correct the Cycle 0/1 status, latest production baseline, PR status and next audit gate.
2. `docs/DEV_LOG.md` — record the actual PR #285 merge/deployment and the documentation correction's final handoff.
3. `docs/google-drive-access-rollout-runbook.md` — replace the obsolete PR #278/pre-production instructions with the merged `main` procedure, confirm the deployed migration is present, and preserve the read-only/no-revocation boundaries.

### Pre-work checklist
- [x] Reconfirm `main` SHA, PR #285 merge state, current production deployment and version.
- [x] Inspect current `ROADMAP.md`, `docs/DEV_LOG.md`, rollout runbook, package scripts and Vercel Git deployment configuration.
- [ ] Update the three documentation files in one cohesive implementation commit after this plan record.
- [ ] Check all commands and branch/PR references against current repository files.
- [ ] Confirm no application code, schema, environment, Drive permission, Neon branch or database data is changed.
- [ ] Stop before PR creation/merge and production deployment; no Vercel deployment is authorized by this work.

### Verification and infrastructure controls
- This environment has no repository checkout or network path to clone GitHub, and only Node `v22.16.0` is available while SAGA requires Node `24.x`. Full local `npm ci`, type-check, lint and `npm run build` cannot be truthfully claimed here.
- The planned changes are Markdown-only. Perform structural/content consistency checks against the fetched repository files; do not trigger CI merely to decorate a documentation-only update.
- No Neon query, migration, seed, branch creation/deletion, or production database operation.
- No Google Drive API call and no permission create/update/delete/revocation.
- `vercel.json` disables Git deployments for all branches except `main`; keep this work on the documentation branch and do not merge it to `main`.

### Following handoff
After the documentation branch is reviewed, run the documented FCU audit from a trusted Node 24 workstation using the existing private `.env.local` and `audit:google-drive:legacy-readonly` npm script. Share only a reviewed sanitized summary. Audit findings and any restricted-access pilot or per-file ACL remediation require separate review and explicit authorization.

---

## 2026-12-15 — PR #285 restricted Google Drive access foundation (POST-WORK)

**PR:** [#285 — Replace public Drive links with managed recipient access](https://github.com/engrken/mysaga/pull/285) — open, ready for review, unmerged.  
**Branch:** `security/private-drive-access-mainline-20261215`  
**Base:** `main` at `ca6c43a9284bb917b97ef6fc6dd22a90034447e5`  
**Validated application-code head:** `ad090688f0a2e8b55efe1ebc2111c39cb10fe0a9`  
**Release candidate:** `0.55.0-beta.1`  
**Scope:** Cycle 1 / P0 — prevent public Google Drive sharing for new SAGA-managed class materials and student submissions.

### Implementation delivered
- Removed the `Anyone with the link · Viewer` helper and all upload/finalization call sites that automatically made new SAGA-managed Drive files public.
- Added tenant-scoped `GoogleIdentity` records using Google's verified OIDC `sub` as the durable identity and keeping the verified Google email separate from the SAGA login email. First-time linking is conflict-checked; a Google subject cannot silently replace an existing linked identity.
- Added direct Drive `user` / `reader` grants for the exact entitled account. Teacher-owned class and LMS materials are granted only after publication and only to active same-school class enrollments. Student-owned Drive submissions are granted to the teacher's verified Google identity / connected Drive identity; missing teacher identity is reported as pending rather than creating a public link.
- Added the `GoogleDriveFilePermission` entitlement ledger, recording the original owner connection subject, recipient subject, provider permission ID, file/class/activity/submission relationship and lifecycle status.
- Added exact-scope lifecycle reconciliation for student removal, class/LMS material changes, attachment replacement and submission file replacement. Cleanup removes only a direct SAGA-managed `user` / `reader` permission from the original owner connection, and only when no other tracked entitlement still needs it. Unmanaged, inherited, shared-drive, altered and external grants are left unchanged.
- Added a 15-minute atomic claim/cooldown for student material synchronization so repeat/parallel Google sign-ins do not trigger repeated full Drive access sweeps. Provider failures remain retryable after the cooldown; sign-in is not rejected solely because Drive is temporarily unavailable. Teacher activity and LMS publication now batch the class roster lookup once per published item rather than once per Drive attachment.
- Added Google-first class invitation onboarding with signed short-lived OAuth state/PKCE, verified ID token and nonce, Student Directory/Student ID checks, terms/privacy acknowledgement and atomic enrollment. Drive and Google Chat consent remain separate from identity-only sign-in.
- Preserved the current mainline FCU browser audit and its scan/detail diagnostics. Moved the broader tenant-scoped GET-only legacy CLI to `scripts/audit-google-drive-access.mjs` and added the `audit:google-drive:legacy-readonly` command.
- Updated Privacy Notice, Terms, Drive/LMS upload guidance, reviewer guidance, rollout instructions and regression tests. Kept large-file uploads in the connected My Drive root; no SAGA folder creation or folder enumeration was introduced.

### Main files and release metadata
- Prisma: `prisma/schema.prisma`; additive migration `prisma/migrations/20261215000000_private_google_drive_access/migration.sql` applied to production Neon `main` on 2026-12-15 at 08:27:38 UTC. All 22 SQL statements completed; the matching checksum and `applied_steps_count=22` are recorded in `_prisma_migrations`.
- Authorization and permissions: `src/lib/google-auth.ts`, `src/lib/google-drive.ts`, `src/lib/google-drive-student.ts`, new `src/lib/google-drive-permissions.ts`, new `src/lib/google-drive-permission-lifecycle.ts`.
- Routes: Google sign-in/class invitation callbacks; teacher activity and LMS activity publishing; student submission upload/finalization; subject/roster lifecycle and Drive reconnect cleanup.
- Regression coverage: `tests/google-drive-review.test.cjs` (including batched roster provisioning regression), `tests/google-drive-audit.test.cjs`, `tests/activity-attachments.test.cjs`, `tests/google-sign-in.test.mjs`, `tests/student-class-invite-login.test.cjs`.
- Policy/docs: `src/app/privacy/page.tsx`, `src/app/terms/page.tsx`, `src/components/StudentR2Uploader.tsx`, `src/components/lms/LessonEditorWorkspace.tsx`, `docs/cloudflare-r2-setup.md`, `docs/google-chat-oauth-reviewer-guide.md`, `docs/google-drive-access-rollout-runbook.md`.
- Version synchronized across `package.json`, `package-lock.json` and `src/data/releases.json`: `0.55.0-beta.1`. Footer build ID continues to use the normal Vercel Git SHA prefix.

### Validation — all passed on the exact application-code head
- [Learning Workspace regression, type-check, lint and Next.js production compilation](https://github.com/engrken/mysaga/actions/runs/49495150455) — success.
- [Google Chat integration, Drive/OAuth contracts and full application build/test suite](https://github.com/engrken/mysaga/actions/runs/49495150469) — success.
- [SAGA class messenger validation](https://github.com/engrken/mysaga/actions/runs/49495150456) — success.
- [Dependency security](https://github.com/engrken/mysaga/actions/runs/49495150579) — success.
- [Secret scan](https://github.com/engrken/mysaga/actions/runs/49495150581) — success.
- CI ran with Node `24.22.3`, matching the repository's Node `24.x` engine. The environment did not have a local checkout or Node 24, so local type-check/lint/build were not run; isolated GitHub Actions were used as the verification substitute. Database-backed CI used ephemeral PostgreSQL service containers, not Neon.

### Production and migration boundary
- PR #285 is ready for review and remains unmerged. No Vercel Preview or production deployment has been initiated. The feature branch is not eligible for Vercel deployment under the current main-only deployment configuration.
- The additive migration was tested on a temporary Neon copy of production, applied to production Neon `main`, and its temporary branch was deleted. Production `_prisma_migrations` records checksum `2b4d3349b480ac4db7d49dd5ea20be5ee301b6ed463edb5e6e606eb6b5ddf282`, finished at `2026-12-15T08:27:38.835Z`, with 22 applied statements. The two new tables are empty; the migration did not alter existing user, grade, enrollment or submission rows. The project currently has two branches: production `main` and the existing pre-parent-budget backup.
- No production Google Drive ACL was enumerated, created, updated or deleted. OAuth scopes and production environment variables were not changed.
- Historical public, inherited, shared-drive and externally-managed permissions remain untouched. The earlier six known file references and two unresolved legacy URLs are not verified live ACL findings. They require the bounded read-only audit and manual resolution before any separately approved per-file migration.
- Remaining rollout gates: merge PR #285; allow the single automatic main-branch production deployment; verify the deployed commit, health and runtime errors; then run the protected read-only FCU audit and pilot one teacher, one class, at least two enrolled students and one unrelated Google account. Verify intended and denied access, stress-test concurrent grant/revoke and provide an operator retry/status path before considering individually verified legacy ACL remediation. Do not bulk-revoke.

---

## 2026-12-15 — Rebase restricted Google Drive access onto current main (PRE-WORK PLAN)

**Milestone:** Cycle 1 / P0 — remove automatic public Drive sharing from new SAGA-managed uploads and replace it with exact, tenant-scoped Google account permissions.
**Base:** `main` at `ca6c43a9284bb917b97ef6fc6dd22a90034447e5` (`0.54.0-beta.3`).
**Source reviewed:** Existing draft PR #278, branch `security/private-google-drive-acl-20261215`. Its last recorded five-workflow CI run passed, but its base is five commits behind current main.
**Release candidate:** `0.55.0-beta.1` (feature release, subject to full current-main validation).

### Planned work
1. Rebase the existing restricted-access implementation onto current main rather than duplicating it: stable tenant-scoped Google identities, direct `user/reader` file permissions, permission ledger, lifecycle reconciliation, Google-first invitation onboarding and fail-closed checks.
2. Preserve the current mainline FCU browser audit, its newer shared audit core and wrapper. Move the broader per-school CLI from the old branch to a separate script entry point so it does not overwrite the current audit command.
3. Merge the regression coverage and keep both audit suites in the standard test/build pipeline.
4. Synchronize package, lockfile, release manifest, roadmap, privacy/terms, Drive upload guidance and operator runbook.
5. Verify schema/migration consistency and all affected upload, publication, invitation, withdrawal, deletion and submission-replacement paths.

### Explicit safety boundaries
- No Preview deployments; `vercel.json` enables Git deployments only for `main`.
- No Neon branch, migration application, production database write, OAuth scope expansion or production Drive permission mutation during implementation.
- Do not revoke existing public, inherited, shared-drive or externally-created permissions. Historical remediation remains a separately approved read-only audit, pilot and per-file migration.
- Do not remove or create Drive folders; the existing large-file upload design continues to place files in the connected account's My Drive root.
- Stop before merge and production deployment. Use isolated GitHub Actions as the Node 24 validation substitute only where local Node 24 tooling is unavailable, and report that limitation explicitly.

## 2026-12-15 — PR #284 final verification and release handoff (PRE-MERGE)

**Final implementation head:** `0f19af31a0a25c23dce2967c662d595602e7bbf2`  
**Base:** `main` at `a11d84b024a77d5580d625c3117cb5257e9a20d5`.  
**Release candidate:** `0.54.0-beta.3`.  
**Status:** Code review complete; all five required CI workflows passed on the exact implementation head; PR #284 is ready for the owner-authorized merge and single production release.

**Verified workflows**
- Class Messenger validation — [run 49474704384](https://github.com/engrken/mysaga/actions/runs/49474704384) — passed.
- Dependency security — [run 49474704507](https://github.com/engrken/mysaga/actions/runs/49474704507) — passed.
- Learning Workspace regression — [run 49474704621](https://github.com/engrken/mysaga/actions/runs/49474704621) — passed, including TypeScript, lint and Next.js production compilation.
- Secret scan — [run 49474704486](https://github.com/engrken/mysaga/actions/runs/49474704486) — passed.
- Google Chat integration validation — [run 49474704439](https://github.com/engrken/mysaga/actions/runs/49474704439) — passed, including Drive/Chat contracts, TypeScript and full application build/test suite.

**Validation constraint:** Owner-approved isolated CI was used as the substitute for local Node 24 validation. Local commands were not run. Database-backed checks used isolated PostgreSQL service containers, not Neon.

**Release controls:** The PR has no unresolved review threads and is mergeable. No Preview deployment exists. Production remains on commit `a11d84b024a77d5580d625c3117cb5257e9a20d5` and version `0.54.0-beta.2` until the one approved mainline deployment completes. No Google Drive permission change, OAuth scope change, production audit run, file deletion, Neon query/branch/migration, or environment mutation is part of this release.

**Owner instruction:** The owner asked to proceed through the release gate. Use a single squash merge and allow only the linked Vercel Git integration's main-branch production build; do not create a Preview or a second manual deployment.

---

## 2026-12-15 — PR #284 permission-list truncation correction (POST-WORK)

**Branch:** `fix/fcu-drive-audit-status-20261215`  
**Review finding:** A permission list that returned a continuation token after the existing two-page cap was correctly flagged `PERMISSION_LIST_TRUNCATED`, but was incorrectly marked as fully read. That could make the overall resource status `SCANNED` even though some ACL entries remained uninspected.

**Correction implemented**
- `permissionsRead` is now true only when the permission list did not return a continuation token at the configured cap.
- The resource remains `PARTIAL` when metadata succeeds but the bounded permission list is truncated; the existing `PERMISSION_LIST_TRUNCATED` issue remains visible.
- `getGoogleDriveAuditScanStatus()` now requires all three completion flags (`scanned`, `metadataRead`, and `permissionsRead`) before returning `SCANNED`. An inconsistent `scanned: true` flag cannot override a known incomplete permission read.
- Regression tests cover the truncated/inconsistent state and confirm that the two-page cap is unchanged.

**Files changed for this correction:** `src/lib/google-drive-audit-core.mjs`, `src/lib/google-drive-audit-core.d.mts` (keeps the exported helper declaration aligned with its new input field), `tests/google-drive-audit-runner.test.mjs`, `ROADMAP.md`, `docs/DEV_LOG.md`.

**Safety:** No extra provider request or page, no altered permission cap, no extra production audit/throttle consumption, no Drive ACL mutation, no OAuth scope change, no database/schema/migration/Neon operation, no environment change, no Vercel Preview, no merge and no deployment.

**Validation — completed on final implementation head `0f19af31a0a25c23dce2967c662d595602e7bbf2`**
- All five required GitHub Actions workflows completed `success` on this exact head: Class Messenger `49474704384`; Dependency Security `49474704507`; Learning Workspace Regression `49474704621`; Secret Scan `49474704486`; Google Chat integration validation `49474704439`.
- The application workflows passed Prisma schema validation, Drive/Chat OAuth contract tests, the Google Drive audit regression suite, TypeScript, lint, the full application test/build suite and Next.js production compilation. Secret scanning and dependency audit also passed.
- Relevant database-backed CI used ephemeral isolated PostgreSQL containers; no production Neon database or branch was used.
- The owner-approved CI substitute was used because the current assistant environment does not have a checked-out repository and runs Node `v22.16.0`, while SAGA requires Node `24.x`. Local `npm ci`, type-check, lint and build were **not** executed and are not represented as local passes.
- This final implementation head is the validated source. The later documentation synchronization, if any, does not change application code, package metadata, lockfile, Prisma schema or build inputs.

---

## 2026-12-15 — PR #284 code-review correction (PRE-WORK)

**Finding:** During final code review, `listAllPermissions()` was confirmed to return `truncated: true` when a next-page token remains after the existing two-page permission cap. The caller recorded `PERMISSION_LIST_TRUNCATED` but still set `permissionsRead = true`, which allowed `scanned = true` and a misleading `SCANNED` status despite an incomplete permission inventory.

**Planned narrow correction**
1. Preserve the existing two-page cap, page size, shared concurrency, timeout, GET-only behavior and all administrator protections.
2. Treat a truncated permission list as not fully read; retain the `PERMISSION_LIST_TRUNCATED` issue and set the resource status to `PARTIAL` after successful metadata retrieval.
3. Make the exported scan-status helper require metadata and a completed permission read before returning `SCANNED`, so inconsistent state cannot be reported as complete.
4. Add focused regression tests covering truncated permission reads and the strict `SCANNED` invariant.
5. Update the roadmap and development log to reflect the review correction.
6. Rerun the applicable GitHub Actions checks on the updated code commit. No local Node 24 workstation is available; the previously approved isolated CI substitute remains in force, but all relevant checks must pass again after code changes.

**Safety:** No larger page limit, recursive scan, extra Drive request, extra throttle consumption, production audit, database query/branch/schema migration, environment mutation, Preview deployment, merge, production deployment, permission change, or file deletion. The next step is to implement this correction on the existing PR branch and keep release gated on fresh CI.
 
---

## 2026-12-15 — PR #284 verification decision: isolated CI accepted as workstation substitute

**Decision:** The owner approved using the successful isolated GitHub Actions validation as the verification substitute for the unavailable local Node 24 workstation run. This is an explicit exception to the preferred local-checkout procedure for this PR; it does **not** mean local commands were executed.

**Environment comparison**
- SAGA declares Node `24.x` in `package.json`; the Vercel production project is configured for `24.x`.
- The successful GitHub Actions runners reported Node `v24.22.3`.
- The current assistant execution container reports Node `v22.16.0` and has no checked-out repository, so it cannot faithfully execute the Node 24 local procedure.
- No application runtime or dependency requirement was changed to accommodate the assistant container.

**Accepted CI evidence on implementation commit `11a85315a01968f9b20e69f9283654b3a3c0a6c1`**
- Learning workspace regression — run `49469883845`: `npm ci`, Prisma validation, TypeScript type-check, configured lint and `npx next build` all completed successfully.
- Google Chat integration validation — run `49469883972`: `npm ci`, Prisma validation, OAuth/Drive contract tests, `npm run build` (configured application tests, lint, Next.js production build and attachment tests) completed successfully.
- SAGA class messenger validation — run `49469884154`: install, Prisma validation, class/messenger regression, TypeScript, and affected-file lint completed successfully.
- Dependency security — run `49469883970`: completed successfully.
- Secret scan — run `49469883872`: completed successfully.
- CI used isolated PostgreSQL 16 service containers where required; no production Neon URL was used.
- The five workflows all reported `completed / success` on the implementation commit. There were no PR review threads at the time of verification.

**Scope and release-safety decision**
- The implementation source commit remains `11a85315a01968f9b20e69f9283654b3a3c0a6c1`; this verification record is documentation-only and does not alter application source, package metadata, lockfile, Prisma schema, or build scripts.
- The CI substitution is accepted for PR #284 review. Do not describe it as a local build.
- No Vercel Preview deployment, production deployment, merge, Neon query/branch/migration, environment change, Drive ACL change, OAuth scope change, file deletion, or production audit run is authorized by this decision.
- Production remains on the previously verified `0.54.0-beta.2` deployment until a separate explicit production-release approval.
- After the verification-record commit, inspect the final PR head and all applicable check results. Keep the merge/deployment gate separate from review readiness.

**Following handoff:** PR #284 may move to normal review once its verification record is synchronized. If review identifies code changes, rerun the applicable CI workflows on the new code head before approval. A production release still requires owner approval and the established single-production-deployment process.

---

## 2026-12-15 — Drive audit failure classification and scan-state accuracy (PRE-WORK / POST-WORK)

**Branch:** `fix/fcu-drive-audit-status-20261215`  
**Base:** `main` at `a11d84b024a77d5580d625c3117cb5257e9a20d5`.  
**Release candidate:** `0.54.0-beta.3`.  
**Roadmap:** Cycle 1 / P0 — read-only Google Drive security audit hardening.  
**Status:** Implementation committed to the isolated branch for review; local validation is blocked by the current execution environment's inability to resolve GitHub for a source checkout. No merge or production deployment.

### Pre-work plan
The deployed v0.54.0-beta.2 audit correctly recognizes legacy folder URLs, but the latest owner-run report exposed two presentation/diagnostic gaps: metadata failures are displayed as `NOT_SCANNED` even after a Drive request was attempted, and folder failures reuse a file-specific issue code. The current Drive response parser also discards the structured provider reason, preventing differentiation between app-specific authorization, missing/no-read-access and other permission failures.

**Planned scope**
1. Preserve the FCU-only administrator route, current-password confirmation, existing three-runs-per-15-minutes throttle, read-only inventory, GET-only Drive API calls, six-file/two-folder caps and shared concurrency of two.
2. Track whether a metadata request was actually attempted, whether metadata was read, whether the permission list completed, and whether the entire resource scan succeeded.
3. Distinguish `SCANNED`, `PARTIAL`, `FAILED` and `NOT_ATTEMPTED` states, and make inventory counts use those states rather than inferring attempts from list positions.4. Parse Google's structured error reason internally and expose only four safe categories: `APP_NOT_AUTHORIZED_TO_FILE`, `NOT_FOUND_OR_NO_READ_ACCESS`, `PERMISSION_DENIED`, `OTHER_READ_FAILURE`.
5. Replace file-specific metadata/permission read issue codes with resource-neutral codes for both files and folders; never expose raw provider reason/message.
6. Keep all Drive access read-only. Do not grant/revoke permissions, change OAuth scopes, modify Prisma schema, create Neon branches, delete files, or alter environment variables.

**Target files**
- `src/lib/google-drive-audit-core.mjs`
- `src/lib/google-drive-audit-core.d.mts`
- `src/lib/google-drive-audit-details.ts`
- `src/components/GoogleDriveAuditRunner.tsx`
- `tests/google-drive-audit-runner.test.mjs`
- `package.json`, `package-lock.json`, `src/data/releases.json`
- `ROADMAP.md`, `docs/DEV_LOG.md`

**Acceptance checklist**
- [ ] Scan state and counts distinguish complete, partial, failed and not-attempted resources.
- [ ] Failure categories are derived from structured Drive API errors and restricted to the safe allowlist.
- [ ] Folder and file failures use resource-neutral issue codes.
- [ ] No raw provider errors, file/permission IDs, URLs, checksums or tokens are added to the browser response.
- [ ] Existing FCU admin/password/throttle controls and read-only/GET-only behavior are unchanged.
- [ ] Focused regression tests, TypeScript, lint and production build pass on a clean local Node 24 checkout.
- [ ] Required GitHub CI checks pass on the final PR head.
- [ ] No Neon query, branch, migration, seed, environment mutation, Vercel Preview, merge or production deployment occurs before approval.

### Post-work implementation

- `driveGet` now retains Google's structured error reason only on the in-memory Error object; the UI receives only a safe category from the strict allowlist.
- Scan metadata is tracked separately from permission-list completion. Report states are `SCANNED`, `PARTIAL`, `FAILED` and `NOT_ATTEMPTED`; attempted counts now count actual metadata requests.
- Added separate partial-scan counters for files and folders. Read-failure findings now use resource-neutral issue codes.
- The protected detail UI displays the sanitized failure category and an explicit partial-scan explanation.
- Added unit tests for category mapping and state mapping, plus regression assertions for neutral issue codes and output redaction.
- Updated the roadmap current-state paragraph and release metadata to `0.54.0-beta.3`. The footer version is derived from package metadata; its production build identifier remains the deployed Vercel commit SHA prefix and will be assigned only by the eventual approved deployment.

**Exact files changed:** `src/lib/google-drive-audit-core.mjs`, `src/lib/google-drive-audit-core.d.mts`, `src/lib/google-drive-audit-details.ts`, `src/components/GoogleDriveAuditRunner.tsx`, `tests/google-drive-audit-runner.test.mjs`, `package.json`, `package-lock.json`, `src/data/releases.json`, `ROADMAP.md`, `docs/DEV_LOG.md`.

**Database / environment / infrastructure:** no Prisma schema or migration; no database inventory query was run during development; no Neon branch, compute, seed or write operation; no environment variable or secret change; no Drive permission mutation; no OAuth scope change; no Vercel deployment was requested. Existing production runtime audit remains read-only and GET-only.

**Validation status and next-agent handoff**
- A local workstation run of `npm ci`, `npm run type-check`, `npm run lint` and `npm run build` was not performed. The assistant container has Node `v22.16.0`, SAGA requires Node `24.x`, and there is no local repository checkout. This remains explicitly recorded as **not run locally**.
- The owner subsequently approved the isolated GitHub Actions results as the verification substitute for this PR. On implementation commit `11a85315a01968f9b20e69f9283654b3a3c0a6c1`, all five workflows passed: runs `49469883845`, `49469883972`, `49469884154`, `49469883970`, and `49469883872`. The successful build runner used Node `v24.22.3`, performed clean dependency installation, type-check, lint, the configured test suite and Next.js production compilation. Where database-backed CI validation was needed, it used isolated PostgreSQL service containers, not Neon.
- This is an owner-approved **CI substitute**, not a claim that local commands were run. The verification-record commit changes only `docs/DEV_LOG.md`; it does not change the tested application source, dependencies, lockfile, Prisma schema or build scripts.
- Recheck applicable actions and the no-Preview condition on the final PR head. If any source or build-input file changes during review, rerun the relevant CI checks on that new code head before release.
- Review the sanitized error/status output and present the release summary for separate owner approval. Do not merge, deploy, revoke permissions, delete duplicates, or widen OAuth consent without explicit authorization.
- Following milestone: once audit status/error reporting is accepted, prepare a separate design/pilot gate for restricted Drive access on new uploads and verified legacy files. Do not combine that migration with this diagnostics fix.

---

## 2026-12-15 — FCU Google Drive audit diagnostics refinement (PRE-WORK / IMPLEMENTATION)

**Branch:** `ops/fcu-drive-audit-diagnostics-20261215`  
**Base:** production mainline commit `3e7555e0486c7a74f521c136290af31fbeadf43f`.  
**Release candidate:** `0.54.0-beta.1`.  
**Scope:** read-only refinement of the existing FCU administrator-only Drive audit. No ACL remediation, file migration, permission grant/revoke, OAuth scope change, schema change or data persistence.

### Approved work

1. Preserve the existing FCU-only, active-administrator, same-origin, current-password-confirmed and rate-limited route.
2. Preserve the six-file cap, two concurrent Drive requests, two permission pages per file, GET-only Drive API use and PostgreSQL read-only inventory transaction.
3. Show each provider `permissionDetails[]` entry separately, including its permission type, role, inherited boolean and whether an inheritance source reference was returned. Never expose the inherited source ID.
4. Fetch only the documented Drive `size`, `sha256Checksum` and `md5Checksum` metadata fields for content comparison. Prefer SHA-256 and fall back to MD5 when SHA-256 is unavailable. Compare the selected checksum plus size within the scanned set; return size and match count/status only, never raw checksum or file ID. A matching pair is a deduplication candidate, not permission to delete either file.
5. For unresolved links, return only sanitized URL diagnosis enums (protocol class, supported-host class, path class, parser category and whether an `id` query parameter exists). Never return or persist the original URL or extracted identifier.
6. Extend focused regression tests and update the roadmap, release manifest and footer version using the existing release scheme.

### Safety and validation gates

- All database inventory remains within `SET TRANSACTION READ ONLY`; no schema migration or Neon branch.
- Drive requests remain GET only; no permission create/update/delete calls and no new OAuth scopes.
- No detailed report persistence, export, email or external delivery.
- Confirm the strict allowlist excludes provider IDs, raw URLs, raw checksums, tokens and raw errors.
- Run the focused Drive audit suite, TypeScript, lint and production build through GitHub Actions; also require dependency-security and secret-scan checks.
- Do not create a Vercel Preview deployment. If all gates pass, merge as one mainline production release and verify READY, footer version/build SHA and route runtime errors.
- Do not change any of the six public sharing grants. Licensing review and the restricted-access pilot remain separate gates.

### Implementation results

Pending CI and production release. Append final PR, check and deployment results after the gates complete.

---

## 2026-12-15 — Restricted FCU Google Drive file-level audit report (POST-WORK)

**Branch:** `ops/fcu-drive-audit-details-20261215`  
**Base:** production mainline commit `70d7288999e3432aa7b92496f87100db95767ed9`.  
**Release candidate:** `0.53.0-beta.1`.  
**Status:** Merged as PR #280 and deployed to production as `0.53.0-beta.1`; production deployment `dpl_2JHZ6gM8aRQHrc6dYbn5JvCsoxLp` is READY. The user completed the restricted report review; no Google Drive permissions were changed.

### User-approved scope

After the FCU administrator completed the aggregate audit and reported six direct public permission findings plus two unresolved legacy class-material references, the owner approved a second restricted administrator-only report. This milestone is inspection-only.

### Implemented on this branch

- Added `src/lib/google-drive-audit-details.ts`, a strict allowlist serializer built from the existing read-only audit result.
- The detail response includes Drive file names, MIME types, storage location label, SAGA owner role, connected Google account, Drive owner account(s), SAGA source-reference labels, permission principal type/role, email/domain where applicable, direct-versus-inherited state, public-link discoverability, deleted markers, issue codes, and unresolved legacy reference labels.
- Explicitly omits Drive file IDs, provider permission IDs, SAGA user/record IDs, Google stable subjects, raw Drive URLs, OAuth tokens, inherited folder IDs, raw provider error messages and raw audit objects.
- Reuses the existing FCU-only, current-password-confirmed, same-origin, rate-limited POST endpoint. The details are returned only after the same active administrator authorization and password check; there is no new endpoint or broader role access.
- The browser keeps the report only in component state. The endpoint is `no-store`; no report persistence, download/export, email, or third-party transmission is added.
- The UI displays each scanned file, owner accounts, sharing permissions, source references and unresolved legacy references. It prominently warns that the report is not a permission-change tool.
- No Drive permission create/update/delete requests, no OAuth scope changes, no schema migration, no Neon branch, and no new environment variable.

### Validation and release gates

- Add regression tests for the detail serializer's disclosure allowlist and route authorization order.
- Run focused audit tests, TypeScript, lint, full application build/tests, dependency security and secret scan through GitHub Actions on the final PR head.
- Keep the change on an isolated branch and do not create a Vercel Preview deployment.
- If all checks pass, merge only as one approved mainline production release, verify Vercel READY and footer version/build ID, and check route runtime errors.
- Do not revoke or alter any of the six public permissions. The FCU administrator must review the file-level findings and approve a separate remediation plan per file.

---

## 2026-12-15 — One-time FCU Google Drive audit runner (POST-WORK)

**Branch:** `ops/fcu-drive-audit-runner-20261215`  
**Base:** `main` at `9d416dc390f20fc00dca90eb255dd16b95e93cce`.  
**Release candidate:** `0.52.0-beta.1`.  
**Status:** Merged as PR #279 at `70d7288999e3432aa7b92496f87100db95767ed9` and deployed as `0.52.0-beta.1` (production deployment READY). All five required workflows passed on the final PR head.

### Implemented

- Extracted the existing audit into a reusable application-side core. The standalone CLI now delegates to that core and retains its private detailed JSON output for trusted operator use.
- The application runner reuses the existing pooled Prisma client and is fixed to `school_fcu`, with a six-distinct-file cap. The request cannot choose the tenant or scan limit.
- The API requires an active TEACHER session with FCU school-admin or platform tenant-manager authorization, exact same-origin JSON POST, explicit confirmation, current-password verification, and a per-identity rate limit of three attempts/runs per 15 minutes.
- The inventory uses PostgreSQL `SET TRANSACTION READ ONLY` as its first transaction statement. It uses the existing encrypted owner Drive connection. OAuth refresh is held in memory and is not persisted. Google Drive permission inspection uses GET only.
- The optional ACL ledger is inspected only after a table/column existence check and uses parameterized raw SQL in the read-only transaction. This avoids requiring PR #278's not-yet-applied Prisma model or migration.
- Bounded the route to 60 seconds, API calls to short timeouts, two concurrent Drive requests, two permission pages per file, and a 15-second inventory transaction. The same owner token promise is reused only within the current request.
- Added an aggregate-only response serializer and mobile-friendly administrator page. No file IDs, filenames, student/teacher emails, user IDs, Google subjects, provider permission IDs, per-file ACLs or detailed raw error messages are returned to the browser. No report is persisted.
- Added tests for route authorization/scope, password confirmation, rate limiting, read-only and GET-only behavior, optional ledger SQL, summary redaction, UI/CLI wiring and Node syntax checks.
- Updated the technical roadmap and release metadata to `0.52.0-beta.1`.

### Files changed

- `src/lib/google-drive-audit-core.mjs` and `.d.mts` (new shared Node ESM core + typed declaration)
- `src/lib/google-drive-audit-summary.ts` (new)
- `src/app/api/tenant-management/google-drive-audit/route.ts` (new)
- `src/app/manage/google-drive-audit/page.tsx` (new)
- `src/components/GoogleDriveAuditRunner.tsx` (new)
- `scripts/audit-google-drive-permissions.mjs` (new shared-core CLI wrapper)
- `tests/google-drive-audit-runner.test.mjs` (new)
- `package.json`, `package-lock.json`, `src/data/releases.json`
- `ROADMAP.md`
- `docs/DEV_LOG.md`

### Database, environment and deployment

- No Prisma schema change, migration, seed, Neon branch or database branch was created.
- No new environment variable or secret was added.
- The production runtime uses the existing `DATABASE_URL` / pooled application Prisma client and existing Google OAuth/token-encryption settings. The only database writes related to the control plane are the existing `AuthThrottle` rate-limit counters; the audit inventory itself is in a read-only transaction.
- No Google Drive permission create/update/delete request is made. No detailed report is stored.
- No Vercel Preview or production deployment has been created. No merge to `main`.
- Footer reads the package version and Vercel commit SHA automatically. The release candidate is `0.52.0-beta.1`; deployment build ID will be the first seven characters of the deployed commit SHA.

### Validation

The first PR CI attempt passed TypeScript but reported lint issues in the initial implementation (internal navigation anchor, TypeScript suppression in the extracted core, and CommonJS test imports). These were corrected by switching the core to ESM with a typed declaration, using Next.js `Link`, converting the tests to ESM, and explicitly whitelisting summary fields. The final corrected branch head is now awaiting a fresh CI run.

CI is pending on the final branch/PR head. Do not mark the milestone complete or deploy until Prisma validation, TypeScript, lint, the complete build/test suite, dependency security and secret scan all pass. GitHub Actions uses its isolated PostgreSQL service; do not point CI at Neon.

### Post-release verification

- PR #279 is merged and production deployment is READY at version `0.52.0-beta.1`; the page and API are available at `/manage/google-drive-audit`.
- The owner ran the aggregate-only audit on 15 December 2026. It scanned six distinct Drive file IDs successfully, reported six direct public permissions and two unresolved legacy class-material URLs, and recorded no read failures.
- PR #280 subsequently added the restricted browser-only file-level report and was deployed as `0.53.0-beta.1`. The detailed output showed six link-reader grants, owner permission entries, and two unresolved legacy activity links. No ACL changes were authorized or made.
- The next engineering step is read-only diagnostic refinement; do not revoke or edit any permission as part of these audit milestones.

---

## 2026-12-15 — Canonical Google Drive folder references (PRE-WORK / IMPLEMENTATION)

**Branch:** `fix/fcu-drive-folder-audit-20261215`  
**Base:** production mainline commit `d9aae422735959da70090305156963aa8c7c37ca`.  
**Release candidate:** `0.54.0-beta.2`.  
**Status:** Implementation prepared; validation, PR review and production release are pending.

### Approved scope

1. Correct parsing for canonical `/drive/folders/{id}` URLs, account-indexed `/drive/u/{n}/folders/{id}` URLs, and the exact legacy `#folders/{id}` form. Continue validating supported Google hosts and bounded identifier syntax.
2. Treat folder IDs as a separate resource class. Inspect no more than two explicitly referenced folders per run; do not allow them to consume or displace the six-file audit cap.
3. Reuse the existing owner connection, in-memory OAuth refresh, GET-only metadata/permission inspection and strict administrator detail allowlist. Never enumerate folder contents.
4. Keep files and folders in one shared concurrency queue capped at two simultaneous Drive calls. Keep the PostgreSQL transaction read-only and preserve the existing three-runs-per-15-minutes per-identity throttle.
5. Extend regression tests for canonical, indexed, legacy-hash, invalid-host and invalid-ID URLs, plus folder/file separation and scan limits.
6. Do not modify Google Drive permissions, add OAuth scopes, migrate schema, create Neon branches, persist audit results, or create a Vercel Preview deployment.

### Validation and release gates

- Run focused Google Drive tests, TypeScript, lint, production build/regression suite, dependency security and secret scan.
- Merge only after all five existing required workflow checks pass on the final PR head.
- If all gates pass, produce one mainline production deployment and verify READY, aliases, footer version/build SHA and audit route runtime health.
- Do not run a production audit as part of deployment verification; it would consume the user's limited audit runs.
- No public permission revocation, file deletion, or duplicate cleanup is authorized by this parser correction.

---

# SAGA Portal Development Log

## 2026-12-15 — One-time FCU Google Drive audit runner (PRE-WORK PLAN)

**Milestone:** Cycle 1 / P0 — enable an authorized FCU administrator to run the bounded Google Drive read-only ACL audit from the production SAGA UI, without requiring a local workstation.  
**Branch:** `ops/fcu-drive-audit-runner-20261215`  
**Base:** `main` at `9d416dc390f20fc00dca90eb255dd16b95e93cce`  
**Production version before this release:** `0.51.0-beta.1`  
**Authorization:** Owner approved proceeding with a production release only if validation and safety gates pass. Do not deploy if any gate fails.

### Planned scope

1. Reuse the existing pooled application Prisma client and the existing FCU school-admin/platform tenant-manager authentication model.
2. Add a password-confirmed, same-origin, rate-limited POST endpoint fixed to `school_fcu`; do not accept tenant IDs or scan limits from the client.
3. Extract the existing permission-audit implementation into a reusable server-side module. Preserve a PostgreSQL `READ ONLY` transaction and Drive API GET-only permission inspection. Any OAuth refresh token exchange is in-memory only and is never persisted.
4. Adapt optional permission-ledger inspection so it works against production's current schema without a generated Prisma model or schema migration. Check table/column existence before issuing ledger SQL and keep that SQL in the read-only transaction.
5. Enforce short request/transaction/API timeouts and conservative concurrency/file/page limits suitable for a Vercel Hobby function. Return only aggregate counts and issue codes. Never send file IDs, names, emails, user IDs, Google subjects, permission IDs, ACL objects, provider error details, or the raw audit report to the browser.
6. Add a mobile-friendly page for an authorized FCU administrator to confirm intent and enter their current password; do not persist the password or audit report.
7. Add regression tests covering auth gate, fixed tenant/scope, no mutation, summary redaction, timeouts and output contract.
8. Update `ROADMAP.md`, append the post-work record here, and synchronize the package/lock/release manifest version using the existing release bump scheme.

### Target files

- `src/lib/google-drive-audit-core.ts` (new reusable audit core)
- `src/lib/google-drive-audit-summary.ts` (new aggregate-only serializer)
- `src/app/api/tenant-management/google-drive-audit/route.ts` (new protected POST API)
- `src/app/manage/google-drive-audit/page.tsx` (new protected page)
- `src/components/GoogleDriveAuditRunner.tsx` (new mobile-friendly UI)
- `scripts/audit-google-drive-permissions.mjs` (retain CLI behavior, delegate to shared core)
- `tests/google-drive-audit-runner.test.cjs` (new security/regression tests)
- `package.json`, `package-lock.json`, `src/data/releases.json`
- `ROADMAP.md`
- `docs/DEV_LOG.md`

### Acceptance checklist

- [ ] Only a current, active TEACHER session with FCU school-admin rights or platform tenant-manager rights can access the page/API.
- [ ] POST requires same-origin, JSON, current password and explicit confirmation; rate limiting is enabled.
- [ ] School ID is fixed server-side to `school_fcu`; scan cap is fixed server-side.
- [ ] The first statement of the inventory transaction is PostgreSQL `SET TRANSACTION READ ONLY`.
- [ ] Drive permission inspection uses GET only; OAuth token refresh remains memory-only.
- [ ] Optional permission-ledger inspection uses guarded raw SQL only after schema detection; no Prisma schema dependency or migration.
- [ ] API response includes aggregate inventory/finding/issue counts only and is `no-store`; no raw file/identity/permission detail is sent to the browser or stored.
- [ ] Timeouts and limits bound function, database and provider calls.
- [ ] Tests cover unauthorized/invalid requests and prove the response serializer omits raw report arrays.
- [ ] GitHub Actions: Prisma validation, TypeScript, lint, full build and security/secret checks pass.
- [ ] No Neon branch, migration, seed, production SQL mutation, Vercel Preview deployment, Drive ACL mutation/revocation or merge occurs before all release gates pass.
- [ ] Footer version and release manifest are consistent; deployment build ID remains the normal Vercel commit SHA prefix.
- [ ] Production deployment, if and only if all gates pass, is one mainline release and is verified READY.

### Current known data baseline

The earlier FCU production preflight was database-reference-only: six class activity attachment rows, six distinct Drive file IDs, one teacher owner with a Drive connection, and two legacy class-material URLs without a supported file ID. No LMS or student submission Drive attachment rows were present in that preflight. The production Drive permission ledger table was not present. These are **not** findings about the live Google Drive ACLs.

---



---

## 2026-12-15 — Cycle 1 operational gate: Drive audit and restricted-access pilot runbook

**Branch:** `security/private-google-drive-acl-20261215`  
**PR:** [#278](https://github.com/engrken/mysaga/pull/278) — draft, unmerged.  
**Commit before documentation update:** `150fa98e886f712ecb422d7279015d5a8fef05eb`.

Added [Google Drive Access Audit and Restricted-Access Pilot Runbook](google-drive-access-rollout-runbook.md). It documents the Windows PowerShell execution path for the FCU-only read-only audit, private report handling, a sanitized summary command, audit acceptance/stop conditions, the restricted-access pilot cases, and the separate approval boundary for any legacy permission migration.

The CLI was checked before writing the instructions: it requires `--school-id`, defaults to a 100-file cap (the procedure explicitly uses 100), starts its database inventory in a read-only transaction, uses Drive GET requests only, refreshes access tokens in memory, and emits its JSON report to stdout. Required production runtime environment variables are read locally; no secret values are copied to GitHub or chat.

**Current gate remains unchanged:** the production audit has not been executed; the six file IDs and two unresolved legacy URLs from the earlier FCU preflight are database reference counts, not Drive ACL findings. The production permission ledger remains absent because the migration is unapplied. Do not start the restricted-access pilot or revoke any permission until the read-only audit has been run and reviewed, PR #278 and migration have separately passed approval, and a production release has been explicitly authorized.

No Neon migration/query, Vercel preview/production deployment, Drive permission mutation/revocation, or merge was performed for this documentation update.

---

## 2026-12-15 — Cycle 1 next gate: Google-first class invitation onboarding (POST-WORK)

**Implementation commit:** `49522dd0d31d4a0c43249ca2a737eef963820415`.  
**Dependency:** PR #278's stable `GoogleIdentity` and private Drive permission foundation.  
**Status:** Implemented and CI-validated on the implementation commit; PR #278 remains draft and unmerged.

### Delivered behavior

- Added a dedicated Google-first class-invitation OAuth initiation route. It accepts the invitation code and Student ID in a same-origin POST body (not a query string), validates school/class status and blocks active student-removal records.
- Requires explicit Privacy Notice and Terms acknowledgement before the OAuth redirect.
- Binds the hashed invitation code, school ID, normalized Student ID, current Terms version and both explicit consent acknowledgements to the existing signed 10-minute PKCE/nonce state. No raw invitation code, email, password, access token or StudentDirectory profile is put in state.
- Callback verifies Google signature, issuer, audience, nonce and verified-email claim before branching to the invitation path. It revalidates the invitation, tenant and roster conditions.
- New accounts require an approved StudentDirectory record and exact verified Google email match. Existing accounts must match school, Student ID, email and active student role. Disabled accounts, active removals, mismatches, duplicate records and conflicting Google identities are rejected.
- Extracted transaction-safe enrollment so new account creation, Google identity linking and class enrollment commit together.
- Google-created accounts get a cryptographically random undisclosed initial password hash; a SAGA password can be established through the existing password-reset flow. The existing email OTP/password registration fallback remains available, and now carries the Student ID forward.
- Google login requests only `openid email profile`. Chat synchronization and Drive reconciliation remain optional post-enrollment work.

### Files changed

- `src/lib/class-enrollment.ts`
- `src/lib/google-auth.ts`
- `src/app/api/auth/google/class-invitation/route.ts` (new)
- `src/app/api/auth/google/callback/route.ts`
- `src/app/api/auth/class-invitation/join/route.ts`
- `src/app/login/page.tsx`
- `tests/student-class-invite-login.test.cjs`
- `tests/google-sign-in.test.mjs`- `docs/DEV_LOG.md`

### Database and deployment

- No Prisma schema changes or migrations were added.
- No Neon query, branch, migration, seed or connection was run.
- No Vercel preview or production deployment was created.- No merge, production permission mutation or permission revocation occurred.
- Package/footer version remains `0.51.0-beta.1`; this is pre-production feature work.

### Validation evidence

**All five GitHub Actions workflows passed on implementation commit `49522dd0d31d4a0c43249ca2a737eef963820415`:**

- [Learning workspace regression](https://github.com/engrken/mysaga/actions/runs/49422930230) — Prisma validation, LMS/student-workspace regressions, release manifest tests, TypeScript, lint and Next.js production compilation.
- [Google Chat integration validation](https://github.com/engrken/mysaga/actions/runs/49422930219) — Prisma validation, Google Chat/Drive contract tests, TypeScript and full `npm run build` (including `test:invites` and `test:google-signin`).
- [SAGA class messenger validation](https://github.com/engrken/mysaga/actions/runs/49422930222) — schema, messenger/demo/Chat regressions, TypeScript and lint.
- [Dependency security](https://github.com/engrken/mysaga/actions/runs/49422930229) — passed.
- [Secret scan](https://github.com/engrken/mysaga/actions/runs/49422930408) — passed.

All builds and database validation ran in isolated GitHub Actions environments with temporary PostgreSQL; **no Neon database was queried or migrated**. Local commands were not run in this environment, so no local execution is claimed.

### Next Cycle 1 work

Permission lifecycle/reconciliation for withdrawal, transfer and Google-account changes, followed by the read-only legacy Drive permissions audit. Do not revoke existing public or inherited permissions during onboarding work.

---

## 2026-12-15 — Cycle 1 next gate: Google-first class invitation onboarding (PRE-WORK PLAN)

**Status:** Planned; no onboarding code changes have been made at the time of this entry.  
**Branch:** `security/private-google-drive-acl-20261215`  
**Base:** PR #278 head `433d7eade888ee2c9ed6cc9697840e01b92495c2`  
**Scope:** Extend the already-existing class invitation flow with an invitation-bound, Google-first student path. Keep the email OTP/password registration path as the compatibility fallback. This is not a general Google registration endpoint.

### Existing safeguards to preserve

- Class invitation must be a live, unexpired, draft class invitation in the correct school.
- Student ID and the selected invitation's school must be bound together; no free-form school choice may override the invitation.
- A new student account requires an approved `StudentDirectory` row and exact equality between the Google ID token's verified email and the directory email.
- Active `StudentSchoolRemoval` records must block onboarding.
- Existing accounts must match the same school, student role, Student ID and email; disabled users and conflicting accounts must be rejected.
- Google stable `sub` linking must be conflict-checked. Never overwrite an existing link to another Google account or link one Google identity to a different SAGA account in the same school.
- Revalidate invitation validity, directory row, account collisions and removal status after returning from Google; client-side preview is not authorization.
- Keep Google login scopes at `openid email profile`. Do not request Drive or Chat scopes. Google Chat remains optional; Drive file access must continue using the teacher's existing Drive connection.
- Require explicit Privacy Notice and Terms acknowledgement before the new-student Google redirect. Preserve the email OTP/password fallback and existing recovery paths.

### Planned implementation

1. Add a dedicated `/api/auth/google/class-invitation` initiation endpoint that validates the invitation, school, Student ID format, active-removal state and either an approved directory record or an existing same-school student account. If the student is not yet in the approved directory and has no account, direct them to the existing registration/directory-request fallback instead of creating an account.
2. Extend the current PKCE/nonce OAuth state with a signed, short-lived class-invitation context: school ID, hashed invite code, normalized Student ID, accepted terms version and explicit Privacy/Terms acknowledgement. Never put a raw password, access token or directory profile into OAuth state.
3. In the callback, verify Google issuer/audience/nonce/email_verified exactly as the ordinary sign-in path does, then revalidate the invite and directory/account facts in the database. Create a new student only from an approved directory row and only when Google email matches it exactly. Existing-account linking must be conflict-checked.
4. Keep user creation, GoogleIdentity linking and class enrollment atomic where feasible by extracting a transaction-safe enrollment helper from `src/lib/class-enrollment.ts`. Generate a cryptographically random inaccessible initial password hash for Google-created accounts; users can establish a SAGA password using the existing password-reset flow. Do not store or expose the generated secret.
5. Add a primary Continue with Google action to the class invitation panel, requiring Student ID and Privacy/Terms acknowledgement. Keep the existing email OTP and password registration fallback intact.
6. Add regression coverage for valid invitation, expired/revoked invite, cross-school Student ID, directory email mismatch, missing directory, active student removal, disabled account, existing identity conflict, duplicate account, no extra OAuth scopes, state replay/nonce protection and fallback availability.
7. Update the development log and the roadmap's progress note only after implementation and CI evidence are available.

### Target files

- `src/lib/google-auth.ts`
- `src/lib/class-enrollment.ts`
- `src/app/api/auth/google/class-invitation/route.ts` (new)
- `src/app/api/auth/google/callback/route.ts`
- `src/app/login/page.tsx`
- `tests/student-class-invite-login.test.cjs`
- `tests/google-sign-in.test.mjs`
- `docs/DEV_LOG.md`

Avoid schema changes unless the implementation proves they are essential. Do not apply the existing Google Drive migration or run any Neon query/branch/migration. Do not deploy or merge.

### Completion checklist

- [ ] Invitation context is validated before OAuth and signed into state.
- [ ] Callback revalidates invite, school, directory/account, and removal status.
- [ ] New students can be created only from approved directory records with exact verified Google email match.
- [ ] Existing accounts cannot be duplicated, cross-linked, disabled-account bypassed or silently relinked.
- [ ] Class enrollment and Google identity linkage are atomic with the new account where feasible.
- [ ] Terms/Privacy acknowledgement is recorded for new accounts.
- [ ] OAuth remains identity-only; no Drive or Chat scope creep.
- [ ] Existing password/OTP fallback remains available.
- [ ] Focused tests, Prisma validation, TypeScript, lint and full build pass on the final PR head.
- [ ] No Neon operations, preview deployments, production merges or production deployments occur.

### Handoff boundaries

The next remaining Cycle 1 tasks after this gate are permission lifecycle/reconciliation and the read-only legacy Drive permission audit. Existing public Drive permissions must not be revoked as part of onboarding work.

---

## 2026-12-15 — PR #278 Phase 1 validation/security review (PRE-WORK PLAN)

**Status:** Planned; no code changes for this review have been made at the time of this entry.  
**Branch:** `security/private-google-drive-acl-20261215`  
**Base:** `main` at `9d416dc390f20fc00dca90eb255dd16b95e93cce`  
**Milestone:** Complete and validate Cycle 1 Phase 1 restricted Google Drive access foundation. This is not the invitation-onboarding, lifecycle-revocation or legacy-migration milestone.

### Audit findings that define this focused correction

- The current permission uniqueness key (`schoolId + fileId + googleSubject`) allows a later class/activity/submission entitlement to overwrite the metadata for an earlier entitlement to the same file and Google account.
- The existing permission-provenance carry-forward checks only `managedBySaga`; it must also match the persisted Google Drive `permissionId` so a manually recreated external grant is not incorrectly classified as SAGA-managed.
- The class-material grant query must explicitly constrain the enrolled student to the same school as the class. The teacher must also be an active teacher in that school.
- Current GitHub Actions runs for the PR head stopped with `action_required` and have no jobs, so they are not validation passes. Investigate this CI gate; do not claim checks passed until jobs actually execute.

### Planned scope

1. Give every grant record a deterministic entitlement key representing its class activity, LMS activity, or student submission; use it in the database unique key and all upserts.
2. Preserve SAGA-managed provenance only when the current Drive permission ID matches a previously SAGA-managed record for the same file and Google subject. Reuse the provenance across multiple entitlement records only for that same provider permission ID.
3. Add explicit same-school and active-role predicates to the class-material grant query; correct pending-recipient accounting for duplicate enrollment rows.
4. Add focused regression assertions for entitlement isolation, permission-ID provenance, same-school filtering, and the existing no-public-sharing/publication-gating guarantees.
5. Review the migration and Prisma schema as a pair; no migration may be applied to Neon during this milestone.
6. Resolve the GitHub Actions `action_required` blocker where possible without creating deployment churn; report any required repository-owner action precisely.

### Target files

- `prisma/schema.prisma`
- `prisma/migrations/20261215000000_private_google_drive_access/migration.sql`
- `src/lib/google-drive-permissions.ts`
- `tests/google-drive-review.test.cjs`
- `docs/DEV_LOG.md` (this pre-work entry followed by exact post-work results)

No footer/version, environment-variable, Vercel configuration, or production data changes are planned. Do not edit the production footer version for a non-production PR.

### Additional quota review finding (added before this focused code correction)

The student Google Sign-In reconciliation path performed one enrollment lookup followed by a subject query per enrolled class. This creates avoidable N+1 database round trips during sign-in, so this same milestone will consolidate class discovery and published-material selection into one school-scoped relational query.

**Additional target:** `src/lib/google-drive-permissions.ts`  
**Additional regression:** assert the sync path uses one `subject.findMany` and no per-class `enrollment.findMany` / `subject.findFirst` lookup.  
**Guardrail:** use only the existing isolated GitHub Actions PostgreSQL service for validation; do not touch Neon.

### Completion checklist

- [ ] Permission records are unique per file + Google subject + entitlement.
- [ ] Repeated grants preserve management provenance only when the Drive permission ID is unchanged.
- [ ] Cross-school and inactive users cannot receive class-material grants.
- [ ] Student sign-in reconciliation selects enrolled classes and published Drive attachments with one school-scoped subject query, without per-class Prisma round trips.
- [ ] Static/targeted regression tests cover the corrected security boundaries.
- [ ] Prisma schema and SQL migration match exactly.
- [ ] `npm ci`, `npx prisma validate`, `npm run type-check`, lint, focused tests, and `npm run build` pass in an isolated local/CI environment.
- [ ] CI gate is green; unresolved workflow approval/permission issues are explicitly called out.
- [ ] No Neon operations, Vercel preview deployments, production merges, or production deployments occur.

### Handoff constraints

This phase may close only after validation evidence is recorded. The following remain separate follow-up gates: invitation-code-first Google registration with Student ID/StudentDirectory checks; retry/reconciliation and safe revocation for withdrawal/transfer/account changes; read-only legacy Drive inventory; and the restricted-access pilot. Never revoke existing public permissions as part of this correction.

---

# SAGA Portal Development Log

## 2026-12-15 — PR #278 Phase 1 validation/security review (POST-WORK)

**Implementation commit:** created atomically with this handoff update.  
**Base branch:** `main` remains at `9d416dc390f20fc00dca90eb255dd16b95e93cce`.  
**Milestone status:** Code-level correction implemented; validation gate remains open.

### Exact changes made

- Added a required deterministic `entitlementKey` to `GoogleDriveFilePermission` and changed uniqueness to school + file + Google subject + entitlement. Separate classes, class activities, LMS activities and submissions can now retain independent access records for the same provider file/account pair.
- Changed permission provenance to carry `managedBySaga` forward only when the current Google Drive permission ID exactly matches a previously SAGA-managed permission for the same school, file and Google subject. A manually recreated permission with a different ID is not treated as SAGA-managed.
- Added explicit same-school and active-role predicates for both the enrolled student and class teacher during class-material grant selection.
- Corrected pending student counts so duplicate enrollment rows do not inflate the count.
- Consolidated student sign-in reconciliation into one school-scoped `subject.findMany` with nested enrollment, teacher and published-material filters, removing the preceding enrollment lookup + per-class subject `findFirst` query pattern.
- Added focused static regression assertions for the compound key, deterministic entitlement types, provider-ID provenance, same-school checks, pending count and one-query sign-in reconciliation.
- Updated the initial, unapplied migration to match the Prisma schema. It remains unapplied.

### Files modified in this milestone

- `prisma/schema.prisma`
- `prisma/migrations/20261215000000_private_google_drive_access/migration.sql`
- `src/lib/google-drive-permissions.ts`
- `tests/google-drive-review.test.cjs`
- `docs/DEV_LOG.md`

### Database and environment

- Prisma schema and an existing, not-yet-applied migration file changed; **no database operation was performed**.
- No Neon branch, migration, query, or seed was run.
- No environment variables or Vercel project settings changed.
- No footer version/build change: this is a non-production feature-branch review; package version remains `0.51.0-beta.1`.
- No production merge/deployment or Drive permission modification/revocation occurred.

### Validation evidence and limitations

- Source-level transformation guards passed while constructing this update (all targeted code replacement anchors were found exactly once).
- Local `npm ci`, `npx prisma validate`, `npm run type-check`, lint, focused tests and `npm run build` have **not** been run in this environment. The repository cannot be cloned into the available local runtime because GitHub host DNS is unavailable.
- The prior `action_required`/zero-job attempts were superseded by five executable GitHub Actions workflows on commit `47f28fc5dad8ce1759db7f6cf6c536ccb4daf3e6`. All five completed successfully: [Learning workspace regression](https://github.com/engrken/mysaga/actions/runs/49352002892), [Google Chat integration validation](https://github.com/engrken/mysaga/actions/runs/49352002927), [SAGA class messenger validation](https://github.com/engrken/mysaga/actions/runs/49352002901), [Secret scan](https://github.com/engrken/mysaga/actions/runs/49352002864), and [Dependency security](https://github.com/engrken/mysaga/actions/runs/49352002935). The Google integration workflow ran Prisma validation, Google Chat and Drive regressions, TypeScript, and the full `npm run build`; the learning workspace workflow ran its regressions, TypeScript, lint and Next.js build.
- Do not mark this milestone complete or approve production rollout until schema validation, focused tests, type-check, lint and production build have actual successful results.
- Follow-up corrections after `47f28fc`: `managedBySaga` is derived once from the current provider permission ID and applied to both new and updated entitlement rows; the regression test covers both branches. The Drive test assertions were then corrected for JavaScript regex escaping. The sign-in query-budget audit is the next change in this milestone. The five successful workflow runs above validate only commit `47f28fc`; later heads require their own fresh CI results.

### Exact next steps for the next agent

1. Confirm this commit is the latest PR #278 head and inspect the full diff.
2. The earlier `action_required`/zero-job state no longer reproduces; the PR workflows execute normally. Confirm that all five workflows pass on the final PR head and record their exact SHA/run links.
3. Run `npm ci`, `npx prisma validate`, `npm run test:google-drive`, `npm run test:google-signin`, `npm run test:activity-attachments`, `npm run type-check`, `npm run lint` and `npm run build` in an isolated local/CI environment where possible. The available local runtime cannot resolve GitHub, so do not claim local commands were executed; use the isolated GitHub Actions runners for repository validation. Correct every real failure and record exact run links/commit SHA.
4. Review API permission-list semantics and run negative tests for cross-school, unenrolled, disabled and unrelated Google identities before any pilot.
5. Keep invitation-code-first onboarding, permission revocation/reconciliation, read-only legacy inventory and restricted-access pilot as separate later Cycle 1 gates.
6. Present the release review and stop for explicit owner approval. Do not merge, deploy, apply the Neon migration or revoke existing Drive permissions.

---

## 2026-12-15 — Cycle 1 Phase 1: Restricted Google Drive access foundation

**Branch:** `security/private-google-drive-acl-20261215`  
**Base:** `main` at `9d416dc390f20fc00dca90eb255dd16b95e93cce`  
**Roadmap:** `ROADMAP.md`, Cycle 1 — Google Drive security

### Scope implemented in this phase

- Added a tenant-scoped `GoogleIdentity` mapping keyed by Google's stable `sub`, with a one-to-one SAGA user link and tenant-scoped unique subject constraint.
- Extended Google Sign-In to bind an existing verified SAGA account to the verified Google subject, prefer an existing subject link if the Google email later changes, and reject cross-account identity conflicts.
- Added `GoogleDriveFilePermission` audit/lifecycle records for recipient, owner, school, class, activity, LMS activity, submission, provider permission ID, status and SAGA ownership.
- Replaced SAGA's public `Anyone with the link · Viewer` permission helper with exact Google Drive `user` / `reader` grants.
- Deferred teacher class-material permissions until the learning item is published; draft upload and draft save do not grant student access.
- Added publication-time grant paths for Class Activities and LMS lessons, plus student sign-in reconciliation for already-published class materials.
- Changed student-owned large submission uploads to grant access only to the verified class teacher Google identity (and the teacher's separate Drive identity where it differs). The submission remains saved with an explicit pending-access response if the Drive grant cannot be confirmed.
- Updated student uploader messaging, Privacy Notice, Terms, R2 setup guide and Google integration reviewer guide to describe the restricted model and distinguish legacy public links from new private grants.
- Replaced regression assertions that expected public sharing with assertions for direct recipient permissions and publication gating.

### Security boundaries

- Google Sign-In continues to request identity scopes only. Drive and Chat grants remain separate.
- A student does not need a personal Drive grant to view teacher materials; the teacher/file-owner's Drive connection grants access to the student's verified Google identity.
- SAGA does not create new public `anyone` permissions.
- Existing Drive files and permissions have not been enumerated, changed or revoked.
- Permission provisioning is idempotent at the file/Google-subject record key. Existing Google permissions are not downgraded or rewritten.
- Google permission lifecycle records are written to the feature branch only; no database migration has been applied to Neon.

### Validation and deployment

- GitHub Actions: the lifecycle implementation passed all five workflows on `ab935b674bfe9ce44a39e1d37e747fda4e3db54d`; the separate read-only audit-tool additions are awaiting CI on the current PR head.
- Prisma schema and migration validation passed in isolated CI; the feature migration remains unapplied to Neon.
- Neon database: untouched; migration not applied.
- Vercel: no preview or production deployment created.
- Production: unchanged at release commit `9d416dc390f20fc00dca90eb255dd16b95e93cce`.

### Remaining Cycle 1 gates (current status)

1. Google-first invitation onboarding: implemented and CI-validated on its application-code commit; remains part of draft PR #278.
2. Permission lifecycle/reconciliation: implemented and passed all five workflows on commit `ab935b674bfe9ce44a39e1d37e747fda4e3db54d`; identity recovery, concurrency stress testing and a bounded retry/status surface remain follow-ups.
3. Read-only legacy audit: CLI implementation is being added to PR #278. The CLI must pass CI before any owner-approved audit run. It is not yet executed against production.
4. Pilot restricted access with one teacher, one class, two linked students and an unrelated Google account. Verify enrolled recipients can open files and unrelated/cross-tenant/non-enrolled accounts cannot.
5. Only after a successful pilot, plan a reversible per-file legacy migration. Do not bulk revoke public links before replacement access has been tested for every intended recipient.

### Operational note

This phase intentionally does not promise that all existing Drive files are private. It changes the code path for new SAGA-managed uploads and documents the outstanding legacy exposure and migration gates.


---

## 2026-12-15 — Cycle 1 Phase 2: Google Drive permission lifecycle and reconciliation

**Branch:** `security/private-google-drive-acl-20261215`  
**PR:** [#278](https://github.com/engrken/mysaga/pull/278) — draft, unmerged  
**Base:** `main` at `9d416dc390f20fc00dca90eb255dd16b95e93cce`

### Scope added to the feature branch

- Added `ownerGoogleSubject` to the new Google Drive permission record and its not-yet-applied feature migration. Revocation must use the original owner’s Drive connection and verify the same stable Google subject.
- Added a tenant-scoped, exact-entitlement reconciler. It checks for other active/failed entitlements to the same file and recipient before removing a provider permission.
- For the last entitlement, it fetches the exact provider permission ID and deletes it only when the current provider object is still a direct `user` / `reader` grant for the recorded recipient email.
- Does not modify unmanaged permissions, role-changed permissions, inherited/shared-drive permissions or unknown provider grants. A permission row can be marked `REVOKED` as an entitlement even when an externally created provider permission is intentionally left unchanged.
- Wires reconciliation to student withdrawal/transfer and school-roster deactivation; class and LMS draft/delete lifecycle changes; and replacement of student-owned Drive submission files.
- Adds best-effort retry of failed SAGA-managed revocations after the original teacher/student Drive owner reconnects. A new owner Google account does not receive authority to revoke permissions created through a different owner subject.
- Returns/records pending cleanup states for student removal and roster changes. Draft/class/LMS cleanup failures remain in the permission ledger for retry. Class deletion is blocked when tracked Drive permissions cannot be safely reconciled.

### Boundaries and open review items

- Recipient Google identity changes are still fail-closed: SAGA does not silently replace a linked stable `sub`. A controlled support/recovery flow must grant and verify the new identity before old-recipient access is retired.
- This first reconciler is idempotent and retryable, but simultaneous grant/revoke races still need a dedicated concurrency stress test and, if warranted, a database lease/lock before broad production rollout.
- Retry occurs on the original owner reconnect; a bounded operator-facing retry/status surface remains a pilot follow-up.
- This code targets new SAGA-tracked permission records. It is not the read-only inventory of legacy public, inherited, shared-drive or externally-created grants.

### Operational status

- CI for the lifecycle implementation: all five GitHub Actions workflows passed on commit `ab935b674bfe9ce44a39e1d37e747fda4e3db54d`. The read-only audit CLI additions are tracked separately and await CI on the current PR head.
- Neon: untouched; the feature migration (including `ownerGoogleSubject`) has not been applied.
- Google Drive: no production permission has been enumerated, changed or revoked.
- Vercel: no preview or production deployment.
- PR #278 remains draft/unmerged; no production release authorized.


---

## 2026-12-15 — Cycle 1 Phase 3: Read-only legacy Google Drive audit tooling

**Branch:** `security/private-google-drive-acl-20261215`  
**PR:** [#278](https://github.com/engrken/mysaga/pull/278) — draft, unmerged  
**Audit CLI:** `scripts/audit-google-drive-permissions.mjs`  
**Validation status:** all five GitHub Actions workflows passed on code commit `a13e371ce278581c5e105e4342255d363d199d74`

### Audit design

- Added an explicit school-scoped CLI entry point: `npm run audit:google-drive:readonly -- --school-id <school-id> --max-files 100`. It emits a JSON report to stdout and does not run as part of application startup or a deployment.
- Inventory runs inside a PostgreSQL interactive transaction with `SET TRANSACTION READ ONLY` as its first statement. Queries are tenant-scoped and bounded. The script detects whether the feature permission-ledger table and its `ownerGoogleSubject` column exist so it can report on an old schema without requiring the unapplied migration.
- Inventory sources include class-activity attachments, LMS lesson attachments, submission attachments, legacy class material URLs, legacy submission Drive URLs, and the SAGA permission ledger when available. Missing or conflicting Drive IDs are reported, including legacy URLs whose format does not expose a file ID; these are returned as unresolved references instead of being silently skipped.
- For accessible files, the script reads Drive metadata and the permissions list, including direct `anyone`, domain, user, inherited and shared-drive permission details. It checks owner connection/metadata, ledger records, relationship mismatches, unknown direct user grants, and stale ledger revocation records.
- Uses the existing encrypted Drive connection and AES-256-GCM token format. If an access token must be refreshed, the token endpoint response is kept in memory; the script does not persist the refreshed token or change the database.
- Drive API requests use GET only. No permission create/update/delete route exists in the audit script. File count, page count and parallel requests are capped. Opaque Google subject identifiers are used internally for owner checks but removed from the report.- The report explicitly documents coverage gaps: it does not crawl Drive URLs embedded in `ActivitySubmission.files` JSON or lesson HTML/body content, unrelated files not referenced in SAGA records, or all folder/shared-drive membership. It also does not request a broader OAuth scope.

### OAuth scope limitation

Existing SAGA Drive connections use `drive.file`. Google may refuse metadata or permission reads for older files that were not created or opened through the SAGA Drive integration. Those files must be marked inaccessible/manual-review; the audit must not interpret a 403/404 as proof that no public permission exists. A broader read-only consent design, if needed, must be reviewed and separately approved before requesting additional scope.

### Operational status
- The audit has **not** been executed against production or Neon. No live Drive permission data has been retrieved.
- The audit has **not** been executed against production or Neon. No live Drive permission data has been retrieved.
- No permission has been created, updated or deleted; OAuth token refreshes are not persisted.
- Neon: untouched; the feature migration is unapplied.
- Vercel: no preview or production deployment.
- PR #278 remains draft/unmerged. No merge, migration, rollout or legacy revocation is authorized by this code-only phase.

---

## 2026-12-15 — Cycle 1 Phase 5: Legacy Drive grant-only pilot (PRE-WORK)

**Branch:** `security/cycle1-legacy-drive-pilot-20261215`  
**Base:** PR #286 head `01d7d6a7f0c4aa2c8b33d3f2e909243b49bc005b` (readiness gate; PR #286 remains unmerged)  
**Scope:** One existing FCU class-activity Drive attachment and exactly two explicitly selected, currently enrolled students with same-school verified Google identities.

### Pre-work decision

- Reuse the deployed `GoogleDriveFilePermission` entitlement ledger and existing `grantGoogleDriveFileReaderAccess` / Drive token helpers. Do not create a second grant/revocation implementation.
- Add an FCU-administrator-only candidate-list endpoint and grant-only pilot action. Resolve the attachment from its SAGA database relationship; never accept a raw Drive file ID from the browser.
- Require exactly two unique active roster members whose Google identity has the expected FCU school ID, stable Google subject, verified email, and verification timestamp. Do not grant when the class/attachment/owner relationship is ambiguous.
- Verify the source Drive file metadata through the original teacher connection and confirm the connected Google account is one of the Drive owners before granting.
- Grant only direct `user` / `reader` permissions for the two selected accounts. Preserve any existing direct grants. Record entitlement outcomes and a sanitized administrator audit event. Keep operations idempotent and bounded.
- No `anyone` permission removal, inherited permission mutation, folder enumeration, broad OAuth scope request, student submission change, schema migration, seed, Neon branch or database maintenance action.
- Keep the two teacher-shared folder URLs outside the migration; preserve their references and owner-side verification requirement.

### Acceptance tests

1. Non-FCU and non-administrator requests are denied; cross-origin and unconfirmed requests are denied.
2. Candidate discovery is tenant-scoped and read-only; its response contains only the attachment/activity selection fields and the minimum student display data needed by an FCU administrator. It never returns Drive file IDs, permission IDs, OAuth tokens, or student IDs.
3. A pilot action requires exactly two distinct active roster members with same-school verified Google identities.
4. The activity is published/available, the teacher connection belongs to the class owner, and Drive metadata confirms the connected account owns the file.
5. The action uses the existing SAGA ledger/grant helper; partial failures are reported without raw provider errors. Retry is idempotent.
6. No permission DELETE/PATCH/PUT request or folder enumeration exists in the pilot route.

### Release boundary

This entry records the work plan only. The candidate/action endpoints, UI, regression tests, roadmap update, and post-work record will be separate commits. Do not merge or deploy this branch. The pilot grant action is not executed during development; actual Drive grants require a separate explicit administrator action from the protected SAGA page.


---

## 2026-12-15 — Cycle 1 Phase 5: Legacy Drive grant-only pilot (POST-WORK)

**PR:** [#286 — Legacy Drive readiness and grant-only pilot](https://github.com/engrken/mysaga/pull/286) — open, unmerged, targets `main`.  
**Implementation branch:** `docs/cycle1-drive-audit-readiness-20261215`  
**Feature work branch:** `security/cycle1-legacy-drive-pilot-20261215` (consolidated into the PR head; PR #288 is superseded by that fast-forward).  
**Scope:** One existing FCU class-activity PDF and exactly two explicitly selected active students with distinct, same-school verified Google identities.

### Delivered
- Added a separate Legacy Drive grant-only pilot card to the protected FCU audit page.
- Added an FCU-admin-only GET/POST endpoint. Candidate discovery runs in a PostgreSQL READ ONLY transaction, makes zero Drive API calls, is capped at six distinct PDF file IDs and keeps every SAGA class/activity relationship for those file IDs.
- Student selectors are AES-256-GCM encrypted opaque values with a 30-minute expiry; browser payloads do not expose student or enrollment IDs or full Google email addresses.
- The grant action requires two unique selections, current SAGA password, explicit confirmation, active same-school student accounts and verified FCU Google identities.
- The server rechecks class/activity/attachment eligibility, the original teacher Drive connection and the PDF owner metadata. Conflicting SAGA app-properties cause a fail-closed response.
- Reuses `grantGoogleDriveFileReaderAccess` and the existing `GoogleDriveFilePermission` ledger; writes a sanitized `AuditEvent` with only activity context and outcome counts.
- Added focused regression assertions and wired them into `test:google-drive` and the lint target list.
- Updated `ROADMAP.md` and `docs/google-drive-access-rollout-runbook.md`.

### Safety and execution status
- The endpoint can create only direct `user` / `reader` grants for the two selected accounts on one PDF.
- It does not remove `anyone` permissions, change inherited ACLs, enumerate folders, broaden OAuth scopes, or operate on teacher-shared folder URLs.
- The grant action has **not** been executed. No student grant, public permission revocation or folder mutation has occurred during this implementation.
- No schema migration, Neon branch operation, seed, Vercel Preview or production deployment was performed. Footer version/build remain unchanged.
- GitHub Actions are pending/running on the updated PR head at log time. The environment does not provide a Node 24 repository checkout, so local `npm ci`, type-check, lint and production build are not claimed.


### Final PR-head verification update — 15 December 2026

**PR head:** `6c6a4b1af9eb3e9ebc84704615a003dcd266e371`  
**PR:** [#286](https://github.com/engrken/mysaga/pull/286) — open, mergeable, unmerged; base `main` remains at `3f6b8171a259ef3cb1f894a74e2bc31c60e406f0`.

All five GitHub Actions workflows completed successfully on this PR head:

- [Learning workspace regression](https://github.com/engrken/mysaga/actions/runs/49542086372) — passed, including TypeScript, lint and Next.js production compilation.
- [Google Chat integration validation](https://github.com/engrken/mysaga/actions/runs/49542086276) — passed, including Prisma validation, Drive/Chat OAuth contract tests, TypeScript and the full application build/test suite.
- [SAGA class messenger validation](https://github.com/engrken/mysaga/actions/runs/49542086257) — passed.
- [Dependency security](https://github.com/engrken/mysaga/actions/runs/49542086500) — passed.
- [Secret scan](https://github.com/engrken/mysaga/actions/runs/49542086270) — passed.

The separate PR #288 was consolidated into the PR #286 feature branch by fast-forwarding the feature branch; its closure does not represent a merge to production `main`.

Local Node 24 `npm ci`, type-check, lint and build were not run in this environment. GitHub Actions performed the applicable repository validation. No Preview/Production deployment, Neon migration/write/branch operation, OAuth scope change, or Google Drive permission mutation occurred. Footer version/build remain unchanged.


---

## 2026-12-15 — Cycle 1 Phase 6: Student self-service Google identity linking (PRE-WORK)

**Production baseline:** merge commit `ebc2b9d5fa5606fd7ffc10c936533c3958dab0e0`; release `0.55.0-beta.1`.  
**Affected feature:** FCU Legacy Drive grant-only pilot on the production Google Drive audit page.  
**Observed blocker:** student identity readiness reports 0 verified Google identities for 10 active roster accounts; all current entries are shown as `GOOGLE_IDENTITY_NOT_LINKED`, so the pilot correctly disables their selectors.

### Audit findings
- `GoogleIdentity` is created by the existing verified Google Sign-In flow after school-scoped account matching.
- That ordinary student sign-in flow also triggers `syncStudentClassMaterialDrivePermissionsIfDue`, which can grant direct access to all currently published class/LMS Drive materials for that student. It is broader than the one-PDF/two-student pilot.
- `GoogleDriveStudentConnection` is a separate OAuth record used for student uploads. It is not equivalent to a Google Sign-In identity and must not be used as a substitute for `GoogleIdentity`.
- The separate identity-link path must authenticate the currently signed-in student, require a verified SAGA account email and a cryptographically verified Google email matching it exactly, and enforce same-school identity-conflict checks.

### Pre-work plan — no code yet
1. Add a dedicated student-initiated Google identity link action in Profile / Account settings and an authenticated status endpoint.
2. Reuse the existing Google SSO client configuration and callback URI with the existing `openid email profile` scopes only. Do not add Drive, Chat, or other OAuth scopes.
3. Use independent signed OAuth state, nonce and PKCE cookies for this link flow. Require the same active student session at callback and reject account/email/tenant/Google-subject conflicts.
4. Upsert only the existing `GoogleIdentity` record and write a minimal SAGA audit event. Do **not** invoke Drive permission synchronization, connect student Drive, create Drive permissions, or change ACLs.
5. Add regression coverage for exact-email matching, same-school restriction, already-linked/conflicting Google identities, cancelled/expired OAuth state, and the absence of Drive scope/grant calls.
6. Update `ROADMAP.md`, this development log, and concise student instructions.

### Explicit exclusions
- No direct Drive grants or revocations; no public or inherited permission changes.
- No student Drive connection or student submission upload behavior changes.
- No bulk/backfill linking and no administrator impersonation.
- No Google OAuth scope expansion, Prisma migration, seed, Neon branch operation, or database migration.
- No Vercel Preview or Production deployment until the new flow passes CI and is reviewed.
- After release, students will link their own accounts; the FCU administrator must reload readiness and then select two eligible students for the still-separate one-file grant-only pilot.


---

## 2026-12-15 — Cycle 1 Phase 6: Student self-service Google identity linking (POST-WORK; HISTORICAL PRE-RELEASE SNAPSHOT)

**PR:** [#289 — Identity-only Google self-link for students](https://github.com/engrken/mysaga/pull/289) — subsequently merged; production deployment READY (see Production release entry at the top of this log).  
**Implementation head validated:** `cb42ed14710a24117367831a50d2eb8b81567b74`.  
**Pre-release implementation baseline:** `ebc2b9d5fa5606fd7ffc10c936533c3958dab0e0`; the current production baseline after the subsequent merge is `68e83f3ceacdf097458f2175a289c406ee1595d1` / deployment `dpl_6cVYG38J2Tx9t7Mkq53oxa9NwxQA`.

### Delivered
- Added a student-only Profile panel under **Account menu → Edit profile → Verified Google identity** with current status, masked linked address, and a self-service link action.
- Added authenticated same-school student identity status and OAuth initiation routes with account-scoped rate limiting.
- Added a dedicated identity-only OAuth state, nonce and PKCE path on the existing Google callback; it uses the existing callback URI/client and `openid email profile` scopes only.
- Callback requires the original, still-active same-school SAGA student session, a verified Google ID token, exact equality between the verified SAGA email and Google email, and conflict-free school-scoped stable Google subject.
- The action upserts only `GoogleIdentity` and a minimal `AuditEvent`.
- Deliberately does **not** invoke `syncStudentClassMaterialDrivePermissionsIfDue`, `syncStudentClassMaterialDrivePermissions`, a Drive upload connection flow, any Drive API request or any Drive permission grant. The identity link cannot expand access to other class files.
- Updated the administrator readiness and pilot UI to show students how to link their own identity, distinguish that from a Drive upload connection, and explain that identity linking alone does not grant file access.
- Updated `ROADMAP.md`, `docs/google-drive-access-rollout-runbook.md` and `docs/google-sign-in-setup.md`.
- Added `tests/google-identity-link.test.mjs` to the Google Drive test script and ESLint paths.

### Verification — implementation head `cb42ed1`
All five main-target GitHub Actions workflows passed:
- [Learning workspace regression](https://github.com/engrken/mysaga/actions/runs/49549520111) — passed: Prisma validation, LMS/Class Workspace navigation regressions, release manifest tests, TypeScript, lint and Next.js production compilation.
- [Google Chat integration validation](https://github.com/engrken/mysaga/actions/runs/49549520226) — passed: Prisma schema/baseline validation, Chat and Drive OAuth contract tests, TypeScript and full application build/test suite.
- [SAGA class messenger validation](https://github.com/engrken/mysaga/actions/runs/49549520217) — passed.
- [Dependency security](https://github.com/engrken/mysaga/actions/runs/49549520425) — passed.
- [Secret scan](https://github.com/engrken/mysaga/actions/runs/49549520151) — passed.

### Safety and release boundary
- Historical status at the time this pre-release implementation snapshot was recorded: not yet deployed and awaiting merge. PR #289 was subsequently merged and deployed; see the Production release entry at the start of this log.
- No Google Drive permission was created, updated or revoked. Existing six public grants and inherited permissions remain unchanged; both teacher-shared folders remain untouched.
- No Google OAuth scope change, Prisma migration/schema change, seed, Neon branch/database operation, Vercel Preview or Production deployment was performed.
- Student accounts must link their own Google identity after the feature is released. The FCU administrator can then refresh readiness and select exactly two eligible students for the already-deployed one-file pilot. A separate administrator-confirmed grant action and student/unrelated-account access verification remain required.
- App version/footer build remain unchanged; the next production deployment is reserved for the approved main-only release.

---

## 2026-12-17 — Cycle 2: Private R2 upload-URL telemetry (POST-WORK; exact-head CI pending)

**Tracking branch:** `feat/cycle2-student-r2-upload-telemetry-20261217`  
**Base:** Production `main` at `0ff8d1aff230956e01789afa200aaf56c086d65f`.  
**Implementation head at this entry:** `38a7f5ae4ac6f2b834f33f7e4144fa94a50410f2`.  
**Status:** The six-route implementation and regression-test changes are committed to the feature branch. This post-work entry supersedes the earlier pre-work status above; the earlier inventory and design constraints remain applicable. No merge or deployment is authorized or performed.

### Delivered

- Added six fixed event categories to `src/lib/portal-performance.ts`: student assignment upload URL, teacher activity attachment upload URL, LMS lesson upload URL, LMS quiz-response upload URL, Content Canvas image upload URL, and Class Chat attachment upload URL.
- Added `withPortalFileUploadUrlTelemetry`, which wraps each complete handler, captures the returned HTTP status, finalizes exactly once in `finally`, and records a sanitized 500/error event before rethrowing an unexpected exception.
- Each event uses only the fixed event label, random request ID, role category, outcome, HTTP status, total handler duration, and session/lookup/provider stage durations. No request-derived identity, tenant/class/record identifiers, filenames, MIME types, file sizes, object keys, URLs, signed URLs, provider responses or exception details are included.
- Integrated the wrapper into all six existing R2 presigned-PUT URL routes. The routes retain their current authorization, tenant/enrollment/attempt checks, publication/time-limit/grade gates, validation and size/count rules, rate limiting, object-key formats, response bodies/headers and URL expiry settings.
- Removed raw provider exception logging from all six upload handlers. Existing client-facing 503 messages/statuses are preserved; aggregate telemetry supplies the operational outcome.
- Instrumented only the Content Canvas POST upload path. Its existing DELETE cleanup handler remains outside the wrapper and retains its existing behavior.
- No new route, UI link, database query, database write, provider call, object-transfer confirmation, polling, retry, schema change, migration, seed, environment setting, storage configuration or OAuth scope was introduced.

### Regression coverage and pipeline inclusion

- Extended `tests/portal-file-delivery-observability.test.mjs` to verify the six event labels, role categories, allowlisted payload shape, stage timing fields, exactly-once completion, status/outcome for unexpected failures, redaction of exception details, route wrapper integration, absence of route-level raw provider logging, and unchanged Content Canvas DELETE boundary.
- Confirmed the existing `test:activity-attachments` script already runs this telemetry test using Node's experimental TypeScript stripping. The normal `test` and `build` scripts include `test:activity-attachments`; no duplicate test command or package-script change was needed.
- Confirmed the configured lint command already includes the six route directories, `src/lib/portal-performance.ts`, and the telemetry test.

### Validation and execution boundary

- A local checkout was attempted again with the feature branch but failed because the execution container could not resolve `github.com`. Consequently, local `npm ci`, `npm run type-check`, ESLint, targeted tests and `npm run build` have **not** been run and are not claimed as passing.
- GitHub Actions had no `push`-event runs for the feature head when checked. Open a draft PR to `main` to trigger the repository's applicable pull-request workflows and require exact-head CI before considering the milestone validated.
- The branch comparison at the time of implementation showed it ahead of `main` and zero commits behind. The final diff contains this log, the shared helper, six upload handlers and the telemetry regression test; `ROADMAP.md`, `package.json`, `package-lock.json`, release metadata and footer files are unchanged.
- Neon: no connection, query, write, DDL, migration, seed or branch operation.
- Vercel: no Preview or Production deployment, project setting or environment-variable change. The main-only deployment policy remains in force.
- Google Drive, Google Chat, R2 bucket configuration and billing: untouched.
- Package/release version, footer and build identifier: unchanged.

### Deferred handoff

- The five private R2 read/download paths and their raw provider exception logging remain a separate follow-up milestone; this change does not instrument or harden them.
- Production runtime sampling must distinguish URL issuance from the subsequent direct browser-to-R2 PUT. This telemetry does not prove that the upload completed or that the object exists.
- PR #320 remains a separate open draft for the roadmap/UI-UX documentation reconciliation. Reconcile the two `docs/DEV_LOG.md` additions before either documentation branch is merged; do not overwrite PR #320 or merge a stale roadmap snapshot.
- Stop after exact-head CI and review. Do not merge, bump the release version, or deploy until the owner explicitly approves the production release.

---

## 2026-12-17 — Cycle 2 R2 upload-URL telemetry: CI validation complete

**Validated implementation commit:** `a54ceebad76040141827aabc9a96bb39dfb249ec`  
**PR:** [#321 — Private R2 upload URL issuance telemetry](https://github.com/engrken/mysaga/pull/321)  
**Validation status:** All five applicable GitHub Actions workflows completed successfully on the validated implementation commit.

### Exact-head CI results

- **Learning workspace regression** — PASS (`50061647897`): Prisma schema validation; LMS/learning workspace and Class Workspace test suites; release-manifest/version tests; `tsc --noEmit`; ESLint; Next.js production compilation.
- **Google Chat integration validation** — PASS (`50061647932`): ISO workbook tests; Prisma schema and main-schema baseline verification; guarded billing migration tests in an isolated GitHub Actions PostgreSQL service; Google Chat OAuth and Google Drive contract tests; TypeScript; full `npm run build` test/build pipeline.
- **SAGA class messenger validation** — PASS (`50061647946`): Prisma validation; class/messenger, demo, and Google Chat tests; TypeScript; lint.
- **Dependency security** — PASS (`50061648030`): production dependency audit and email-verification regression test.
- **Secret scan** — PASS (`50061647902`): Gitleaks scan.

The new upload-URL telemetry tests passed in the Learning Workspace regression run. The CI databases above were ephemeral GitHub Actions PostgreSQL services; no Neon project, branch, or production database was accessed.

### Final implementation state

- The six existing R2 upload-URL handlers use the shared aggregate-only telemetry wrapper.
- Upload authorization, tenancy, eligibility gates, file validation and limits, rate limiting, object-key generation, signed URL expiry, and response contracts are preserved.
- The Content Canvas POST path is instrumented; its existing DELETE cleanup path remains outside the wrapper and unchanged.
- The six upload handlers no longer log raw provider exception details. Unexpected errors still finalize a sanitized telemetry event before being rethrown.
- Regression coverage verifies event labels and roles, allowlisted payload fields, timings, exactly-once completion, sanitized failures, route integration, and the Content Canvas DELETE boundary.
- No new endpoint, UI link, database operation, migration, provider API operation, environment setting, OAuth scope, version bump, release metadata update, footer change, or deployment was made.

### Release gate / coordination

PR #321 remains **open and draft**. All CI gates are green, but this milestone has not been merged or deployed. Do not merge, change the release version/footer, or deploy until the owner explicitly approves. No Vercel Preview or Production deployment has been created.

PR #320 remains a separate open draft that also edits `docs/DEV_LOG.md` and `ROADMAP.md`. Reconcile both development-log additions before either documentation branch is merged; neither draft has been merged or overwritten.

The five R2 private read/download routes and their raw provider-log cleanup remain the next separate follow-up milestone.

---

## 2026-12-17 — Vercel Production deployment gate

**Tracking branch:** `chore/manual-production-deploy-gate-20261217`  
**Base:** `main` at `5b9524055087e9e1849d16e86eb94fb7c1013925` (PR #320 documentation merge).  
**Change:** Set `git.deploymentEnabled.main` to `false` in `vercel.json`; retain the existing `"**": false` and `"qa-preview": false` rules.  
**Purpose:** A Git merge or push to `main` must no longer trigger an automatic Vercel Production build. Production releases will be created deliberately from a validated, exact `main` commit only after explicit release approval.

### Reason and production state

- PR #320 was documentation-only, but its merge to `main` triggered an automatic Vercel Production deployment. The unplanned deployment was rolled back.
- At the time of this entry, both `my.sagaportal.online` and `sagaportal.online` are confirmed to point to the previously approved Production deployment `dpl_Gu1rqbXRV7aMFp5eQQioPo3B9RW8` (commit `0ff8d1aff230956e01789afa200aaf56c086d65f`, version `0.60.0-beta.1`).
- The unplanned deployment `dpl_EozFAtnSJPXbNCkSchzw18ouRUxJ` remains in deployment history but is not assigned to either production domain.
- The change does not alter application source, runtime behavior, cron configuration, environment variables, domains, aliases, deployment protection, package metadata, footer version, or database state.

### Validation and release boundary

- Keep the no-preview policy intact: only explicitly named branches could deploy, and this change continues to disable them all.
- Merge this configuration change only after its PR checks pass. The new `main: false` rule is intended to prevent that merge from creating another Git-triggered Production deployment.
- After the gate is merged, PR #321 can be merged and PR #322 can be rebased/validated without an automatic Production deployment. Do not manually create a deployment as part of those merges.
- When both telemetry changes are merged and verified, stage the release from the exact `main` commit, run the agreed release checks, and promote/assign production traffic only after the owner explicitly approves that release.
- No local build is claimed for this configuration-only change. Repository CI is the validation source; no Vercel Preview/Production deployment, Neon operation, migration, seed, or environment-variable operation is part of this change.

### CI assertion alignment

- The first applicable Google Chat integration run exposed an existing assertion in `tests/google-chat-review.test.cjs` that required `git.deploymentEnabled.main === true`. That assertion encoded the prior automatic-deployment model and correctly failed against the new safeguard.
- Updated the existing test to require `main === false`, while continuing to assert that the catch-all branch rule and `qa-preview` remain disabled. This strengthens the regression gate for the new manual-only Production release policy; no test was removed or skipped.
- The updated test is covered by the Learning Workspace workflow's `tests/**` path filter as well as the Google Chat workflow. Re-run the applicable checks on the new exact PR head before merge.

---

## 2026-12-17 — PR #321 upload-URL telemetry restacked after manual Production gate

**PR:** [#321 — Private R2 upload URL issuance telemetry](https://github.com/engrken/mysaga/pull/321)  
**Updated base:** `main` at `1ed01e03dd0862a456ab059d027720ac6891e433` (PR #323 manual Production deployment gate).  
**Restacked application-code commit:** `b02191592ee998c1313c3c61490d46db2693821f`.  
**Status:** Application changes from validated PR #321 head `02333dbb01d307d03a738edadf22bd7b0aca7485` were copied as unchanged Git blobs onto the post-#323 main base. Exact-head CI is being rerun; the prior passing CI results are retained as historical validation of the earlier base, not substituted for the new-head checks.

### Restack and scope

- Rebased/restacked the six existing upload-URL route handlers, shared `src/lib/portal-performance.ts` helper, and `tests/portal-file-delivery-observability.test.mjs` without application-code edits.
- Preserved the merged #320 roadmap and #323 deployment-gate documentation from current main. Added this new handoff entry rather than reintroducing the stale feature-branch copy of `docs/DEV_LOG.md`.
- PR diff remains limited to the six upload-URL routes, shared telemetry helper, telemetry regression test, and development log. No `ROADMAP.md`, `vercel.json`, `tests/google-chat-review.test.cjs`, package/lockfile, Prisma schema/migration, release manifest, version or footer file is part of this PR's source diff.
- No upload endpoint, UI link, authorization rule, tenant/enrollment/attempt guard, validation or size/count limit, rate limit, object-key format, response contract, signed URL expiry, R2 provider call, database query/write, or Content Canvas DELETE behavior is intentionally changed by this restack.

### Production and validation boundary

- PR #323 is merged. Git-triggered Vercel deployments are disabled for all branches, including `main`; Preview deployments remain disabled.
- Following the #323 merge, no Vercel Production deployment was found for its merge commit, and both `my.sagaportal.online` and `sagaportal.online` remain assigned to the previously approved deployment `dpl_Gu1rqbXRV7aMFp5eQQioPo3B9RW8`.
- No Vercel deployment, Neon operation, database migration, seed, environment-variable change, package version bump, release-manifest update, or footer update was performed during this restack.
- Do not merge #321 until all five applicable GitHub Actions workflows pass on the new exact PR head. Only after #321 is merged should PR #322 be restacked and validated.
- The eventual combined Production release is a separate action and remains blocked pending explicit owner approval.

---

## 2026-12-17 — PR #322 private R2 read/download telemetry restacked after #321 merge

**PR:** [#322 — Private R2 read/download telemetry](https://github.com/engrken/mysaga/pull/322)  
**Updated base:** `main` at `d5ff4c1fe3b511466838fa86c8346d919b351d61` (PR #321 squash merge).  
**Restacked application-code commit:** `af943d309b5cf68e874675a6c0fc67a018469819`.  
**Status:** The stacked follow-up has been reduced to its own read/download scope on the now-current main. New-head CI is required; the previous all-green checks on the old stacked head are historical and do not replace validation of this restack.

### Five existing read/download routes

1. `src/app/api/activities/materials/download/route.ts` — class activity materials, signed GET and inline PDF/DOCX range response.2. `src/app/api/lms/lesson-attachments/[id]/download/route.ts` — lesson attachment download/inline preview with existing tenant, enrollment, publication, preview/lock and prerequisite checks.
3. `src/app/api/lms/quiz-responses/download/route.ts` — quiz response attachment with existing attempt/question/saved-key association checks before signing.
4. `src/app/api/class-chats/[subjectId]/messages/[messageId]/attachment/route.ts` — Class Chat attachment with existing access, throttle and message/object-key association checks.
5. `src/app/api/content-images/[id]/route.ts` — private Content Canvas image retrieval for saved images and teacher-owned draft image keys.

### Implementation retained

- Five fixed file-delivery telemetry categories and an exactly-once wrapper cover normal returns and unexpected exceptions.
- Repeated lookup/provider stage timings accumulate within a request. Content Canvas measurement includes its existing R2 HEAD/GET work and server-side byte buffering, not completion of the client's subsequent network transfer.- Raw provider exception-object logging is removed from these five handlers; existing client-facing response text/status is preserved.
- Regression coverage covers route/event mapping, role and payload allowlisting, redaction, exactly-once finalization, repeated-stage accumulation and access/response boundaries.
- Added the existing class-material download route to the configured ESLint target.

### Rebase scope and verification

- The original stacked PR also showed six upload URL routes because it inherited PR #321. Those six upload route changes are already on main through #321 and are deliberately excluded from this PR's new diff.
- Carried only the five download routes, `src/lib/portal-performance.ts`, `tests/portal-file-delivery-observability.test.mjs`, and `package.json` (the one `lint` command addition) from the stacked implementation.
- Confirmed `package.json` differs from current main only in `scripts.lint`; no dependency, version, other script or lockfile change is included.
- Preserved the current main `ROADMAP.md`, deployment gate, #321 code, and existing `docs/DEV_LOG.md` history. This restack did not copy the stale feature-branch development-log snapshot.
- No new endpoint/UI link, database query/write, schema/migration, seed, OAuth scope, provider permission, R2 request/retry/polling or storage configuration is introduced.
- Existing authorization, tenant/enrollment/publication/prerequisite, quiz attempt/saved-key, Class Chat throttle, Content Canvas draft ownership, PDF range, content-type/length, headers, redirects and signed URL expiry policies remain in scope for regression checks; do not broaden or weaken them.
- PR #321 was merged as `d5ff4c1fe3b511466838fa86c8346d919b351d61`; PR #323 established Git deployment disabled for every branch. No Production deployment was created for either merge. Both production domains remain on the previously approved deployment `dpl_Gu1rqbXRV7aMFp5eQQioPo3B9RW8`.
- No Neon operation, Vercel Preview/Production deployment, environment change, package dependency/release version, release manifest, footer or build identifier update occurred during this restack.
- Re-run all five relevant GitHub Actions workflows on the exact updated PR head before merge. The eventual combined Production release is separate and remains blocked pending explicit owner approval.


---

## 2026-12-18 — Consolidated private R2 telemetry release candidate

**Release candidate:** SAGA `0.60.0-beta.2`  
**Validated source before this release-preparation PR:** `main` at `df577dc25d1eb35c14afd47105f678a9a913ec06`.  
**Included merged work:** PR #321 (six private R2 upload-URL issuance routes), PR #322 (five private R2 read/download or image-retrieval routes), and PR #323 (manual Vercel deployment gate).

### Release metadata and regression coverage

- Advanced the beta fix iteration from `0.60.0-beta.1` to `0.60.0-beta.2` using the repository's existing fix-release policy. Updated `package.json`, both version fields in `package-lock.json`, and the first entry in `src/data/releases.json` together.
- The release note describes the six upload-URL handlers and five read/download/image-retrieval routes. It does not claim that URL issuance proves a browser upload or download completed.
- The shared footer derives its displayed version from `package.json` and its build identifier from Vercel's commit SHA; no footer component change is required.
- Reconciled the current roadmap state: #321/#322 are merged, their code is on `main`, and neither is in Production until this intentional release is deployed. Older PR status entries in this log are retained as chronological records.

### Exact-head validation evidence

- PR #322 head `5744b7ff5caf53cdc4f564e650584e31fd580282` passed all five applicable GitHub Actions workflows: Learning Workspace regression (`50089147261`), Google Chat integration (`50089147364`), SAGA Class Messenger (`50089147438`), Dependency Security (`50089147341`), and Secret Scan (`50089147476`). That PR head contains the combined #321/#322 application code.
- The squash merge `df577dc25d1eb35c14afd47105f678a9a913ec06` then passed its two push-triggered workflows: Dependency Security (`50178360283`) and Secret Scan (`50178360294`). The full functional/test/build workflows passed on the exact pre-merge PR head; they are not misrepresented as push runs on the squash SHA.
- Local checkout/build execution remains unavailable in this environment because GitHub DNS resolution failed during prior attempts. No local TypeScript, ESLint or Next.js build is claimed; the exact-head GitHub Actions results are the validation evidence.

### Production boundary and rollback

- Vercel project `faculty-grade-portal` uses Node.js `24.x`. `vercel.json` disables Git-triggered deployment for `**`, `main` and `qa-preview`; no automatic build or Preview deployment is allowed from these merges.
- Vercel's alias records confirm `my.sagaportal.online` and `sagaportal.online` still resolve to the approved Production deployment `dpl_Gu1rqbXRV7aMFp5eQQioPo3B9RW8` (commit `0ff8d1aff230956e01789afa200aaf56c086d65f`, SAGA `0.60.0-beta.1`). The later documentation-triggered deployment `dpl_EozFAtnSJPXbNCkSchzw18ouRUxJ` has no custom-domain aliases.
- Keep `dpl_Gu1rqbXRV7aMFp5eQQioPo3B9RW8` as the explicit rollback target until the new release has passed production smoke and error checks.
- No Neon branch/database operation, query, DDL, migration, seed, environment-variable change, OAuth scope change, Google Drive permission change, R2 bucket setting change, or Vercel project-setting/domain change is part of this release preparation.
- At this entry, the release PR is not yet merged and no new Vercel deployment has been created or promoted. After exact-head checks pass, build only the reviewed `main` commit once; verify the deployment and both custom-domain aliases before closing the release.


---

## 2026-12-18 — SAGA `0.60.0-beta.2` Production release completed

**Release PR:** #324 — merged.  
**Source:** `engrken/mysaga` `main` at `e98fa294af8a077383feafad1175dccb91eabdb6`.  
**Vercel project:** `faculty-grade-portal` (`prj_g36aPe1eiSyh6yIkjrJv28tiMgE9`).  
**Production deployment:** `dpl_5L5RveYBzfQ4KPrs4G7F6ZU42CTj` — `READY`, target `production`, build `bld_7f0snwyw7`, region `iad1`.

### Release content

- Released SAGA `0.60.0-beta.2`, with `package.json`, both root package-lock version fields, and `src/data/releases.json` aligned. The shared footer reads the package version and Vercel commit SHA dynamically; no component-specific footer change was needed.
- Includes PR #321's privacy-safe telemetry for six existing R2 upload-URL handlers and PR #322's read/download telemetry and provider-log hardening for five existing R2 read/image retrieval routes. No endpoint, database schema, migration, storage configuration or OAuth scope was added.
- Existing tenant, enrollment, publication, attempt, ownership, throttling, response, byte-range and signed-URL-expiry boundaries are retained. Telemetry remains allowlisted and excludes personal, tenant, class, file, object-key, URL and raw provider-exception details.

### CI and build verification

- Exact PR #324 head `d7ee2ebeb95b1fe3a5149d35eff605d92c275c95` passed all five workflows: Learning Workspace regression (`50179389879`), Google Chat integration (`50179389861`), SAGA Class Messenger (`50179389962`), Dependency Security (`50179389925`), and Secret Scan (`50179389866`). This exact head included release-manifest/version regression, TypeScript, ESLint, and Next.js production compile checks.
- The squash merge SHA `e98fa294af8a077383feafad1175dccb91eabdb6` passed post-merge Dependency Security (`50179770556`) and Secret Scan (`50179770536`).
- Vercel cloned `main` at the exact merge SHA, restored the prior build cache, generated Prisma Client 7.10.1, ran the package's full `npm run build` test/lint/Next.js production build pipeline, and reported `Build Completed in /vercel/output [59s]` before the deployment reached `READY`.
- The new R2 telemetry regression suite passed all 10 tests with zero failures during the Vercel build. The Next.js compiler reported successful optimized compilation and TypeScript stage.
- Build output showed existing npm configuration warnings for `cache-dir` and `allowScripts`, plus the Prisma update notice. They did not fail the build and no dependency changes were made to address them.

### Promotion and routing

- `request_promote` promoted the verified READY deployment. Vercel's alias inventory confirms `my.sagaportal.online` and `sagaportal.online` both resolve to `dpl_5L5RveYBzfQ4KPrs4G7F6ZU42CTj`.
- The earlier release `dpl_Gu1rqbXRV7aMFp5eQQioPo3B9RW8` (commit `0ff8d1aff230956e01789afa200aaf56c086d65f`, version `0.60.0-beta.1`) is retained as the rollback target.
- The Git deployment safeguard remains active in `vercel.json`: `**`, `main`, and `qa-preview` are all false. This release used one deliberate Production build and promotion; PR merges did not create Preview or Production deployments.

### Post-deployment observations and limits

- Vercel runtime error aggregation returned no error clusters in the checked one-hour window. A deployment-scoped `error`/`fatal` log query for the most recent 15 minutes returned no records. These empty results do not prove zero requests or broad user acceptance.
- An HTTP/browser-level smoke request could not be completed from this execution environment: its DNS resolver could not resolve either custom domain, and the available web fetcher also reported the URLs inaccessible. The Vercel control plane alias mapping is verified, but end-user reachability from an independent browser remains unconfirmed here.
- The owner-controlled teacher/student account-level acceptance checklist, bounded billing/invoice smoke test, representative STUDENT/TEACHER telemetry sampling, and legacy Google Drive permission revocation remain separate gates; this release did not mark them complete.
- No Neon production query or operation, branch creation, DDL, migration, seed, environment-variable change, OAuth-scope change, Google Drive ACL mutation, R2 bucket setting change or Vercel project/domain setting mutation was performed. CI PostgreSQL services were isolated workflow containers only.


---

## 2026-12-19 — PR #334 mobile viewport and keyboard-focus follow-up

**PR:** [#334 — Native Portal Chat, separated announcements and Google Chat management](https://github.com/engrken/mysaga/pull/334)  
**Branch:** `feat/school-announcements-portal-chat-google-space-20261218`  
**Base:** `main` at `91199f88059d219d6d6f74f1b54f03ab87df73f2`.  
**Verified application/test head:** `a2732f9678ebde37980238f4f717ea2aca45049b`.  
**Status:** PR remains open, draft, mergeable, unmerged and undeployed.

### Mobile layout and accessibility refinements

- Constrained the Portal Chat messenger panel against the available dynamic viewport at the mobile breakpoints. At widths up to 760 CSS pixels, the panel uses `100dvh - 255px`; at widths up to 420 CSS pixels, it uses `100dvh - 235px`. The `min-height: min(...)` and `max-height` rules prevent the previous fixed minimum from forcing the conversation beyond a short mobile viewport.
- Added focus management when opening a conversation: keyboard/screen-reader focus moves to the conversation heading, which is programmatically focusable.
- On Back, focus returns to the previously selected class button when that control remains mounted. This avoids leaving keyboard focus inside a class list that is hidden by the mobile thread view.
- Removed the viewport-width early return from the focus effect so the transition also behaves when a user opens a conversation on desktop and subsequently resizes into the mobile layout.
- Added targeted messenger regression assertions for the focus refs/effect, focusable conversation heading, class-button ref capture, and both viewport-height clamp rules.

### Exact-head CI evidence

All five required GitHub Actions passed on the application/test head `a2732f9678ebde37980238f4f717ea2aca45049b`:

- Learning Workspace Regression — `50424529947`
- SAGA Class Messenger Validation — `50424529803`
- Google Chat Integration Validation — `50424529791`
- Dependency Security — `50424529792`
- Secret Scan — `50424529802`

The Google Chat integration run completed successfully after its full application build and test-suite job. These checks verify CI assertions, TypeScript/lint and build/test stages defined by the workflows; they do not substitute for a rendered browser/device review at real desktop, tablet and mobile breakpoints.

### Remaining gates and release boundary

- Complete the rendered browser/device layout and accessibility review as part of developer technical QA before merge. Formal authenticated teacher/student/user acceptance remains consolidated after all planned implementations are complete, not a per-feature gate.
- Preserve the tenant/class authorization, private R2 attachment ownership and retrieval, migration-compatibility, OAuth-scope cleanup, and no-polling/request-budget gates already documented in PR #334.
- No Production Neon query, DDL, migration, seed, data cleanup, branch creation, environment/OAuth change, Vercel Preview or Production deployment, release-version/footer update, or public-access change was performed.
- Keep PR #334 in draft. No merge or deployment is authorized by the green CI result alone.


---

## 2026-12-19 — PR #334 production-rollout hardening checkpoint

**PR:** [#334 — Native Portal Chat, separated announcements and Google Chat management](https://github.com/engrken/mysaga/pull/334)  
**Branch:** `feat/school-announcements-portal-chat-google-space-20261218`  
**Base:** `main` at `91199f88059d219d6d6f74f1b54f03ab87df73f2`.  
**Checkpoint before this hardening batch:** `5d03f534b7d53c80734ef1994a4c0ae3d3a64364`.  
**Status:** Open draft, mergeable, unmerged, not deployed. Final validation on the next combined commit is pending.

### Production isolation added

- Added a shared default-deny communications gate. It requires exact `SAGA_COMMUNICATIONS_UAT_ENABLED=true`, non-empty internal school/user ID allowlists, an eligible TEACHER/STUDENT role and an exact school + user match. Demo accounts are excluded.
- In Vercel, the gate activates only when `VERCEL_ENV=production`; Preview/Development remain disabled even if variables are accidentally configured.
- Protected server-rendered communication routes, direct page links, Portal/mobile navigation, class-chat authorization, Portal Chat and School Announcements APIs, Google Chat Space/OAuth routes, and background invitation/provisioning helpers.
- Normal class creation remains usable when the feature is dormant, but automatic Google Chat Space creation is skipped outside the allowlisted UAT cohort.
- Automated Google Chat invitations require both the class teacher and student to be allowlisted in the same school. The roster summary and sync query are bounded to the approved student account IDs, so non-UAT classmates are not counted as invitation failures or pending.
- Added six focused UAT gate regression tests for default-off configuration, exact school/user matching, role/demo exclusion, Vercel environment denial, protected entry points, and external Google Chat side-effect guards.

### CI findings and corrections

- The first hardening run caught a stale public-demo assertion that still expected the old demo-only class-list early return. The assertion was updated to verify the stronger UAT 404 guard.
- TypeScript then identified nullable-session narrowing in the shared class-chat access helper and a missing UAT-helper import in the Google Chat Space list route. Both were corrected without changing the access policy.
- The first lint run exposed that the added changed-file lint target had included the legacy `Portal.tsx` shell, mobile navigation and a broad Google Chat API directory, which pulled in unrelated existing lint findings. The target is being narrowed to the exact changed server routes and test files; UI entry-point gating remains covered by regression assertions and application type-checking.
- All five workflows must be green on the final combined head. Prior green results on `a2732f9` do not validate the later UAT hardening.

### Release and operational boundaries

- Code should be deployed with the UAT gate disabled. Production activation/deactivation requires a new deliberate deployment because Vercel environment-variable edits apply to new deployments only.
- Before UAT, reconcile existing external Google Chat Space members; hiding SAGA access does not revoke direct access in Google Chat.
- Before migration, audit and clear legacy student Chat connection rows under separate approval; verify teacher connections with retired message scopes and complete only the separately approved grant-cleanup/reconnect process. Avoid project-wide Google grant revocation that could invalidate Drive access.
- No Production database read/write, migration, OAuth grant mutation, environment-variable edit, Vercel Preview/Production deployment, release-version/footer bump, external membership cleanup, or Neon branch operation was performed.
- Do not merge or deploy until exact-head CI is green and developer browser/device, tenant, R2, migration and rollback reviews are complete. Formal authenticated teacher/student acceptance remains one consolidated phase after implementation is complete.


---

## 2026-12-19 — PR #334 final exact-head CI and Production preflight checkpoint

**PR:** [#334 — Native Portal Chat, separated announcements and Google Chat management](https://github.com/engrken/mysaga/pull/334)  
**Branch:** `feat/school-announcements-portal-chat-google-space-20261218`  
**Base `main`:** `91199f88059d219d6d6f74f1b54f03ab87df73f2`  
**Final application/test head:** `2181e2ff6113bb433b1a2244b03767c2654df7a1`  
**Status:** Open draft, mergeable, unmerged and not deployed.

### Final exact-head validation

All five required GitHub Actions passed on the final application/test head:

| Workflow | Run | Result |
|---|---:|---|
| Learning Workspace Regression | `50428196670` | PASS |
| SAGA Class Messenger Validation | `50428196665` | PASS |
| Google Chat Integration Validation | `50428196683` | PASS |
| Dependency Security | `50428196705` | PASS |
| Secret Scan | `50428196662` | PASS |

The Google Chat integration workflow completed Prisma schema validation, isolated PostgreSQL validation of the Class Chats/School Announcements migration and guarded billing migration, OAuth scope-contract tests, Google Drive/Learning upload contract tests, TypeScript, and the complete application build/test suite. The Class Messenger workflow completed class/messenger regression tests (including the communications UAT gate tests), public demo simulation, Google Chat regression, TypeScript and affected-file lint. Each of the five jobs completed successfully with no failed steps.

### Final UAT gate behavior

- Communications remain default-deny unless `SAGA_COMMUNICATIONS_UAT_ENABLED` is the exact string `true`, both internal School/User allowlists are non-empty, the signed-in account is a non-demo TEACHER/STUDENT, and the account's own school ID and user ID are exact matches.
- Runtime activation additionally requires both Vercel system environment values: `VERCEL=1` and `VERCEL_ENV=production`. Local runtime, Preview, Development and any unconfigured environment stay disabled even when SAGA feature variables are accidentally populated.
- The UAT gate protects server pages/deep links, desktop/mobile navigation, Portal Chat and School Announcements APIs, class-chat attachment/message access, Google Chat OAuth/Space APIs, class-creation auto-provisioning and background membership callbacks.
- Google Chat invites and roster counts/queues are limited to approved UAT student IDs; the teacher must also be allowlisted in that school.
- The deployment runbook requires Vercel's **Automatically expose System Environment Variables** option to be confirmed before activation. Environment variable edits take effect only in a new deployment; both UAT activation and deactivation therefore require a new deliberate Production deployment from an approved exact `main` commit.

### Read-only Production baseline inspection

- Identified the connected Vercel project as `faculty-grade-portal` (repository `engrken/mysaga`).
- Latest Production deployment is `dpl_51AdFsv53SsYd6oAQ9msUHgdANPy`, state `READY`, sourced from `main` commit `e65b4f28771f41f3fc17e79a4cec3f490e8509a5`.
- Prior READY Production rollback candidate `dpl_5L5RveYBzfQ4KPrs4G7F6ZU42CTj` is retained at `e98fa294af8a077383feafad1175dccb91eabdb6`.
- The project has both `my.sagaportal.online` and `sagaportal.online` aliases (along with its Vercel hostnames).
- Environment-variable metadata was queried read-only with decryption disabled, but the API returned a truncated list. Do not infer whether the three communications UAT variables are present/absent from that truncated response. System-variable exposure was not independently confirmed. No secret value was decrypted or changed.
- No Vercel deployment was created/promoted/rolled back; no domain, project, system-environment-variable setting, or feature environment variable was changed.

### Remaining release gates

- Rendered developer QA at desktop, tablet and mobile sizes, including keyboard/screen-reader focus, short viewport behavior, actual teacher/student sessions, tenant and cross-class denial, attachments, and announcements.
- Read-only Production audit of legacy `GoogleChatStudentConnection` rows and teacher OAuth records, followed by separately approved provider grant cleanup/reconnect. The migration is guarded and aborts while legacy student connection rows remain.
- Reconcile any existing external Google Chat Space membership for proposed UAT classes; the SAGA allowlist does not revoke direct access through Google Chat itself.
- Confirm a recovery backup and get explicit approval for Production `prisma migrate deploy` against the exact validated `main` commit.
- Merge and Production deployment require separate approval. Keep the initial application deployment with the communications UAT switch off. Activate/deactivate only using a new manual Production deployment after configuring/clearing the exact allowlists.
- Formal authenticated teacher/student acceptance remains a single consolidated phase after all planned implementations are complete and before final release.

No Production database access, migration, data cleanup, OAuth grant change, external Google Chat member change, Vercel environment mutation, Preview or Production deployment, release/version/footer bump, Neon branch creation, or query/seed/index operation was performed.

---

## 2026-12-19 — PR #334 all-user Production feedback rollout correction

**PR:** [#334 — Native Portal Chat, separated announcements and Google Chat management](https://github.com/engrken/mysaga/pull/334)  
**Branch:** `feat/school-announcements-portal-chat-google-space-20261218`  
**Base `main`:** `91199f88059d219d6d6f74f1b54f03ab87df73f2`  
**Application/test head:** `2a76a998ebe77d46a3f573c1dd7315c74654f922`  
**Status:** PR remains open, draft, mergeable, unmerged and undeployed.

### Owner decision and rollout correction

- Supersedes the earlier cohort-gated approach documented above. The owner explicitly requested that all regular authenticated SAGA teachers and students can participate in Production UAT and provide feedback on the first approved deployment.
- Removed the communications default-deny feature helper, Vercel runtime gate, user-ID and school-ID allowlists, and delayed activation workflow. Deleted the old helper and its UAT-specific test.
- Exposed Portal Chat, School Announcements and optional Google Chat management to all eligible non-demo teacher/student accounts after the reviewed Production deployment. No `SAGA_COMMUNICATIONS_UAT_*` environment configuration or second activation deployment is required.
- Retained server authorization: every request uses the authenticated session's school, teachers are restricted to owned classes, students need matching same-school enrollment, school announcements remain tenant-scoped, and private message/attachment operations resolve class access on the server.
- Demo users remain outside live communication screens and APIs. Since `isDemo` is a signed-session value and not a Prisma User column, background Google Chat helpers exclude the actual reserved `DEMO_SCHOOL_ID` rather than querying a non-existent database field.
- Expanded optional Google Chat roster sync from an allowlisted cohort to the teacher-owned class roster. Invitations remain limited to active, verified, same-school enrolled students with a linked Google identity and approved Space/membership OAuth scopes. Google Chat remains separate from native SAGA messages.

### Exact application/test-head validation

All five required GitHub Actions passed on application/test head `2a76a998ebe77d46a3f573c1dd7315c74654f922`:

| Workflow | Run | Result |
|---|---:|---|
| Learning Workspace Regression | `50431503591` | PASS |
| SAGA Class Messenger Validation | `50431503634` | PASS |
| Google Chat Integration Validation | `50431503673` | PASS |
| Dependency Security | `50431503632` | PASS |
| Secret Scan | `50431503594` | PASS |

The first all-user CI attempt exposed stale tests expecting the previous UAT 404 and cohort wording, which were updated to verify demo denial and complete class-roster copy. The following TypeScript run exposed attempts to query `isDemo` as a persisted Prisma field and corresponding invalid nested filters; these were replaced with the actual demo-school identity boundary. The passing Learning Workspace and Class Messenger runs include TypeScript, navigation/messenger regressions, and lint; the Google Chat integration run completed schema/migration checks, OAuth/Drive contracts, TypeScript and the complete application build/test suite.

The runbook was corrected to describe the all-user rollout and its security boundaries. It also records an important feedback-channel limitation: the existing reusable `FeedbackDialog` presents action success/error messages and is not a structured user-feedback submission form. The rollout announcement must therefore identify the school/operator support contact for reports; a dedicated in-app feedback intake is not delivered by PR #334.

### Remaining release and operational gates

- Complete rendered developer QA at desktop, tablet and mobile, including keyboard/screen-reader focus, short viewport behavior, real teacher/student accounts, same-school and cross-class denials, private attachment upload/retrieval and announcements.
- Complete read-only Production audit of legacy `GoogleChatStudentConnection` rows and teacher Google Chat connections with retired message scopes. The migration must not be forced past its legacy-record precondition.
- Reconcile existing external Google Chat Space membership through the owning teacher; removing a SAGA link does not revoke direct provider membership. Avoid project-wide Google OAuth revocation that may affect SAGA Drive.
- Confirm a current recovery backup and obtain separate approval for Production `prisma migrate deploy` against the exact reviewed `main` commit.
- Keep merge, migration and Production deployment separately approved. No Production database operation, migration, seed, environment change, OAuth grant mutation, Google Chat membership mutation, Vercel deployment or Neon branch operation was performed by this change.

---

## 2026-12-19 — PR #334 all-user exact-head validation follow-up

**PR:** [#334 — Native Portal Chat, separated announcements and Google Chat management](https://github.com/engrken/mysaga/pull/334)  
**Validated application/test head:** `fcdc9258fb1b453d006ca53ae36cba87b04c95e2`  
**PR status:** Open draft, mergeable, unmerged and undeployed.

All five required workflows passed on the validated application/test head:

| Workflow | Run | Result |
|---|---:|---|
| Learning Workspace Regression | `50431982496` | PASS |
| SAGA Class Messenger Validation | `50431982451` | PASS |
| Google Chat Integration Validation | `50431982549` | PASS |
| Dependency Security | `50431982506` | PASS |
| Secret Scan | `50431982498` | PASS |

The additional `tests/communications-access-runner.mjs` assertion checks that communications UAT variables and the old cohort-specific test runner are absent from package scripts and required CI workflows. This follow-up changes documentation only; it records the successful application/test head above and does not change runtime behavior.

The all-user rollout remains the release target: all regular authenticated teacher/student accounts in their own school can use the communications features on the first approved Production deployment, while demo-school users remain isolated. A dedicated user-feedback submission form is not part of PR #334; the release announcement must provide the designated school/operator support contact. No Production migration, environment mutation, OAuth grant cleanup, external Space membership change, merge or deployment has been performed.


## Production deployment update — 2026-12-19

- PR #334 was squash-merged to `main` as `224a8073416f647d9b53f0a0eb5cbb2f1be23609`.
- Production deployment `dpl_5ZC1zXZ7xCWpJ1pFr26AGK6Jsrrt` is `READY` on Vercel, sourced from the exact merged `main` commit. Production aliases verified on the deployment: `my.sagaportal.online` and `sagaportal.online` (plus the existing Vercel hostnames). No alias error reported.
- Recovery snapshot created before schema change: `pre-saga-communications-release-2026-12-19` (`snap-flat-paper-b3kxh6u6`).
- Reviewed migration `20261218180000_school_announcements_native_chat` applied transactionally after confirming `GoogleChatStudentConnection` contained zero rows. The recorded Prisma checksum is `a26e01b3c780cffeb8c09771d614bd8c42175a72a23a1bfeb9aa0fa4fa4e8879`; the migration ledger row, `SchoolAnnouncement` table, indexes and foreign keys were verified. The empty legacy student-connection table was removed; teacher connection rows and external Space memberships were not modified.
- All five PR workflows passed on the exact PR head. Post-merge Dependency Security and Secret Scan also passed. The Vercel build completed the repository test suite, lint, Next.js compilation and TypeScript validation successfully.
- Initial Vercel runtime error/fatal log query (first 15 minutes) returned no matching entries. Authenticated browser/device smoke tests with real teacher and student sessions remain outstanding; this tooling session could not complete those signed-in UI checks.
- Production audit found two existing teacher Google Chat connections still carrying the retired `chat.messages.create` scope. The release keeps those integrations fail-closed until each affected teacher removes the legacy SAGA grant and reconnects with the approved Space-management scopes. Do not revoke the project-wide Google grant as routine cleanup because that can affect SAGA Drive access. No external Google Chat membership reconciliation or mutation was performed.
- The rollout is available to all regular authenticated teachers and students; there is no cohort allowlist or delayed activation gate. The existing FeedbackDialog is not a written feedback intake form, so the runbook's designated support contact remains the written-feedback path until a dedicated intake form is implemented.

---

## 2026-12-20 — Live Quiz controlled Production pilot release preparation (exact-head CI passed)

**PR:** [#337 — SAGA Live Quiz engine, refreshed main baseline](https://github.com/engrken/mysaga/pull/337)  
**Branch:** `feature/live-quiz-engine-20261220`  
**Base:** `main` at `1e50b7aa1861353db73d9e3d546e3ef64a6c603d` at branch creation.

### Recovery and implementation

- Original PR #224 had drifted 215 commits behind current main and was not mergeable. It was closed as superseded; do not merge or revive that branch.
- Recreated the Live Quiz feature from current main without bringing across unrelated historical changes. PR #337 is the main-only release path; the exact code commit passed all four required workflows.
- Ported the isolated session/participant/answer/event/outbox schema, authenticated teacher and student APIs, host/player UI, keyed HMAC six-digit join PINs, IndexedDB answer queue, safe event projections, PostgreSQL replay fallback and optional Upstash REST wake-up transport.
- Added a new additive migration directory `20261220000100_live_quiz_foundation`, dedicated tests and a disposable PostgreSQL 16 GitHub Actions workflow.
- Reconciled only Live Quiz relations into the latest Prisma schema. Preserved current School Announcements, Portal Chat, Google Drive and related schema; did not reintroduce retired `GoogleChatStudentConnection` records.
- Preserved release version `0.60.0-beta.3`, main build/test aggregators, and no build-time Production migration hook. The exact-head LMS regression, type-check, lint and Next production build all passed.

### Guardrails and remaining gates

- `SAGA_LIVE_QUIZ_ENABLED=false` and `NEXT_PUBLIC_SAGA_LIVE_QUIZ_UI_ENABLED=false` remain the defaults. No Production secret, Upstash credential, scheduler, Vercel Preview/Production deployment, Neon migration or other Neon operation was performed.
- Current tests validate modules, policy and route wiring, API contracts, PostgreSQL locking/outbox persistence, and mocked provider behavior. They do not constitute authenticated HTTP/browser E2E or prove real provider fan-out.
- Keep PR #337 in draft until exact-head CI is green and the remaining authenticated E2E, live provider/reconnect, operator dead-letter recovery, question/manual-review coverage, abandoned-session cleanup, mobile/accessibility/load testing and pilot/rollback gates are completed.

### CI trigger hygiene follow-up — 20 December 2026

- The Google Chat integration workflow originally had no pull-request path filter, so unrelated Live Quiz changes triggered its full Google OAuth/Drive, schema, TypeScript and build checks. Added scoped paths for Google Chat/Drive routes, libraries, tests and related migrations.
- The Class Messenger workflow also treated any Prisma migration and any package manifest edit as a reason to run; replaced those broad patterns with specific Chat/announcements migration patterns.
- Kept the Learning Workspace regression and dedicated Live Quiz PostgreSQL checks for this PR. Previously queued Chat/Class Messenger runs could not be canceled through the available GitHub action controls; subsequent Live Quiz-only updates are now filtered out.


## 2026-12-20 — Production migration and bounded pilot controls

- Vercel Production target is project `faculty-grade-portal` linked to `engrken/mysaga`; latest Production deployment was `1e50b7aa1861353db73d9e3d546e3ef64a6c603d`.
- Neon Production is project `mysaga-db`, default branch `main` in `aws-ap-southeast-1`. The Live Quiz tables/types were absent at audit time.
- A fresh manual Neon snapshot was rejected because the project snapshot limit is reached. The existing 19 December snapshot is preserved; the migration is additive only and will be applied as one transaction with its Prisma ledger checksum.
- Production server runtime is explicitly false. The public UI flag and pilot teacher allowlist are not configured; the HMAC key is not present. Do not enable controls until exactly one teacher account ID is confirmed.
- Six active teacher accounts across four schools exist; no account was selected or allowlisted without confirmation.
- Initial Production `SAGA_LIVE_QUIZ_MAX_PARTICIPANTS` override is five while the fallback SSE transport polls PostgreSQL and Upstash is unconfigured.
- Accepted first-class gaps: no complete authenticated HTTP/browser E2E, no proven multi-instance Upstash, no scheduled dead-letter operator workflow, manual abandoned-session cleanup, four supported question types only, limited leaderboard paging, and incomplete device/accessibility/load validation.
- Keep live scores separate from academic grades. No routine package version bump or Vercel preview deploy.


## 2026-12-20 — Live Quiz Neon Production migration applied

- The additive migration `20261220000100_live_quiz_foundation` was applied atomically to Neon Production project `mysaga-db`, default branch `main`.
- Prisma ledger checksum: `2e413b18ced50e64bafe7331e60182081efdea467258cc8e9f636ac2e2cf19af`; `applied_steps_count=39`; `rolled_back_at=NULL`.
- Post-checks confirmed all six Live Quiz tables, all four enum types and the expected foreign-key/check constraints. `LmsLiveQuizSession` is empty; no pilot data exists.
- A new manual recovery snapshot was rejected by Neon because the project's snapshot limit is reached. The existing 19 December manual snapshot was preserved; the migration was additive-only and executed in a single transaction with its ledger row.
- Production Vercel env: a new 48-byte server-only HMAC secret is stored; `SAGA_LIVE_QUIZ_MAX_PARTICIPANTS=5`; `SAGA_LIVE_QUIZ_PILOT_TEACHER_IDS` is a non-matching temporary placeholder; `SAGA_LIVE_QUIZ_ENABLED=false`; `NEXT_PUBLIC_SAGA_LIVE_QUIZ_UI_ENABLED=false`.
- Six active teachers across four schools were found. No teacher was guessed or allowlisted; the exact pilot account ID still requires confirmation.
- The main-only app deployment is the next release step. Do not enable the UI/runtime until the allowlist is replaced with exactly one confirmed teacher ID and a new build is created.


## 2026-12-20 — Live Quiz all-user access correction

**Owner decision:** Live Quiz must be available to all eligible SAGA teachers and students, not only a selected teacher/account cohort.

- Removed the server-side `SAGA_LIVE_QUIZ_PILOT_TEACHER_IDS` dependency and all pilot-membership checks from session creation, host controls, student PIN join, answers, heartbeat, event replay, leaderboard and feedback.
- Removed the dependent student-session `pilotTeacherAllowed` policy input. The access resolver now uses role, demo status, school consistency, active class enrollment and participant state.
- Preserved the security model: non-demo authenticated teachers may host only their own supported published class quizzes; non-demo students may join only with a valid PIN and same-school class enrollment; only existing joined students may perform participant actions; class/session ownership, school tenancy, rate limits, safe event payloads, PIN secrecy and grade separation remain enforced.
- Made the teacher/student LMS entry panel describe Live Quiz as available instead of invitation-only/in-development. Updated access tests to cover ordinary teacher ownership and student enrollment without any account allowlist.
- Changed the initial participant ceiling from five to 25 per session (hard ceiling 100). This is a resource boundary while database-polled SSE is the fallback; it is not a cohort restriction. Upstash is not configured and polling/load behavior remains a known limitation.
- The Neon Production migration is already applied. No new database migration or Neon branch is required. Vercel Production teaser/UI/runtime environment switches must be enabled together on the next successful Production deployment.
- The Live Quiz implementation remains merged to `main`; the Production app deployment is still blocked by Vercel's HTTP 402 daily deployment allowance. Do not claim the updated feature is live until the active Production deployment SHA is verified.


## 2026-12-20 — LMS short-answer grading controls (implementation branch)

**Branch:** `feat/lms-short-answer-grading-mode-20261220`  
**Base:** `main` at `e025a0fdda6435b15ce096b9ae60bfe11ad4f647`.

### Scope
- Add an explicit Quiz Studio grading choice for short-answer items: manual teacher review (default) or automatic exact-answer checking.
- Automatic mode compares against teacher-supplied accepted answers after trimming and collapsing whitespace and ignoring letter case.
- Automatic mode uses the existing server-side negative-marking rules and returns a normal objective-grade result; essays and short answers in manual mode remain pending teacher review.
- Preserve backward compatibility: older question configurations without a grading mode default to manual review. Automatic mode fails validation unless at least one non-empty accepted answer exists.
- No schema migration, Neon operation, dependency, environment, or Vercel change.

### Verification
- Added focused backend tests for default/explicit manual review, normalized automatic matches, incorrect-answer deduction, and invalid automatic configuration.
- GitHub Actions and exact-head checks are pending PR creation; no local build is claimed.
- Keep this work on its own branch and release separately from Live Quiz only after all checks pass and a deliberate Production release is approved.


## 2026-12-20 — Regular LMS Quiz item analysis and safe item revision (IMPLEMENTATION IN REVIEW; draft PR #340)

**Branch:** `feat/lms-short-answer-grading-mode-20261220`  
**Base:** `main` at `e025a0fdda6435b15ce096b9ae60bfe11ad4f647`.

### Delivered implementation scope
- Add teacher-selectable automatic exact-answer grading or manual review for regular LMS Short Answer questions. Manual remains the legacy/default mode. Automatic mode uses case-insensitive, whitespace-normalized accepted-answer matching and existing negative-marking settings; the API schema explicitly persists the selected mode. Essay and manual-mode short answers remain in teacher review.
- Add a teacher-only, class-owner-scoped item-analysis endpoint and a lazy-loaded panel inside the teacher LMS quiz activity card. It reports item facility (average normalized item points), fully-correct rate when applicable, answer-choice distribution, unanswered/pending-review counts, discrimination correlation against the normalized remaining quiz score, and cautious sample-size/revision guidance. Only aggregate results are returned; no student names or raw responses are exposed.
- Analyze the last 500 submitted attempts and flag truncation. Group results by the actual question snapshot version (including order) so revisions do not combine old and new wording/keys.
- Add a “Revise this item” entry point to Quiz Studio. When any student attempt exists, retain the same question IDs/count, question types, point values, total quiz score and Record Scores configuration. Teachers can revise wording, distractors, accepted answers, answer keys and explanations for future attempts. The server enforces these boundaries, rejects duplicate IDs, and updates existing question rows rather than deleting response-linked rows.
- In-progress and completed attempts continue to use their saved question/settings snapshots. Teacher manual grading, submitted-attempt review and initial deep-link review use the attempt's saved question snapshot. Student answer saving/submit remains server-authoritative against that snapshot.
- Align attempt-start and teacher-revision transactions on the same Subject-then-LmsQuiz lock order. No schema migration or database operation is required.

### Verification and release restrictions
- Added unit/source regression tests for version grouping, facility/discrimination metrics, answer distributions, manual grading exclusion, unanswered responses, attempt snapshot preservation, structural edit guards, duplicate question IDs, and short-answer grading mode.
- Added the new helper to the ESLint target list and the item analysis/revision tests to `test:activities`.
- GitHub Actions, TypeScript, lint and production build still require exact-head verification; no local build is claimed.
- Draft PR only; not merged or deployed. This regular LMS release remains separate from Live Quiz.
- No Neon operation, Prisma migration, dependency, Vercel environment change, Preview deployment, or Production deployment is included.

## 2026-12-20 — Consolidated LMS release candidate preparation

**Branch:** `release/lms-single-production-20261221` (draft candidate; not merged or deployed).

- Based on the exact CI-validated PR #340 head. Keeps its teacher-selected short-answer AUTO/MANUAL behavior with MANUAL as the default, item-analysis, attempt snapshots and safe structure/gradebook revision constraints.
- Integrated PR #341's student result-review APIs/components, teacher-controlled answer release, hidden-by-default `releaseAnswers` setting, and additive migration `prisma/migrations/20261220000200_lms_quiz_answer_review_release/migration.sql`.
- Integrated PR #342/#343's student personal quiz overview and teacher-authored learning topic/objective tags. Topic insights use the current student's own visible fully graded question marks and immutable per-attempt question snapshots. Raw snapshots and student answers are not sent to the client.
- Preserved the initial-attempt explanation redaction from PR #341. The student attempt runtime does not carry teacher-only `releaseAnswers`; result review checks it server-side.
- Added review and topic regression tests to `test:activities` and included review/insights helpers and tests in ESLint targets.
- PR #339 is excluded from the release candidate because its automatic grading whenever accepted answers exist conflicts with PR #340's explicit MANUAL choice; #340's AUTO/MANUAL control safely supersedes that behavior.
- This release also catches Production up to the Live Quiz foundation already merged to `main`. Before release, verify whether the Live Quiz foundation migration has been applied in Production; then apply required migrations once, in order, with an approved snapshot and no seed job. The new answer-review migration remains unapplied.
- No Production database operation, Vercel deployment, Preview deployment, environment change, new dependency, or paid resource use was performed during preparation.

## 2026-12-20 — Consolidated LMS release candidate CI and deployment gate

**Draft PR:** #344 (`release/lms-single-production-20261221`). **Validated head:** `1d577a5544939a2152a17dc700ce40c06202cd98`.

- All four required exact-head workflows passed: Learning Workspace regression (including Prisma validation, LMS and Class Workspace tests, release tests, TypeScript, ESLint and Next.js production compile), Live Quiz PostgreSQL integration, Dependency security and Secret scan.
- Most recent inspected Vercel Production deployment remains READY on `1e50b7aa1861353db73d9e3d546e3ef64a6c603d` (2026-12-19 11:25:45 Asia/Manila). Current `main` is `e025a0fdda6435b15ce096b9ae60bfe11ad4f647`, two commits ahead, and includes the Live Quiz foundation. The planned single deployment must ship post-merge `main`.
- Read-only Neon migration-state inspection could not authenticate (HTTP 401). Production migration status is unknown; do not mark either Live Quiz or quiz answer-review migration applied/pending until an authorized read confirms `_prisma_migrations`.
- Before deployment, authenticate Neon, verify/confirm recovery snapshot, inspect migration history and apply only missing migrations in chronological order. Check Vercel Hobby deployment allowance before merge; one Production deployment only, no Preview deployments or repeated quota retries.
- No merge, migration, backup/snapshot operation, environment change, build or deployment was performed during release preparation.


## 2026-12-21 — Responsive LMS editor and student study-notes development

**Branch:** fix/responsive-lms-studios-and-study-notes-20261221 (development review; not merged or deployed).

### Responsive LMS studios
- Added LmsPortalLayer, which renders full-screen editors/previews directly under document.body so they are no longer trapped under the Portal main-area stacking context. The portal locks page scrolling, marks the app content inert while active, and restores the previous overflow/inert state on close.
- Applied the shared portal to Quiz Builder, Lesson Editor, Assignment Studio and Resource Studio, including their student preview views. This addresses the observed desktop defect where the collapsed navigation rail covered the left edge and the global footer covered the lower editor controls.
- Changed the shared editor overlay to a 100%-width viewport layer at a higher root z-index and added a single-column studio grid through 900px, including tablet portrait layouts.

### Student Private Notes placement
- Removed the inline LessonStudentNotes card from immediately below the lecture body.
- Retained existing lesson-scoped student notes as **My study notes**, launched from the lesson reader header in a separate responsive dialog. It has explicit loading/save states, Escape/backdrop close, keyboard focus handling, mobile safe-area spacing and unsaved-draft retention while the reader remains mounted.
- Preserved the student-only lesson access API, enrollment/school/prerequisite authorization, HTML sanitizer, and existing database records. No migration or Neon operation is involved.

### Validation planned
- Source regression assertions added to tests/saga-ui-layout.test.cjs and tests/student-canvas-parity.test.cjs; both are already part of the existing Production build test scripts.
- Exact-head GitHub Actions, TypeScript, ESLint and Next.js production compilation are required before merge. No browser-driven visual certification has been claimed; interactive device checks remain part of the acceptance pass.
- No Preview or Production deployment, environment change, new database branch or paid resource was created during this work.


## 2026-12-22 — public AdSense readiness and publisher-content remediation

- Moved the AdSense publisher ID to the server-only `ADSENSE_PUBLISHER_ID` setting; root verification metadata and dynamic `/ads.txt` now use the same validated 16-digit value.
- Added a fail-closed `SAGA_ADSENSE_CMP_READY` gate. AdSense remains disabled unless the publisher ID is valid and a real certified CMP/TCF integration has been completed and verified. The flag is not a CMP or consent signal.
- Restricted the loader to the public Learning Hub index and valid article route, on the apex/www marketing hosts only. The root layout and authenticated portal screens remain ad-free.
- Updated public robots rules for Googlebot and Mediapartners-Google while preserving exclusions for account, API, school, academic, and workflow routes.
- Updated the Privacy Notice to v2.21 and Terms to 2026-12-22.1; added Google My Ad Center, Google Ads Settings, and aboutads.info controls, and clarified that student academic data is not used for ad targeting.
- Expanded the public About and Contact pages and linked Learning Hub, platform guides, About, and Contact from the main navigation and global footer.
- Added five platform-guide outlines with visible author/review TODOs. They are deliberately noindex and excluded from the sitemap until completed by a named human author and verified against the current product.
- No authentication, database schema, grading/attendance calculations, school tenant isolation, billing, or academic workflows were changed.
- Pending owner/editor work: verify the privacy mailbox; provide the full legal publisher identity and any legally required postal address; add the actual human author/credentials and publication dates; integrate and test a certified CMP before enabling AdSense; then run the complete type-check, lint, test, and production build suite. No production deployment was made by this change.

- Terms-version consistency: corrected the Terms page to show the existing `2026-12-17.1` account-acceptance version (with a separate document-updated date). The authentication code's terms-version checks were inspected but left unchanged to respect the protected-auth scope; a formal version bump requires a separately approved, coordinated auth release.

- Follow-up policy refinement: the `/learn` hub/index is explicitly ad-free because it primarily navigates the article collection; only valid individual editorial articles can load the gated script. The landing-page gradebook illustration is visibly marked as sample data rather than a live class.


## 2026-12-22 — Learning Hub editorial revision and publisher identity

- Applied a substantive technical/editorial review across all ten public Learning Hub articles; strengthened explanations on resistor loading, Ohm's-law limits and power ratings, logic-level thresholds, fixed-width/signed hexadecimal values, AM modulation depth, Carson's FM bandwidth estimate, Nyquist aliasing, ADC transfer-function limits, IoT device identity/update security, multimeter fuse handling, and breadboard rail topology.
- Checked and refreshed public reference links, adding current National Instruments, NIST, and All About Circuits technical resources where appropriate.
- Set the approved public publisher/editorial byline to **SAGA Learning Hub**. No individual writer, degree, license, technical certification, or human reviewer was invented.
- Reissued the revised article edition on December 22, 2026 and added a visible last-editorial-review date plus TechArticle author/publisher/dateModified structured data.
- Added article lastModified values to the sitemap.
- Recorded the owner's confirmation that `privacy@sagaportal.online` is verified; removed the corresponding owner TODO.
- Added the AdSense CMP setup guide for Google's built-in European regulations CMP, TCF verification, and SAGA's two server-side readiness gates.
- Configured the supplied non-secret publisher ID in `.env.example`; the actual AdSense script remains disabled until the CMP and editorial readiness gates are confirmed and the app is released.
- No auth, schema, grade calculation, attendance logic, school isolation, or billing changes.
- No merge or production deployment made.

## 2026-12-22 — Prisma transitive MySQL driver security remediation

- Reproduced the dependency-audit failure: `npm audit --package-lock-only --ignore-scripts --omit=dev --audit-level=high` reported the high-severity `GHSA-f763-mv98-7rv9` SQL-injection advisory for `mysql2` versions through `3.24.6`.
- Added a root npm override that pins Prisma's transitive `mysql2` dependency to `3.27.0`, newer than the published `3.25.0` fix floor. This avoids the breaking Prisma downgrade proposed by `npm audit fix --force` and preserves Prisma `7.10.1`.
- Updated the lockfile to the published `mysql2@3.27.0` package metadata and its `sql-escaper@1.10.0` dependency; `lru.min@1.1.5` was already present. Removed the now-unreferenced `named-placeholders` package entry.
- The SAGA database adapter and PostgreSQL application data path are unchanged; no Prisma schema, migration, or database configuration was modified.
- Exact-head dependency audit and focused install/build validation are pending after this lockfile remediation.
- No merge, Vercel deployment, production environment change, or database operation was made.


## 2026-12-22 — Security remediation: Next.js and R2 upload limits

- Prepared a dedicated `security/dec-2026-hardening` branch from the audited Production `main` commit.
- Upgraded the application manifest from Next.js 16.4.6 to patched Next.js 16.5.3 and aligned `eslint-config-next` to the 16.5 release line.
- Bound the client-declared byte count into the SigV4 signature for the five SAGA R2 presigned PUT handlers that did not already sign it: assignment submissions, teacher activity materials, LMS lesson attachments, quiz essay attachments, and Content Canvas images.
- Confirmed Class Chat attachments already include `ContentLength` and sign `content-length`; that route was retained unchanged.
- Added a regression test covering all six R2 presigned PUT handlers and connected it to the existing activity-attachment test group.
- Lockfile regeneration, production dependency audit, full build/test validation, R2 browser/CORS integration verification, and review are pending. No production R2 request or bucket configuration was changed.
- No schema or database change, merge, or production deployment was made.


## 2026-12-23 — School-scoped database relationship integrity (prepared; not released)

- Added composite unique keys and foreign keys so tenant-bearing SAGA records cannot reference a teacher, student, subject, enrollment, session, or actor from another school.
- Covered tenant invitations, class ownership, Google Chat/Drive connections and permissions, school/class announcements, Chat membership synchronization, Live Quiz hosts, and Live Quiz feedback.
- Added a fail-closed migration preflight for all 19 scoped relationships. Read-only production review covered 22 relationships; every mismatch count was zero.
- Added isolated PostgreSQL regression coverage in a throwaway schema and reused the existing Live Quiz PostgreSQL CI job. No new workflow or database branch was created.
- Source/PR proposal only. No production migration, RLS policy, role/grant, credential, merge, or deployment was applied.
- RLS and runtime-role privilege reduction remain deferred until request transaction context, pooled-connection behavior, global/system jobs, and privileged paths are designed and tested.


## 2026-12-23 — Live Quiz initial participant limit raised to 50

- Changed the default returned by `getLiveQuizMaxParticipants` from 25 to 50 for unset, malformed, and below-minimum values. Valid explicit values remain configurable from 2 through the existing hard ceiling of 100.
- Updated regression coverage for the 50-participant fallback, explicit 50 setting, and hard ceiling at 100; updated `.env.example` and the current Live Quiz operating guidance.
- Preserved all teacher ownership, same-school enrollment, participant authorization, session PIN, answer-receipt, and academic-grade separation rules. No schema or migration change is needed.
- This is not evidence of a sustained 50-client production load test. PostgreSQL-backed SSE polling remains the fallback; monitor database/function usage, latency, reconnects, and errors after the eventual release.
- Source/PR work only: no Production environment variable, activation switch, Neon database/branch, Vercel deployment, paid service, or manual GitHub Actions run was changed or triggered.

## 2026-12-25 — Transaction-scoped school context foundation (source/CI only)

- Added a fail-closed `withSchoolContextTransaction` building block that sets and verifies `app.current_school_id` with parameterized PostgreSQL `set_config(..., true)` inside the same interactive Prisma transaction as the caller's work.
- Added pure tests for blank identifiers, setting allowlisting, parameter binding, same-transaction callback use, and failed context verification.
- Added disposable PostgreSQL 16 CI coverage using a temporary synthetic table, forced RLS, a restricted `NOLOGIN` fixture role, two synthetic schools, cross-school write denial, missing-context denial, one-connection pool reuse, and commit/rollback context cleanup.
- The helper is deliberately not wired into existing application routes. It does not filter queries or provide isolation until reviewed RLS policies are installed and every protected operation uses the supplied transaction client.
- No migration, SAGA Neon call/resource, database role/grant change, Production data access, environment change, Preview deployment, or Production deployment occurred.


## 2026-12-25 — Tenant-context application migration tranche (source/CI only)

- Migrated teacher score writes (including the formerly non-transactional score branch), student assignment submissions, legacy quiz start/submit, LMS quiz attempts/access, class-chat access and core Live Quiz join/leave/answers/heartbeat/control/session create/recovery paths to verified school-context transactions.
- Kept Subject/session locks, ownership checks, enrollment validation, answer idempotency, audit writes and object-storage side effects at their existing boundaries. Added source regression assertions for the Live Quiz transaction paths.
- Updated the tenant access-path inventory with the actual migrated route set and the remaining bootstrap, manager, background-worker, Drive/object-storage and full route-scan blockers.
- This is partial application coverage, not active database isolation. No RLS policy, DB migration, SAGA Neon endpoint/compute/branch/query, DB role/grant change, merge, Preview or Production deployment was performed.


## 2026-12-25 — Tenant-scoped SAGA web-session reload (source/CI only)

- Changed `getSession()` to use the verified signed cookie only as a narrow user/school/role selector, then set and verify `app.current_school_id` before reloading the User and related School record through the same Prisma transaction client.
- Revalidated account disabled state, signed role/school binding, password-change timestamp, email-verification state, email-identity-change timestamp, school active/subscription state, and demo-school identity inside that transaction. Preserved the existing demo session rules and 45-minute demo token behavior.
- Kept the optional tenant-manager uniqueness check explicit as a separate cross-school platform identity lookup; login/registration/recovery/OTP/identity-linking remain separate pre-session identity-scope work.
- Added focused source assertions for the transaction-scoped session reload and the manager platform exception. Exact-head TypeScript/build/security/Live Quiz checks are pending after this source change.
- No SAGA Neon operation, RLS policy, schema/role/grant change, environment/secret change, merge, Preview or Production deployment was performed.


## 2026-12-25 — Live Quiz workers and participant relationship integrity (source/CI only)

- Split Live Quiz outbox dispatch into a school-principal path for student/teacher API requests and a CRON_SECRET-only cross-school worker path. Scoped claim, publish acknowledgement and retry SQL all predicate through the owning session school; cleanup/dead-letter aggregation remain cron-only. Provider publishing stays outside database transactions.
- Added a fixed transaction-local worker marker for the Live Quiz outbox cron and a separate marker for the tenant invoice reminder cron. Billing reminder reads, reservation writes and failed-delivery cleanup now use short worker-context transactions; email remains outside the database transaction.
- Added a fail-closed Live Quiz integrity migration. Existing participants are checked against both their session school and User school before the schoolId backfill. Participant-to-session and participant-to-student relationships now use composite foreign keys, and each answer's sessionId/participantId pair must identify a participant in that same session.
- Added disposable PostgreSQL coverage for migration preflight rollback, legacy schoolId backfill, same-school participant inserts, cross-school participant rejection, cross-session answer rejection, school-scoped outbox claims/updates and worker GUC cleanup after commit.
- Exact SAGA PR #357 head `09db26dc0bf921ce40ac92ac1b0be26f36dcb1c4` passed all five GitHub Actions workflows: Live Quiz PostgreSQL integration, Learning Workspace regression, class messenger validation, dependency security and secret scan.
- No Production migration, RLS policy, database role/grant change, SAGA Neon operation, merge, Preview or Production deployment was performed. These worker markers remain future RLS policy inputs, not enforcement on their own.

## 2026-12-25 — Live Quiz outbox per-school dispatch boundary (source/CI only)

- Split the former shared Live Quiz outbox dispatcher into `dispatchPendingLiveQuizOutboxForSchool` for authenticated teacher/student API requests and `dispatchPendingLiveQuizOutboxFromCron` for the CRON_SECRET-protected scheduled endpoint.
- Per-school claim, acknowledgement and retry SQL now constrains the outbox row through its owning `LmsLiveQuizSession.schoolId`. Every database operation revalidates the supplied school principal within a fresh transaction-local school context.
- The cross-school cleanup, batch claiming and dead-letter aggregation path now uses the fixed `app.current_live_quiz_outbox_worker=live-quiz-outbox-cron-v1` marker. All publisher network calls remain outside database transactions; `SKIP LOCKED`, lease expiry, claim-token fencing, retry backoff, dead-letter limits and published-only cleanup are preserved.
- Added source contracts plus disposable PostgreSQL coverage for cross-school claim/update denial and transaction-local worker-marker cleanup on a reused connection. Existing tenant-context Postgres tests also confirm that worker markers do not survive commit.
- Exact SAGA PR #357 head `54c208feba0282a18d9b7cac917249354313de39` has all five GitHub Actions workflows in progress at this checkpoint; no pass is claimed yet.
- No SAGA Neon operation, Production migration, RLS policy, runtime database role/grant, secret/environment change, merge, Preview deployment or Production deployment was performed. The worker marker is preparatory context plumbing only until reviewed policies and restricted worker privileges exist.


## 2026-12-25 — Live Quiz read, leaderboard, and feedback context completion (source/CI only)

- Migrated Live Quiz event replay, SSE authorization, leaderboard reads, and both feedback submission/review paths to verified school-principal transactions. Removed root Prisma access from all three route files.
- Preserved bounded SSE streaming and PostgreSQL replay fallback. Each later SSE session/presence poll now opens a short principal-revalidated transaction instead of holding an interactive transaction open across the stream.
- Added source regression coverage requiring the transaction client and forbidding root Prisma access in the events, leaderboard, and feedback endpoints. Updated the existing feedback contract and ensured the class-messenger workflow runs when this shared API test or its own workflow configuration changes.
- Exact PR #357 head `c261ab7c97ca66a94dc08e199fdff5df0fcd02e6` passed all five GitHub Actions workflows: Live Quiz PostgreSQL integration, Learning Workspace regression, class messenger validation, dependency security and secret scan.
- The Quiz-to-Subject-to-School composite database relationship chain remains open for a separate scope-safe design; current route checks are not a replacement for that DB-level constraint.
- Source/CI only. No Production migration, RLS policy, database role/grant change, SAGA Neon operation, merge, Preview or Production deployment was performed.

## 2026-12-25 — Tenant-manager identity bootstrap scope (source/CI only)

- Replaced the root-Prisma global uniqueness fallback in `tenantManagerIdentity()` with `hasTenantManagerIdentityOwner()`, a narrow read-only transaction that sets and verifies `app.current_tenant_manager_identity=tenant-manager-identity-bootstrap-v1` before querying the globally unique `tenantManagerEmail` field.
- The helper only returns a boolean and selects only the matching User ID internally. It does not return a cross-school User record, enumerate schools or provide a general manager query surface. Ordinary signed-in teacher/student reads remain on `app.current_school_id`.
- Added source regression coverage and a disposable forced-RLS fixture proving the fixed marker reveals only the configured manager identity row; no marker reveals none; `SET TRANSACTION READ ONLY` is used; and the marker clears before the next pooled transaction.
- This remains a preparatory application scope. The configured manager identity is not yet backed by a Production RLS policy or a separately restricted database role. Login, registration, recovery, OTP and other pre-session identity lookups remain open inventory items.
- No SAGA Neon operation, Production database query/write, RLS policy, role/grant change, environment/secret change, merge or deployment was performed.

## 2026-12-25 — Public login identity bootstrap scope (source/CI only)

- Replaced root-Prisma account and school lookups in `/api/auth/login` with `findPublicLoginCandidate()`, a read-only transaction that sets and verifies `app.current_public_login_school_id` using the selected school ID.
- The helper resolves exactly one existing composite unique key (`schoolId_email` or `schoolId_studentNumber`) and returns only the account fields needed for password/OTP checks plus active/subscription state. Login throttling, password comparison, risk-based OTP, manager verification and session issuance remain in the existing route flow.
- Tightened the public `schoolId` selector validation to trim and bound it. The selected school remains a lookup selector, not an authenticated tenant principal.
- Added source contracts and a disposable forced-RLS test proving a public login selector for one school cannot read another school's account rows and that the selector clears after the transaction on the reused connection.
- This only scopes candidate lookup; registration, recovery, OTP challenge consumption, invitation/class-join and Google identity linking remain separate pre-session bootstrap work. No Production RLS policy or role/grant change is included.
- No SAGA Neon operation, Production query/write, environment/secret change, merge, Preview or Production deployment was performed.

## 2026-12-25 — Public login OTP completion and writable school scope (source/CI only)

- Added `withPublicLoginSchoolContextTransaction()` for the narrowly bounded email-verification completion path. `/api/auth/login` now consumes the existing hashed email challenge and updates `emailVerifiedAt` through the supplied transaction client under the selected school marker.
- The User update is constrained by candidate `id`, `schoolId`, `role`, email, password hash, unchanged email-identity timestamp and `disabledAt: null`. There is no root-Prisma user update or root interactive transaction in the login route.
- Extended the synthetic forced-RLS fixture to prove that the writable public-login context can update a row only in its selected school; an attempt to update another school's row affects zero rows. Kept the read-only candidate lookup test separate from writable OTP completion.
- `EmailVerificationChallenge` remains a separate global identity table keyed by random challenge ID and keyed binding/code hashes; its schema has no school ID. It still needs an explicit least-privilege policy design before Production RLS enforcement.
- This change is source/CI only. No Production RLS, database role/grant, Neon, deployment, environment or secret change was performed.

## 2026-12-25 — Public tenant invitation token bootstrap (source/CI only)

- Added `findPublicTenantInvitation()` using `app.current_public_tenant_invitation_hash`. The helper accepts only a lowercase 64-character SHA-256 token digest, starts a read-only transaction, and selects a single invitation by its unique digest plus the minimal school projection.
- Public invitation preview and teacher-registration preflight now call this helper instead of root Prisma invitation lookups. The raw invitation token is digested server-side and is not passed into SQL.
- Added source contracts and a disposable forced-RLS fixture proving one token digest exposes only its exact invitation row and no row is visible without the capability. Verified transaction-local marker cleanup on the reused PostgreSQL connection.
- The final account-creation transaction still atomically rechecks/claims the invitation while creating a User and possibly a School; it is not yet covered by a dedicated pre-session registration context. It remains an explicit blocker before RLS enforcement, along with the global EmailVerificationChallenge table, class-invitation join and recovery flows.
- No Production RLS policy, database role/grant, Neon operation, migration, environment change or deployment was performed.

## 2026-12-25 — Password reset token/user/school scope (source/CI only)

- Replaced the root-Prisma reset-token lookup with `findPublicPasswordResetCandidate()`: a read-only exact-token-hash query that then binds the associated User ID before reading only account activation/consent state and school ID.
- Replaced the root interactive reset transaction with `withPublicPasswordResetContextTransaction()`, which verifies transaction-local token hash, user ID and school ID before updating the User, consuming the exact unexpired reset token and deleting sibling reset links for that same user.
- The User update remains constrained to the candidate ID/school/role, active-account state and unchanged email-identity timestamp. Student activation still requires the current Terms of Service and Privacy Notice acknowledgements. The matching token must still be unused and unexpired at the write boundary.
- Added source contracts and a disposable forced-RLS fixture covering exact token resolution, user binding, school-restricted update, one-time token claim, sibling-token invalidation and transaction-local setting cleanup.
- Forgot-password request/issue remains separate and still needs a school-scoped identity/query/write transaction. No Production RLS policy, role/grant, Neon, environment or deployment change was performed.

## 2026-12-25 — Forgot-password request and token issuance scope (source/CI only)

- Replaced the root-Prisma forgot-password lookup/issue transaction with `issuePublicPasswordRecoveryToken()`. The transaction installs a selected-school marker and a normalized-email marker, locks only the eligible same-school User row, then installs the exact User ID marker before deleting prior unused reset tokens and inserting the new 30-minute token hash.
- The public route keeps the same rate limit, enumeration-neutral response, random 32-byte token, SHA-256 token storage and mail content. The email provider call remains after commit and outside the database transaction.
- If email delivery fails, `removePublicPasswordRecoveryToken()` uses the same school/email/user context and deletes only the just-issued unused token hash. It cannot delete another user's reset links.
- Added source-regression and disposable forced-RLS tests proving same-school/same-email candidate selection, different-school and different-email isolation, user-bound token replacement, exact-token cleanup and transaction-local setting cleanup. The restricted fixture grants `UPDATE` only to permit the `SELECT ... FOR UPDATE` semantics being tested.
- On SAGA head `16dcf1701114281d24209cd32b3f43e5b6571118`, all five required GitHub Actions workflows passed, including Learning Workspace production compilation and the Live Quiz/PostgreSQL suite covering password recovery. This documentation-only commit will trigger the normal branch validation cycle again.
- The global `EmailVerificationChallenge` table remains a separate identity-control-plane issue because it has no school key. No Production RLS policy, role/grant, Neon, environment, merge or deployment change was performed.

## 2026-12-25 — Class invitation email OTP and enrollment transaction (source/CI only)

- Replaced root-Prisma class invitation preview and student lookup in `/api/auth/class-invitation/join` with read-only `findPublicClassInvitation()` and `findPublicClassInvitationStudent()` lookups, scoped to one invitation digest and one selected school/email.
- Added the class-invitation-only OTP issuer in `src/lib/class-invitation-email-verification.ts`; the generic `email-verification.ts` service remains dependency-light for its CommonJS unit tests. The new issuer writes and removes a challenge under the invitation/school/email/user context plus exact opaque challenge ID and keyed binding hash. Email delivery remains after commit.
- Consolidated challenge consumption, current User revalidation, email verification update, invitation hash/expiry/draft recheck, school lifecycle recheck and `enrollVerifiedStudentInTransaction()` into one transaction using invitation/school/email/user/challenge markers. This prevents an invitation or account change between OTP verification and enrollment.
- Google Chat enrollment synchronization, rate-limit clearing and session issuance remain after commit. Students without a SAGA account still receive the existing prefilled registration fallback; the final public registration transaction is not yet scoped.
- Added source regression and disposable forced-RLS tests for same-invitation access, same-school exact-email student lookup, separate-school/email denial, exact challenge ID/binding hash, account verification and the exact enrollment row. All five GitHub Actions workflows passed on head `a60108c913a0ee922a000e39e64b536e187536d6` before this documentation-only update.
- No Production RLS policy, database role/grant change, Neon operation, environment/secret change, merge or deployment was performed. The generic EmailVerificationChallenge policy, final registration/invitation claim, Google-first class-invitation callback and remaining identity/bootstrap paths are still open.


## 2026-12-26 — Tenant database posture audit tooling refreshed (source/CI only)

- Rebased the read-only catalog posture utility and the static Prisma ownership inventory onto the latest `main` after tenant-context foundation PR #357 and guarded R2 cleanup PR #360 were merged.
- Corrected the schema inventory from 19 to **20 direct `schoolId` models** and from 36 to **35 relation-inherited models** (58 models total); `LmsLiveQuizParticipant` now has its own `schoolId` and composite same-school session/student relationships.
- The audit CLI now requires `DATABASE_URL` only and has no fallback to `MAIN_POSTGRES_PRISMA_URL` or migration credentials. It still requires explicit read-only confirmation, runs `SET TRANSACTION READ ONLY` first, verifies PostgreSQL read-only mode, and queries only fixed catalog SELECT statements.
- Added the audit regression test to the tenant test suite and restored the `audit:tenant-db:readonly` npm script. No package dependency was added.
- This audit has **not** been run against Production or Neon. Database capacity/quota and a designated restricted runtime credential must be confirmed before any future read-only inspection. No migration, RLS policy, role/grant, environment, Neon branch, Production data, or deployment change was made.
- The merged transaction-local context remains only a foundation for selected paths. Public registration, full endpoint/action/raw-SQL/worker inventory, remaining composite ownership chains, Drive/storage ownership, restricted-role negative tests, Production RLS design, and runtime grant reduction remain outstanding.



## 2026-12-27 — Security audit continuation and authorization inventory reconciliation

- Merged PR #388 to refresh the SAGA incident-response/recovery runbook. The runbook now distinguishes merged source safeguards (#356, #357, #360) from Production controls that remain unverified.
- Opened PR #389 to reconcile both the 128-route authorization inventory and the tenant database access-path inventory with current `main`. Corrected the merged #356 ownership count to 58 models: 20 direct-school, 35 relation-inherited, and 3 root/auth/system models.
- Clarified that PR #357's transaction-local school-context helpers are used by selected session/bootstrap, public identity/recovery, grade/submission, LMS, Class Chat, Live Quiz and cron-worker paths. This is partial coverage only; route-by-route handler, page-local/inline Server Action, raw SQL, nested-write, callback, Drive/storage and worker review remains open.
- Removed an obsolete comment that claimed the context helpers were not used by any application path. The helper still does not enforce isolation without table-by-table RLS policies and restricted runtime grants.
- PR #365 remains Draft. Six automatically triggered Actions passed on the recorded head; its separate manual-only comprehensive session/auth/tenant workflow was not dispatched. Do not treat account-wide session revocation as released.
- No SAGA Neon endpoint, compute, branch, query, migration, Production data, R2 object/bucket, Cloudflare token, Vercel setting/environment, secret, deployment, restore or workflow dispatch was used for this documentation/source-comment update.


## 2026-12-27 — Generic email verification challenge capability (source/CI only)

- Opened PR #390 after checking the actual SAGA `main` implementation against the tenant-context design note. The note described exact challenge scoping, but the shared `email-verification.ts` service still used root Prisma challenge create/consume calls and globally deleted every expired challenge during public issuance.
- Updated shared challenge creation, consumption/attempt accounting, and failed-mail cleanup to use `withPublicEmailChallengeContextInTransaction` with the exact opaque challenge ID and server-generated HMAC binding hash.
- Removed all-expired-row deletion from public challenge issuance. Expired-row retention cleanup is explicitly deferred to a separate bounded worker capability.
- Moved public quick-check challenge consumption from the root Prisma client into an interactive transaction. All other production consume callers already supply their enclosing transaction; class-invitation login retains its invitation/user scope and uses the same challenge helper.
- Added unit coverage for exact ID/hash scope, failed-delivery cleanup, no global expired-row deletion, and quick-check transaction use. Added `tests/email-verification.test.cjs` to `npm run test:identity`.
- The final challenge/identity work remains source/CI-only. It does not complete the entire public registration transaction: invitation claim, school creation, User creation, StudentDirectory/Enrollment linking and other pre-session identity paths still need a purpose-bound registration scope before any Production RLS rollout.
- No SAGA Neon endpoint, compute, branch, query, migration, Production data, RLS policy, role/grant, R2 object/bucket, Cloudflare token, Vercel setting/environment, secret, email dispatch, restore, workflow dispatch or deployment was used.

## 2026-12-27 — Serialize student registration with school roster removal (source/CI only)

- Opened PR #391 after review found that student registration checked `StudentSchoolRemoval` only before OTP completion, while the final transaction separately locked and rechecked the matching `StudentDirectory` email.
- Student registration now checks for an active removal record inside its transaction after taking `FOR UPDATE` on the exact `StudentDirectory` row; an archived student receives a safe 409 and no account is created.
- The tenant-manager removal transaction now takes the same directory-row lock before reading/locking an existing portal User. This makes the interleaving deterministic: if registration wins first, the subsequent removal sees/disables the newly created account; if removal wins first, the subsequent registration observes the committed active-removal record and stops.
- Extended the tenant roster regression suite to assert the shared `StudentDirectory` then `User` lock ordering and the in-transaction removal recheck.
- This is a targeted race fix only. The wider public registration transaction still needs a purpose-bound capability for invitation claim, school creation, User creation and student-directory/enrollment linking before Production RLS can be considered.
- No schema/migration, SAGA Neon endpoint/compute/branch/query, Production data, role/grant, RLS policy, R2 object/bucket, Cloudflare setting, Vercel environment, secret, provider dispatch, manual workflow or deployment was changed.


## 2026-12-27 — Student roster removal/restoration authorization transaction (source/CI only)

- Continued the tenant-management audit in `/api/tenant-management/schools/[schoolId]/student-removals`. Both archive (POST) and restore (PATCH) now read streamed JSON bodies with an 8 KiB hard cap, returning 413 for oversized input and 400 for malformed JSON.
- Moved current-password verification into the same database transaction as each roster mutation. Ordinary school administrators use `withSchoolPrincipalContextTransaction`; the helper locks/revalidates the authenticated teacher and school lifecycle, and the route separately rechecks `isSchoolAdmin`, active/verified actor state and the current password before touching the roster.
- Retained the platform tenant-manager path as a separate cross-school exception: lock the exact active, verified teacher row `FOR SHARE`, re-evaluate the configured/linked manager identity and compare the password in that same transaction. This is not the future restricted-role platform-manager capability or an RLS policy.
- Preserved the archive lock order (`StudentDirectory` → active removal state → matching student User), the restore removal/User locks, credential-token invalidation, audit events, password-throttle behavior, and post-commit Google Drive entitlement reconciliation. Successful password-throttle clearing occurs only after the mutation transaction commits.
- Updated `tests/tenant-roster-manual-actions.test.cjs` to assert bounded body parsing, transactional actor/password checks, the explicit platform-manager branch, post-commit Drive reconciliation and student-row lock ordering.
- Source and test changes were validated on exact commit `09e4181bd848280ced024a4a3c67d09b560636fc`: **Learning Workspace regression passed** (Prisma validation, LMS/learning and tenant roster/navigation suites, private R2 safety, release manifest/version checks, TypeScript, lint and Next.js production build); **Secret scan passed**; **Dependency security passed**. The initial CI attempts exposed only legacy whitespace-sensitive test assertions; those assertions were normalized before the successful run. Subsequent commits in this PR update only these audit notes; no application or test source changed after the validated commit.
- No Production database, SAGA Neon endpoint/compute/branch/query, migration, RLS policy, database role/grant, R2 object/bucket, Cloudflare setting, Vercel environment, secret, provider dispatch, manual workflow, merge or deployment was changed.


## 2026-12-27 — Bulk Student Directory import authorization and request bounds (source/CI only)

- Continued the tenant-management audit in `/api/tenant-management/schools/[schoolId]/student-directory/import`. Replaced unbounded `request.json()` with streamed JSON parsing and a 2 MiB hard byte limit. This endpoint retains its 250-row maximum; the larger body allowance accommodates maximum-length field values and JSON escaping without imposing the small 8 KiB cap used by single-record actions.
- Moved current-password verification from a root-Prisma lookup before the mutation transaction into the same transaction as the complete import. Ordinary school admins use `withSchoolPrincipalContextTransaction`, with an in-transaction `isSchoolAdmin`, active/verified actor and school-lifecycle recheck. The platform manager remains a separate cross-school branch with exact actor `FOR SHARE` locking, configured/linked identity verification and a locked target-School active/subscription/expiry check.
- Kept the school-scoped import advisory lock, same-school directory/account/active-removal duplicate checks, `createMany(skipDuplicates: true)`, skip reporting, existing-record non-overwrite behavior and audit event inside the same transaction. Password throttle state is cleared only after successful commit; cleanup failure does not turn a committed import into an apparent error.
- Extended `tests/tenant-student-directory-import.test.cjs` for body limits, authorization revalidation, in-transaction password proof and the explicit platform-manager exception. The test remains part of `npm run test:tenant`.
- This work is on a dependent Draft branch based on the student-removal hardening branch so shared audit-log/inventory append changes remain conflict-free. On the initial PR #397 source/test head `13d13d0cc32ef9eedea6ab70d733529782dee974`, automatic **Dependency Security** and **Secret scan** passed. The source was subsequently tightened to lock/recheck the target School for platform-manager imports (latest source/test commit `d28ed78e52cd084a4455a42b1fa4814ed455e376`); those checks must be re-confirmed on the latest head. The Learning Workspace regression workflow does not trigger because its pull-request base filter allows only `main` and the designated LMS feature branch; this PR is intentionally based on the student-removal Draft branch to avoid overlapping shared audit-note changes. The tenant-specific test/type-check/lint/build gate remains unverified until the PR is retargeted/rebased onto `main`; no manual workflow dispatch or rerun was used. No SAGA Neon endpoint/compute/branch/query, Production data, migration, RLS policy, database role/grant, R2 object/bucket, Cloudflare setting, Vercel environment, secret, provider dispatch, manual workflow, merge or deployment was changed.


## 2026-12-28 — Tenant invitation transaction authorization (source/CI only)

- Continued the school tenant-management audit in `/api/tenant-management/schools/[schoolId]/invitations`. GET, POST and DELETE now perform their database work through one shared transaction helper that revalidates the actor and locks an active target School.
- Ordinary school administrators use `withSchoolPrincipalContextTransaction`, then recheck the actor's exact school, teacher role, administrator flag, disabled state and email verification in the same transaction. The configured platform tenant manager uses an explicit separate cross-school branch with the exact actor row `FOR SHARE`, configured/linked identity revalidation, and a locked target-School lifecycle check. This is not a dedicated platform-manager RLS capability.
- POST now applies a streamed 2 KiB JSON body limit, makes the `SCHOOL_ADMIN` appointment restriction inside the transaction, takes a school/email advisory lock, checks for an existing same-school account under `FOR SHARE`, and performs pending-invitation replacement, new invitation creation and its audit event atomically.
- DELETE now applies the same body limit, locks the exact school invitation `FOR UPDATE`, refuses already accepted/non-pending rows, and performs deletion plus the audit event in one transaction. GET reads the pending list using the same actor/tenant revalidation transaction.
- Preserved existing UI request/response fields, 7-day expiry, SHA-256 token-digest storage, canonical registration URL and email-after-commit behavior. Failed mail delivery still returns the secure invitation link without undoing a committed invitation.
- Updated public registration's final invitation-claim transaction to take the same school/email advisory lock before claim. This serializes acceptance with admin-side invitation replacement and prevents stale pending invitations when an invite is accepted concurrently.
- Added source regression coverage in `tests/tenant-invitations.test.cjs` for body limits, normal-admin and platform-manager branches, school lifecycle, lock ordering, transaction-scoped reads/writes/audit, email dispatch after commit, and the shared acceptance/replacement lock key.
- The exact source/test commit `066a3d5c87ecfa0edc866885c08d9e2943d3e8ce` passed the automatic **Dependency Security** and **Secret Scan** workflows. The Learning Workspace workflow's current PR-base filter does not cover this dependent branch, so `tests/tenant-invitations.test.cjs`, `npm run test:tenant`, type-check, lint and the production build are not yet CI-certified on this branch. These must run after dependency PRs land or this PR is retargeted/rebased onto `main`. No manual workflow dispatch or rerun was used. No SAGA Neon endpoint/compute/branch/query, Production data, migration, RLS policy, database role/grant, R2 object/bucket, Cloudflare setting, Vercel environment, secret, provider dispatch, merge or deployment was changed.


## 2026-12-28 — Student Directory request review authorization and serialization (source/CI only)

- Continued the tenant-management audit in `/api/tenant-management/schools/[schoolId]/student-directory-requests`. GET and PATCH now use a shared transaction helper that revalidates the actor and locks/rechecks the target School lifecycle. Ordinary admins use `withSchoolPrincipalContextTransaction`; the platform tenant manager remains a distinct cross-school exception with locked actor identity and configured/linked manager verification.
- PATCH now reads its JSON stream under a 2 KiB cap, locks the exact same-school PENDING request row `FOR UPDATE`, then performs rejection or approval and its audit event within the same transaction.
- Approval takes the same `student-directory-import:${schoolId}` advisory lock used by CSV import. It checks StudentDirectory conflicts `FOR UPDATE`, then active StudentSchoolRemoval state `FOR SHARE`, then User conflicts `FOR SHARE`. Archived students cannot be re-added by approving a pending request.
- Roster archive now takes that same school directory-write advisory lock before StudentDirectory/StudentSchoolRemoval/User row locks, so archive, bulk import and request approval serialize on the common directory-write path. The row-lock order remains StudentDirectory → StudentSchoolRemoval → User.
- Updated `tests/student-directory-request.test.cjs` to cover the transaction-bound authorization, request and conflict locks, shared advisory key, active-removal rejection and archive/approval lock order. Its dedicated script is `npm run test:student-directory-request`, called from the full `npm test` chain.
- The exact source/test commit `eba0a88bf4f284d61d034ada037ac576d769c76d` passed automatic **Dependency Security** and **Secret Scan**. The existing Learning Workspace workflow's PR-base filter excludes this dependent branch, so `tests/student-directory-request.test.cjs`, the full `npm test` chain, type-check, lint and production build are not CI-certified here; these remain required after the dependency PRs land or this branch is retargeted/rebased onto `main`. No manual workflow dispatch or rerun was used. This work is stacked behind PR #398, #397 and #396. No SAGA Neon endpoint/compute/branch/query, Production data, migration, RLS policy, DB role/grant, R2 object/bucket, Cloudflare setting, Vercel environment, secret, provider dispatch, merge or deployment was changed.


## 2026-12-28 — School profile settings transaction authorization (source/CI only)

- Continued tenant-management hardening in `/api/tenant-management/schools/[schoolId]/settings`. GET and PATCH now use one shared helper that revalidates the current actor and locks the target School row within the database transaction.
- Ordinary school admins use `withSchoolPrincipalContextTransaction`, including teacher role, same-school membership, school-admin flag, active/verified status and school-lifecycle checks. The configured platform tenant manager uses a separate cross-school branch with exact actor `FOR SHARE` and configured/linked identity verification.
- Preserved the platform manager's ability to manage profile metadata for inactive school workspaces. The target School row is still locked; ordinary school admins remain subject to principal-context lifecycle checks. Subscription/activation control itself remains in the separate tenant plan/status workflow.
- PATCH now uses streamed JSON parsing with a 2 KiB limit. The normalized school-name advisory lock, duplicate-name check, profile update and audit event all run in the same transaction. The advisory key matches new-school creation and new-school teacher registration.
- Extended `tests/tenant-operations.test.cjs` for body bounds, admin and platform-manager revalidation, absence of root-Prisma profile access, and name-lock ordering/shared lock key.
- Exact pre-rebase source/test commit `c7f22cfccdaf7dcfa671c56abb5d0ff8905ab9ac` passed automatic **Dependency Security** and **Secret Scan**. The rebase changes the parent to the latest PR #399 head `913418a9d6480182ea17ce47ae8da26e7f3a6149` while preserving the settings route and test blobs. The Learning Workspace workflow filters by PR base and excludes this dependent branch; the full tenant test/type-check/lint/build gate remains unverified until this PR is retargeted/rebased onto main.
- PR #400 is kept Draft and stacked on PR #399, itself stacked on PR #398, #397 and #396. No SAGA Neon endpoint/compute/branch/query, Production data, migration, RLS policy, database role/grant, R2 object/bucket, Cloudflare setting, Vercel environment, secret, provider dispatch, manual workflow dispatch/rerun, merge or deployment was changed.


## 2026-12-28 — Tenant roster manual mutation transaction authorization (source/CI only)

- Hardened PATCH for `/api/tenant-management/schools/[schoolId]/[roster]`. Replaced unbounded `request.json()` with streamed JSON parsing and a 2 KiB hard cap (400 for malformed JSON, 413 for oversized input).
- Removed the root-Prisma password-hash lookup before the write transaction. Ordinary school admins now use `withSchoolPrincipalContextTransaction` and an in-transaction same-school teacher/admin/active/verified check; the current password is compared before any roster mutation. Platform tenant managers remain a separate cross-school exception with exact actor `FOR SHARE` locking, configured/linked identity revalidation and a locked active target School.
- Every student PATCH action now takes the same `student-directory-import:${schoolId}` advisory lock used by bulk CSV import, student-directory request approval and student roster archive. This serializes class-only directory creation, directory edits, manual verification and student-account edits against archive/import/approval.
- Class-only creation checks for same-school StudentDirectory/User conflicts and active StudentSchoolRemoval state before creating the record and audit event. Directory edits lock StudentDirectory, then StudentSchoolRemoval, then User before updating. Manual verification and student-account changes use the same directory/removal-before-mutating-User order; disabled accounts are not manually verified, active archives cannot be edited and restored accounts still require the normal OTP flow.
- The current-password throttle is cleared only after the authorized mutation transaction commits. Existing manual-verification/email-change notices remain post-commit.
- Updated `tests/tenant-roster-manual-actions.test.cjs` for the transactional password boundary, streamed body cap, shared advisory key and explicit StudentDirectory → StudentSchoolRemoval → User locking across all student write types. This file is part of `npm run test:tenant`.
- The roster GET handler still performs its read-side queries with root Prisma after a preflight session check; that read path is intentionally not claimed as complete and remains a separate follow-up for transaction-bound tenant-context coverage.
- Branch `security/saga-tenant-roster-manual-actions-20261228` is stacked on PR #400, #399, #398, #397 and #396. Automatic CI is pending. The Learning Workspace workflow's PR-base filter excludes this dependent branch, so the full tenant test/type-check/lint/build gates remain unverified until the dependencies land or a validation branch targets `main`. No SAGA Neon endpoint/compute/branch/query, Production data, migration, RLS policy, database role/grant, R2 object/bucket, Cloudflare setting, Vercel environment, secret, provider dispatch, manual workflow dispatch/rerun, merge or deployment was changed.


## 2026-12-28 — Tenant roster read transaction authorization (source/CI only)

- Closed the read-side tenant-context gap in GET for `/api/tenant-management/schools/[schoolId]/[roster]`. The teacher roster, student filter-option queries and combined student roster SQL now all execute through a single revalidated transaction client; the GET handler itself has no root-Prisma data reads.
- Ordinary school admins use `withSchoolPrincipalContextTransaction`, followed by an in-transaction exact teacher/school/admin/active/verified check. Platform tenant managers remain a separate cross-school exception: exact actor `FOR SHARE`, configured/linked manager identity revalidation, and target School `FOR SHARE` with active/subscription/expiry validation.
- Moved teacher protected-manager identity resolution into the same transaction client so the teacher roster no longer calls the root-backed `tenantManagerIdentity` helper after reading accounts.
- Preserved teacher/student filter behavior, student filter options, class-only and archived roster entries, restored-account OTP marker, surname sorting, 25-row pagination and existing response shapes.
- Extended `tests/tenant-roster-manual-actions.test.cjs` to assert the GET handler contains no root-Prisma queries and that teacher/student query paths use the validated transaction helper/client. Existing PATCH write-side assertions and lock-order coverage remain.
- Source review passed 10 targeted checks: no root-Prisma access inside GET, both admin capability paths, active School lock, teacher/student transactional queries, and preserved response/pagination fields. Automatic CI is pending. This PR is stacked on PR #401; the Learning Workspace workflow's PR-base filter excludes the dependent branch, so full tenant regression/type-check/lint/build validation remains required after dependencies land or on a main-targeting validation branch.
- Branch `security/saga-tenant-roster-read-context-20261228` is stacked on PR #401, #400, #399, #398, #397 and #396. No SAGA Neon endpoint/compute/branch/query, Production data, migration, RLS policy, database role/grant, R2 object/bucket, Cloudflare setting, Vercel environment, secret, provider dispatch, manual workflow dispatch/rerun, merge or deployment was changed.


## 2026-12-28 — Integrated validation of tenant-management security stack

- Ran the combined PR #396–#402 source/test tree through a Draft validation-only pull request targeting main (PR #403), to satisfy the existing Learning Workspace workflow base-branch filter without dispatching workflows manually.
- The corrected validation head 4002b276c366b3e82b743f94fa65cfedffae4b4f passed all three automatic workflows: **Learning Workspace regression**, **Dependency Security**, and **Secret Scan**.
- The Learning Workspace job passed Prisma validation; the full LMS/learning and tenant test chain; Class Workspace navigation regression; private R2 upload/orphan-cleanup safety tests; release manifest/version tests; TypeScript; lint; and the Next.js production build.
- The initial combined attempt exposed over-escaped regular expressions in tests/student-directory-request.test.cjs. Replaced that test block with direct string and statement-order assertions on #402's branch; validation was rerun on the refreshed combined tree and all workflows passed. No application behavior was changed to accommodate that test fix.
- PR #403 is validation-only and is kept Draft; it is not to be merged. The actual work remains in the dependency-ordered Draft PRs #396 → #397 → #398 → #399 → #400 → #401 → #402.
- This validation was CI-only. No SAGA Neon endpoint/compute/branch/query, Production data, migration, RLS policy, database role/grant, R2 object/bucket, Cloudflare setting, Vercel environment, secret, provider dispatch, manual workflow dispatch/rerun, merge or deployment was used.


## 2026-12-28 — Reconfirmed integrated tenant hardening validation

- Re-ran the combined PR #396–#402 source/test tree through main-targeted validation-only PR #407 at exact head `befcb22388916487e0e14e69e1a71c3209fae386`.
- Learning Workspace regression run `52216639125`, job `161472673720`, passed Prisma schema validation; LMS/learning tests; the full `npm run test` chain (including tenant operations, invitations, roster write-side, student-directory import and request review); private R2 safety tests; release checks; TypeScript; lint; and Next.js production build.
- Dependency Security run `52216639130` and Secret Scan run `52216639106` also passed. PR #407 was closed Draft after recording these results; it was not merged. No manual dispatch/rerun or Production action was used.
- This revalidation is for the combined #396–#402 tree only. The invoice/payment tranche on PR #408 is newer and still needs its own validation.

## 2026-12-28 — Tenant invoice transaction authorization (source/CI only)

- Added `withTenantManagerContextTransaction` in `src/lib/tenant-context.ts`. It locks the exact manager User row `FOR SHARE`, revalidates the current session email, teacher role, enabled state and verified email, and then verifies the configured/linked platform-manager identity using the narrow `app.current_tenant_manager_identity=tenant-manager-identity-bootstrap-v1` scope for the identity-owner query. This is an application authorization helper, not an installed RLS policy or broad tenant data capability.
- Invoice GET, POST and PATCH now run through that helper and use a school-row `FOR SHARE` lock before reading or writing target-school invoice data. The route no longer performs root-Prisma school/invoice/payment reads or writes.
- POST and PATCH now use streamed JSON parsing with a 2 KiB limit. Invoice creation and audit event are atomic; the invoice notification remains after commit. PATCH locks the exact school invoice `FOR UPDATE`, serializes the school/payment-reference pair with an advisory lock, rechecks reference uniqueness, and commits the ISSUED → PAID/VOID status transition, optional payment record and audit event together.
- Existing Decimal(12,2) parsing/formatting, PHP string boundaries, the tenant-billing maintenance gate, seven-year/renewal semantics, invoice response shape, payment reference uniqueness and post-commit mail behavior remain unchanged.
- Added `tests/tenant-billing-money.test.cjs` source assertions for manager identity revalidation, body bounds, school/invoice row locks, payment lock order, atomic audit and email-after-commit behavior.
- This tranche is on `security/saga-tenant-invoices-transaction-auth-20261228`, stacked on PR #402 (which has the full #396–#402 validation pass above). The new invoice source/test changes have not yet passed the full validation workflow. No SAGA Neon endpoint/compute/branch/query, Production data, migration, RLS policy/grant, R2 object/bucket, Cloudflare setting, Vercel environment, secret, manual workflow, merge or deployment was used.


## 2026-12-28 — Global tenant school list/create/subscription authorization (source/CI only)

- Hardened `/api/tenant-management/schools` GET, POST and PATCH. Each handler now uses `withTenantManagerContextTransaction`, which locks and revalidates the platform manager's exact User ID, email, schoolId, teacher role, enabled/verified state and configured/linked manager identity before the cross-school callback.
- GET now executes the school list, enrollment-seat aggregate, user/verified-user/subject aggregates and payment totals in the same transaction client; the dashboard's existing response fields, top-eight teacher list, recent-payment list and Decimal string formatting are preserved.
- POST replaces unbounded JSON parsing with a streamed 2 KiB limit. It removes the root-Prisma duplicate-name precheck and checks uniqueness only after taking the normalized-name advisory lock inside the manager transaction. School create, initial SCHOOL_ADMIN invitation and audit event commit together; invitation email remains post-commit.
- PATCH adds the same 2 KiB request boundary, moves the target-school read inside the manager transaction and locks the School row `FOR UPDATE` before checking the self-suspension guard. Subscription plan/status/expiry update, optional Decimal payment entry and audit event are one transaction. Manual-payment references use the same `tenant-payment:<schoolId>:<reference>` advisory key as invoice payment transitions, with the unique index retained as final backstop.
- Preserved existing PHP amount string validation/Decimal writes, payment history fields, maintenance gate for school-list and subscription operations, own-school cannot-be-suspended guard and duplicate-reference conflict response.
- Added source regression assertions to `tests/tenant-billing-money.test.cjs` for manager transaction use, response mapping, body limits, school-name and payment-reference lock ordering, and atomic school/invitation/payment/audit operations.
- Source review passed 16 targeted checks. Automatic CI for the new source/test changes is pending. The preceding PR #396–#402 stack passed the main-targeted integrated validation PR #407 (run IDs and gates recorded in the preceding section); that result does not yet certify the invoice or global-school changes added in PR #408/#409.
- This work is on `security/saga-global-tenant-management-transaction-auth-20261228`, stacked behind PR #408, #402, #401, #400, #399, #398, #397 and #396. No SAGA Neon endpoint/compute/branch/query, Production data, migration, RLS policy/grant, R2 object/bucket, Cloudflare setting, Vercel environment, secret, manual workflow, merge or deployment was used.


## 2026-12-28 — Tenant activity history and payment CSV export read contexts (source/CI only)

- Hardened `/api/tenant-management/schools/[schoolId]/activity` GET. Ordinary school admins now use `withSchoolPrincipalContextTransaction` and an in-transaction exact same-school teacher/admin/enabled/verified check. The configured platform manager uses `withTenantManagerContextTransaction` with exact ID/email/school binding and a locked target School row.
- The audit-history query now runs entirely through the transaction client. It preserves the existing audit filter (school actor events excluding score entries, plus school-entity events), order by createdAt/id descending, 20-row page size, hasMore and response shape.
- Hardened `/api/tenant-management/payments/export` GET. The manager identity and session school are revalidated inside `withTenantManagerContextTransaction`; an optional selected School is locked/read in the same transaction before payment rows are queried. The export path no longer uses root-Prisma data access.
- Preserved the 10,000-payment export ceiling and 413 response, CSV formula-safe `csvCell` mapping, UTF-8 BOM, date-named attachment, content type, no-store and nosniff headers, and optional school filter semantics.
- Added read-side source regression assertions to `tests/tenant-billing-money.test.cjs`. The combined checks verify both activity principal branches, exact actor revalidation, audit query filter/paging, payment export manager/tenant transaction, optional School lock, 10,001-row cap and CSV security headers.
- Branch `security/saga-tenant-activity-payment-export-context-20261228` is stacked on PR #409, #408, #402, #401, #400, #399, #398, #397 and #396. Source checks pass; these three read-route/test changes have not yet passed the full validation workflow. No SAGA Neon/Production DB, migration, RLS/grant, R2 object/bucket, Cloudflare setting, Vercel environment, secret, manual workflow, merge or deployment was used.


## 2026-12-28 — FCU Google Drive audit/readiness transaction context (source/CI only)

- Hardened the read-only FCU Google Drive audit POST endpoint. It now uses `requireSchoolAdmin("school_fcu")`, preserving local FCU school-admin and configured platform-manager access while rejecting other school admins.
- Local admins use `withSchoolPrincipalContextTransaction` and an in-transaction exact school/teacher/admin/enabled/verified check. The configured platform manager uses `withTenantManagerContextTransaction`, exact session ID/email/school binding and the locked configured/linked manager identity. The manager branch also locks the FCU target School row.
- Replaced unbounded `request.json()` with streamed JSON parsing capped at 2 KiB. Current-password comparison now occurs inside the validated transaction before database inventory is read.
- Split the audit core into `readInventoryFromTransaction` (SELECT-only, caller-owned validated transaction) and `runGoogleDrivePermissionAuditFromInventory` (provider GET scan, after the transaction completes). The existing standalone `runGoogleDrivePermissionAudit(prisma,...)` wrapper remains and still runs its database inventory under `SET TRANSACTION READ ONLY`. The authenticated API report labels its inventory boundary accurately as a validated tenant transaction with read-only data queries; provider GETs never hold database locks.
- Hardened the independent FCU student identity readiness GET with the same local/global admin split. Attachment and enrollment data are read through the transaction client, with a locked FCU School row for platform managers. It continues to make zero Drive API requests and does not change permissions.
- Updated `tests/google-drive-audit.test.cjs` and `tests/google-drive-audit-runner.test.mjs` for bounded body parsing, current-password transaction ordering, local/global manager revalidation, inventory/scan separation, readiness transaction reads, and zero provider permission changes.
- The grant-only legacy pilot endpoint remains byte-for-byte unchanged. No Drive permission grants or revocations, token persistence, R2/Cloudflare/Google Workspace permission changes, or external provider actions were performed. In particular, no public/anyone permission was created and no owner-managed Drive permission was revoked.
- Source review passes the endpoint, identity, request-boundary and read/write separation checks. Automatic CI is pending. The earlier PR #407 validation certified #396–#402 only; PRs #408–#411 still require a fresh combined main-targeted test/type-check/lint/build run.
- This work is on `security/saga-google-drive-audit-read-context-20261228`, stacked behind PR #410, #409, #408, #402, #401, #400, #399, #398, #397 and #396. No SAGA Neon/Production database, migration, RLS/grant, R2 object/bucket, Cloudflare setting, Vercel environment, secret, manual workflow dispatch, merge or deployment was used.


## 2026-12-28 — Integrated SAGA tenant/security validation through PR #411

- Created validation-only PR #413 at the exact PR #411 source head to run the full main-targeted SAGA regression/build, Google Chat integration, Live Quiz PostgreSQL integration, dependency security and secret scan. The validation branch is never a merge/release candidate.
- The Learning Workspace workflow reached Prisma validation and the LMS/learning-workspace tests successfully, then exposed a JavaScript test-file parse failure in `tests/tenant-billing-money.test.cjs:119`: the newly added RegExp literal over-escaped its opening parenthesis and became invalid.
- Google Chat integration validation exposed a second test-file parse failure in `tests/google-drive-audit-runner.test.mjs:356–370` from over-escaped regular-expression literals in the new Drive readiness assertions. The failure occurred before the later TypeScript/full-build stages; it is a test harness syntax issue, not evidence of a production endpoint failure.
- Corrected both test files by replacing fragile over-escaped regex assertions with literal source/ordering checks. These changes preserve the assertions' security intent and do not modify application behavior.
- On the first combined run, Dependency Security, Secret Scan and Live Quiz PostgreSQL integration passed. The failing test syntax is corrected on the PR #411 source branch; a fresh main-targeted validation run is required to certify the corrected integrated tree.
- No manual workflow dispatch/rerun, SAGA Neon endpoint/compute/branch/query, Production DB, migration, RLS/grant, R2/Cloudflare object/config, Vercel environment/secret, Drive permission change, merge or deployment was used.


### Follow-up — activity query helper assertion corrected

- The replacement integrated run reached the tenant activity/payment regression tests after the regex syntax fixes.
- One additional assertion incorrectly searched for `transaction.auditEvent.findMany` only inside the `GET` function body, while the reviewed route deliberately extracts the query into `listSchoolActivity(transaction, schoolId, page)`.
- Updated the test to inspect the helper for the tenant/actor/entity filters, deterministic ordering and page-size bound; separately verifies the authorized GET branches call the helper with their validated transaction client and that the route contains no root-Prisma access.
- No application route behavior was changed by this correction. A fresh aggregate run on the newly corrected head is still required for full validation.


### Follow-up — FCU Drive audit authorization contract aligned

- The corrected aggregate SAGA run passed the Learning Workspace regression but still found a stale FCU Drive audit source-contract test expecting the removed direct `getSession()` pattern and inline role checks.
- The route now uses the canonical `requireSchoolAdmin(SCHOOL_ID)` guard, revalidates the school principal or tenant manager in the corresponding transaction, verifies the password from the transaction client, and runs Drive inspection from the transaction-derived inventory after commit.
- Updated the regression test to verify those current authorization/transaction boundaries, bounded request parsing, fixed FCU school/file scope, rate limiting and the read-only audit-core call. It also rejects root-Prisma access and the old direct-session pattern.
- This changes only the stale test contract; application behavior is unchanged. A fresh integrated CI run is needed before typecheck/lint/build can be considered certified.


### Follow-up — Drive audit test updated to the canonical school-admin guard

- The next aggregate run moved past the tenant activity assertion and exposed a stale assertion expecting `getSession()`, inline teacher role checks, and the old `runGoogleDrivePermissionAudit(prisma, ...)` call.
- The current endpoint correctly uses `requireSchoolAdmin(SCHOOL_ID)`, then revalidates school-principal or tenant-manager authority within a transaction and reads inventory through the transaction client before the read-only Drive API work.
- Replaced the obsolete assertions with checks for the canonical school-admin guard, both transaction paths, verified school-principal attributes, bounded JSON, origin/password/confirmation/rate-limit controls, transaction-derived inventory, and no root-Prisma/direct-session access.
- This is test-only; endpoint behavior is unchanged. The corrected SAGA aggregate needs a new automatic run before full certification.


### TypeScript integration fix — Drive audit declaration contract

- The latest SAGA aggregate passed all Learning Workspace functional regressions, Class Workspace navigation, private R2 upload/orphan-cleanup safety tests, and release manifest checks.
- TypeScript then found that the FCU Drive route imported `readInventoryFromTransaction` and `runGoogleDrivePermissionAuditFromInventory`, which are exported by `google-drive-audit-core.mjs` but were absent from the companion `google-drive-audit-core.d.mts` declaration file.
- Added the two declaration signatures and a bounded opaque inventory type; the inventory reader accepts the caller-owned transaction and the runner returns the existing `RawGoogleDriveAuditReport` without opening or persisting any DB transaction.
- Extended the Drive regression test to assert that both JS exports and declaration exports remain paired. Application behavior remains unchanged by this type-level fix; integrated TypeScript/lint/build must still pass on the updated head.


### Integrated SAGA security stack validation — all required workflows green

- The corrected dependency-ordered security stack through PR #411 was validated by draft-only main-targeted PR #414 at code/test head `fdfbfe3bd2d06eaac4c76f1290cb05ac237e3583`.
- All required workflows completed successfully: Learning Workspace regression (#1875), Google Chat integration validation (#1826), Live Quiz PostgreSQL integration (#658), Dependency Security (#3285), and Secret Scan (#3275).
- Learning Workspace passed Prisma validation, LMS/Workspace and Class Workspace regression suites, private R2 upload/orphan-cleanup safety tests, release manifest checks, TypeScript, targeted lint, and Next.js production build.
- Google Chat integration passed ISO workbook tests, Prisma/schema and isolated migration checks, Google Chat OAuth and Drive/Learning upload contracts, TypeScript, and the full application build/test suite.
- The earlier test-only defects were corrected without changing the endpoint authorization behavior. The FCU Drive route's type declaration contract is now aligned with the actual exported transaction inventory functions.
- PR #414 remains Draft and validation-only. The actual security PRs remain unmerged and in their existing dependency order. No SAGA Neon/Production database, R2/Cloudflare settings, Vercel environment/secrets, Drive permissions, or production deployment were touched.


### Platform runtime and R2 secret review — 2026-12-28

- Verified both repositories use Next.js 16.5.3 and Vercel Node 24.x. CLEAR's ESLint config imports eslint-config-next/core-web-vitals and eslint-config-next/typescript, matching SAGA's presets.
- Reviewed SAGA Vercel project settings: Hobby plan, basic build machine, 300-second function timeout, and Node 24.x. The configured default Function region was iad1 while the primary SAGA Neon region is Singapore. Moved the Vercel project Function default region to sin1 and mirrored it in vercel.json. Git deployment remains disabled; no deployment was created.
- Vercel environment metadata shows SAGA R2 endpoint/access key/secret values are typed as Secrets for Production and Preview. Their values were not retrieved. The exact R2_BUCKET_NAME and cleanup-maintenance role could not be confirmed because the Vercel environment listing is truncated; do not infer absence from a partial list.
- Vercel flagged BLOB_READ_WRITE_TOKEN as a readable secret in both SAGA and CLEAR. Changed only its type to Secret; existing token values and target environments were preserved. Read-back confirms type=sensitive, visibility=secret, and no security warning on both projects.
- Existing R2 source protections are present and CI-tested: six private presigned PUT handlers sign the exact validated content length; finalization checks provider object metadata; upload caps are 3 MiB ordinary and 5 MiB Content Canvas/Class Chat; orphan cleanup is a manual dry-run-first script with 7-day minimum age, allowlisted prefixes and repeated database reference checks.
- Cloudflare bucket lifecycle/retention/versioning/public access and actual token bucket scope cannot be read through the connected GitHub/Vercel tools. No Cloudflare access token was retrieved, no bucket policy or lifecycle was changed, and no R2 objects were listed/deleted.
- PR #365 session-revocation code and additive migration are up to date with main, and its six automatic workflows passed. Its separate comprehensive auth/tenant workflow is still manual-only; it was not dispatched.


### GitHub Actions security controls — reviewed 2026-12-28

- Pinned SAGA's remaining Google Chat integration workflow actions to immutable SHA references and disabled persisted checkout credentials.
- Added a release-contract test over all nine workflows for explicit least-privilege permissions, immutable action refs, no `pull_request_target`, and exactly one branch-scoped `contents: write` workflow.
- The one write-capable workflow is the dedicated lockfile-remediation workflow, limited to `security/dec-2026-hardening`; it is not a general CI or production deployment token.
- The new Actions contract passed as part of the Learning Workspace validation workflow on the SAGA integrated head.
- Repository/organization ruleset, secret inventory, runner and GitHub environment-level controls remain separate settings review; the source scan does not certify them.


## 2026-12-30 — authorization inventory and request-body hardening

- Re-scanned the active SAGA security branch recursively: 128 API Route Handler files remain in the current tree.
- Started a source-level high-risk review of tenant-management, student provisioning, file delivery, quiz analytics and cron worker routes.
- Fixed two unbounded JSON entry points: school-admin student portal provisioning and platform tenant-manager administrator changes now use the streamed 2 KiB request-body limit and return 413 on oversize input.
- Added source regression checks for both bounded request paths in `tests/tenant-roster-manual-actions.test.cjs`.
- Open follow-ups: `profile/media` still parses multipart FormData before a hard streamed total-body cap; quiz item analysis still uses multiple root Prisma reads rather than a single transaction-bound school-principal context. These are explicitly not marked complete.
- No SAGA Neon/database connection, Production data operation, merge or deployment was performed. The current work remains on the Draft security feature branch.

## 2026-12-30 — quiz analytics transaction boundary

- Refactored teacher LMS quiz item analysis so quiz lookup, teacher/school ownership check, submitted-attempt reads and attempt count all execute through the same revalidated `withSchoolPrincipalContextTransaction` transaction client.
- Removed the root Prisma client from that route and added a regression test asserting transaction-bound reads, explicit principal binding, school/teacher ownership and the existing 500-attempt analysis cap.
- Profile media multipart parsing remains a known hardening gap pending a streamed multipart body limiter; do not mark Phase 2 route authorization inventory complete.

## 2026-12-30 — multipart upload body cap

- Added `readFormDataLimited` to stream and cap multipart requests before invoking the platform `formData()` parser.
- Applied it to `/api/profile/media` with a 3 MiB file ceiling plus 64 KiB multipart framing allowance; oversized streamed requests return 413.
- Added helper tests for valid multipart parsing and oversized chunked streams, plus route-level assertions that parsing occurs only through the bounded helper.
- This closes the post-parse-only request-size gap found during the route authorization inventory. Await the fresh GitHub Actions run before treating the change as validated.


## 2026-12-30 — profile identity endpoint body limits

- Extended streamed JSON request-body enforcement to `/api/profile/password` and `/api/profile/email-change`; both reject malformed bodies with 400 and bodies above 2 KiB with 413 before JSON parsing.
- Added `tests/auth-hardening.test.cjs` assertions for both routes, including the absence of direct `request.json()` parsing.
- Existing OTP verification, password/email update transactions, session clearing and audit behavior were preserved; this change only bounds request parsing.
- Await fresh automatic GitHub Actions on the new source head. No manual dispatch, SAGA Neon use, production mutation, merge or deployment.


## 2026-12-30 — additional profile OTP and quiz attempt body caps

- Added a streamed 2 KiB JSON cap to `/api/profile/security-otp` before parsing the password-change OTP request.
- Added a streamed 64 KiB JSON cap to `/api/lms/quizzes/[id]/attempt`; this retains room for student answer payloads while bounding the request stream and returns 413 when exceeded.
- Added source regression tests in `tests/auth-hardening.test.cjs` and `tests/lms-quiz-result-review-api.test.mjs`.
- Fresh automatic CI on the updated main-targeted validation head remains required; no manual workflow was dispatched.


## 2026-12-30 — tenant-bound file download authorization

- Refactored `/api/submissions/download` so attachment/submission ownership lookup and the final school/teacher/enrollment authorization check run through one `withSchoolPrincipalContextTransaction` client. R2 signing remains after the DB transaction commits.
- Refactored `/api/lms/lesson-attachments/[id]/download` so attachment access and student prerequisite-progress lookup share one revalidated school-principal transaction. R2 object retrieval/signing remains outside the transaction.
- Both routes now map a failed principal revalidation to 401 and no longer import/use the root Prisma client for these protected reads.
- Added `tests/file-download-tenant-context.test.mjs` to assert transaction-bound reads, no root Prisma access and provider access after authorization.
- Fresh GitHub Actions validation on the updated main-targeted head is required; no SAGA Neon or R2 provider operation was used.


## 2026-12-30 — file download transaction tests and correction

- Added source-contract tests for the submission and lesson attachment download transaction boundaries and verified R2 provider access follows authorization.
- Corrected the quiz attempt body-cap test to match the route's shared error-response helper (413 is supplied as the second argument, not a NextResponse options object).
- Tightened the lesson-download test to compare the authorization block with the provider block rather than matching an import statement.
- The first fresh validation run exposed only the test assertion mismatch; subsequent validation on the new head is still pending.


## 2026-12-30 — profile OTP delivery cleanup race

- Profile security-OTP issuance now retains the exact created OTP row ID and, if email delivery fails, deletes only that row. A failed older request can no longer delete a newer verification code created concurrently for the same user.
- Added a regression assertion for the exact-ID cleanup predicate.
- Fixed the TypeScript discriminated-union/narrowing issue found by the file-download transaction CI type-check; the returned lesson attachment record now explicitly narrows its non-null object key after the guard.
- Fresh GitHub Actions on the new head remain the final verification gate.


## 2026-12-30 — lesson download result typing refinement

- Tightened the lesson attachment authorization result to an explicit `ok: true | false` discriminant so TypeScript can safely narrow the attachment record and failure reason after the principal-context transaction.
- This is a compile-time refinement only; the authorization predicates, prerequisite checks and provider ordering are unchanged.
- Fresh CI is required on the new head.


## 2026-12-30 — public Google class-invitation body cap

- Added a streamed 4 KiB JSON request limit to the unauthenticated Google class-invitation initiation endpoint. Oversized streams return 413 before JSON parsing; malformed bodies return 400.
- Added a regression assertion to `tests/auth-hardening.test.cjs`.
- Remaining explicit gap: the endpoint's subsequent pre-session Subject, StudentSchoolRemoval, StudentDirectory and User reads still use root Prisma queries. The new public invitation context helpers are not yet wired into this route. Do not treat this endpoint's tenant-context/RLS readiness as complete; refactor and add synthetic negative tests before any Production RLS activation.


## 2026-12-30 — complete lesson download discriminant correction

- The latest type-check showed two lesson-download failure returns still lacked the explicit `ok: false` discriminator. Both teacher-ownership failure and incomplete-prerequisite failure now return the discriminated shape.
- This closes the remaining TypeScript union mismatch in the route result. Fresh CI on the next head is required.


## 2026-12-30 — submission download lint correction

- Replaced two never-reassigned `let` declarations with `const` in the transaction-bound submission download handler after CI lint flagged `prefer-const`.
- The latest run already passed the LMS regression suite, Prisma schema validation, TypeScript type-check and integration checks; rerun lint/build and all main-targeted checks on the corrected head.


## 2026-12-30 — Google class-invitation initiation tenant transaction

- Replaced root-Prisma Subject, StudentSchoolRemoval, StudentDirectory and User reads in `/api/auth/google/class-invitation` with a read-only transaction bound to the exact invitation hash, school ID and normalized student number.
- The transaction revalidates the active, unexpired DRAFT invitation and school subscription before reading removal, directory and candidate-account records through the same transaction client.
- The initial hash-only invitation lookup is used only to discover the school selector; the exact invitation is revalidated inside the scoped transaction before any roster/account data is read.
- Added a source-contract regression test. Synthetic PostgreSQL cross-tenant negative tests, full CI validation and the wider authorization inventory remain outstanding. No SAGA Neon or Production database access was used.

## 2026-12-30 — Google invitation student-number RLS probe coverage

Expanded the existing disposable PostgreSQL RLS integration harness for the public Google class-invitation initiation snapshot. The fixture now binds the Subject to both invitation hash and school; StudentSchoolRemoval, StudentDirectory and account-like rows additionally require the normalized student-number context. Two schools deliberately reuse the same student number so cross-school leakage is directly covered. Added wrong-school/hash, wrong-student-number and missing-student-number-context cases, plus a post-commit check that the student-number GUC is cleared.

Updated the auth-hardening source contract to require these integration probes. This is test-source development only; no test command, SAGA Neon/Production database, migration, RLS policy, grant, workflow, merge or deployment was used.

A final review of the synthetic account policy preserved a critical application contract: the User snapshot must still be able to read a disabled same-school account so the route can return its explicit account-disabled denial. The synthetic policy therefore scopes by school and student number without filtering disabled state, and an additional fixture asserts that disabled account remains visible only when its exact selectors are supplied.

The synthetic Google class-invitation RLS fixture now binds invitation hash + school + normalized student number for all Subject/StudentSchoolRemoval/StudentDirectory/User-like snapshot reads. A deliberately wrong invite hash with matching school and student number returns no sensitive roster/account records. A disabled same-school account is still visible under the exact selectors so the route can return its distinct disabled-account denial rather than incorrectly treating the record as absent. Test source remains unexecuted.


## 2026-12-30 — student Google identity status tenant context

- Replaced the student Google-identity status endpoint's root-Prisma lookup with `withSchoolPrincipalContextTransaction`.
- The status lookup now revalidates the ordinary student principal and active school lifecycle in the same transaction as the `GoogleIdentity` read, with both `userId` and `schoolId` selectors.
- Demo and invalidated principals remain denied; the endpoint preserves its masked-email response and private no-store headers.
- Added a source-contract regression requiring transaction context, exact tenant selectors, and no root-Prisma access.
- No tests, type-check, lint, build, workflow, SAGA Neon access, Production database operation, migration, RLS/grant change, provider permission change, merge or deployment was performed. The related student Google Drive connection endpoint still requires separate review for its demo/disconnect semantics.


## 2026-12-30 — student Google Drive connection tenant context

- Moved the student Google Drive connection GET and local DELETE database operations to `withSchoolPrincipalContextTransaction`, revalidating the active student principal and school lifecycle before protected connection-row access.
- Both reads and deletes bind the compound school/student identity; demo accounts return the existing empty/idempotent state without querying or mutating a protected connection.
- Local disconnect deletes only CLEAR's stored connection/token row. It does not call Google revocation endpoints or change owner-managed Drive file permissions.
- Added a source-contract regression for the tenant transaction, exact selectors, demo handling and no root-Prisma access. It has not been run.
- No Google API call, Drive ACL change, SAGA Neon access, Production database operation, test, lint, type-check, build, workflow, migration, RLS/grant change, merge or deployment was performed.


## 2026-12-30 — public Quick Check identity and grade transaction

- Replaced the public `/api/quick-check` root-Prisma reads for StudentSchoolRemoval, StudentDirectory and candidate User data with a read-only transaction bound to the exact school and normalized student number.
- The email-verification step now opens a Serializable transaction, binds school/student plus the exact opaque challenge ID and HMAC binding hash, and re-reads removal, directory and account state before accepting the OTP. The binding is recomputed against the current `emailIdentityChangedAt`, preventing a stale preflight challenge from surviving an account-email identity change.
- The shared email challenge is consumed and its `usedAt` state is checked inside that same transaction before Enrollment/Subject/grade-band/category/assessment/score reads are performed through the transaction client. A failure rolls the challenge consumption back with the grade read.
- Added a streamed 4 KiB JSON body cap (including chunked requests) before parsing.
- Added source-contract regressions and disposable forced-RLS fixtures using two schools that share a student number. The fixture includes wrong-school, wrong-student, missing-context, wrong-challenge, wrong-binding and unconsumed-challenge denial cases, plus post-commit context cleanup.
- Test, lint, type-check and build commands were not run; the PostgreSQL test source remains unexecuted. No SAGA Neon or Production database access, schema/migration/RLS/grant change, workflow/CircleCI, provider/email send, merge or deployment was performed. The transaction-local selectors remain context plumbing until independently reviewed Production policies and restricted-role enforcement exist.
## 2026-12-28 — Legacy FCU Drive pilot candidate GET transaction context (source/CI only)

- Hardened only GET for `/api/tenant-management/google-drive-audit/legacy-pilot`. It now uses `requireSchoolAdmin("school_fcu")`, then a transaction helper that branches between the exact local school-principal capability and the configured platform-manager capability.
- Local school admins are revalidated inside `withSchoolPrincipalContextTransaction` as the same active/verified FCU teacher with `isSchoolAdmin: true`. Platform managers use `withTenantManagerContextTransaction` with ID/email/session-school binding and the configured/linked identity check; the FCU target School row is locked `FOR SHARE`.
- Candidate attachment and enrollment reads now use the transaction client. Candidate file cap, one-row-per-entitlement selection behavior, owner connection metadata, eligibility statuses, masked email fields, signed selection tokens and response fields are preserved.
- GET still makes zero Google Drive API requests and makes no permission changes; its transaction metadata now accurately identifies the validated transaction with read-only data queries.
- The POST grant-only action in the same route was not modified. It remains a separately reviewed, tightly bounded grant path; this PR does not execute it, grant any reader permission, revoke permissions, create public/anyone permissions or persist refreshed tokens.
- Updated `tests/google-drive-audit-runner.test.mjs` to assert the candidate GET transaction boundary and its separation from the grant-only POST.
- Source review passed 10 targeted checks. Automatic CI is pending. PR #411's Dependency Security and Secret Scan both passed on head `89831cd3d117e40a6031492d65197b27416dd7bc`.
- This branch `security/saga-drive-legacy-pilot-read-context-20261228` is stacked on PR #411 and prior tenant hardening PRs. No SAGA Neon/Production DB, migration, RLS/grant, Google Drive permission, R2 object/bucket, Cloudflare/Vercel configuration, secret, manual workflow, merge or deployment was used.


## 2026-12-28 — Legacy FCU Drive pilot grant-only POST authorization and ledger boundary (source/CI only)

- Hardened the legacy FCU pilot POST to use `requireSchoolAdmin("school_fcu")` and a streamed 8 KiB request-body limit. Local FCU administrators are revalidated through `withSchoolPrincipalContextTransaction`; platform managers use `withTenantManagerContextTransaction` with exact session identity and a locked FCU target School. The current password is compared inside the same transaction before grant preparation.
- The grant preparation transaction locks the selected ClassActivityAttachment, ClassActivity, Subject, owning teacher, GoogleDriveConnection, the exact two Enrollment rows, the two student User rows, and their GoogleIdentity rows. Signed selection tokens are checked against the acting user and selected subject; both student identities must remain active, verified, distinct FCU Google identities.
- The route reads and verifies PDF metadata and original Drive ownership before creating permission intents. It then revalidates the same owner connection, attachment and two student identities in a second tenant transaction and creates a `PENDING` permission-ledger intent for each selected student before the Google Drive grant operation.
- Added `googleDriveAccessTokenInMemory` for this pilot path; refreshed credentials are not persisted to the GoogleDriveConnection row. The external operation is limited to the two selected reader grants. There is no writer grant, permission deletion, owner-managed permission revocation, or public/anyone sharing.
- Split the shared permission library for this path: provider-only reader grant; transaction-client lookup of previously SAGA-managed permission IDs; transaction-client ACTIVE/FAILED ledger writes. The older root-Prisma wrapper remains for other application callers, but the legacy pilot POST now uses the new transaction-client ledger functions. If a post-grant ledger update fails, the pre-staged PENDING row remains visible for reconciliation rather than disappearing.
- Audit event creation is also transaction-bound. Partial grants remain individually reflected in the two status results, and no automatic rollback or revocation is attempted.
- Regression assertions cover current-password timing, bounded JSON, FCU/subject/teacher/connection/student locks, PENDING-before-provider ordering, transaction-ledger success/failure helpers, non-persisting token refresh, no public sharing, and no revocation.
- This is source/CI work only: no Google Drive API was invoked and no permission was granted or revoked during development. The legacy pilot POST is still an explicit user-initiated write path; this work does not enable RLS or a restricted runtime DB role.
- Branch `security/saga-drive-legacy-pilot-grant-auth-20261228` is stacked behind #412, #411, #410, #409, #408, #402, #401, #400, #399, #398, #397 and #396. Full combined validation is pending.


## 2026-12-28 — Legacy FCU pilot pending-ledger retry and owner-lock refinement

- Finalized the owner Drive connection read as one `SELECT ... FOR SHARE` returning the exact encrypted access/refresh tokens and owner Google identity used by the pilot. It no longer reads the token row first and locks it later.
- Sorted the two selected Enrollment rows by ID before `FOR SHARE` locking the Enrollment, student User and GoogleIdentity records, giving the pilot a deterministic lock order.
- Retrying an existing permission-ledger entitlement now resets the intent to `PENDING` and refreshes only the validated owner/recipient/subject/activity metadata plus `lastError = null`; it preserves the prior permission ID and `managedBySaga` ownership state until provider verification completes.
- Provider grant failures are recorded with a generic message rather than persisting raw provider error strings. If the post-provider ledger transaction fails, the pre-staged PENDING intent remains as a visible reconciliation item; no permission revoke or rollback is attempted.
- Expanded `tests/google-drive-audit-runner.test.mjs` to assert the single locked owner-token read, deterministic student row lock ordering, and PENDING retry metadata. This is source/test work only; no Google Drive API or permission action was invoked.
## 2026-12-31 — SAGA R2 cleanup reference-coverage audit

- Cross-checked every Prisma model carrying a direct `fileKey` against the cleanup query: ClassActivityAttachment, ActivitySubmission, ActivitySubmissionFile, LmsLessonAttachment and ClassChatMessage.
- Confirmed the additional JSON attachment holders are ActivitySubmission.files and LmsQuizResponse.studentAnswerJson.attachments. Content Canvas LMS/activity images use the existing lesson/activity attachment rows, which are already part of the same query.
- Added a schema-driven source regression that fails if a future Prisma model adds a direct fileKey without a matching reference query, or if the two JSON attachment scans/content-image prefix mapping are omitted.
- Tests remain unrun until consolidated validation. The change is source/docs only; no SAGA Neon access, R2 bucket operation, object deletion, lifecycle change, credential use or deployment was performed.

## 2027-01-01 — Bounded cleanup of expired verification challenges (source only)

- Added `/api/cron/email-challenge-cleanup` (daily, `CRON_SECRET` required) to replace the removed request-time delete.
- Removes rows expired for more than 24 hours, 500 per transaction, at most 5,000 per run.
- Uses its own transaction marker `app.current_email_challenge_cleanup_worker`; a future RLS policy must allow it to read and delete expired rows only.
- Not deployed. No migration or Production data change.
## 2026-12-26 — LMS Content Canvas image authorization and cleanup (source/CI only)

- Moved teacher-owned class lookup and Draft-grade-state preflight for Content Canvas image upload URLs into a verified teacher school-principal transaction.
- Moved Content Canvas pending-image cleanup's class ownership check and both saved-reference checks (LMS lesson attachments and class-activity attachments) into one verified teacher transaction.
- R2 `HEAD`, `PUT` URL signing and object deletion all remain outside the database transactions. The provider path still rejects an already-used object key, and saved-content references still prevent deletion.
- Preserved the explicit demo-account denial, Activities read-only upload gate, 5 MB maximum, supported image MIME types, upload headers, ten-minute URL lifetime and existing telemetry.
- Added regression contracts for the transaction-client class/reference queries, absence of root Prisma calls, and post-commit R2 deletion.
- Source/CI only: no Production database, schema/RLS/grant, Neon resource, R2 object, Drive permission, environment/secret, merge or deployment change was performed.
## 2026-12-26 — Private Content Canvas image retrieval tenant scope (source/CI only)

- Moved saved LMS lesson image lookup, saved activity image lookup, prerequisite lesson-progress verification and student enrollment checks into one verified teacher/student school-principal transaction.
- Moved unsaved teacher-preview class ownership and Draft-grade-state lookup into that same principal transaction. Object keys remain derived server-side from class, teacher, image ID and purpose; client-supplied object keys are never used.
- Kept R2 HeadObject/GetObject reads outside the database transaction and preserved private/no-store, nosniff, same-origin, restrictive CSP and inline image response headers.
- Preserved the old/no-purpose fallback between lesson and activity attachments, explicit purpose handling, the 5 MB and image MIME checks, locked-lesson/prerequisite behavior and existing sanitized file-delivery telemetry.
- Added regression contracts for transaction-client reads, no root Prisma access, and post-commit provider retrieval.
## 2026-12-26 — Class Chat message and attachment tenant scope (source/CI only)

- Added a transaction-aware Class Chat subject membership resolver for teacher ownership and same-school student enrollment (including the existing student-number compatibility path).
- Moved Class Chat message pagination, cursor validation, read-receipt upsert, and message creation into verified principal transactions; membership is rechecked in the same transaction as each dependent read/write.
- Moved pending attachment cleanup's class membership and sent-message linkage checks into one principal transaction. R2 DeleteObject runs only after commit and remains blocked for an attachment already linked to a sent message.
- Moved attachment metadata lookup and access authorization into a principal transaction; R2 presigning remains post-commit. The existing upload-URL flow continues to delegate class authorization to the verified access helper and signs only after it returns.
- Added a dedicated Learning Workspace regression step for Class Chat tenant-context source contracts. No provider operation is executed while the database transaction is open.
- Source/CI only: no Production database, schema/RLS/grant, Neon resource, R2 object, secret/environment, merge or deployment change was performed.
## 2026-12-26 — Class Chat Space and Portal Chat listing tenant scope (source/CI only)

- Moved teacher Class Chat class/roster/membership summary reads, Google Chat connection lookup, and URI persistence into verified teacher school-principal transactions.
- Moved student Class Chat enrollment/space summary reads into verified student school-principal transactions using the exact student account or existing same-school student-number enrollment identity.
- Preserved legacy Google Chat Space URI resolution as a best-effort provider call outside database transactions. A returned URI is accepted only for the approved Google Chat/ Gmail hostnames, then persisted using a new principal transaction that rechecks the exact Space, subject, school and teacher ownership.
- Moved teacher/student Portal Chat class summary reads, latest-message metadata and read-receipt aggregation into school-principal transactions.
- Added dedicated source regression assertions for both listing endpoints and extended Learning Workspace and Class Messenger validation workflows.
- No Google Chat provider permissions, OAuth scopes, Google Chat membership or external Space settings were changed. Source/CI only: no Production DB, RLS/grant, Neon resource, provider credential, merge or deployment change.

## 2027-01-01 — SAGA R2 cleanup confirmation scope tightened

- Bound the versioned orphan-candidate digest to the complete candidate inventory plus the exact bucket, minimum-age threshold, and maximum deletion batch. This prevents an apply run from reusing a reviewed digest with a larger deletion cap or altered cleanup scope.
- Added a pure regression proving that changes to the bucket, age threshold, batch cap, candidate count, or key-set accumulators produce a different digest; invalid batch limits fail closed.
- Source-only change on the R2 cleanup Draft PR. No R2 listing/deletion, Neon query, credential access, workflow dispatch, merge, or deployment was performed.
## 2026-12-27 — Harden school administrator assignment boundary (source/CI only)

- Updated `PATCH /api/tenant-management/schools/[schoolId]/administrators` to parse JSON through the streamed 2 KiB request-body limiter and return 413 for oversized requests.
- Moved target-teacher lookup and platform-manager identity classification into the same mutation transaction. The transaction first serializes administrator changes with the school advisory lock, then selects the exact same-school TEACHER row `FOR UPDATE`.
- The locked row is rechecked against the configured platform-manager email/link before any school-admin privilege change. The update is conditional on the exact teacher ID, school, role, current admin flag, email and tenant-manager identity.
- The last-administrator count and the privilege update remain serialized; the audit event remains in the same transaction. Added a source regression to the existing tenant roster test suite, which is already part of `test:tenant`.
- This is an endpoint-specific guard, not completion of the platform-manager RLS capability design or the remaining tenant-management route inventory.
- No SAGA Neon endpoint/compute/branch/query, Production database, RLS policy, role/grant, R2 object/bucket, Cloudflare setting, Vercel environment, secret, provider permission, manual workflow dispatch, merge or deployment was changed.


- Tracking correction: the initial [Draft PR #393](https://github.com/engrken/mysaga/pull/393) was closed as superseded because its branch was behind the updated base. The same four-file change was reapplied on current `main` and is tracked in [Draft PR #394](https://github.com/engrken/mysaga/pull/394), based at `3b716912775d56ea42337b41dd620ca928196cc5`.
## 2026-12-27 — Revalidate authority during student portal account provisioning (source/CI only)

- Hardened `POST /api/tenant-management/schools/[schoolId]/portal-account` with a streamed 2 KiB JSON body limit and explicit 400/413 handling.
- Moved current-password verification into the same database transaction as student account creation/resend, activation-token issuance, enrollment linking and the audit event.
- For ordinary school administrators, use `withSchoolPrincipalContextTransaction` so the current User and School rows are locked/revalidated for the operation; additionally require the same actor to remain an active, verified TEACHER with `isSchoolAdmin=true` inside the transaction before provisioning.
- The platform tenant-manager path remains a distinct cross-school exception: it locks the exact actor User row with `FOR SHARE`, rechecks active/verified teacher state and the configured/linked tenant-manager identity inside the transaction, then performs the target-school operation. This does not yet supply the future dedicated restricted-role/RLS platform-manager capability.
- SMTP remains after commit. On delivery failure the existing exact activation-token cleanup and redacted audit event remain outside the provisioning transaction.
- Added regression checks to `tests/tenant-roster-manual-actions.test.cjs`; that test is included in `npm run test:tenant` and the full `npm run test` CI job.
- No SAGA Neon endpoint/compute/branch/query, Production database, migration, RLS policy, role/grant, R2 object/bucket, Cloudflare setting, Vercel environment, secret, external provider permission, email dispatch, manual workflow dispatch, merge or deployment was changed.


- Tracking: opened [Draft PR #395](https://github.com/engrken/mysaga/pull/395). Exact-head GitHub Actions validation is pending; keep the PR Draft until full regression/build, secret scan, dependency security and focused review complete.


- First exact-head Learning Workspace CI attempt exposed a test-contract naming mismatch only: the new assertion used `tenantManagerIdentityValid` while the implementation variable is `managerIdentityValid`. The source change compiled through Prisma validation and the learning/LMS regression step; the tenant test stopped at that assertion before later build steps. Corrected the regression assertion in commit `c15fb7fb1af347a1c25446753b2e18467248e434`; rerun is pending.


- Corrected CI follow-up (2026-12-27): the rerun on corrected source commit `c15fb7fb1af347a1c25446753b2e18467248e434` passed Prisma validation, Learning Workspace tests, the tenant/navigation test suite, R2 safety tests, release tests, TypeScript, lint, Secret Scan and Dependency Security. The Next.js production build step was still in progress at the time of this note. Later branch changes are documentation-only; no application/test source changed after the corrected commit.
- Next tenant-management tranche identified: `student-removals/route.ts` and `student-directory/import/route.ts` still perform administrator password verification using root Prisma before their mutation transactions. Move actor revalidation/password confirmation into the same transaction as removal/restoration or batch import. Preserve the platform-manager cross-school exception as its own reviewed authority path. Apply small streamed body caps to student removal and a separately sized cap compatible with the 250-row import schema.


- Final corrected PR #395 CI result (2026-12-27): Learning Workspace regression **passed**, including schema validation, all configured regression suites, TypeScript, lint and Next.js production build. Secret Scan **passed**. Dependency Security **passed**. These runs executed against corrected application/test commit `c15fb7fb1af347a1c25446753b2e18467248e434`. A subsequent Git comparison confirms the four commits after that test commit changed only `docs/DEV_LOG.md` and `docs/tenant-database-access-path-inventory.md`; the application and test source are unchanged. PR #395 remains Draft for focused security review; it was not merged or deployed.
## 2026-12-26 — Google Chat OAuth, Space provisioning and roster sync tenant scope (source/CI only)

- Moved Google Chat OAuth state-bound teacher lookup, existing connection/linked-Space checks, and connection upsert into verified teacher school-principal transactions. Token exchange and Google userinfo calls remain outside transactions.
- Moved Google Chat access-token refresh persistence into a verified teacher transaction with an exact connection ID, school ID and teacher ID predicate; refresh token exchange remains outside the transaction.
- Moved confirmed-deleted Space association cleanup and membership reset into a verified teacher transaction. A Google 404/410 is required before clearing the SAGA link; authorization/transient provider failures do not clear it.
- Moved Google Chat enrollment invitation preflight and membership-sync state persistence into teacher-principal transactions. Revalidate the exact class owner, same-school verified active student, same-school verified Google identity, teacher connection and membership scope before any provider invitation.
- Moved member removal preflight and result-state updates, class roster count/pending queries, best-effort Space provisioning persistence, and student membership retry queries into verified teacher or student principal transactions as appropriate.
- Moved teacher Space status/link/relink and manual roster-sync endpoint database lookups, deletion/reset, pending selection and counts into principal transactions. Google OAuth, Google Chat Space/member API calls and external Space creation remain outside database transactions. Space creation/link persistence rechecks the teacher-owned class and existing link.
- Updated all sync/removal callsites to pass the owning teacher ID explicitly. The service no longer treats enrollment ID or school ID alone as authority.
- Added a focused Google Chat tenant-context regression suite to Learning Workspace and Class Messenger validation. Google Chat scopes, provider permissions, user memberships, Space settings, secrets and credentials were not changed.
- Source/CI only: no Production database, RLS/grant, Neon resource, migration, provider grant, merge or deployment change was performed.
