# SAGA Portal — Technical Roadmap & Development Cycle

**Roadmap date:** 15 December 2026  
**Planning horizon:** Next 90 days, followed by gated strategic work  
**Repository:** `engrken/mysaga` (`main`)  
**Production:** https://my.sagaportal.online  
**Status:** Engineering recommendation based on repository, PR, deployment, and Neon metadata checked on 14 December 2026.

---

## 1. Executive direction

SAGA should develop in this order:

1. **Protect student and teacher data.** Remove automatic public Google Drive sharing and safely migrate existing attachments.
2. **Stabilize the workflows already in daily use.** Grades, LMS activities, submissions, attendance, class communications, and mobile access must be predictable before adding more major features.
3. **Control infrastructure consumption.** Reduce unnecessary database round trips, avoid preview deployment churn, and keep Neon branches within quota.
4. **Add the engineering file-viewing advantage.** Introduce AutoCAD and other engineering-file previews through separately gated integrations.
5. **Make revenue operational.** Package onboarding, training, support, and premium school features; then improve subscription billing and Learning Hub monetization.
6. **Release advanced realtime features only after production-readiness gates pass.** Live Quiz remains a separate, disabled feature until its remaining testing and operations work is complete. The SAGA Chat ↔ Google Chat bridge is the final planned feature implementation for the current development cycle; after its gated release, pause new feature expansion and return to maintenance, security, reliability and support.

The main principle is to strengthen SAGA's reliability and trust before expanding its feature surface. The roadmap is intentionally sequenced to avoid unnecessary Neon schema changes and repeated Vercel deployments.

## 2. Verified product and infrastructure baseline

### 2.1 Current application capabilities

The codebase already contains a substantial academic portal. The roadmap should improve and complete existing flows rather than duplicate them.

| Area | Current baseline | Roadmap treatment |
|---|---|---|
| Tenant and identity | School-scoped teachers/students, role checks, school plans, tenant management, encrypted Google OAuth tokens | Harden permissions and operational controls; avoid reworking working authentication without evidence |
| Gradebook | Weighted grading hierarchy, grade calculation, exports, grade verification workflow | Regression-test edge cases and preserve existing export formats |
| LMS | Learning Management activities, lessons, quizzes, assignments, resources, submissions, rubrics, student notes and responses | Reliability, access control, mobile QA and workflow polish |
| Attendance and reporting | Attendance and teacher Learning & Grade Insights charts | Validate calculations, labels, date/term filters and accessibility |
| Class communication | Google Chat integration and SAGA class messaging features | Keep access tenant-scoped; improve monitoring and mobile usability |
| Attachments | Private R2 for supported small uploads; Google Drive for larger teacher/student files | Priority security migration; unify preview and permission rules |
| Learning Hub | Ten initial articles across five topic areas; ad reservations and public content routes | Build quality content and useful student discovery before scaling ad inventory |
| Plans and billing | FREE/PREMIUM/ENTERPRISE limits; tenant invoices and manually recorded payments | Productize plan entitlements and improve financial correctness before online payments |

### 2.2 Stack and release state checked on 14 December 2026

- Next.js 16.4.6, React 19.3, Node.js 24.x, Prisma 7.10.1 and PostgreSQL on Neon.
- Private Cloudflare R2 attachment paths and Google Drive teacher/student connections are present.
- The production deployment for commit `4d930f99f866bb542706b144bd3df314337cd87f` is **READY**. That commit refreshed teacher Learning & Grade Insights. The same day's mainline releases also included the enrollment-chart scrolling refinement, role-aware activity badges, and mobile/tablet PDF preview range support.
- The project is on Vercel Hobby. Recent production deployments were close together; release batching should be treated as a quota-control requirement.
- The `mysaga-db` Neon project is in `aws-ap-southeast-1`. The current metadata shows **five branches**: `main`, three `preview/...` branches, and one `pre-parent-budget-rollout-backup-2026-12-04` branch. The owner metadata reports a ten-branch limit. Keep the backup until its purpose is verified; remove preview branches only after confirming their PRs are completed or abandoned.
- The production release policy should remain main-only. Do not create Vercel Preview deployments for routine changes unless there is a specific need and an available deployment budget.

