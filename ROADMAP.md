# SAGA Portal — Technical Roadmap & Development Cycle

**Roadmap date:** 16 December 2026  
**Planning horizon:** Next 90 days, followed by gated strategic work  
**Repository:** `engrken/mysaga` (`main`)  
**Production:** https://my.sagaportal.online  
**Status:** Engineering recommendation reconciled against repository, merged PR #291, production deployment and read-only telemetry evidence checked on 16 December 2026.

---

## 1. Executive direction

SAGA should develop in this order:

1. **Protect student and teacher data.** Remove automatic public Google Drive sharing and safely migrate existing attachments.
2. **Stabilize the workflows already in daily use.** Grades, LMS activities, submissions, attendance, class communications, and mobile access must be predictable before adding more major features.
3. **Control infrastructure consumption.** Reduce unnecessary database round trips, avoid preview deployment churn, and keep Neon branches within quota.
4. **Add the engineering file-viewing advantage.** Introduce AutoCAD and other engineering-file previews through separately gated integrations.
5. **Make revenue operational.** Package onboarding, training, support, and premium school features; then improve subscription billing and Learning Hub monetization.
6. **Release advanced realtime features only after production-readiness gates pass.** Live Quiz remains a separate, disabled feature until its remaining testing and operations work is complete.

The main principle is to strengthen SAGA's reliability and trust before expanding its feature surface. The roadmap is intentionally sequenced to avoid unnecessary Neon schema changes and repeated Vercel deployments.

## 2. Verified product and infrastructure baseline

### 2.1 Current application capabilities

The codebase already contains a substantial academic portal. The roadmap should improve and complete existing flows rather than duplicate them.

| Area | Current baseline | Roadmap treatment |
|---|---|---|
| Tenant and identity | School-scoped teachers/students, role checks, school plans, tenant management, encrypted Google OAuth tokens | Harden permissions and operational controls; avoid reworking working authentication without evidence |
| Gradebook | Weighted grading hierarchy, grade calculation, exports, grade verification workflow, and post-submission amendments with registrar resubmission | Preserve grade validation and export formats; retain immutable submitted revisions and auditable resubmission history |
| LMS | Learning Management activities, lessons, quizzes, assignments, resources, submissions, rubrics, student notes and responses | Reliability, access control, mobile QA and workflow polish |
| Attendance and reporting | Attendance and teacher Learning & Grade Insights charts | Validate calculations, labels, date/term filters and accessibility |
| Class communication | Google Chat integration and SAGA class messaging features | Keep access tenant-scoped; improve monitoring and mobile usability |
| Attachments | Private R2 for supported small uploads; Google Drive for larger teacher/student files | Priority security migration; unify preview and permission rules |
| Learning Hub | Ten initial articles across five topic areas; ad reservations and public content routes | Build quality content and useful student discovery before scaling ad inventory |
| Plans and billing | FREE/PREMIUM/ENTERPRISE limits; tenant invoices and manually recorded payments | Productize plan entitlements and improve financial correctness before online payments |

### 2.2 Verified stack and production release state (16 December 2026)