### 2.3 Open pull requests that affect planning

| PR | Current state | Roadmap decision |
|---|---|---|
| #267 — Tiptap dependency alignment | Open, mergeable; no status rows were returned by the combined-status check at review time | Finish the stated `npm ci`, type-check, regression, lint and production-build verification before merging. No deployment until checks are confirmed. |
| #224 — Live Quiz engine | Draft; branch is substantially ahead of main; runtime and flags disabled | Keep draft and do not merge/deploy as part of routine LMS work. Use the explicit Live Quiz production gate in Section 9. |
| #160 — Cognix database health reporting | Draft, opt-in | Park until basic operational observability and privacy review are in place; it is not a substitute for SAGA-native monitoring. |

### 2.4 Confirmed technical debt and risk items

**Priority security issue — public Google Drive permissions.** On the checked `main` commit, the shared Drive helper still creates or updates `type: "anyone"`, `role: "reader"` permissions. Repository search found calls in teacher activity materials, LMS activity/lesson attachments, student assignment attachments and submission finalization. The Privacy Notice also discloses this behavior. This is the first major security workstream.

**Activity badge API performs repeated role checks.** The current endpoint calls `requireRole("STUDENT")` and then `requireRole("TEACHER")`. Refactor to resolve and validate the session once, then branch by role. Do not remove the fresh database-backed authorization/session checks; the goal is to avoid redundant reads, not weaken security.

**Financial amounts use floating-point fields.** `TenantPayment.amount` and `TenantInvoice.amount` are `Float`. Convert to a safe fixed-precision representation before implementing automated charging, refunds, proration or reconciliation. Do not silently reinterpret existing data.

**LMS attachment error should be rechecked, not assumed fixed.** A historical production error reported a missing supported host or private R2 upload for an LMS activity. The later PDF preview work is positive, but the full teacher-upload → publish → student-preview → submission/review path still needs end-to-end regression.

**Live Quiz is not production-ready.** Its PR description explicitly lists missing authenticated HTTP/browser E2E, real provider verification, scheduler/monitoring, operator recovery tooling and further question/review workflows. It must remain disabled until these are completed.

---

## 3. Priority roadmap: next 90 days

Estimates below are relative development cycles, not fixed calendar promises. A cycle should close only when its exit criteria pass.

### Cycle 0 — Release hygiene and production baseline

**Priority:** P0  
**Target effort:** 1 short cycle

**Work**
- Complete PR #267 verification. Confirm dependency tree consistency, `npm ci`, TypeScript, focused regression tests, lint and production build. Merge only when all required checks pass.
- Record the production baseline: current main SHA, deployment ID, version footer, health check, login, teacher gradebook, student dashboard, LMS materials, submissions and class communications.
- Re-test the historical LMS attachment failure on current production behavior; capture sanitized evidence if it recurs.
- Keep PR #224 and PR #160 parked in draft.
- Publish a simple release/runbook checklist for a single production release batch.

**Exit criteria**
- Main is green and the production deployment is READY.
- No unresolved P0/P1 regression in login, grades, roster, LMS, submissions or attachment access.
- A rollback candidate is identified before the release.

### Cycle 1 — Google Drive security and legacy attachment migration


**Implementation checkpoint — restricted Drive access (15 December 2026):** PR #285 is rebased directly onto current `main` at `ca6c43a9284bb917b97ef6fc6dd22a90034447e5` and is ready for review. It removes automatic public sharing for new SAGA-managed Drive files; adds verified tenant-scoped Google identities, direct recipient permissions, a lifecycle ledger/reconciler, Google-first invitation onboarding and a 15-minute atomic student sync cooldown; and preserves the current FCU browser audit. All five required GitHub Actions workflows passed on final head `ad090688f0a2e8b55efe1ebc2111c39cb10fe0a9`; release candidate `0.55.0-beta.1`. The additive database migration has been applied to production Neon `main` and recorded in Prisma migration history; application merge and the single production deployment are pending. Historical public/inherited/shared-drive permissions remain untouched pending a bounded read-only audit, restricted account-access pilot and separately approved per-file remediation.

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

**Work**
- Refactor `/api/portal/activity-badges` to perform one session/role resolution per request. Retain database-backed account, school and role validation.
- Measure badge query plans and request frequency. Avoid polling on every navigation event; fetch at appropriate dashboard/class entry points and refresh on meaningful user actions.
- Review indexes and high-volume lookups around enrollments, lesson progress, activity submissions, Google Drive permission sync and teacher reports. Add indexes only when supported by query plans and production evidence.
- Add bounded caching for non-sensitive reference/config data. Do not cache grades, private submissions or permission decisions across users.
- Add request IDs and structured, redacted logs for upload, preview, download, OAuth refresh, LMS publish and submission review. Never log OAuth tokens, raw student submissions or signed private URLs.
- Establish a weekly restore/backup verification drill and an incident checklist. Test restore, not just backup creation.
- Review cron and polling frequency; batch background work and use bounded retries/idempotency.

**Neon and Vercel budget controls**
- Keep the current five Neon branches within the ten-branch owner limit. Do not create a Neon branch for every UI-only PR. Use temporary branches for schema changes or query tuning only, and clean them after verification.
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

**Work**
- Run a teacher-to-student acceptance journey: create class → register/import roster → verify students → publish learning material → issue assignment/quiz → receive submission → grade with rubric → verify/finalize grade → export/notify.
- Regression-test grade calculations: nested weight percentages, rounding, incomplete/dropped/no-performance states, draft/final masking, and Generic/ISO/OOXML exports.
- Verify class and assessment analytics against raw records. Chart totals must reconcile with class rosters, attendance and assessment records; show empty states and filters correctly.
- Polish student mobile navigation around LMS, grades, pending work, notifications and class communications. Prioritize quick access and resilient PDF viewing on common mobile browsers.
- Finish accessibility checks for menus, chart labels, focus order, keyboard controls, modal flows and color contrast.
- Verify notification badge logic: correct role, correct academic period, no duplicate counts, and updates after submission/teacher review.
- Add a student dashboard entry point to the Learning Hub, clearly separated from grades and required class work.
- Improve help/support documentation and onboarding guides for teachers, students and tenant managers.

**Exit criteria**
- Acceptance tests pass with teacher and student test accounts in separate school tenants.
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

### Cycle 7 — SAGA Chat ↔ Google Chat bidirectional bridge (final planned feature implementation for now)

**Priority:** P2 / gated final feature milestone  
**Target effort:** gated; do not set a release date until the OAuth and Chat-app feasibility checks pass.

**Outcome**

Allow students and teachers to communicate across the existing SAGA class chat space and its mapped Google Chat space. A message posted in either platform should appear in the other with clear sender attribution, preserved chronology and thread relationships. Keep SAGA as the canonical class conversation history.

**Non-negotiable product and data decisions**

- Existing SAGA Chat history is retained in place. Do not replace, truncate, reset or re-seed it from Google Chat.
- Import accessible Google Chat history into the matching SAGA class conversation where authorization permits. Preserve the original provider timestamp, sender identity/display name, Google message ID and thread relationship. Do not promise access to deleted, inaccessible or otherwise unavailable Google messages.
- Persist every new SAGA-originated message in SAGA first, then relay it to Google Chat. Persist every accepted Google-originated event in SAGA with its source and provider identifiers.
- Maintain a strict one-to-one school/class-to-Google-space mapping. Enforce tenant and class membership checks on both directions.
- Prevent echo loops and duplicates using origin metadata, provider message IDs, event IDs and idempotent writes. Never deduplicate by matching message text alone.
- Google Chat messages relayed by the SAGA app must be visibly attributed to the original SAGA sender in the message content/card. The app must not impersonate a student's or teacher's Google account.
- Initial scope: text messages, historical backfill where authorized, and threaded replies. Do not include attachment transfer, reaction parity, or full edit/delete parity until those behaviors and their permission boundaries are separately validated.