- Runtime baseline: Next.js 16.4.6, React 19.3, Node.js 24.x, Prisma 7.10.1 and PostgreSQL on Neon. The current production package version is `0.55.0-beta.1`.
- Production is deployed from `main` at merge commit `da84eb25bd1880e1e7f868ec57ea0dd91aec28dc` (PR #291). Vercel deployment `dpl_J8f64155fCrJALBn3naBWfJ8bNAH` is `READY`; the production aliases are `my.sagaportal.online`, `sagaportal.online`, and `mysaga.vercel.app`; the footer build identifier is `da84eb2`. Application version remains `0.55.0-beta.1`.
- Vercel project: `faculty-grade-portal`, Hobby plan. `vercel.json` explicitly disables Git deployments for every branch except `main`; routine feature/documentation branches must not create Preview deployments.
- The restricted-Drive-access Prisma migration `20261215000000_private_google_drive_access` was applied to production Neon `main` and recorded in `_prisma_migrations` on 15 December 2026. The development log records checksum `2b4d3349b480ac4db7d49dd5ea20be5ee301b6ed463edb5e6e606eb6b5ddf282` and 22 applied statements.
- The Neon branch inventory was rechecked read-only on 15 December 2026 and contains exactly two branches: production `main` (`br-withered-sky-b324zlc3`) and the existing `pre-parent-budget-rollout-backup-2026-12-04` (`br-bold-wildflower-b3v8kwk8`). Retain the backup until its purpose and rollback requirement are verified; do not delete it without an explicit cleanup decision.
- The bounded FCU provider-side ACL audit is complete for its six legacy PDF files and two external folder references. It found six direct public reader grants and inherited permission entries on all six files, but no inherited-public or domain-wide permissions. No ACL has been modified; wider legacy references and unrelated Drive resources remain outside that audit's coverage.

### 2.3 Pull requests and dependency status

| PR | Current state (16 Dec 2026) | Roadmap decision |
|---|---|---|
| #284 — Drive audit scan-status correction | Merged | Included in current main; truncated permission listings remain PARTIAL rather than being reported as fully scanned. |
| #285 — Restricted Google Drive access | Merged; production deployment READY | New SAGA-managed Drive files use restricted recipient permissions and lifecycle tracking. |
| #286 — FCU legacy Drive readiness and grant-only pilot | Merged; production deployment READY | Adds database-only identity readiness and a one-file/two-student grant-only pilot. No Drive grants or revocations have been executed. |
| #287 — SAGA Chat ↔ Google Chat final roadmap milestone | Open draft; documentation only | Adds Cycle 7 as the final planned feature implementation, followed by a maintenance-focused pause. |
| #289 — Student Google identity self-link and reminder | Merged; production deployment READY | Students can link their own verified Google identity and receive a session-dismissible reminder while unlinked. No Drive scopes or permissions are added. |
| #290 — Activity badge request-budget reduction | Closed; superseded | Original branch targeted the pre-PR #289 baseline. Its implementation was carried forward to the new production mainline in PR #291. |
| #292 — External attachment link and preview clarity | Open draft; documentation and UI/test changes | Keep separate from Cycle 2. No provider ACL, OAuth scope, database or production change until independently reviewed and approved. |
| #291 — Activity badge request-budget reduction | Merged 16 Dec; production deployment READY | One session resolution, no tab-triggered refresh, coalesced passive refreshes, immediate activity-event refreshes and redacted per-request timing logs. Production measurement is now enabled; representative traffic evidence is still pending. |
| #267 — Tiptap dependency alignment | Closed without merging | Do not treat as an open release blocker. Recheck current package/lockfile alignment only if dependency drift or a reproducible issue is observed. |
| #224 — Live Quiz engine | Open draft; unmerged | Keep disabled and out of the routine release path. Apply the explicit production-readiness gate in Cycle 6. |
| #160 — Cognix database health reporting | Open draft; unmerged | Keep parked; it is opt-in and does not replace SAGA-native operational monitoring. |

### 2.4 Current technical debt and risk items

**Legacy Google Drive exposure confirmed; migration remains gated.** The FCU browser audit on 15 December 2026 found direct `anyone` / `reader` permissions on all six scanned pre-existing Drive files. It also found inherited permissions on all six files, but no inherited-public or domain-wide permissions. Do not assume the inherited entries are safe to remove; do not remove any access until the intended student recipients have verified Google identities and replacement access has been tested. Two teacher-supplied folder links are external references, not SAGA-uploaded attachments; their metadata checks failed and require owner-side sharing verification rather than file migration.

**Activity badge API and query budget.** Cycle 2 Phase 1 was merged in PR #291 and deployed to production on 16 December 2026: one session resolution per badge request, no tab-change refetches, coalesced passive refreshes, immediate activity-event refreshes and redacted per-request timing events. The instrumentation is active, but a representative production sample has not yet been collected; see the Cycle 2 Phase 2 checkpoint. Neon `pg_stat_statements` remains uninstalled. Do not add indexes or caches until representative production workload measurements justify them.

**LMS attachment journey.** The historical LMS attachment issue still needs an end-to-end teacher-upload → publish → student-preview → submission/review acceptance pass. Do not treat isolated PDF preview work as proof that the full workflow is healthy.

**Financial precision.** `TenantPayment.amount` and `TenantInvoice.amount` were previously identified as floating-point fields. Reconfirm the current schema before planning any billing conversion; do not silently reinterpret financial records.

**Live Quiz is not production-ready.** Keep PR #224 in draft and flags disabled until authenticated HTTP/browser E2E, real provider/reconnect verification, scheduler and monitoring, operator recovery, remaining question/review workflows, load testing and a pilot/rollback plan are all complete.

---

## 3. Priority roadmap: next 90 days

Estimates below are relative development cycles, not fixed calendar promises. A cycle should close only when its exit criteria pass.

### Cycle 0 — Release hygiene and production baseline

**Priority:** P0  
**Status:** Mainline production baseline established; the full functional smoke checklist is not yet documented as complete.

**Current evidence (15 December 2026)**
- Current `main` commit `68e83f3ceacdf097458f2175a289c406ee1595d1` (PR #289) is deployed to Vercel Production deployment `dpl_6cVYG38J2Tx9t7Mkq53oxa9NwxQA`, status `READY`.
- Production version is `0.55.0-beta.1`; the deployed footer build identifier is `68e83f3`. The previous `ebc2b9d` production deployment remains the rollback candidate.
- PR #267 (Tiptap dependency alignment) is closed without merging. It is not an outstanding PR; reopen dependency work only if current package/lockfile inspection shows drift or a reproducible defect.
- PR #224 (Live Quiz) and PR #160 (Cognix reporting) remain open drafts and are excluded from this release path.
- Keep the main-only deployment policy and batch future production changes. Do not create Preview deployments for routine verification.

**Remaining close-out check**
- Record a controlled production smoke test for sign-in, teacher gradebook, student dashboard, roster, LMS materials, submissions and class communications when the owner is available. Do not claim these workflows passed solely because the Vercel deployment is READY.

**Exit criteria**
- Main is green and the production deployment is READY.
- A current rollback candidate and the deployed SHA/version are recorded.
- The core teacher/student smoke checklist is completed with sanitized evidence, and no unresolved P0/P1 regression is found.
- PR #267 is either intentionally left closed or reopened only on new evidence; it is not silently carried as a blocker.

### Cycle 1 — Google Drive security and legacy attachment migration


**Implementation checkpoint — restricted Drive access, FCU audit and pilot (15 December 2026):** PR #285 and PR #286 are merged into `main`; at this historical checkpoint the production commit was `ebc2b9d5fa5606fd7ffc10c936533c3958dab0e0`, Vercel deployment `dpl_433KPVMcL87Wfy9YjcRZzBEFnYVg` was `READY`, and version was `0.55.0-beta.1`. The FCU browser audit completed at **19:22:33 Asia/Manila** on 15 December 2026. It scanned six distinct file IDs and found six direct `anyone` / `reader` grants plus inherited permissions on all six files; no inherited-public or domain-wide permissions were found. Two teacher-shared folder references (`Group Activity - ACTIVITY 2` and `Individual Activity - ACTIVITY 1`) could not be read by the connected Drive app. The teacher confirmed these are external folder links, not SAGA uploads; preserve them and do not enumerate folder contents. No ACL was changed by the audit or deployment. The FCU-only student identity-readiness gate and one-file/two-student grant-only pilot from PR #286 are deployed, but no pilot grant or public-permission revocation has been executed. The first production readiness snapshot (15 December 2026, 21:03 Asia/Manila) reported six referenced PDFs across three classes, 15 active enrollment rows, 10 distinct active roster members, zero verified Google identities, and zero active roster entries without a SAGA account. Candidate checkboxes remain disabled until a student's verified Google identity is linked. The identity-only student self-link flow was subsequently released in PR #289 and is now included in production. It must not invoke ordinary student sign-in's class-material Drive synchronization, because that routine can grant multiple class files and would defeat the two-student pilot boundary. After students link their own accounts, the administrator can reload readiness, choose one PDF and exactly two students, then conduct account-level access tests. Preserve all public and inherited ACLs until that test passes and a separate revocation change is reviewed and approved.

**Priority:** P0 / highest product risk  
**Target effort:** 2–3 cycles

**Design decision**

Do not use `Anyone with the link · Viewer` for new SAGA uploads. For Google Drive-owned files, the efficient default is for SAGA to manage restricted `user`/`reader` permissions for the exact Google accounts authorized for that class or submission. Record the Google account identity separately from the SAGA login email; never assume that those addresses match. For files requiring stronger SAGA-only authorization or where direct Drive ACLs are unsuitable, move the file to private R2 and issue short-lived access only after SAGA checks the user's enrollment/ownership.

Do not make Vercel function proxying the default delivery path for every large file. It adds runtime/bandwidth cost and introduces response streaming, range-request and operational complexity. Keep large-file delivery on Drive's own permission enforcement or private object storage where appropriate.

**Additional design decision — Google-first identity and class enrollment (added 15 December 2026)**

Make Google the preferred identity and onboarding path for students joining classes, while retaining SAGA password sign-in as a controlled fallback during migration. This is an identity and enrollment change, not a blanket Google Drive or Google Chat authorization.

**Student login and invitation journey**
1. On the public login page, present **Continue with Google** as the primary sign-in action. Keep the existing SAGA email/password path available while existing accounts are linked and edge cases are resolved.
2. For a student joining through a class invitation, accept the invitation code first so SAGA can identify and validate the school, class, expiry and enrollment eligibility. Then send the student through Google authentication and return them to that exact invitation context using signed, short-lived OAuth state.
3. Verify Google's ID token and issuer/audience/nonce, retain the stable Google `sub` as the identity key, and record the verified Google email separately. Do not use email as the permanent Google identity key.
4. For a new student, require the valid class invitation plus the school's existing student-directory checks, including Student ID and an exact match between the verified Google email and the directory's registered email. Only then create the SAGA account, link the Google identity and enroll the student. A Google login alone must never create a student account or bypass directory, school, invitation, tenant, roster-removal or enrollment checks.
5. For an existing SAGA account, link Google only through a verified, conflict-checked account-linking flow. Do not create a duplicate account, silently replace an already-linked Google identity, or merge accounts based on a name or an unverified email. Keep password recovery and a secure fallback for students who cannot complete Google authentication.
6. After successful enrollment, provision the new student's access to the relevant private class materials. Do not block class enrollment if Drive permission provisioning is temporarily unavailable; queue an idempotent retry and show a clear file-access setup status.

**Authorization boundaries**
- The Google login request must remain limited to identity scopes (`openid`, verified email and basic profile where needed). It must not request Drive or Chat scopes.
- A student does not need to authorize their own Drive just to view a teacher's protected class files. Use the teacher/file-owner's authorized Drive connection to grant the student's verified Google account an individual `user` / `reader` permission on each applicable file.
- Request the student's separate `drive.file` grant only when the student actually needs to upload larger assignment submissions to their own Drive. Keep this separate from login and from viewing teacher materials.
- Keep Google Chat authorization and tokens entirely separate. Class membership or Google login must not silently authorize Chat message sending or any other Chat operation.
- Explain the purpose of Google identity linking before redirecting to Google. Store only the identity and authorization data required for the documented purpose; encrypt OAuth tokens where a separate Drive or Chat grant is actually used.

**Identity and permission lifecycle**
- Persist a tenant-scoped mapping from SAGA user to Google stable subject (`sub`) and verified Google email. Enforce uniqueness so one Google identity cannot be silently linked to multiple SAGA accounts in the same product identity model; provide a controlled support/recovery process for legitimate account changes.
- Track each SAGA-managed Drive permission against the Google file ID, school, class/activity/submission, Google subject/email, permission ID, granting connection/owner and current status. Reuse existing models where sufficient; add schema only when required for safe lifecycle and auditability.
- Provision and reconcile access when a student enrolls, a protected material is published or updated, and a verified Google identity is linked. Operations must be idempotent, retryable and tenant-scoped.
- On class withdrawal, transfer, account deactivation or file deletion, remove only the SAGA-managed direct permissions that are no longer justified by any active entitlement. Preserve access where the same student remains legitimately enrolled through another applicable class or relationship. Never assume an inherited folder/shared-drive permission can be deleted from an individual file.
- If a student changes their Google account, verify the new identity, grant and test replacement access first, then revoke the old SAGA-managed permission only when no remaining entitlement requires it. Record failures and provide a recovery path rather than silently breaking access.

**Pilot and rollout gates**
- Pilot with one teacher, one class and at least two student test accounts, including a wrong/unrelated Google account.
- Verify new Google-first registration, existing-account linking, same-email enforcement, invitation expiry/replay, duplicate-account prevention, tenant isolation, student removal, account switching and mobile-browser recovery.
- Demonstrate that the intended Google account can open a private teacher Drive file while an unrelated Google account cannot. Verify that class enrollment remains complete and retryable if Google Drive is temporarily unavailable.
- Keep the existing password path available during the pilot. Do not force all users to relink in one release.
- Roll out to new student enrollments first; migrate existing accounts in a measured, reversible sequence. Communicate any required Google linking before restricting legacy file access.
- Do not revoke existing public Drive permissions until the legacy audit and restricted-access pilot prove that all intended recipients retain access. Use the existing batch migration and per-file exception handling below.

**Work**
1. Audit all upload, finalize, preview and download call sites that currently grant `anyone` access. Cover teacher materials, lesson attachments, class activities, student assignment submissions and every retry/finalization path.
2. Change future uploads so no code path creates an `anyone` permission. Replace tests that currently assert public sharing with tests that assert restricted permissions and authorization checks.
3. Add/confirm an attachment access record or equivalent metadata linking the provider file ID to school, class, activity/submission, uploader, allowed role, intended Google account(s), and permission IDs. Reuse existing attachment metadata where sufficient; add schema only where the access lifecycle cannot otherwise be represented safely.
4. Build a read-only legacy audit first. Report direct public permissions, inherited folder/shared-drive permissions, missing owners/connections, missing class/activity relationships and mismatched metadata. Do not mutate permissions in the audit stage.
5. Add a restricted, administrator-only file-level report after the aggregate audit. Show file names, Drive owner accounts, SAGA owner role, permission principal type/role, direct-versus-inherited status, link discoverability and unresolved legacy reference labels. Use a strict response allowlist; omit Drive file IDs, permission IDs, SAGA user IDs, raw URLs, tokens and provider errors. Keep the report in browser memory only and do not persist it.
6. Review the detailed report with the FCU administrator and classify intentionally public teaching resources separately from potentially sensitive student/institutional files. No permission change is authorized by the report itself.
7. Pilot restricted permissions on a small set of teacher materials and assignment submissions. Verify teacher, enrolled student, student-submitter and unrelated-account behavior with separate test accounts.
8. Add lifecycle synchronization: enrollment, class removal/transfer, teacher ownership change, class archival and attachment deletion should reconcile the corresponding Drive permissions. Make operations idempotent and retryable.
9. Migrate old files in batches. Remove public permissions only after the replacement access works. Keep per-file outcomes: migrated, already private, inherited access needs owner action, owner disconnected, failed and manual review.
10. Update Privacy Notice, Terms, teacher instructions and student-facing download/preview messages to match the new behavior.
11. Run the grant-only pilot on one allowlisted existing PDF and exactly two verified students; record the per-recipient ledger outcomes and verify access with both intended accounts plus one unrelated account before any public-grant removal.

**Important migration rules**
- Existing file IDs and files remain in Google Drive; changing permissions does not delete or re-upload the file.
- Removing the public permission breaks access for people without another permission. An authorized recipient must sign in with the exact Google account SAGA granted.
- Folder/shared-drive inherited permissions need separate handling; an inherited permission may not be removable at the individual-file level.
- A file already downloaded by someone cannot be recalled. Permission migration prevents future access through the revoked link; it cannot retrieve copies.
- Never revoke public access across the entire library in one untested batch.

**Exit criteria**
- All new Drive uploads use restricted access.
- Cross-tenant, wrong-class, unenrolled-student and unrelated-Google-account access tests fail closed.
- Pilot legacy files remain usable by intended users after revocation of `anyone` access.
- Unresolved/inherited cases remain visible in a migration report and are not silently changed.

### Cycle 2 — Performance, query budget and operational reliability

**Priority:** P0 / P1  
**Target effort:** 1–2 cycles; can overlap with migration testing

**Implementation checkpoint — Phase 1 (16 December 2026; [PR #291](https://github.com/engrken/mysaga/pull/291), merged and deployed to production)**

- The activity-badge endpoint now calls `getSession()` exactly once and accepts only the STUDENT or TEACHER roles. Database-backed session/account/school validation, demo behavior, teacher/student role paths, tenant filters, academic period filters, count semantics and the API response shape remain unchanged.
- The portal no longer refetches badge counts on every active-tab change. Initial load and academic-period changes still refresh immediately. Focus/visibility refreshes use a 15-second passive cooldown, while explicit submission/grading events bypass it and force an immediate refresh.
- Concurrent refreshes are coalesced. If an activity event fires during an in-flight request, one forced follow-up refresh is queued so an event-driven count update is not lost.
- Source inspection identified the duplicate teacher session resolution and tab-change trigger. No production request-frequency, query-plan or latency measurement is claimed. Student badge calculation still needs enrollment, lesson/progress and pending-assignment reads; teacher badge calculation still needs the pending-review count.
- No database schema, index, cache or Neon change is justified by the current evidence. The next measurement phase must use read-only query plans and controlled request/latency evidence before recommending database optimization.

**Historical measurement checkpoint — Phase 2 baseline (15 December 2026; read-only; incomplete)**

The production inspection was limited to aggregate row counts, table/index definitions, PostgreSQL planner estimates (`EXPLAIN` without `ANALYZE`) and available platform telemetry. No student records, submission content, identities or per-user activity were retrieved.

- **Current row counts:** `Enrollment` 201; `Subject` 21; `LmsActivity` 15; `LmsModule` 8; `LmsLesson` 15; `LmsLessonProgress` 2; `ClassActivity` 11; `ActivitySubmission` 0. These counts describe the current production snapshot, not expected peak scale.
- **Student enrollment lookup:** the planner estimates sequential scans on `Enrollment` and `Subject`, followed by a sort/limit (estimated total cost about 10.01). At the observed 201/21 rows this is not evidence for another index.
- **Student lesson lookup:** the planner uses existing indexes on `LmsActivity(type, isPublished)`, `LmsLesson(activityId)` and `LmsModule(classId, orderIndex)`. The `isPublished` module predicate is applied as a filter.
- **Student progress lookup:** the planner uses the existing unique composite index `LmsLessonProgress(studentId, lessonId)`.
- **Pending assignment count:** the planner uses `ClassActivity(subjectId, status, publishAt)` and `ActivitySubmission(enrollmentId)` for the anti-join. The submissions table currently contains zero rows.
- **Teacher pending-review count:** the planner scans the small `Subject` table, uses `ClassActivity(subjectId, status, publishAt)` and uses `ActivitySubmission(activityId, enrollmentId)` for submission lookup. The submissions table currently contains zero rows.
- **Plan limitation:** these were estimates only (`EXPLAIN`, not `EXPLAIN ANALYZE`), built with synthetic placeholder identifiers to avoid accessing student rows. Estimated cost is not measured duration and should not be interpreted as production latency.
- **Vercel telemetry limitation:** the linked project is on the Hobby plan. Route-level function-invocation count and response-time queries returned HTTP 402 because Observability Plus is required for those queries (available on Pro/Enterprise). No Vercel plan or billing setting was changed. A production runtime-log search for `activity-badges` over the last 50 minutes returned no matching application log entries; application logs are not an access log, so this does not establish zero requests.
- **Hobby-compatible collection path (planned on 15 December, before merge):** PR #291 added one structured `[saga:performance] activity-badges` event per endpoint invocation, with random request ID, role category, outcome/status, total duration, session duration and relevant enrollment/badge-query durations. It omits student/teacher/school/class identifiers, email, academic period, request parameters, badge counts, exception text and academic content. The 16 December production deployment now enables this event; the post-release observation is recorded below.
- **Neon telemetry limitation:** `pg_stat_statements` is not installed on production `neondb`. Neon refused the slow-query/call metrics request and explicitly requires installing the extension, which changes database configuration. It was not installed; no `calls`/outlier data or historical query latency was available.
- **Infrastructure confirmation:** read-only Neon branch inventory returned exactly two branches: production `main` and `pre-parent-budget-rollout-backup-2026-12-04`. No branch was created or deleted.

**Production telemetry checkpoint — Phase 2 (16 December 2026; read-only; partial)**

- **Release identity:** PR #291 merged to `main` as `da84eb25bd1880e1e7f868ec57ea0dd91aec28dc`. Vercel production deployment `dpl_J8f64155fCrJALBn3naBWfJ8bNAH` reached `READY` at 02:39:44 UTC (10:39:44 Asia/Manila) on 16 December. The deployed footer reports version `0.55.0-beta.1` and build `da84eb2`.
- **Live smoke checks:** `https://my.sagaportal.online` returned HTTP 200. `/api/health` returned HTTP 200 with `database: ok`. These confirm the public homepage and health endpoint only; they do not exercise an authenticated teacher or student badge request.
- **Application runtime logs:** a production search for `activity-badges` scoped to the new deployment returned no matching records during the available 55-minute lookback (`2026-12-16T01:45:56Z` to approximately `02:40:56Z`). The deployment had been `READY` for only about one minute at the end of that window, so the sample is too short to be representative. A separate project-level function-log grouping by request path returned no groups in that window. This is not evidence that the endpoint received zero requests.
- **Runtime errors:** Vercel's one-hour clustered runtime-error query returned no matching runtime errors. This is a short post-release observation, not a long-term stability conclusion.
- **Platform metrics:** the read-only production function-invocation query (`vercel.function_invocation.count`) returned HTTP 402 `payment_required`; Vercel stated that Observability Plus is required for this team. No paid plan or billing change was made. The local CLI fallback could not be run because the execution environment has no Vercel CLI installed or local Vercel CLI credentials configured. No new sandbox was provisioned.
- **Sampling integrity:** no synthetic requests were sent to the activity-badge endpoint to manufacture measurement events. No student/teacher identities, submissions, grades or private records were read for telemetry. The existing instrumentation emits only its documented redacted fields when a real endpoint invocation reaches the route.
- **Operational boundary:** no Neon connection, query, branch, migration, seed, extension install, database write, Vercel deployment, preview deployment, OAuth change, Drive ACL action, plan change or billing change occurred during this measurement checkpoint.

**Next measurement gate**
- Recheck the redacted event logs after representative student and teacher use resumes after the school break (expected after 3 January 2027). Collect multiple active days, confirm both `STUDENT` and `TEACHER` paths have real samples, then report event count and median/P95 for `durationMs`, `sessionMs`, `enrollmentQueryMs` and `badgeQueryMs`.
- Keep the existing query plans and indexes unchanged until a measured bottleneck is demonstrated. Do not install `pg_stat_statements` or enable paid Observability Plus without separate approval.

**Decision (updated 16 December):** no index, cache, schema change or query rewrite is justified. Phase 2 remains **open** because the post-release observation window is too short to establish representative request frequency or latency. The redacted per-request event is deployed, but no matching `activity-badges` log records appeared in the first approximately one-minute post-READY observation window. A Vercel Observability Query for production function-invocation counts returned HTTP 402 because the team requires Observability Plus; the local CLI fallback was unavailable, and no plan/billing change was made. Application logs are not a request-access ledger, and the absence of matching records does not prove zero requests. Neon `pg_stat_statements` remains uninstalled; any extension installation still requires explicit owner approval. No database, plan, billing or configuration change was made in this checkpoint.

**Work**
- [x] Refactor `/api/portal/activity-badges` to perform one session/role resolution per request while retaining database-backed account, school and role validation.
- [x] Remove active-tab changes as a refresh trigger; coalesce passive refreshes and preserve immediate submission/grading refreshes.
- [ ] Measure representative badge query plans, request frequency and latency using controlled production evidence. Add indexes only if the plans justify them.
- Review indexes and high-volume lookups around enrollments, lesson progress, activity submissions, Google Drive permission sync and teacher reports. Add indexes only when supported by query plans and production evidence.
- Add bounded caching for non-sensitive reference/config data. Do not cache grades, private submissions or permission decisions across users.
- Add request IDs and structured, redacted logs for upload, preview, download, OAuth refresh, LMS publish and submission review. Never log OAuth tokens, raw student submissions or signed private URLs.
- Establish a weekly restore/backup verification drill and an incident checklist. Test restore, not just backup creation.
- Review cron and polling frequency; batch background work and use bounded retries/idempotency.

**Neon and Vercel budget controls**
- The Neon branch inventory was rechecked read-only on 15 December 2026 and contains two branches (production `main` plus the existing 4 December backup). Do not create a Neon branch for every UI-only PR. Do not create or delete branches for this measurement cycle; retain the backup until its rollback purpose is explicitly resolved.
- Retain the December 4 backup branch until its purpose and rollback requirement are verified. Clean stale preview branches after their PRs are merged/closed.
- Group related commits into one production release. Keep automatic production deployment on `main` and avoid preview deployments except when explicitly needed.
- Prefer direct-to-object-storage uploads and provider-native file delivery; avoid pushing large files through Vercel functions. Current Vercel documentation lists a default 4.5 MB function request/response payload limit, with a separate request-body beta/opt-in path; do not design around a beta setting without a measured need.
- Use small, representative fixtures in CI. Run full regression and build gates before production; do not repeatedly rebuild/deploy unchanged production code.

**Exit criteria**
- Badge endpoint performs one session/role resolution and keeps tenant authorization intact.
- No new avoidable N+1 or unbounded polling introduced.
- Production dashboards/logs can distinguish upload, permission, preview and submission failures without exposing student data.
- Branch and deployment use are reviewed before every release.

### Cycle 3 — Complete and polish the core teaching workflow

**Priority:** P1  
**Target effort:** 2 cycles

**Implementation checkpoint — post-submission grade correction and Registrar resubmission (16 December 2026; stacked review branch)**

- The existing audited **Change / history** action can amend a student's manual final grade and remark after the class record is submitted or verified. It now supports both `SUBMITTED` and `VERIFIED` records; a teacher must explicitly confirm that the correction is intended to return the amended record to Registrar review.
- The teacher confirmation prompt explains that the corrected grade sheet must be resubmitted through the school's official records and then reconfirmed in SAGA. Cancelling the prompt makes no server request and leaves the record unchanged.
- The API requires the explicit resubmission confirmation, locks and rechecks the school-owned class record in a transaction, reads the latest enrollment grade/scores under that lock, applies the grade correction, records the previous/new grade and reason in the existing `GradeChangeHistory`, and writes an audit event.
- Registrar verification now takes the same class-row lock and requires the exact `submittedAt` revision displayed when the teacher opened the verification action. A stale verification request is rejected if a correction changes the submitted revision before the confirmation transaction obtains the lock. The correction advances `submittedAt` monotonically under the lock, including when multiple edits occur within the same clock millisecond.
- A confirmed amendment returns the class status to `SUBMITTED`, refreshes `submittedAt`, and clears `verifiedAt`. The class is therefore no longer marked final until the teacher completes the revised official Registrar submission and confirms **Verified to Registrar** again.
- Preserve student visibility (`isPublished`) independently; do not hide grades or change visibility as a side effect of amendment. Existing email-notification preferences remain tied to the later verification action; do not send notices during the correction save.
- When a correction supersedes a prior verification, atomically mark that class's outstanding `PENDING` / `FAILED` email-outbox rows as `SKIPPED` with an explanatory reason. Preserve `SENT` history and do not overwrite already-claimed `SENDING` deliveries. A new notification batch is created only after the corrected record is verified again.
- No new schema or migration is required for this focused grade-correction path. The previous and new grade values, reason, actor and timestamp are retained in the existing history model.
- Enforce the class grade state as a server-side write boundary: ordinary scorebook edits/imports, class remarks, assessment items, grading categories/weights/equivalents, class details, roster changes, and attendance creation/marks are allowed only while the record is `DRAFT`. A `SUBMITTED` or `VERIFIED` record is read-only except for the explicit audited final-grade correction and the separate student-visibility control. Display-only grade-sheet components do not alter academic results.
- A shared tenant-scoped `lockDraftSubject` helper locks the `Subject` row and re-reads its live state inside mutation transactions. Bulk score and attendance writes use the same row-lock/recheck sequence. Submit, Recall, correction and Registrar verification serialize against these edits; correction and verification compare the submitted revision token.
- Recall is the supported route back to normal editing: it locks the current class state, returns it to `DRAFT`, hides grades from students, and clears submission/verification timestamps. Teachers may then amend scores and setup and submit a new grade sheet.
- Update the teacher workspace to disable the scorebook, grading setup, roster, attendance and class-details controls for non-DRAFT records, including dialogs that were already open. Keep **Change / history** available for submitted/verified records with a clear Registrar-resubmission confirmation.
- A race review of roster removal found that Google Chat removal and Drive cleanup could occur before the Draft-state lock, so a concurrent Submit could reject the database delete after external access had already changed. The handler now acquires the tenant-scoped class lock first, re-reads the current enrollment, removes its cascade-linked Google Chat membership inside the lock window, then deletes/audits the enrollment; Drive permission reconciliation runs only after the database commit. A regression test checks the ordering and conflict behavior. The interactive transaction is capped at 20 seconds to bound the provider-dependent lock window.

**Work**
- Run a teacher-to-student acceptance journey: create class → register/import roster → verify students → publish learning material → issue assignment/quiz → receive submission → grade with rubric → verify/finalize grade → export/notify.
- Verify post-submission grade amendments: authorized teachers can correct final grades in submitted/verified records, confirm Registrar resubmission, retain correction history, and restore the pending Registrar-confirmation state.
- Verify the grade state machine end to end: ordinary scorebook/setup/roster/attendance edits are possible in Draft, rejected after Submit/Verify, and available again only after Recall; confirm student visibility remains independent except that Recall hides the record.
- Regression-test grade calculations: nested weight percentages, rounding, incomplete/dropped/no-performance states, draft/final masking, and Generic/ISO/OOXML exports.
- Verify class and assessment analytics against raw records. Chart totals must reconcile with class rosters, attendance and assessment records; show empty states and filters correctly.
- Polish student mobile navigation around LMS, grades, pending work, notifications and class communications. Prioritize quick access and resilient PDF viewing on common mobile browsers.
- Finish accessibility checks for menus, chart labels, focus order, keyboard controls, modal flows and color contrast.
- Verify notification badge logic: correct role, correct academic period, no duplicate counts, and updates after submission/teacher review.
- Add a student dashboard entry point to the Learning Hub, clearly separated from grades and required class work.
- Improve help/support documentation and onboarding guides for teachers, students and tenant managers.

**Implementation checkpoint — Phase 1b: scheduled class-material availability gate (15 December 2026; review branch)**

- Keep a scheduled class activity visible as a forthcoming item, but withhold its attachment list and all corresponding R2, Google Drive and external-link URLs from the student activity feed until its `availableAt` timestamp is due. Invalid timestamps fail closed.
- Apply the same opening-time condition to both SAGA-managed Google Drive permission paths: the teacher's immediate post-publication grant query and the student's Google identity sign-in/retry synchronization query. Existing LMS lesson activities already filter by `availableAt`.
- Preserve the existing detail endpoint, material-download and submission gates. The class card can remain visible without exposing attachment metadata or URLs ahead of opening time.
- Add executable helper tests for before/equal/after/null/invalid availability and regression assertions for student feed filtering and Drive grant query conditions.
- All four applicable GitHub Actions passed on source/test head `b39bed6c5b5e531877d9d439c05031d6b23dbbb0`: [Learning Workspace regression](https://github.com/engrken/mysaga/actions/runs/49574551655), [Google Chat integration validation](https://github.com/engrken/mysaga/actions/runs/49574551712), [Dependency security](https://github.com/engrken/mysaga/actions/runs/49574551696), and [Secret scan](https://github.com/engrken/mysaga/actions/runs/49574551473). The later roadmap and development-log commits are documentation-only.
- This is forward-looking gating only. It does not revoke existing Google Drive permissions, modify external provider sharing, run a Drive audit, change OAuth scopes, alter the schema, or perform Neon/Vercel operations. Any review or cleanup of previously created permissions requires a separate approval and entitlement-safe plan.
- Account-level verification remains deferred until students return after 3 January 2027. A student who remains signed in through the opening time may receive a newly permitted Drive file on the next eligible Google sign-in permission-sync run (15-minute cooldown); this PR intentionally does not add a detail-GET grant side effect or invoke the broad cross-class sync from the student page, which could bypass the separately approved FCU grant-only pilot.

**Implementation checkpoint — Phase 1c: assignment submission close-race protection (15 December 2026; stacked review branch)**

- The student assignment POST validates publication/opening state before remote R2/Drive file verification, then previously checked only the class grade state inside its final Prisma transaction. A teacher could close or unpublish the assignment while file verification was in progress and the request could still save work.
- Acquire the same `Subject` row lock used by teacher class-activity mutations before the final write. Re-read the live assignment status, publication time and opening time under that lock; revalidate the student's same-class enrollment in the transaction; and reject the save when the assignment is no longer open or the class is locked.
- This gives teacher close/unpublish and student submission a deterministic order: whichever transaction obtains the class lock first completes first. A student submission that commits first is valid; one that reaches the lock after the teacher closes the assignment is rejected.
- Preserve the existing late-work policy: `dueAt` is not converted into a hard rejection here. Late work remains accepted while the teacher keeps the assignment open.
- Add unit tests for status/publication/opening-time combinations and regression assertions proving the final transaction takes the class lock and rechecks assignment and enrollment before upsert.
- All four applicable GitHub Actions passed on source/test head `a1e2d539ba9d6755ccecb11bff8f6d5b8833cea3`: [Learning Workspace regression](https://github.com/engrken/mysaga/actions/runs/49579280363), [Google Chat integration validation](https://github.com/engrken/mysaga/actions/runs/49579280339), [Dependency security](https://github.com/engrken/mysaga/actions/runs/49579280335), and [Secret scan](https://github.com/engrken/mysaga/actions/runs/49579280493).
- This does not change upload limits, attachment providers, rubric scoring, grade calculations, Drive scopes/permissions or external storage behavior. No schema/migration, Neon operation, Vercel environment or production change is included.
- PR #294 is stacked on PR #293's scheduled-access branch so the two Cycle 3 fixes can be reviewed and merged in order. Real account-level acceptance remains deferred until classes resume after 3 January 2027.

**Implementation checkpoint — Phase 1d: pending-review gate for official grade finalization (15 December 2026; stacked review branch)**

- The official `submitGrades` path already required valid grade allocations, completed score/status cells and no open graded activities, but it could still submit the class grade record after a teacher closed an activity with submitted work that had not been graded. Once submitted, the grade-state lock prevents the remaining manual grading path from completing.
- Under the existing `Subject` row lock, count pending non-practice review work from all three supported activity sources: assignment `ActivitySubmission` rows with `gradedAt = null` and `offline = false`; submitted legacy `QuizAttempt` rows with `gradedAt = null`; and newer `LmsQuizAttempt` rows in `NEEDS_MANUAL_GRADING`.
- If any pending review remains, reject official grade submission with HTTP 409 and the pending count. Teacher-recorded offline grades are excluded because they are already graded; practice activities are excluded because they do not contribute to the official class grade record.
- The legacy Class Activities quiz `submit-quiz` write previously committed outside the class lock. Move its final attempt revalidation, submitted-at update and automatic score synchronization into a transaction that shares the same `Subject` lock as teacher close and grade finalization. Recheck activity OPEN/publication/opening/deadline state, enrollment, attempt still unsubmitted, time limit and grade status before writing. This prevents an already-loaded quiz screen from creating a pending manual-review item after grade finalization.
- Automatic quiz scores now synchronize inside that transaction; written responses remain `gradedAt = null` until the teacher reviews them, and therefore block finalization.
- Add regression tests for all three pending-review sources and for the legacy quiz final-submit lock/order. These tests are part of the existing `test:grades` command, which is already included in the regular `test` and `build` scripts.
- All four applicable GitHub Actions passed on source/test head `dbee1f3868ab4eac1b252aae5bfd1a28ccc97e49`: [Learning Workspace regression](https://github.com/engrken/mysaga/actions/runs/49584110291), [Google Chat integration validation](https://github.com/engrken/mysaga/actions/runs/49584110533), [Dependency security](https://github.com/engrken/mysaga/actions/runs/49584110385), and [Secret scan](https://github.com/engrken/mysaga/actions/runs/49584110288).
- No change to grade formulas, grade-band conversion, rubric scoring, exports or notification rules. No schema/migration, Neon operation, Drive ACL/OAuth, external provider, or Production deployment is included.
- PR #295 is stacked after PR #294 (which itself carries PR #293). Merge #293, then #294, then review/merge #295 against the updated `main`; rerun final-head CI after any retargeting or conflict resolution.

**Implementation checkpoint — Phase 1e: teacher-controlled grade-verification email switch (16 December 2026; stacked review branch)**

- Replace the plain checkbox with an accessible Bootstrap on/off switch in the `SUBMITTED` grade-record state, immediately before the teacher's **Verified to Registrar** action.
- The enabled state sends the existing verification notice to all eligible students only after the teacher successfully confirms Registrar submission. The disabled state still completes grade verification but defers delivery; the teacher can later select recipients through the existing **Send student notices** control.
- Keep the distinction between submitting the class grade record and confirming Registrar verification. The earlier `Submit grades to students` action does not send the verification email; this avoids notifying students before the verification event described by the email.
- Preserve the existing per-student outbox, recipient eligibility checks, idempotent delivery claims, sent-notice deduplication, retries and manual selection. No notification helper, SMTP behavior, email content, schema, or migration change is needed.
- Add regression assertions for native switch semantics, its accessible label/state, and the manual-defer wording. The existing route behavior continues to honor `sendEmailNotifications: false` without cancelling verification or deleting pending outbox rows.
- PR #296 is stacked after PR #295. Release order remains #293 → #294 → #295 → #296; rebase/retarget dependent branches and rerun final-head CI after each predecessor lands.
- No email was sent during development. No schema/migration, Neon, Drive ACL/OAuth, SMTP configuration, Vercel Preview or Production operation is included. Teacher/student acceptance remains deferred until classes resume after 3 January 2027.
- All five GitHub Actions workflows passed on implementation/documentation head `fa499721946b3bcfd088a297317df1df2ff27e27`: [Dependency security](https://github.com/engrken/mysaga/actions/runs/49587365035), [SAGA class messenger validation](https://github.com/engrken/mysaga/actions/runs/49587365116), [Google Chat integration validation](https://github.com/engrken/mysaga/actions/runs/49587365146), [Learning Workspace regression](https://github.com/engrken/mysaga/actions/runs/49587365147), and [Secret scan](https://github.com/engrken/mysaga/actions/runs/49587365126).
- Learning Workspace and Google Chat validation completed Prisma/schema checks, relevant regression tests, TypeScript, and application build steps; the full Google Chat workflow also completed the full application test/build suite. All five workflows also passed on the final PR head `c99ecc68baa13ae8b06dd3686e3795047a4f0c17` (see PR #296 checks).

**Implementation checkpoint — Phase 1f: quiz question-analysis reconciliation with completed grading records (16 December 2026; stacked review branch)**

- Audit of the teacher Class Activities statistics endpoint confirmed that submitted quiz attempts containing written responses can have `points` set to an automatic-only subtotal while `gradedAt` remains null. That subtotal is not the completed quiz total.
- The existing question discrimination calculation paired every item response with `attempt.points ?? 0`, incorrectly treating a pending attempt's partial subtotal as a final total score. This could materially distort the item-total discrimination coefficient for quizzes containing manual-review questions.
- Continue counting all submitted objective responses in the item facility index and response count. For discrimination only, include a response/total pair when the same attempt has both a non-null total and `gradedAt`; calculate covariance and both variances from that same completed sample.
- Expose the number of fully graded attempts used by each discrimination coefficient in the teacher UI, so a null or small-sample coefficient is interpretable rather than appearing as an unexplained missing value.
- Add a dedicated `tests/activity-statistics.test.mjs` suite for pending written-review subtotals, fully graded item-total correlation, per-student retake grading methods, distribution reconciliation and empty/insufficient samples. Wire it into the existing activity test script and lint set.
- Preserve class-average and per-student grading-method logic, quiz scoring, auto/manual grading, submission state, student visibility and persisted records. No changes to grade formulas or official exports.
- PR #297 is stacked after PR #296, which carries PRs #293–#295. Merge order is #293 → #294 → #295 → #296 → #297; retarget/reconcile downstream PRs and rerun final-head CI after each predecessor lands.
- No schema/migration, Neon, Drive ACL/OAuth, external provider, email, Vercel Preview or Production operation is included. Teacher/student account-level acceptance remains deferred until classes resume after 3 January 2027.
- All five GitHub Actions workflows passed on implementation/test head `a74c7a77377787bc6f262d683a8acdcbe424eb5d`: [Learning Workspace regression](https://github.com/engrken/mysaga/actions/runs/49591412882), [Google Chat integration validation](https://github.com/engrken/mysaga/actions/runs/49591412962), [SAGA class messenger validation](https://github.com/engrken/mysaga/actions/runs/49591412731), [Dependency security](https://github.com/engrken/mysaga/actions/runs/49591412901), and [Secret scan](https://github.com/engrken/mysaga/actions/runs/49591412683).
- Learning Workspace passed the new quiz-statistics tests, broader activity suite, full test suite, TypeScript, lint and Next.js production compilation. Google Chat passed the full application build/test suite; the class-messenger workflow passed its regression, TypeScript and lint stages. The documentation update below is a separate commit and must also pass the PR checks before merge.
- No local build/test execution is claimed.

**Implementation checkpoint — Phase 1g: class analytics status and attendance reconciliation (16 December 2026; stacked review branch)**

- Audit confirmed the class analytics filter compared stored remarks literally against `INC`, `NP` and `DROPPED`. The shared grade engine already normalizes legacy equivalents such as `INCOMPLETE`, `NO EXAMINATION PERMIT`, `DRP` and `DROP`; the analytics filter did not. Numeric averages, grade bands, leaders and students-to-review could therefore include legacy non-numeric records.
- Move class-level numeric eligibility, average, pass/at-risk/failing counts, leader selection and mutually exclusive grade-band counts into `buildClassAnalyticsSummary` in the shared grade helper. The helper uses canonical `normalizeRemark`, rejects null/non-finite computed percentages, and exposes counts that must reconcile to the eligible numeric roster.
- The Attendance tab already describes high risk as starting at 20%, but its alert label treated exactly 20% as critical while the `atRisk` boolean used by Class Analytics required strictly more than 20%. Centralize the attendance classifier and derive both the visible alert and the analytics count from the same classification. The class analytics label now says 20% or more absent days.
- Add tests for legacy and canonical statuses, average and pass/at-risk/failing counts, distribution totals, empty roster behavior, and the exact 10%/20% attendance boundaries. Verify the teacher Portal calls the shared helpers.
- Keep the existing thresholds and grade formulas unchanged apart from enforcing the already documented 20% inclusive high-risk boundary. Do not alter enrollment, scores, remarks, attendance records, or official grade exports.
- PR #298 is stacked after PR #297, which carries PRs #293–#296. Release order is #293 → #294 → #295 → #296 → #297 → #298; retarget/reconcile downstream branches and rerun final-head CI after each predecessor lands.
- No schema/migration, Neon, Drive ACL/OAuth, external provider, email, Vercel Preview or Production operation is included. Teacher/student account-level acceptance remains deferred until classes resume after 3 January 2027.
- All five GitHub Actions workflows passed on implementation/test head `3ee6f8ff804e9edea8852695842215fc4e63f29f` and final documentation-inclusive PR head `bf807bfa3ede42f59e74d168029809b5b3edb1eb`: [Learning Workspace regression](https://github.com/engrken/mysaga/actions/runs/49678685702), [Google Chat integration validation](https://github.com/engrken/mysaga/actions/runs/49678685695), [SAGA class messenger validation](https://github.com/engrken/mysaga/actions/runs/49678685720), [Secret scan](https://github.com/engrken/mysaga/actions/runs/49678685692), and [Dependency security](https://github.com/engrken/mysaga/actions/runs/49678685690).
- Learning Workspace passed the updated grade regression suite, full test suite, TypeScript, lint and Next.js production compilation. Google Chat passed the full application build/test suite. The class-messenger workflow passed its regression, TypeScript and lint checks. The documentation-only follow-up also passed all five final-head workflows.
- No local build/test execution is claimed.

**Implementation checkpoint — Phase 1h: teacher review badge coverage and refresh (16 December 2026; stacked review branch)**

- Audit found that the teacher badge counted only ungraded non-offline assignment submissions, while the official grade-finalization guard also blocks on ungraded legacy Class Activities quiz attempts and LMS quiz attempts in `NEEDS_MANUAL_GRADING`.
- Extend the teacher badge to count those same three disjoint review sources: assignment submissions with `gradedAt = null` and `offline = false`; submitted legacy quiz attempts with `gradedAt = null`; and LMS quiz attempts in `NEEDS_MANUAL_GRADING`. Exclude practice work and scope all three sources to the teacher, school, academic year and term.
- Align assignment counting with finalization: previously submitted work remains counted for review even when its activity is later closed or unpublished. Do not double-count through gradebook scores; count the actual review records from their respective models.
- Keep student badge semantics unchanged: it remains accessible unread lessons plus open, due-published assignments without a saved submission. Existing assignment upload and lesson-completion handlers already dispatch immediate refresh events.
- Close the teacher refresh gaps: dispatch the badge refresh after legacy quiz essay grading and LMS written-answer review; keep the existing assignment/rubric refresh behavior. Because student submissions arrive from other devices and cannot dispatch browser-local events into the teacher's session, poll teacher review counts every 60 seconds while the page is visible, in addition to focus and visibility refreshes. Avoid overlapping polls and clear the interval on effect cleanup.
- Update desktop and mobile accessible badge labels so they describe submissions and quiz attempts rather than only assignments.
- Add regression assertions for all three pending-review query sources, tenant/period scoping, practice exclusion, unsubmitted/ungraded requirements, review action refreshes, and visible-page polling. The tests remain part of the existing `test:student-submissions` command and the regular test/build scripts.
- PR #299 is stacked after PR #298, which carries PRs #293–#297. Merge order is #293 → #294 → #295 → #296 → #297 → #298 → #299; retarget/reconcile downstream branches and rerun final-head CI after each predecessor lands.
- No schema/migration, Neon, Drive ACL/OAuth, external provider, email or grade calculation change. No Vercel Preview or Production deployment. Teacher/student acceptance remains deferred until classes resume after 3 January 2027.
- All five GitHub Actions workflows passed on implementation/test head `9e90ae30aee9c4fa69bc3518eb9bf084f3b98e4b`: [Google Chat integration validation](https://github.com/engrken/mysaga/actions/runs/49680789243), [SAGA class messenger validation](https://github.com/engrken/mysaga/actions/runs/49680789226), [Learning Workspace regression](https://github.com/engrken/mysaga/actions/runs/49680789222), [Dependency security](https://github.com/engrken/mysaga/actions/runs/49680789252), and [Secret scan](https://github.com/engrken/mysaga/actions/runs/49680789225).
- Learning Workspace passed the student badge regressions within the full test suite, type-check, lint and Next.js production compilation. Google Chat passed the full application test/build suite; class-messenger passed its regression, type-check and lint stages. The documentation update below is a separate commit and must also pass final-head CI before merge.
- No local build/test execution is claimed.

**Exit criteria**
- Acceptance tests pass with teacher and student test accounts in separate school tenants.
- Grade-correction confirmation is tested for both `SUBMITTED` and `VERIFIED` records; cancel causes no write, confirm records the prior/new values and moves the record back to `SUBMITTED` with `verifiedAt` cleared.
- Existing teacher/tenant authorization, student visibility, grade calculations, history retrieval and optional verification-email behavior remain intact.
- A correction supersedes prior unclaimed pending/failed verification notices, retains sent history, and does not erase an in-flight `SENDING` claim.
- Every normal grade-affecting mutation path and its corresponding open UI form is Draft-only; its final transaction locks and rechecks the tenant-owned class status before writing. Bulk score and attendance writes must serialize with Submit/Recall/Verify.
- Recall remains the explicit transition back to editable Draft and hides the class results; student visibility changes outside Recall remain a separate control.
- Export regression tests are unchanged or intentionally updated with approval.
- Mobile acceptance is complete for core tasks, not merely screenshots of the dashboard.

### Cycle 4 — Engineering File Viewer (DWG/DXF first; Visio and Packet Tracer as distinct experiences)

**Priority:** P1 / differentiator  
**Target effort:** 2–3 cycles after private attachment access is stable

Build this as a viewer capability within the existing LMS attachment experience, not a separate engineering-only LMS.

| Format | Recommended SAGA experience | Important limitation |
|---|---|---|
| DWG / DXF | Autodesk Platform Services Model Derivative + Viewer for browser-based 2D/3D viewing, with cached derivatives | Confirm supported translation for each file and Autodesk cost/terms. Translation is asynchronous and must be reused, not repeated on every open. |
| VSD / VSDX | First offer a clear “Open in Visio for the web” path where the learner has the required Microsoft account and the file can be opened from OneDrive/SharePoint; otherwise provide a validated PDF/SVG preview fallback | Visio for the web is a Microsoft-hosted experience and its format, licensing and feature support vary. SAGA currently stores most student/teacher materials in Google Drive, so a native embedded Visio viewer is not automatic. Do not expose an unrestricted Microsoft/Drive share link. |
| PKT / PKA / PKZ | Show a SAGA preview card with teacher-provided topology screenshot/PDF (or a separately generated static preview where authorized), plus a controlled native-file download | Do not claim a full interactive browser simulator. Students should open the native file in Cisco Packet Tracer. Do not execute proprietary Packet Tracer files on SAGA servers or emulate the Cisco runtime without Cisco authorization. |
| PDF / common images | Continue browser-native preview with private access; preserve byte-range support for PDFs | Keep access checks at the file-serving boundary. |
| Other engineering formats | File-type-aware fallback: supported converter, static preview, or download | Never promise rendering solely from file extension; validate MIME, size and real sample files. |

**DWG/DXF delivery architecture**
- Teacher uploads to private storage/Drive; SAGA records the file's stable attachment ID and ownership.
- A background conversion workflow submits the source to Autodesk APS using server-only credentials.
- Persist translation state and derivative identifiers. Reuse completed derivatives for subsequent viewers.
- Issue a least-privilege, short-lived viewer access token only after SAGA checks school, class, role and attachment entitlement.
- Never send Autodesk client secrets or broad management tokens to the browser.
- Add size limits, quotas by school, conversion status/retry controls and a non-CAD fallback.

**Validation set**
- Test DWG/DXF containing multiple layouts, layers, fonts, xrefs, large drawings and different export origins.
- Test Visio files with ordinary shapes and unsupported/advanced features.
- Test Packet Tracer `.pkt` and `.pka` uploads, filename preservation, permission behavior and native download/open instructions.
- Validate desktop and mobile preview fallback, but do not force a complex CAD viewer into small mobile screens; offer “open on a larger screen” guidance.

**Exit criteria**
- No viewer exposes a public source file URL or reusable privileged provider token.
- Each supported format has a defined preview, download and unsupported-state behavior.
- Conversion costs are measured, derivatives are cached, and feature access can be disabled per tenant.

### Cycle 5 — Revenue foundations and school onboarding

**Priority:** P1  
**Target effort:** 2 cycles; start validation interviews earlier

**Revenue should not depend only on SaaS subscriptions and AdSense.** Add revenue streams that are aligned with SAGA's academic audience and can be delivered before complex payment automation.

1. **School onboarding and migration service:** configuration, roster import, gradebook setup, learning-material migration and launch support.
2. **Faculty and school training:** paid onboarding sessions, LMS/rubric workshops, and recurring professional-development sessions.
3. **Premium support:** faster response, scheduled assistance and dedicated tenant-manager support, with clearly stated service boundaries.
4. **Learning Hub digital products:** original electronics, communications/networking, engineering calculation templates, lab worksheets and teaching resources.
5. **Sponsorship/affiliate partnerships:** clearly labelled and relevant learning products; preserve editorial independence and avoid paid influence on grades or school records.
6. **AdSense:** keep ads limited to eligible public Learning Hub pages and only activate real ad units after account/policy review. Do not put ads in gradebooks, class activities, submissions, private student dashboards or authentication screens.
7. **Premium school features:** higher seat/teacher limits, advanced analytics, storage allocation, branded portals, data migration and optional integrations.

**Billing and plan work**
- Validate price points and willingness to pay with a small number of pilot schools before locking the pricing model.
- Keep manual invoicing as a controlled fallback while adding clear subscription state, renewal date, grace period, payment history and audit trail.
- Convert Float monetary columns to fixed precision in a carefully reviewed migration before provider checkout, tax calculations, refunds or automated reconciliation. Do not silently reinterpret existing data.
- Later add a hosted checkout/payment provider with verified webhooks, idempotency, signed event validation, reconciliation and refund records. Do not store card data in SAGA.
- Add explicit entitlements for feature, storage and usage limits; preserve tenant isolation and grandfather existing tenants where required.

**Current plan limits in code**

| Plan | Teachers | Classes | Student-class seats |
|---|---:|---:|---:|
| FREE / Freemium | 1 | 10 | 500 |
| PREMIUM | 10 | 50 | 5,000 |
| ENTERPRISE / Pro | 1,000 | 10,000 | 100,000 |

Review whether these are economically sustainable before increasing limits. Consider storage and support cost in pricing, not only teacher/class counts.

**Exit criteria**
- At least one repeatable paid service offer and a documented school onboarding checklist.
- Plans and invoices reconcile accurately; monetary precision migration is tested.
- Ad placement and sponsorship rules do not interfere with academic workflows or student privacy.

### Cycle 6 — Live Quiz: separate production-readiness programme

**Priority:** P2 until core risks are closed  
**Target effort:** gated; do not set a release date yet

Keep PR #224 draft and feature flags disabled. Before any pilot, complete:
- Authenticated HTTP end-to-end tests through real Next.js teacher/student routes, not only isolated policy tests.
- Real provider verification for cross-instance fan-out, reconnect, replay, outage recovery and latency; no production reliance on an unverified provider.
- A scheduler, dead-letter inspection/replay tools, bounded retention and operational alerting.
- Load testing with at least 50 concurrent readers across multiple schools/sessions and browser reconnect scenarios.
- Remaining supported question types and teacher manual-review/finalization workflow.
- Accessibility, mobile network interruption and anti-cheating expectations documented.
- A controlled pilot, kill switch, rollback plan and measured impact on Neon query load.

Do not enable automatic grade import. Any future grade integration must be a separate teacher-approved action with an auditable record.

---

## 4. Cross-cutting engineering standards

Every production change should meet these standards:

### Security and privacy
- Enforce school/tenant scoping in every route and data access path.
- Treat SAGA role authorization and Google Drive account authorization as separate checks.
- Use least-privilege OAuth scopes and keep refresh/access tokens server-side and encrypted.
- Never use `Anyone with the link` for class or student records.
- Validate attachment ownership, file ID, MIME type, file size and class/activity relationship server-side. Do not trust client-supplied Drive URLs or file IDs as authorization.
- Log audit events for permission grants/revokes and administrator actions without logging the file contents or tokens.

### Database and performance
- Add a migration only when the data model genuinely needs it. Prefer reusing existing records and metadata over creating multiple overlapping attachment tables.
- Every migration needs a rollback/recovery plan, production row-count estimate, index plan and verified backup.
- Use query plans for index decisions; avoid broad `include` payloads and repeated role/session lookups.
- Do not cache private academic records across users or tenants.

### Testing and release
- Unit/regression tests for logic; integration tests for data and permissions; authenticated HTTP E2E for critical teacher/student workflows.
- Required checks before production: dependency install, type-check, relevant regression suites, lint, production build and smoke tests.
- One coherent, verified production release batch; verify the deployment is READY and run smoke tests after release.
- Confirm a rollback candidate before schema or attachment-access changes.
- Update footer/build version and release notes only as part of the approved production release.

### Observability
- Monitor sign-in failures, 4xx/5xx rates, upload and preview failures, Drive permission sync, OAuth refresh failures, slow queries, cron failures and storage/conversion usage.
- Redact student PII, file contents, OAuth tokens, signed URLs and secrets.
- Test restores and document who can execute recovery actions.

---

## 5. Backlog prioritization

| Priority | Work | Why it ranks here |
|---|---|---|
| P0 | Remove new public Drive sharing; audit and safely migrate existing permissions | Direct student/teacher file confidentiality risk |
| P0 | Stabilize attachment and submission journeys | Core LMS trust and classroom continuity |
| P0 | Complete dependency PR #267 only after all checks pass | Keep the production dependency tree healthy |
| P1 | Optimize badge authorization and database access | Reduce unnecessary Neon workload without weakening security |
| P1 | Mobile accessibility and core LMS workflow polish | Most student/teacher value comes from reliable daily use |
| P1 | DWG/DXF viewer pilot; Visio and Packet Tracer fallback paths | Strong engineering differentiator after secure file delivery |
| P1 | Paid onboarding, training, migration and premium support | Earlier revenue path than complex billing automation |
| P1 | Fixed-precision invoice/payment model and subscription entitlements | Foundation for reliable SaaS revenue |
| P2 | Learning Hub product catalogue, affiliate/sponsorship and compliant ads | Grow public reach after content quality and eligibility are stable |
| P2 | Live Quiz production pilot | Defer until provider, scheduler, E2E and operations gates pass |
| P3 | Advanced integrations, offline features and broader content marketplace | Only after retention, cost and support load are understood |

## 6. Recommended team development cadence

Use a repeatable one- to two-week engineering cycle:

1. **Plan:** choose one outcome and limit work in progress. Label each item P0–P3 and state its acceptance test.
2. **Inspect:** read relevant code paths, current tests and tenant/role assumptions before designing changes.
3. **Implement:** work in a focused branch. Avoid combining unrelated UI, schema and provider integration work in one PR.
4. **Validate:** run targeted tests locally/CI, then the full build suite before production. For security changes, add both allowed and denied-access cases.
5. **Release:** group changes into one production batch when Vercel quota permits. Keep the main-only release discipline.
6. **Observe:** run the smoke checklist, review redacted logs and compare usage/error signals after the release.
7. **Close:** update the roadmap, support notes, footer version and cleanup temporary resources only after verifying they are no longer needed.

### Definition of Done

A feature is not complete just because its UI renders. It is complete only when:
- the correct teacher/student/tenant can use it;
- the wrong user, wrong class and wrong school are denied;
- mobile and desktop behavior are tested where relevant;
- files and provider tokens remain private;
- loading, empty, error and retry states work;
- tests, type-check, lint and production build pass;
- database and hosting usage are understood;
- support documentation and release notes are updated;
- production deployment is verified and rollback is available.

## 7. Product and operational success metrics

Track a small set of measurable signals rather than adding a large analytics subsystem immediately:

| Dimension | Suggested measure |
|---|---|
| Reliability | Successful login rate; grade/LMS/submission API error rate; attachment-preview success rate |
| Academic workflow | Teacher time to publish first activity; student submission completion; time from submission to grading |
| Privacy | Count of new public Drive permissions (target: zero); outstanding legacy files awaiting migration; permission-sync failures |
| Performance | Badge endpoint DB reads; slow-query rate; p95 latency for class/LMS pages |
| Infrastructure | Neon branch count, compute/CPU trend, database transfer, Vercel production deployment count and function usage |
| Commercial | Pilot-to-paid conversion, recurring school revenue, onboarding service revenue, support hours per tenant |
| Learning Hub | Organic visits, useful engagement, email/course signups, digital product conversion; AdSense only when approved |

## 8. Key risks and mitigations

| Risk | Mitigation |
|---|---|
| Revoking old Drive links locks out a class | Dry-run audit, restricted-permission pilot, batch migration, per-file rollback/review log |
| SAGA email differs from connected Google identity | Store and verify the connected Google account email separately; show a reconnection flow |
| Shared Drive/folder inheritance prevents file-level revocation | Detect inherited access and route it to the file/folder owner or administrator |
| CAD conversion becomes expensive | Convert on demand, cache derivatives, impose per-tenant quotas and keep a static/PDF fallback |
| Visio browser access requires Microsoft services/licenses | Treat Microsoft-hosted preview as optional; provide PDF/SVG fallback and explicit unsupported states |
| Packet Tracer is treated as a fully browser-native file | Support native file delivery and static preview only; require Cisco Packet Tracer for simulation |
| More features increase Neon and Vercel consumption | Release batching, branch TTL/cleanup, bounded query patterns and direct object-store delivery |
| Automated payments corrupt financial records | Fixed-precision amounts, immutable transaction references, idempotent webhooks and reconciliation |
| Live Quiz is launched before operational readiness | Keep draft/flags off until all explicit production gates pass |

## 9. Roadmap decision summary

**Cycle 1 product-security position (baseline checked 15 December 2026; unchanged by PR #291 released 16 December):** The restricted-Drive-access foundation and FCU identity-readiness/grant-only pilot in PRs #285 and #286 are merged. The identity-only Google self-link and student reminder popup in PR #289 are also merged into production `main` at `68e83f3ceacdf097458f2175a289c406ee1595d1`; Vercel deployment `dpl_6cVYG38J2Tx9t7Mkq53oxa9NwxQA` is `READY`, version `0.55.0-beta.1`, footer build `68e83f3`. No Preview deployment was created. Student self-link acceptance and the selected-student access pilot remain deferred until students return after 3 January 2027. The additive permission-ledger migration is applied on Neon production `main`. The FCU browser audit is now complete for its bounded scope and is the baseline record — **do not repeat the same six-file/two-folder scan unless the underlying Drive references, owner connection, identities, or access state changes**. Results: 6/6 scanned pre-existing PDF file IDs have direct public `anyone` / `reader` access; 6/6 also show inherited permission entries; 0 inherited-public, 0 domain-wide, 0 owner mismatch, 0 owner-connection missing, 0 token unavailable, 0 file read failures, and 0 permission-ledger mismatch/relationship/revoked-grant findings. Two teacher-shared folder URLs failed metadata reads because the connected app could not inspect them; the owner confirms these are externally shared folder links, not SAGA uploads. Keep both links intact and classify them as external teacher-managed references requiring owner-side verification. No Drive permission was created, updated or revoked. The aggregate-only student identity readiness endpoint and a separate page control are deployed by PR #286. It reads active FCU roster entries, including entries with no SAGA portal account, and verified same-school Google identity links without calling Drive or repeating the ACL scan. Unlinked roster entries count as missing identity blockers. Identity completeness does not prove file access, and public permission removal remains blocked until recipient access is provisioned and account-tested. Do not remove any `anyone` grant until exact intended recipients have direct access and have passed account-level verification. The browser scan is bounded to six files/two folders; wider legacy references and embedded links remain outside its coverage.

**Do after Cycle 1 security validation:** optimize badge authorization and database access based on measured query behavior, complete the teacher-to-student LMS attachment/submission acceptance journey, and improve mobile/accessibility.

**Do when the platform is stable:** pilot DWG/DXF viewing with Autodesk APS, use a separate Microsoft/converted preview approach for Visio, and use static preview plus native download for Packet Tracer.

**Do for revenue:** sell onboarding, migration, training and premium support first; improve plan packaging and fixed-precision billing next; grow Learning Hub digital products and compliant ads after quality and approval gates.

**Do not rush:** bulk legacy Drive permission revocation, online payment processing, Autodesk conversion for every upload, or production Live Quiz.



---

## 10. Reference links

- Autodesk Platform Services, Model Derivative API overview: https://aps.autodesk.com/en/docs/model-derivative/v2/overview
- Autodesk Platform Services, supported translation formats: https://aps.autodesk.com/en/docs/model-derivative/v2/overview/supported-translations
- Microsoft Support, Visio for the web FAQ: https://support.microsoft.com/en-us/visio/visio-for-the-web-faq
- Microsoft Support, Visio file support: https://support.microsoft.com/en-us/outlook/visio-file-support
- Microsoft Support, view/create/edit a diagram in Visio for the web: https://support.microsoft.com/en-us/visio/view-create-and-edit-a-diagram-in-visio-for-the-web
- Cisco Packet Tracer software special terms (PDF): https://www.cisco.com/c/dam/en_us/about/doing_business/legal/seula/cisco-packet-tracer-software.pdf
- Cisco Networking Academy, Packet Tracer introduction: https://www.netacad.com/courses/getting-started-cisco-packet-tracer/1000
- Google Drive API, create permissions: https://developers.google.com/workspace/drive/api/reference/rest/v3/permissions/create
- Vercel Functions limits: https://vercel.com/docs/functions/limitations

**Roadmap maintenance:** Review after each completed cycle, and re-order only when production evidence, customer feedback, security findings or infrastructure limits justify a change.