**OAuth and Google authorization boundary**

- Do not expand the existing teacher Google OAuth grant as the default implementation path. Do not request the broader `chat.messages` scope merely to make the bridge work.
- For SAGA → Google Chat delivery, evaluate a dedicated SAGA Chat app identity using app authentication with `chat.bot`. Add the Chat app to each mapped Google Chat space and verify that it can post there. Outbound posts appear as the SAGA Chat app, not as the original student's Google identity.
- For Google Chat → SAGA event ingestion, reuse the existing teacher user authorization only when the actual stored grant already includes `chat.messages.readonly` and that connected account is a member of the mapped space. This read-only scope supports listing messages and message-created/updated event subscriptions; it does not grant message sending.
- If the existing grant does not contain `chat.messages.readonly`, stop before implementation of inbound history/event reads. Do not silently add or request a user scope. Separately evaluate Google Chat app authentication with `chat.app.messages.readonly`, including its administrator-approval requirement and documented access/visibility limitations, or obtain a separately approved authorization decision. Treat this as a gate, not an assumption.
- Keep the existing user OAuth tokens, the SAGA Chat app identity and any service-account credentials distinct. Store secrets server-side only; never expose them to the browser.

**Synchronization architecture**

- Use the Google Chat API for outbound message creation and authorized historical message listing.
- Use the Google Workspace Events API for message-created and message-updated events, delivered through Google Cloud Pub/Sub. Configure topic permissions, push delivery, subscription renewal and least-privilege access before the pilot.
- Acknowledge an event only after its SAGA write is durable. Add idempotent retries, dead-letter/replay handling and periodic reconciliation so temporary outages do not silently lose history.
- Persist external-space mapping, source platform, provider message/event IDs, original timestamps, sender mapping, thread mapping, sync status and retry metadata. Reuse the existing SAGA message model where possible; add schema only where the current model cannot safely represent these fields.
- Treat delivery as near-real-time, not a hard synchronous guarantee. Show a clear pending/failed synchronization state where appropriate while allowing internal SAGA messaging to continue during a Google outage.

**History migration and privacy**

- Backfill Google messages using paginated history reads only within the connected account's actual authorization and space membership. Record the backfill cursor/watermark and make reruns safe.
- Keep the pre-existing SAGA conversation history untouched and merge imported Google messages chronologically without changing their original timestamps.
- Update the Privacy Notice, Terms, retention/deletion rules and class-level connection disclosures before enabling content synchronization. Explain that message content originating in Google Chat will be copied into SAGA's message history.
- Do not use chat content for AI training or unrelated analytics. Define the retention and account/class-disconnection behavior before rollout.

**Implementation and release sequence**

1. Audit the current Google OAuth grants and token metadata, Google Chat app configuration, existing class-to-space mapping, message schema, and current Chat event handling. Record the actual scopes; do not infer them from the consent configuration alone.
2. Prove the smallest outbound bot-authenticated message in a dedicated test space, without changing teacher OAuth grants.
3. Prove inbound message events using the already-granted read-only scope. If that scope is absent, stop and present the app-auth/admin-approval alternative before proceeding.
4. Prove paginated historical import and thread mapping while preserving all existing SAGA messages.
5. Implement idempotency, loop prevention, retry/replay, subscription renewal, reconciliation, tenant checks, sender attribution and privacy updates.
6. Pilot with one teacher, one class, the mapped Google Chat space and at least two student test accounts. Test both directions, history, threaded replies, disconnected/reconnected accounts and temporary Pub/Sub/API outages.
7. Run authenticated teacher/student E2E tests, cross-tenant denial tests, duplicate/loop tests, mobile checks and a measured Neon/Google Cloud usage review.
8. Keep the feature disabled by default outside the pilot. Release only in one verified production batch after local/CI checks, a rollback plan and owner approval.

**Exit criteria**

- Existing SAGA history is unchanged and all imported Google messages are authorized, correctly attributed and chronologically placed.
- SAGA → Google and Google → SAGA text messages and threaded replies work in the pilot without expanding existing teacher OAuth scopes.
- No duplicate messages, echo loops, cross-tenant visibility or false sender impersonation occurs under retries and reconnects.
- Historical backfill is repeatable and explicitly reports inaccessible/missing history rather than silently omitting it.
- Event subscriptions renew, failed deliveries recover, and SAGA messaging remains usable when Google Chat is unavailable.
- Privacy/retention disclosures and operational runbooks are approved; all tests and the production build pass before the single production release.

**After Cycle 7:** pause new feature implementation. Continue only maintenance, security remediation, defect fixes, reliability/performance work, support documentation and infrastructure cost control until a new roadmap review explicitly reopens feature development.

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
| P2 | SAGA Chat ↔ Google Chat bidirectional bridge | Final planned feature milestone; preserve SAGA history and avoid expanding teacher OAuth scopes; release only after app-auth, inbound-read, history and event-recovery gates pass |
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

**Current Cycle 1 position (15 December 2026):** the FCU-only read-only browser audit, administrator detail report, per-permission inheritance/checksum diagnostics and canonical folder-reference scanner are deployed through v0.54.0-beta.2. The audit scans at most six explicitly referenced files and two folders, shares one two-request Drive API concurrency queue, uses the existing per-identity three-runs-per-15-minutes administrator throttle, and never enumerates folder contents. PR #284 has completed final code review and all five required GitHub Actions workflows passed on implementation head `0f19af31a0a25c23dce2967c662d595602e7bbf2`. It corrects the edge case where a permission list truncated at the existing two-page cap could be reported as SCANNED; such resources now remain PARTIAL, with regression coverage and a matching TypeScript declaration. The change retains the existing read-only audit, limits and protections. It is ready for the owner-authorized merge and one production release; no ACL remediation, broader OAuth scopes, schema migration or file cleanup is included. Keep all six historical public file permissions unchanged until each file has a verified replacement-access path, licensing review and a separately approved remediation decision.

**Do after security:** optimize badge DB access, close critical LMS workflow gaps, improve mobile/accessibility, and run a full teacher-to-student acceptance journey.

**Do when the platform is stable:** pilot DWG/DXF viewing with Autodesk APS, use a separate Microsoft/converted preview approach for Visio, and use static preview plus native download for Packet Tracer.

**Do for revenue:** sell onboarding, migration, training and premium support first; improve plan packaging and fixed-precision billing next; grow Learning Hub digital products and compliant ads after quality and approval gates.

**Do not rush:** broad legacy Drive permission revocation, online payment processing, Autodesk conversion for every upload, production Live Quiz, or the Google Chat bridge before its authorization and event-delivery gates pass.

**Final planned feature implementation for now:** complete the gated Live Quiz programme and then Cycle 7, the SAGA Chat ↔ Google Chat bidirectional bridge. After Cycle 7, pause new feature expansion and focus on maintenance, security, reliability, support and infrastructure cost control until a new roadmap review.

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

- Google Chat API authentication and authorization: https://developers.google.com/workspace/chat/authenticate-authorize
- Google Workspace Events API authorization scopes: https://developers.google.com/workspace/events/guides/auth
- Google Workspace Events API subscription setup: https://developers.google.com/workspace/events/guides/create-subscription
- Google Chat API list messages (history and pagination): https://developers.google.com/workspace/chat/api/reference/rest/v1/spaces.messages/list

**Roadmap maintenance:** Review after each completed cycle, and re-order only when production evidence, customer feedback, security findings or infrastructure limits justify a change.
