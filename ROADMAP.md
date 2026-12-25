# SAGA Portal — Technical Roadmap & Development Cycle

**Roadmap date:** 19 December 2026  
**Planning horizon:** Next 90 days, followed by gated strategic work  
**Repository:** `engrken/mysaga` (`main`)  
**Production:** https://my.sagaportal.online  
**Status:** SAGA `0.60.0-beta.3` remains deployed to Production and `READY` as Vercel deployment `dpl_51AdFsv53SsYd6oAQ9msUHgdANPy`, sourced from application commit `e65b4f28771f41f3fc17e79a4cec3f490e8509a5`. `main` has advanced to `91199f88059d219d6d6f74f1b54f03ab87df73f2` after PR #332 was merged on 18 December; that newer main commit is not in Production. PR #323 disables Git-triggered deployments for every branch; future releases remain deliberate, manual, and exact-commit based. PR #287's bidirectional SAGA Chat ↔ Google Chat bridge is closed as not planned. The replacement native Portal Chat / separate Google Chat management / separate announcement boards are in draft PR #334 and are not deployed. The initial implementation/test head `d4740fc10fb5600859883cfa50e94423c94e394a` passed all five required GitHub Actions. The unread-indicator/manual-refresh follow-up passed all five workflows on code/test head `f3561a1ad355fb0345399e2d7ddc5f9d09a1373e`. The mobile viewport/keyboard-focus follow-up passed all five required workflows on code/test head `a2732f9678ebde37980238f4f717ea2aca45049b` (Learning Workspace `50424529947`, SAGA Class Messenger `50424529803`, Google Chat integration `50424529791`, Dependency Security `50424529792`, and Secret Scan `50424529802`). That follow-up constrains chat height to the available mobile viewport at the 760px and 420px breakpoints, moves keyboard/screen-reader focus into an opened conversation, restores focus to its class-list button on Back, and handles desktop-to-mobile resizing. The documentation updates after the verified code/test head change only `ROADMAP.md` and `docs/DEV_LOG.md`; no application or test source changes follow the green code/test head. PR #334 remains draft and is not merged or deployed. For PR #334, the owner has changed the rollout decision: all regular authenticated teachers/students gain Production access on the first approved deployment and can provide feedback immediately; no communications user/school allowlist or activation flag will be used. Developer QA, migration/OAuth preflight and tenant/class denial checks remain mandatory before that deployment. The broader roadmap's consolidated acceptance plan remains separate for unrelated workflows. Production migration and OAuth cleanup remain separately gated. Cycle 5 Phases A–C remain complete; billing remains PHP-only with NUMERIC(12,2), and the bounded live invoice/payment smoke test remains open. Cycle 2 representative telemetry sampling, teacher/student account-level acceptance, legacy Drive ACL revocation, and legacy Google Chat OAuth cleanup remain separately gated. Portal UI/UX modernization remains proposed planning only.

---

## 1. Executive direction

SAGA should develop in this order:

1. **Protect student and teacher data.** Remove automatic public Google Drive sharing and safely migrate existing attachments.
2. **Stabilize the workflows already in daily use.** Grades, LMS activities, submissions, attendance, class communications, and mobile access must be predictable before adding more major features.
3. **Control infrastructure consumption.** Reduce unnecessary database round trips, avoid preview deployment churn, and keep Neon branches within quota.
4. **Keep attachment handling focused and safe.** Preserve private PDF/DOCX previews, provider-access disclosures and authenticated native-file downloads; do not add paid CAD conversion.
5. **Make revenue operational.** Package onboarding, training, support, and premium school features; then improve subscription billing and Learning Hub monetization.
6. **Release Live Quiz to all eligible teachers and students with bounded per-session capacity.** Keep the initial 50-participant ceiling while PostgreSQL-backed SSE usage is measured; retain the hard ceiling of 100.

The main principle is to strengthen SAGA's reliability and trust before expanding its feature surface. The roadmap is intentionally sequenced to avoid unnecessary Neon schema changes and repeated Vercel deployments. The proposed Portal UI/UX modernization is an incremental cross-cycle workstream, not a replacement application; it must not displace open P0/P1 security, reliability or account-acceptance gates.

## 2. Verified product and infrastructure baseline

### 2.1 Current application capabilities

The codebase already contains a substantial academic portal. The roadmap should improve and complete existing flows rather than duplicate them.

| Area | Current baseline | Roadmap treatment |
|---|---|---|
| Tenant and identity | School-scoped teachers/students, role checks, school plans, tenant management, encrypted Google OAuth tokens | Harden permissions and operational controls; avoid reworking working authentication without evidence |
| Gradebook | Weighted grading hierarchy, grade calculation, exports, grade verification, and audited post-submission correction with Registrar resubmission | Preserve revision history, grade validation and existing export formats |
| LMS | Learning Management activities, lessons, quizzes, assignments, resources, submissions, rubrics, student notes and responses | Reliability, access control, mobile QA and workflow polish |
| Attendance and reporting | Attendance and teacher Learning & Grade Insights charts | Validate calculations, labels, date/term filters and accessibility |
| Class communication | Google Chat integration and SAGA class messaging features | Keep access tenant-scoped; improve monitoring and mobile usability |
| Attachments | Private R2 for supported small uploads; Google Drive for larger teacher/student files | Priority security migration; unify preview and permission rules |
| Learning Hub | Ten initial articles across five topic areas; public editorial routes with AdSense loader restricted to eligible Learning Hub pages | Continue improving technical content and student discovery; keep authenticated portal and workflow routes ad-free |
| Plans and billing | FREE/PREMIUM/ENTERPRISE limits; tenant invoices and manually recorded payments | Productize plan entitlements and improve financial correctness before online payments |

### 2.2 Verified stack and production release state (18 December 2026)

- Runtime baseline: Next.js 16.4.6, React 19.3, Node.js 24.x, Prisma 7.10.1 and PostgreSQL on Neon. Production is SAGA `0.60.0-beta.3` on Vercel deployment `dpl_51AdFsv53SsYd6oAQ9msUHgdANPy` from application commit `e65b4f28771f41f3fc17e79a4cec3f490e8509a5`.
- Production serves Vercel deployment `dpl_51AdFsv53SsYd6oAQ9msUHgdANPy` (`READY`, target `production`) from `main` application commit `e65b4f28771f41f3fc17e79a4cec3f490e8509a5` with app version `0.60.0-beta.3`. Vercel confirms `my.sagaportal.online`, `sagaportal.online`, and `mysaga.vercel.app` aliases point to this deployment. The prior deployment `dpl_5L5RveYBzfQ4KPrs4G7F6ZU42CTj` (`0.60.0-beta.2`) remains available as the rollback candidate. The current `main` documentation head `c902cad1ee4c5c5f12f7a641d98429aa7e7b7357` postdates the release but contains documentation-only changes; no application source change or automatic deployment was triggered. The canonical authenticated portal remains `https://my.sagaportal.online`.
- Vercel project: `faculty-grade-portal`, Hobby plan. `vercel.json` disables Git-triggered deployments for every branch, including `main` and `qa-preview`; Production must be created deliberately from a validated `main` commit.
- The restricted-Drive-access Prisma migration `20261215000000_private_google_drive_access` was applied to production Neon `main` and recorded in `_prisma_migrations` on 15 December 2026. The development log records checksum `2b4d3349b480ac4db7d49dd5ea20be5ee301b6ed463edb5e6e606eb6b5ddf282` and 22 applied statements.
- The Neon branch inventory was rechecked read-only on 15 December 2026 and contains exactly two branches: production `main` (`br-withered-sky-b324zlc3`) and the existing `pre-parent-budget-rollout-backup-2026-12-04` (`br-bold-wildflower-b3v8kwk8`). Retain the backup until its purpose and rollback requirement are verified; do not delete it without an explicit cleanup decision.
- The bounded FCU provider-side ACL audit is complete for its six legacy PDF files and two external folder references. It found six direct public reader grants and inherited permission entries on all six files, but no inherited-public or domain-wide permissions. No ACL has been modified; wider legacy references and unrelated Drive resources remain outside that audit's coverage.

### 2.3 Pull requests and dependency status

| PR | Current state (19 Dec 2026) | Roadmap decision |
|---|---|---|
| #284 — Drive audit scan-status correction | Merged | Included in production; truncated permission listings remain PARTIAL rather than being reported as fully scanned. |
| #285 — Restricted Google Drive access | Merged; production migration applied | New SAGA-managed Drive files use restricted recipient permissions and lifecycle tracking. |
| #286 — FCU legacy Drive readiness and grant-only pilot | Merged; production deployed | Adds database-only identity readiness and a one-file/two-student grant-only pilot. No pilot grants or public-permission revocations have been executed. |
| #287 — SAGA Chat ↔ Google Chat bidirectional bridge proposal | Closed as not planned 18 Dec 2026 | Superseded by native SAGA Portal Chat. No Google Chat message bridge, history import/backfill, Pub/Sub sync or bridge-specific OAuth scopes will be implemented. |
| #289 — Student Google identity self-link and reminder | Merged; production deployed | Students can link their own verified Google identity; the flow does not add Drive scopes or grant class-file access by itself. |
| #290 — Activity badge request-budget reduction | Closed; superseded | Its implementation was carried forward into PR #291. |
| #291 — Activity badge request-budget reduction | Merged and deployed | One session resolution, no tab-change refetch, coalesced passive refreshes, immediate activity-event refreshes and redacted per-request timing events. Production sampling is partial; see Cycle 2. |
| #293–#299 — Cycle 3 stacked implementation PRs | Closed without individual merges | Their scheduled-material, submission-race, review-gate, notification, analytics and badge changes were consolidated into PR #301. Do not treat the child PRs as pending implementation. |
| #301 — Post-submission grade correction and Registrar resubmission | Merged 16 Dec; Production deployment READY | Consolidated Cycle 3 and review corrections; post-submission grade corrections require confirmation and return the record to pending Registrar confirmation. |
| #303 — Public release-history and footer teaser | Merged 16 Dec; Production deployment READY | Adds the public latest-update footer teaser and version/build-linked release history; live as `0.56.0-beta.1` at `f651526`. |
| #300 — Cycle 2 telemetry/Registrar roadmap documentation | Open draft | Documentation-only branch predates the latest production baseline; reconcile against this updated roadmap before any merge. |
| #292 — External attachment link and preview clarity | Superseded stale draft; based on pre-#301 main | Do not merge the old 22-commit branch; its bounded attachment-clarity changes are carried forward on current production main in #304. |
| #304 — External attachment clarity and Drive preview safety | Merged and deployed 16 Dec as `a4c396e` | Clear provider-managed links, preserve PDF/DOCX preview paths, and keep Drive folder shares out of individual file previews. No ACL/OAuth/storage changes. |
| #313 — Tenant-manager onboarding manual and internal runbook | Merged and deployed | Role-gated Tenant Manager Manual and separate school-admin guidance are live; the internal school onboarding and billing-operations runbook is in `docs/tenant-manager-onboarding-runbook.md`. |
| #314 — Privacy-safe private file-delivery telemetry | Merged and deployed 16 Dec as `7d89c9b` (`0.59.0-beta.1`) | Adds allowlisted, redacted timing events for private R2 submission and private Blob activity-file delivery. Does not record student/class/file identifiers, filenames, object keys, URLs, signed URLs or raw provider exceptions. Role-balanced production sampling remains open. |
| #315 — AdSense policy cleanup and public crawler boundaries | Merged and deployed 17 Dec | Removes inactive ad reservations and paid partner content from authenticated/login areas, strengthens policy disclosures, enriches public Learning Hub guides and restricts crawler access to authenticated routes. |
| #316 — Restore Learning Hub article reading-time labels | Merged and deployed 17 Dec | Restores article-specific reading-time estimates; no portal UI or data-model change. |
| #317 / #318 — Superseded AdSense Auto ads attempts | Closed before merge | Do not treat as deployed; final corrected work was delivered through #319. |
| #319 — Enable AdSense Auto ads on public Learning Hub only | Merged and deployed 17 Dec as `0ff8d1a` (`0.60.0-beta.1`) | Loads AdSense only on eligible public Learning Hub editorial routes on the apex domain; authenticated portal, login, workflow and legal routes remain ad-free. Account-level AdSense eligibility/consent requirements remain separate. |
| #321 — Private R2 upload-URL telemetry | Merged as `d5ff4c1`; deployed in SAGA `0.60.0-beta.2` | Adds privacy-safe timing events to six existing private R2 presigned-PUT URL handlers. Measures server-side URL issuance only, not subsequent browser upload completion. Production deployment: `dpl_5L5RveYBzfQ4KPrs4G7F6ZU42CTj`. |
| #322 — Private R2 read/download telemetry | Merged as `df577dc`; deployed in SAGA `0.60.0-beta.2` | Adds privacy-safe server-side handler telemetry and provider-log hardening to five existing private R2 read/download or image-retrieval routes. Does not measure subsequent client transfer. Production deployment: `dpl_5L5RveYBzfQ4KPrs4G7F6ZU42CTj`. |
| #323 — Manual Vercel Production deployment gate | Merged into `main` as `1ed01e0` | Explicitly disables Git-triggered deployments for all branches (`**`, `main`, and `qa-preview`). Production releases must be deliberate and originate from an exact validated `main` commit. |
| #324 — SAGA `0.60.0-beta.2` consolidated telemetry release | Merged and deployed 18 Dec 2026 | Aligns package, lockfile, release manifest and regression expectation for PRs #321/#322. Deployed once from exact `main` commit `e98fa29` as `dpl_5L5RveYBzfQ4KPrs4G7F6ZU42CTj`; both production aliases confirmed. |
| #331 — Student mobile LMS reader reliability | Open draft; exact-head source/CI validation recorded | Keep unmerged pending final review and authenticated mobile acceptance; no Production release yet. |
| #332 — Bounded Student Action Center submission lookup | Merged into `main` 18 Dec as `91199f8`; not yet in Production | Normal LMS callers skip the two opt-in submission-status queries; student Action Center matching is class/assessment-scoped. |
| #334 — Native Portal Chat, separated announcements and Google Chat management | Open draft; five required CI workflows green on `2181e2f`; not merged/deployed | Canonical internal SAGA chat, separate school/class announcement boards, and optional external Google Chat Space management. All regular authenticated, non-demo teachers and students will have access immediately on the approved Production deployment; no rollout flag, account allowlist or school cohort is used. The server continues enforcing school, class ownership/enrollment, role, private attachment and OAuth-scope boundaries. Latest pre-change five-workflow CI passed; current all-user changes are being revalidated. Rendered browser/device QA, legacy OAuth cleanup, external Space-member reconciliation and guarded Production migration remain release gates. |
| #307 / #308 — Autodesk APS viewer design | Cancelled by owner; PR closed without merge | No Autodesk account, credentials, conversion, billing or viewer activation was performed. The design branch is not part of Production `main`. |
| #306 — Engineering File Viewer Phase A foundation | Merged/deployed briefly, then removed by consolidated PR #312 | Existing private PDF/DOCX previews and native downloads remain; no Autodesk account, conversion, credential or paid API use occurred. |

| #275 — Activity badge single-session optimization | Open; superseded by #291 | Do not merge; #291 is the released replacement. |
| #267 — Tiptap dependency alignment | Closed without merging | Not an active blocker; reopen only on evidence of dependency drift or a reproducible defect. |
| #337 — Live Quiz | Additive Neon `main` migration applied; implementation merged to `main`; Production deployment pending Vercel daily allowance | All eligible authenticated non-demo teachers and students; no identity allowlist or invited cohort. 50 participants per session; PostgreSQL-polled SSE fallback; no Upstash provider or automatic abandoned-session cleanup. |
| #160 — Cognix database health reporting | Open draft; unmerged | Keep parked; it is opt-in and does not replace SAGA-native operational monitoring. |

### 2.4 Current technical debt and risk items

**Portal UI/UX modernization is proposed, not yet implemented.** A read-only source audit on 17 December 2026 confirms that SAGA already has role-aware navigation, student and teacher dashboards, a responsive scorebook, LMS lesson views, announcements and a live Google Chat inbox. Treat the uploaded prototype as a visual direction only. The detailed cross-cutting workstream below records structural, grading, theme, chat/privacy, accessibility and performance gates. Do not copy its mock data, fake grade formula, simulated save indicator or client-only chat messages into Production.

**Legacy Google Drive exposure confirmed; migration remains gated.** The FCU browser audit on 15 December 2026 found direct `anyone` / `reader` permissions on all six scanned pre-existing Drive files. It also found inherited permissions on all six files, but no inherited-public or domain-wide permissions. Do not assume the inherited entries are safe to remove; do not remove any access until the intended student recipients have verified Google identities and replacement access has been tested. Two teacher-supplied folder links are external references, not SAGA-uploaded attachments; their metadata checks failed and require owner-side sharing verification rather than file migration.

**Activity badge API and query budget.** Cycle 2 Phase 1 was merged in PR #291 and deployed on 16 December 2026. A later read-only 50-minute production sample captured 13 successful teacher requests and no student-role events: median total duration was 3.48 s, median session duration 1.92 s, and median badge-query duration 1.56 s. This is a small, role-limited sample, not representative workload evidence. Neon `pg_stat_statements` remains uninstalled. Do not add indexes, caches or schema changes until a broader sample justifies them.

**LMS attachment journey.** The historical LMS attachment issue still needs an end-to-end teacher-upload → publish → student-preview → submission/review account-level acceptance pass. Per the 16 December sequencing decision, consolidate that live-account journey after the technical roadmap is complete. PR #304 adds provider-access disclosures and safer external-link preview routing, but it does not verify provider ACLs or prove intended-student access. PR #293 addresses a separate scheduled-opening boundary: student activity feeds and SAGA-managed Drive grant queries must not disclose or provision class materials before `availableAt`. Neither change revokes existing grants or authorizes a bulk ACL change.

**Financial precision — Cycle 5 implementation and Production cutover complete.** Consolidated PR #312 changed `TenantPayment.amount` and `TenantInvoice.amount` to Prisma `Decimal @db.Decimal(12,2)`, added strict decimal-string input/serialization, exact-cent dashboard aggregation, a tenant-billing-only maintenance gate, and a guarded migration. Five CI workflows passed, including the PostgreSQL 16 migration integration test. The first Production rollout is READY at `8f9a1d3`; the migration `20261216120000_tenant_billing_decimal_precision` is applied on Neon `main` with checksum `0bee7e16156882f085b66c3a13f67844e857f1a425e8ee05e397785e71882841`. Both columns are `numeric(12,2)`, range checks and the school/reference unique index are present, and both tables remain empty. The controlled re-enable deployment `dpl_EphpLgyW2g2uqEETHe2NhCjaQS1S` is READY and the Production maintenance flag is false. The bounded live invoice/payment smoke test remains an operational acceptance item.

**Live Quiz all-user rollout.** The additive Production migration is applied and the reviewed implementation is merged to `main`; its Production deployment is pending Vercel's daily deployment allowance. The feature is intended for every regular authenticated non-demo teacher and student, without a selected-account allowlist. Teachers remain restricted to their own classes and students to active same-school enrollment and session participation. The initial capacity ceiling is 50 participants per session while the database-polled SSE fallback is measured. The first release may expose UI/device/reconnect defects; tenant isolation, enrollment checks, answer-key protection, PIN secrecy and grade separation remain mandatory. Provider fan-out, authenticated E2E, operator recovery, abandoned-session cleanup, accessibility and load validation remain follow-up hardening work.

---

## 3. Priority roadmap: next 90 days

Estimates below are relative development cycles, not fixed calendar promises. A cycle should close only when its technical exit criteria pass.

### Roadmap sequencing decision — complete technical cycles before account-level acceptance (owner direction, 16 December 2026)

- Continue implementation through the remaining technical roadmap cycles without pausing each cycle for live teacher/student account-level acceptance.
- Use automated unit/regression tests, authorization-denial tests, synthetic fixtures, mocked provider responses and CI builds during technical development. Clearly distinguish these results from real-account acceptance; never claim a fixture or URL-shape test proves a student's provider access.
- Consolidate the live teacher/student account-level acceptance programme after the planned technical roadmap cycles are complete. Include the end-to-end teacher upload → publish → student preview → assignment submission/review journey, mobile/desktop checks, cross-tenant and unrelated-account denial, Google identity linking and the bounded FCU one-file/two-student pilot.
- This sequencing decision does **not** authorize production exposure of an unverified new access path, bulk permission changes, or revocation of existing public/inherited Drive grants. Preserve the current least-privilege checks and keep legacy ACL revocation blocked until the post-roadmap recipient-access test and a separate approval pass.
- Technical prototypes may be implemented behind disabled flags or within non-production branches while their real provider activation, credentials and paid usage remain separately gated.

### Cycle 0 — Release hygiene and production baseline

**Priority:** P0  
**Status:** Production baseline and core release implementation established. The owner-controlled teacher/student smoke checklist remains an operational acceptance gate, not a new P0 development cycle.

**Current evidence (18 December 2026)**
- Production `main` is at `e98fa294af8a077383feafad1175dccb91eabdb6`, SAGA `0.60.0-beta.2`, deployed READY as `dpl_5L5RveYBzfQ4KPrs4G7F6ZU42CTj`. The global footer uses the package version and Vercel commit SHA. `vercel.json` continues to disable Git deployments for every branch, including `main` and `qa-preview`; production releases remain manual and deliberate.
- The release-preparation change set aligns `package.json`, `package-lock.json`, and `src/data/releases.json` at `0.60.0-beta.2`; the shared footer reads the package version and Vercel commit SHA automatically. `vercel.json` disables Git deployments for every branch, including `main` and `qa-preview`; no routine Preview or automatic Production deployment is allowed.
- PR #267 (Tiptap dependency alignment) is closed without merging and is not an outstanding blocker.
- PR #224 (Live Quiz) is closed as superseded by #337. PR #337 is the merged Live Quiz engine baseline; the all-user access follow-up is tracked separately; PR #160 (Cognix reporting) remains parked.
- Keep the main-only deployment policy and batch future production changes. Do not create Preview deployments for routine verification.

**Post-roadmap account-level acceptance**
- After the planned technical cycles are complete, record controlled teacher/student production smoke tests for sign-in, gradebook, dashboard, roster, LMS materials, submissions and class communications. Do not treat a READY deployment or CI result as a substitute for this account-level evidence.

**Exit criteria**
- Main is green and the production deployment is READY.
- A current rollback candidate and the deployed SHA/version are recorded.
- The core teacher/student smoke checklist is documented for the post-roadmap account-level acceptance phase; automated release checks show no unresolved P0/P1 regression.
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

**Post-roadmap account-level acceptance and rollout gates (not a blocker to continuing technical cycles)**
- After the planned technical cycles are complete, pilot with one teacher, one class and at least two student test accounts, including a wrong/unrelated Google account.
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
7. Build fixture-backed positive/negative authorization tests for teacher, enrolled student, student-submitter and unrelated-account cases; reserve real-account access verification for the post-roadmap acceptance phase.
8. Add lifecycle synchronization: enrollment, class removal/transfer, teacher ownership change, class archival and attachment deletion should reconcile the corresponding Drive permissions. Make operations idempotent and retryable.
9. Migrate old files in batches. Remove public permissions only after the replacement access works. Keep per-file outcomes: migrated, already private, inherited access needs owner action, owner disconnected, failed and manual review.
10. Update Privacy Notice, Terms, teacher instructions and student-facing download/preview messages to match the new behavior.
11. Record the one-file/two-student grant-only pilot as a post-roadmap acceptance task. Execute it on one allowlisted existing PDF with exactly two verified students, retain per-recipient ledger outcomes, and test both intended accounts plus one unrelated account before any public-grant removal.

**Important migration rules**
- Existing file IDs and files remain in Google Drive; changing permissions does not delete or re-upload the file.
- Removing the public permission breaks access for people without another permission. An authorized recipient must sign in with the exact Google account SAGA granted.
- Folder/shared-drive inherited permissions need separate handling; an inherited permission may not be removable at the individual-file level.
- A file already downloaded by someone cannot be recalled. Permission migration prevents future access through the revoked link; it cannot retrieve copies.
- Never revoke public access across the entire library in one untested batch.

**Exit criteria**
- All new Drive uploads use restricted access.
- Cross-tenant, wrong-class, unenrolled-student and unrelated-Google-account access tests fail closed.
- Unresolved/inherited cases remain visible in a migration report and are not silently changed.

**Separate post-roadmap security gate — must pass before legacy ACL revocation**
- Pilot legacy files remain usable by intended users using restricted recipient permissions, and the unrelated-account denial test passes.
- No public or inherited permission is revoked until the intended students have verified replacement access and the owner separately approves the revocation plan.

### Cycle 2 — Performance, query budget and operational reliability

**Priority:** P0 / P1  
**Target effort:** 1–2 cycles; can overlap with migration testing

**Implementation checkpoint — Phase 1 (16 December 2026; [PR #291](https://github.com/engrken/mysaga/pull/291), merged and deployed to production)**

- The activity-badge endpoint now calls `getSession()` exactly once and accepts only the STUDENT or TEACHER roles. Database-backed session/account/school validation, demo behavior, teacher/student role paths, tenant filters, academic period filters, count semantics and the API response shape remain unchanged.
- The portal no longer refetches badge counts on every active-tab change. Initial load and academic-period changes still refresh immediately. Focus/visibility refreshes use a 15-second passive cooldown, while explicit submission/grading events bypass it and force an immediate refresh.
- Concurrent refreshes are coalesced. If an activity event fires during an in-flight request, one forced follow-up refresh is queued so an event-driven count update is not lost.
- Source inspection identified the duplicate teacher session resolution and tab-change trigger. No production request-frequency, query-plan or latency measurement is claimed. Student badge calculation still needs enrollment, lesson/progress and pending-assignment reads; teacher badge calculation still needs the pending-review count.
- No database schema, index, cache or Neon change is justified by the current evidence. The next measurement phase must use read-only query plans and controlled request/latency evidence before recommending database optimization.

**Measurement checkpoint — Phase 2 (15 December 2026; read-only; incomplete)**

The production inspection was limited to aggregate row counts, table/index definitions, PostgreSQL planner estimates (`EXPLAIN` without `ANALYZE`) and available platform telemetry. No student records, submission content, identities or per-user activity were retrieved.

- **Current row counts:** `Enrollment` 201; `Subject` 21; `LmsActivity` 15; `LmsModule` 8; `LmsLesson` 15; `LmsLessonProgress` 2; `ClassActivity` 11; `ActivitySubmission` 0. These counts describe the current production snapshot, not expected peak scale.
- **Student enrollment lookup:** the planner estimates sequential scans on `Enrollment` and `Subject`, followed by a sort/limit (estimated total cost about 10.01). At the observed 201/21 rows this is not evidence for another index.
- **Student lesson lookup:** the planner uses existing indexes on `LmsActivity(type, isPublished)`, `LmsLesson(activityId)` and `LmsModule(classId, orderIndex)`. The `isPublished` module predicate is applied as a filter.
- **Student progress lookup:** the planner uses the existing unique composite index `LmsLessonProgress(studentId, lessonId)`.
- **Pending assignment count:** the planner uses `ClassActivity(subjectId, status, publishAt)` and `ActivitySubmission(enrollmentId)` for the anti-join. The submissions table currently contains zero rows.
- **Teacher pending-review count:** the planner scans the small `Subject` table, uses `ClassActivity(subjectId, status, publishAt)` and uses `ActivitySubmission(activityId, enrollmentId)` for submission lookup. The submissions table currently contains zero rows.
- **Plan limitation:** these were estimates only (`EXPLAIN`, not `EXPLAIN ANALYZE`), built with synthetic placeholder identifiers to avoid accessing student rows. Estimated cost is not measured duration and should not be interpreted as production latency.
- **Vercel telemetry limitation:** the linked project is on the Hobby plan. Route-level function-invocation count and response-time queries returned HTTP 402 because Observability Plus is required for those queries (available on Pro/Enterprise). No Vercel plan or billing setting was changed. A production runtime-log search for `activity-badges` over the last 50 minutes returned no matching application log entries; application logs are not an access log, so this does not establish zero requests.
- **Hobby-compatible application telemetry:** PR #291 is merged and deployed; it records allowlisted activity-badge request timing and status data without user, school, class, period or academic-content identifiers. PR #314 is also merged and deployed; it adds similarly constrained telemetry to private R2 submission-file and private Blob activity-file delivery handlers. These events measure request-handler work and provider response setup, not the later object-stream transfer or end-to-end browser download. Use retained Hobby runtime events for small, privacy-safe samples; do not claim the sample is representative until both STUDENT and TEACHER activity is observed across multiple active school days. PRs #321 and #322 are merged and deployed as part of SAGA `0.60.0-beta.2`, adding privacy-safe handler telemetry to six upload-URL issuance handlers and five R2 read/download/image-retrieval paths. Their event payloads remain limited to fixed event categories, random request IDs, role categories, outcomes, and bounded timings; they exclude personal/tenant/class/file/object-key/URL and provider exception details.
- **Neon telemetry limitation:** `pg_stat_statements` is not installed on production `neondb`. Neon refused the slow-query/call metrics request and explicitly requires installing the extension, which changes database configuration. It was not installed; no `calls`/outlier data or historical query latency was available.
- **Infrastructure confirmation:** read-only Neon branch inventory returned exactly two branches: production `main` and `pre-parent-budget-rollout-backup-2026-12-04`. No branch was created or deleted.

**Decision:** the current evidence does not justify an index, cache, schema change or query rewrite. Cycle 2 Phase 2 remains **open** because the available production sample is small and role-limited, and handler timings are not end-to-end download timings. Continue read-only, privacy-safe collection across active school days and report STUDENT and TEACHER samples separately before proposing query or infrastructure changes. `pg_stat_statements` is not installed; do not install it or pay for Vercel Observability Plus without separate approval. PR #291 and #314 add Hobby-compatible redacted events; no database configuration or billing change was included. The merged #321/#322 telemetry is now deployed in `0.60.0-beta.2`. Production sampling is still preliminary: no runtime log records were returned for the deployment in the checked 15-minute error/fatal log window, and no runtime error clusters were found in the previous hour. This is not evidence of zero traffic or representative usage. Collect role-balanced samples across active school days; do not infer end-to-end upload/download completion from handler timing.

**Additional production telemetry sample (16 December 2026; read-only; partial)**
- Queried the latest available 50-minute production runtime-log window for the deployed PR #301 build, scoped to `GET /api/portal/activity-badges`.
- Captured 13 matching events. All 13 were TEACHER-role requests and returned HTTP 200; no STUDENT-role event appeared in this window.
- Total duration: median 3,476 ms; P95 4,088 ms. Session duration median: 1,918 ms. Badge-query duration median: 1,563 ms.
- This is a small, teacher-only sample and must not be described as representative request frequency or a student/teacher workload baseline. The Hobby plan's one-hour runtime-log retention also limits historical comparison.
- No synthetic requests were sent, no identities or academic records were read, and no Neon/plan/billing configuration was changed. No index, cache, query rewrite or schema change is justified by this sample.
- Repeat the measurement across multiple active school days after classes resume, and report STUDENT and TEACHER samples separately before deciding on optimization.

**Work**
- [x] Refactor `/api/portal/activity-badges` to perform one session/role resolution per request while retaining database-backed account, school and role validation.
- [x] Remove active-tab changes as a refresh trigger; coalesce passive refreshes and preserve immediate submission/grading refreshes.
- [ ] Measure representative badge query plans, request frequency and latency using controlled production evidence. Add indexes only if the plans justify them.
- Review indexes and high-volume lookups around enrollments, lesson progress, activity submissions, Google Drive permission sync and teacher reports. Add indexes only when supported by query plans and production evidence.
- Add bounded caching for non-sensitive reference/config data. Do not cache grades, private submissions or permission decisions across users.
- [x] Add privacy-safe request IDs and structured, redacted events to the activity-badge endpoint and the private R2 submission-file / Blob activity-file delivery handlers (PRs #291 and #314). Events exclude identities, class/student IDs, attachment/file identifiers, filenames, object keys, URLs, signed URLs, raw student content and raw provider exceptions.
- [ ] Collect representative production evidence across active school days, with STUDENT and TEACHER samples reported separately. Distinguish handler/setup duration from full object-transfer and browser download time.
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

**Release checkpoint (16 December 2026):** PR #301 was merged into `main` as `1ff7e0709a617d2ff3964ce51450d471b2a73c5d` and deployed to Vercel Production (`dpl_3oKgpFMVxuFGmNkafcB7rHtFCF7B`, `READY`). The subsequent PR #303 added the public release-history/footer teaser and is live at `f651526c5837a85e3390a9b8644f0977bc16a383` (`dpl_qqESnrbm3Adjr7oroEUm5Rgohxtp`, `READY`), version `0.56.0-beta.1`. PRs #293–#299 were closed as stacked child PRs after their changes were consolidated into #301; they are not outstanding implementation work. The release includes scheduled-material availability enforcement, assignment close-race protection, pending-review grade-finalization gates, configurable Registrar verification notices, quiz/class analytics corrections, teacher review badges and post-submission grade correction/resubmission. Automated five-workflow validation passed on integrated source/test head `8f6d54b`; separate account-level acceptance and the core mobile/desktop journey remain operational follow-ups. Do not describe the previous draft PR states below as current status.

**Attachment-clarity follow-up (16 December 2026; [PR #304](https://github.com/engrken/mysaga/pull/304), merged and deployed)**

- External/provider-managed attachment cards now say **Open shared link** and state that the external provider controls recipient access; SAGA does not claim to verify a student's provider permissions.
- Student activity instructions and the teacher's student-preview show the same provider-managed access notice when sanitized HTML contains a supported external-storage link.
- Google Drive file/document preview resolution is isolated in a pure helper; Drive folder shares, unsafe protocols, credentials, nonstandard ports, lookalike hosts and invalid IDs are rejected as file previews. A Drive folder may still be opened as an ordinary external shared link.
- Existing SAGA-authorized PDF inline preview/browser-tab fallback, Google Drive DOCX preview and SAGA-managed DOCX fetch/render paths are retained.
- PR #304 merged after the required validation workflows passed. It preserves existing authorized preview/download paths and does not change Drive permissions, OAuth scopes, R2 storage or the database schema.
- No Drive API/ACL, OAuth, external provider, R2, Neon, schema, email or production deployment action is part of this change. Actual recipient access remains a separate acceptance test.

**Implementation checkpoint — student mobile LMS reliability (18 December 2026; [PR #331](https://github.com/engrken/mysaga/pull/331), draft)**

- Lesson progress writes are serialized. The student reader now marks completion only after the progress API call succeeds, exposes a saving state, retains the latest failed payload for retry, and shows a recoverable inline error. The parent save callback no longer swallows failures.
- Opening a lesson or quiz scrolls its accessible region into view and moves focus there. Smooth movement respects the user's reduced-motion preference; opening one reader closes the other.
- Student grade-detail retries clear old errors before refetch and after success. DOCX preview errors clear when the student explicitly closes/reopens the preview; asynchronous error reporting remains in the request callbacks.
- Regression coverage was added/updated in `tests/activity-attachments.test.cjs`, `tests/student-dashboard-2.test.cjs`, and `tests/activity-badges.test.mjs`.
- Exact application/test head `a9ebaad7c161854579af723a0af7920d7276f540` passed all four applicable GitHub Actions workflows: Learning Workspace Regression (`50267501225`), Google Chat Integration Validation (`50267501221`), Dependency Security (`50267501211`), and Secret Scan (`50267501368`). The Learning Workspace workflow passed Prisma validation, focused regressions, class navigation tests, release tests, TypeScript, lint and Next.js production compilation. The Google Chat workflow passed schema/contract validation, TypeScript and the full application build/test chain, including the attachment regression suite.
- No database/schema/migration, Neon operation, OAuth/Drive ACL/R2 change, dependency change, environment update, or Vercel Preview/Production deployment is included. PR #331 remains draft and unmerged.
- Source and CI verification are complete for this implementation slice. Authenticated student mobile/browser acceptance remains outstanding; it must verify real save success/failure/retry and lesson/quiz reader navigation on phone/tablet. The StudentActionCenter's sequential full submission-history scan and assessment-ID mismatch were corrected in PR #332, merged into `main` as `91199f8`; that main change has not yet been included in Production.

**Implementation checkpoint — student Action Center submission lookup (18 December 2026; [PR #332](https://github.com/engrken/mysaga/pull/332), merged into main; not yet deployed)**

- The previous `StudentActionCenter` awaited every cursor page of the full submission-history endpoint before rendering tasks. This made task loading depend on the student's entire submission history rather than the current LMS task set.
- It also compared `LmsActivity.id` with `ClassActivity.id`. These are separate model identifiers; their intended relationship is through the shared `assessmentId`. The old comparison could fail to suppress an already-submitted task.
- The authenticated `/api/student/lms/activities` response optionally resolves `hasSubmission` for returned LMS activities only when the Student Action Center opts in with `includeSubmissionStatus=1`; the normal LMS workspace caller skips both extra submission-status queries. It checks non-offline assignment submissions and submitted legacy quiz attempts only against assessment IDs in the returned published/available modules and the student's existing enrolled-class scope.
- The matching key includes the Class Activity subject and assessment. Results are accepted only when the enrollment row's subject matches the Class Activity subject. All identity-compatible enrollment rows returned by the existing LMS activity lookup are considered; unrelated classes cannot suppress one another's tasks.
- Existing visibility boundaries are preserved: Class Activity status must be OPEN or CLOSED and `publishAt` must be due; quiz attempts require `submittedAt`; student assignment submissions retain `offline: false`.
- The student Action Center now makes one LMS activity request and uses the server-provided status. Its existing LMS quiz attempt, lesson-completion/lock, due-date and task-order logic remain. The separate **My submissions** history page, endpoint, filters and cursor pagination are unchanged.
- Regression coverage is in `tests/student-submissions.test.mjs` and `tests/student-dashboard-2.test.cjs`; direct pure-helper tests cover exact subject/assessment matching, cross-class isolation, a different assessment, missing or unmapped identifiers, and enrollment-to-subject mismatch. Tests also enforce that only the Action Center opts into the two submission-status reads.
- Exact application/test head `c119ae71d1e365a45b4f9ec4745762136f263a2b` passed all five applicable workflows: Learning Workspace Regression (`50286565030`), Google Chat Integration Validation (`50286564930`), SAGA Class Messenger Validation (`50286564895`), Dependency Security (`50286564961`) and Secret Scan (`50286565015`). This includes the matching-helper and opt-in-query regression assertions, LMS/student and class-workspace regressions, release tests, TypeScript, ESLint, Next.js production compilation, isolated schema/OAuth/Drive contract checks and the full application build/test chain. The final review correction ensures normal LMS workspace requests do not run the two added submission-status queries.
- No database/schema/migration, index, Neon operation, OAuth/Drive/R2, dependency, environment, billing or Vercel setting change. No Preview or Production deployment was created. PR #332 was merged into `main` as `91199f88059d219d6d6f74f1b54f03ab87df73f2`; no Vercel Preview or Production deployment was created by that merge.
- Authenticated student acceptance remains deferred until students return to school; verify that already-submitted assignments are absent from outstanding tasks while the independent submission-history page remains complete.

**Work**
- Run a teacher-to-student acceptance journey: create class → register/import roster → verify students → publish learning material → issue assignment/quiz → receive submission → grade with rubric → verify/finalize grade → export/notify.
- Regression-test grade calculations: nested weight percentages, rounding, incomplete/dropped/no-performance states, draft/final masking, and Generic/ISO/OOXML exports.
- Verify class and assessment analytics against raw records. Chart totals must reconcile with class rosters, attendance and assessment records; show empty states and filters correctly.
- Polish student mobile navigation around LMS, grades, pending work, notifications and class communications. Prioritize quick access and resilient PDF viewing on common mobile browsers.
- Finish accessibility checks for menus, chart labels, focus order, keyboard controls, modal flows and color contrast.
- Verify notification badge logic: correct role, correct academic period, no duplicate counts, and updates after submission/teacher review.
- [x] Add a student-facing Learning Hub entry point and dashboard shortcut, clearly separated from grades and required class work; this is present in the current release manifest and has regression coverage.
- Improve help/support documentation and onboarding guides for teachers, students and tenant managers.

**Implementation checkpoint — Phase 1b: scheduled class-material availability gate (16 December 2026; [PR #293](https://github.com/engrken/mysaga/pull/293), review branch)**

- Keep a scheduled class activity visible as a forthcoming item, but withhold its attachment list and all corresponding R2, Google Drive and external-link URLs from the student activity feed until its `availableAt` timestamp is due. Invalid timestamps fail closed.
- Apply the same opening-time condition to both SAGA-managed Google Drive permission paths: the teacher's immediate post-publication grant query and the student's Google identity sign-in/retry synchronization query. Existing LMS lesson activities already filter by `availableAt`.
- Preserve existing detail, material-download and submission gates. The class card can remain visible without exposing attachment metadata or URLs ahead of opening time.
- Add executable helper tests for before/equal/after/null/invalid availability and regression assertions for student feed filtering and both Drive grant paths.
- All four applicable GitHub Actions passed on final documentation-inclusive head `ae7e496518cab7a93c2583e2f651090c03b23fa7`: [Learning Workspace regression](https://github.com/engrken/mysaga/actions/runs/49575424271), [Google Chat integration validation](https://github.com/engrken/mysaga/actions/runs/49575424177), [Dependency security](https://github.com/engrken/mysaga/actions/runs/49575424633), and [Secret scan](https://github.com/engrken/mysaga/actions/runs/49575425215).
- This is forward-looking gating only. It does not revoke existing Google Drive permissions, mutate external provider sharing, change OAuth scopes, alter the schema, or perform Neon/Vercel operations. Account-level acceptance remains deferred until school resumes after 3 January 2027.
- A student who remains signed in through the opening time may receive the new Drive reader permission on the next eligible Google identity sign-in permission-sync run (15-minute cooldown). This PR deliberately does not add a student detail-GET grant side effect or broad cross-class sync that could bypass the FCU one-file/two-student grant-only pilot.

**Implementation checkpoint — Phase 1c: assignment submission close-race protection (16 December 2026; [PR #294](https://github.com/engrken/mysaga/pull/294), stacked review branch)**

- The student assignment POST validated publication/opening state before remote R2/Drive file verification, then previously checked only the class grade state inside its final Prisma transaction. A teacher could close or unpublish the assignment while file verification was in progress and the request could still save work.
- Acquire the same tenant-scoped `Subject` row lock used by teacher class-activity mutations before the final write. Re-read the live assignment status, publication time and opening time under that lock; revalidate the student's same-class enrollment in the transaction; and reject the save when the assignment is no longer open or the class is locked.
- This gives teacher close/unpublish and student submission a deterministic order: whichever transaction obtains the class lock first completes first. A student submission that commits first is valid; one that reaches the lock after the teacher closes the assignment is rejected.
- Preserve the existing late-work policy: `dueAt` is not converted into a hard rejection here. Late work remains accepted while the teacher keeps the assignment open.
- Add unit tests for status/publication/opening-time combinations and regression assertions proving the final transaction takes the class lock and rechecks assignment and enrollment before upsert.
- All four applicable GitHub Actions passed on source/test head `a1e2d539ba9d6755ccecb11bff8f6d5b8833cea3`: [Learning Workspace regression](https://github.com/engrken/mysaga/actions/runs/49579280363), [Google Chat integration validation](https://github.com/engrken/mysaga/actions/runs/49579280339), [Dependency security](https://github.com/engrken/mysaga/actions/runs/49579280335), and [Secret scan](https://github.com/engrken/mysaga/actions/runs/49579280493). These checks predate the production-base reconciliation commit.
- No change to upload limits, attachment providers, rubric scoring, grade calculations, Drive scopes/permissions or external storage behavior. No schema/migration, Neon operation, Vercel environment or production change is included.
- PR #294 was closed without an individual merge; its Cycle 3 changes were consolidated into PR #301, merged to production `main` on 16 December 2026.

**Implementation checkpoint — Phase 1d: pending-review gate for official grade finalization (16 December 2026; [PR #295](https://github.com/engrken/mysaga/pull/295), stacked review branch)**

- The official `submitGrades` path already required valid grade allocations, completed score/status cells and no open graded activities, but it could still submit the class grade record after a teacher closed an activity with submitted work that had not been graded. Once submitted, the grade-state lock prevents the remaining manual grading path from completing.
- Under the existing tenant-scoped `Subject` row lock, count pending non-practice review work from all three supported sources: assignment `ActivitySubmission` rows with `gradedAt = null` and `offline = false`; submitted legacy `QuizAttempt` rows with `gradedAt = null`; and newer `LmsQuizAttempt` rows in `NEEDS_MANUAL_GRADING`.
- If any pending review remains, reject official grade submission with HTTP 409 and the pending count. Teacher-recorded offline grades are excluded because they are already graded; practice activities are excluded because they do not contribute to the official class grade record.
- The legacy Class Activities quiz `submit-quiz` write previously committed outside the class lock. Move its final attempt revalidation, submitted-at update and automatic score synchronization into a transaction that shares the same `Subject` lock as teacher close and grade finalization. Recheck activity OPEN/publication/opening/deadline state, enrollment, attempt still unsubmitted, time limit and grade status before writing.
- Automatic quiz scores now synchronize inside that transaction; written responses remain `gradedAt = null` until the teacher reviews them, and therefore block finalization.
- Add regression tests for all three pending-review sources and for the legacy quiz final-submit lock/order.
- All four applicable GitHub Actions passed on source/test head `dbee1f3868ab4eac1b252aae5bfd1a28ccc97e49`: [Learning Workspace regression](https://github.com/engrken/mysaga/actions/runs/49584110291), [Google Chat integration validation](https://github.com/engrken/mysaga/actions/runs/49584110533), [Dependency security](https://github.com/engrken/mysaga/actions/runs/49584110385), and [Secret scan](https://github.com/engrken/mysaga/actions/runs/49584110288). These checks predate the production-baseline reconciliation commit.
- No changes to grade formulas, grade-band conversion, rubric scoring, exports or notification rules. No schema/migration, Neon operation, Drive ACL/OAuth, external provider, or Production deployment is included.
- PR #295 was closed without an individual merge; its Cycle 3 changes were consolidated into PR #301, merged to production `main` on 16 December 2026.

**Implementation checkpoint — Phase 1e: teacher-controlled grade-verification email switch (16 December 2026; [PR #296](https://github.com/engrken/mysaga/pull/296), stacked review branch)**

- Replace the plain checkbox in the grade-finalization UI with a native accessible on/off switch. The preference appears for a `SUBMITTED` class record immediately before the teacher confirms **Verified to Registrar**.
- **On** automatically emails eligible students after successful Registrar verification. **Off** completes verification without automatic email and leaves the existing durable outbox available through **Send student notices** for later manual recipient selection.
- Keep the earlier **Submit grades to students** action independent; it must not send a notice that claims Registrar verification before that separate verification succeeds.
- Preserve the existing API preference contract, recipient eligibility, deduplication, retry behavior, email content, delivery outbox and verification state transition.
- Add regression assertions for the switch role, accessible state/label, clear On/Off copy, and continued manual-defer integration.
- All five applicable GitHub Actions passed on implementation/documentation head `fa499721946b3bcfd088a297317df1df2ff27e27`: [Dependency security](https://github.com/engrken/mysaga/actions/runs/49587365035), [SAGA class messenger validation](https://github.com/engrken/mysaga/actions/runs/49587365116), [Google Chat integration validation](https://github.com/engrken/mysaga/actions/runs/49587365146), [Learning Workspace regression](https://github.com/engrken/mysaga/actions/runs/49587365147), and [Secret scan](https://github.com/engrken/mysaga/actions/runs/49587365126). These checks precede production-base reconciliation.
- No email was sent; no SMTP configuration, schema/migration, Neon, Drive ACL/OAuth, external provider, Vercel or Production state was changed.
- PR #296 was closed without an individual merge; its Cycle 3 changes were consolidated into PR #301, merged to production `main` on 16 December 2026.

**Implementation checkpoint — Phase 1f: quiz analytics manual-grading reconciliation (16 December 2026; [PR #297](https://github.com/engrken/mysaga/pull/297), stacked review branch)**

- Correct the Class Activities quiz item-analysis discrimination coefficient so an automatic-only subtotal from an attempt awaiting manual grading is never treated as a completed quiz total.
- Keep all submitted objective responses in item facility, standard-deviation and response-count metrics. Restrict the discrimination coefficient's paired item/total sample to attempts with both `gradedAt` present and a non-null `points` value; compute both means, covariance and variances from that exact completed sample.
- Return `discriminationAttempts` for each question and show the fully graded sample count in the teacher's **Question analysis** panel.
- Add focused tests for mixed objective/essay quizzes, automatic-only partial subtotals, completed item-total correlation, grading methods across retakes, score-distribution reconciliation and empty/insufficient samples. Wire the suite into `test:activities` and the lint set.
- Preserve per-student averages and configured FIRST/LAST/AVERAGE/HIGHEST behavior. Do not change answer submission, scoring, gradebook sync, manual-review flow, official grade calculations or export formats.
- All five GitHub Actions passed on implementation/test head `a74c7a77377787bc6f262d683a8acdcbe424eb5d`: [Learning Workspace regression](https://github.com/engrken/mysaga/actions/runs/49591412882), [Google Chat integration validation](https://github.com/engrken/mysaga/actions/runs/49591412962), [SAGA class messenger validation](https://github.com/engrken/mysaga/actions/runs/49591412731), [Dependency security](https://github.com/engrken/mysaga/actions/runs/49591412901), and [Secret scan](https://github.com/engrken/mysaga/actions/runs/49591412683). These checks precede the production-base reconciliation.
- No schema/migration, Neon operation, Drive ACL/OAuth, external provider, email, Vercel or Production operation is included.
- PR #297 was closed without an individual merge; its Cycle 3 changes were consolidated into PR #301, merged to production `main` on 16 December 2026.

**Implementation checkpoint — Phase 1g: class analytics status and attendance reconciliation (16 December 2026; [PR #298](https://github.com/engrken/mysaga/pull/298), stacked review branch)**

- Normalize legacy class remarks before including learners in numeric Class Analytics. Values such as `INCOMPLETE`, `NO EXAMINATION PERMIT`, `DRP` and `DROP` must be treated consistently with their canonical grade-engine statuses rather than included in averages or bands.
- Move the class analytics calculation into the shared grade helper. Calculate the average, passing / at-risk / failing totals, leader and four mutually exclusive grade bands from the canonical numeric-eligible roster.
- Keep the totals reconcilable: the four distribution bands sum to the numeric eligible roster; passing + at-risk + failing also sums to that roster. Exclude null and non-finite percentages.
- Centralize the attendance alert classifier and use the same inclusive 20% high-risk threshold for the Attendance tab and the Class Analytics danger count. Exactly 20% absent days is critical, matching the published “High risk starts at 20%” rule.
- Update Class Analytics wording to “20% or more absent days” and test legacy statuses, non-finite values, averages/bands, empty states and the 10%/20% boundaries.
- All five GitHub Actions passed on implementation/test head `3ee6f8ff804e9edea8852695842215fc4e63f29f`: [Learning Workspace regression](https://github.com/engrken/mysaga/actions/runs/49678685702), [Google Chat integration validation](https://github.com/engrken/mysaga/actions/runs/49678685695), [SAGA class messenger validation](https://github.com/engrken/mysaga/actions/runs/49678685720), [Secret scan](https://github.com/engrken/mysaga/actions/runs/49678685692), and [Dependency security](https://github.com/engrken/mysaga/actions/runs/49678685690). These checks predate the production-base reconciliation.
- No grade formula, transmutation boundary, raw score, stored remark, attendance record, schema/migration, Neon, Drive ACL/OAuth, external provider, email, Vercel or Production operation is included.
- PR #298 was closed without an individual merge; its Cycle 3 changes were consolidated into PR #301, merged to production `main` on 16 December 2026.

**Implementation checkpoint — Phase 1h: teacher review badge coverage and refresh (16 December 2026; [PR #299](https://github.com/engrken/mysaga/pull/299), stacked review branch)**

- Align the teacher navigation **Submissions** badge with the three pending-review sources used by official grade finalization:
  1. Non-offline, ungraded assignment submissions for non-practice activities, scoped to teacher, school and academic period.
  2. Submitted legacy Class Activities quiz attempts awaiting manual grading, under the same subject scope.
  3. LMS quiz attempts in `NEEDS_MANUAL_GRADING` for non-practice LMS activities, scoped to the same class/teacher/school/period.
- Keep submitted assignment work available for review even after an activity closes or is unpublished. Exclude offline teacher-recorded grades and practice activities; do not add derived gradebook score rows as duplicate review items.
- Dispatch a badge refresh after legacy quiz essay grading and LMS written-answer grading, preserving the existing assignment/rubric refreshes.
- Poll teacher review counts every 60 seconds while the Portal is visible. Coalesce overlapping refreshes, preserve immediate focus/visibility/local-event refresh behavior, and clear the timer on cleanup. Student badge categories and refresh semantics remain unchanged.
- Update desktop/mobile accessible labels to describe both assignment submissions and quiz attempts.
- Add regression tests for the three count sources, scoping, practice/offline exclusions, sum semantics, grading refresh events, accessible labels and visible-page polling.
- All five GitHub Actions passed on implementation/test head `9e90ae30aee9c4fa69bc3518eb9bf084f3b98e4b`: [Google Chat integration validation](https://github.com/engrken/mysaga/actions/runs/49680789243), [SAGA class messenger validation](https://github.com/engrken/mysaga/actions/runs/49680789226), [Learning Workspace regression](https://github.com/engrken/mysaga/actions/runs/49680789222), [Dependency security](https://github.com/engrken/mysaga/actions/runs/49680789252), and [Secret scan](https://github.com/engrken/mysaga/actions/runs/49680789225). These checks predate the production-base reconciliation.
- Student badge categories, schema, grade calculation, quiz scoring, roster, stored submissions, Drive ACL/OAuth, email and external providers are unchanged. No Neon, Vercel or Production operation is included.
- PR #299 was closed without an individual merge; its Cycle 3 changes were consolidated into PR #301, merged to production `main` on 16 December 2026.

**Risk-review follow-up — preserve production activity-badge request budget (16 December 2026)**

- The PR #299 source originally reverted parts of merged PR #291 because its Portal/API edits came from a pre-#291 snapshot. The correction restores one getSession() call per badge request, redacted timing telemetry, a 15-second ambient refresh cooldown, queued forced refresh after in-flight event changes, and no tab-triggered refetches.
- The three-source teacher badge remains intact (assignment, legacy quiz, and LMS quiz manual-review work), with immediate event-driven refresh and visible-only 60-second teacher polling.
- Added regression assertions for authentication call count, telemetry redaction, cooldown, in-flight coalescing and the absence of tab dependency. The previous five-workflow result predates this correction; cumulative CI must be rerun before merge consideration.

**Risk-review follow-up — roster deletion external-side-effect compensation (16 December 2026)**

- Roster deletion continues to hold the tenant-scoped class-row lock while Google Chat membership is removed, then deletes/audits the enrollment; Drive entitlement cleanup remains post-commit.
- A failure after Google Chat removal but before the database transaction commits could otherwise leave the student in the roster without the linked Chat membership. The route now best-effort calls the existing idempotent enrollment-sync path to restore membership when the transaction throws or the delete returns a non-success result. A regression test covers both compensation branches.
- The corrected integrated PR #301 source/test head passed all five cumulative GitHub workflows. The branch remains a draft and is not deployed.

**Technical exit criteria**
- Grade/export regression tests pass and export formats remain unchanged unless intentionally updated with approval.
- Automated tenant, role, class, period and unrelated-account authorization tests pass using isolated fixtures.
- Desktop/mobile component behavior passes CI and available responsive/UI regression checks.

**Post-roadmap acceptance (tracked separately)**
- Complete real teacher/student account journeys in separate school tenants and the full mobile acceptance pass after all planned technical cycles are complete.

### Cycle 4 — Engineering File Viewer (cancelled by owner, 16 December 2026)

**Status:** Not proceeding. The owner has chosen not to add Autodesk-backed DWG/DXF previews or a separate engineering-file viewer programme. The dormant Phase A metadata resolver and UI integration were removed by PR #312. No APS account, credential, conversion, token, paid usage, tenant flag or storage workflow was activated.

**Decision:** Do not replace Autodesk with another paid CAD provider as part of this roadmap. Reconsider only through a new, separately approved product decision. Continue using teacher-provided PDF/image exports and the normal authenticated original-file download where a file format is not natively previewable.

### Cycle 5 — Revenue foundations and school onboarding

**Priority:** P1  
**Target effort:** 2 cycles; start validation interviews earlier

**Phase A audit — completed 16 December 2026:** Issue [#310](https://github.com/engrken/mysaga/issues/310) and [PR #311](https://github.com/engrken/mysaga/pull/311) record the source/schema review and aggregate-only Production audit. Neon `mysaga-db` → default `main` → `neondb` returned zero `TenantPayment` rows and zero `TenantInvoice` rows. No historical amounts, duplicate references or invoice/ledger rows exist on the inspected Production branch at audit time.

**Phase B — fixed-precision billing implementation and cutover (COMPLETED 16 December 2026):** Owner approved PHP-only `NUMERIC(12,2)` / Prisma Decimal with the current ₱10,000,000.00 per-record cap. Consolidated PR #312 delivered decimal-string payment/invoice APIs, exact-cent summary aggregation, explicit two-decimal API/CSV/email output, database range/precision/reference guards and a tenant-billing-only maintenance switch. Five CI workflows passed. Production deployed the guarded release, repeated the aggregate audit, applied the migration, verified both numeric columns/checks/index and redeployed with `TENANT_BILLING_MAINTENANCE=false`. Both billing tables remain empty. A live manual invoice/payment smoke test remains operational acceptance, not a blocker to the storage migration.

**Phase C — tenant-manager onboarding and support handoff (COMPLETED 16 December 2026):** PR #313 merged to `main` as `4b8611a337ebd9ce8d3e588fa637a1cd6d2e56b4` and deployed as Production v0.58.0-beta.1 (`dpl_2GGoiauayfL6aJoyuxa7r5g6aSMr`, READY). The release adds a 12-article Tenant Manager Manual to signed-in Help & guides, visible only to the designated tenant manager, keeps the school administrator manual separate, and adds `docs/tenant-manager-onboarding-runbook.md`. All five exact-head CI workflows passed. No Preview deployment or database/financial-record change was made. A real tenant-manager session check and manual invoice/payment smoke test remain operational acceptance items.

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

Use PR #337 as the main-only path for one pilot of at most five participants. The interactive flags stay off until one explicit real teacher account ID is added. Before expanding beyond that class, complete:
- Authenticated HTTP end-to-end tests through real Next.js teacher/student routes, not only isolated policy tests.
- Real provider verification for cross-instance fan-out, reconnect, replay, outage recovery and latency; no production reliance on an unverified provider.
- A scheduler, dead-letter inspection/replay tools, bounded retention and operational alerting.
- Load testing with at least 50 concurrent readers across multiple schools/sessions and browser reconnect scenarios.
- Remaining supported question types and teacher manual-review/finalization workflow.
- Accessibility, mobile network interruption and anti-cheating expectations documented.
- A controlled pilot, kill switch, rollback plan and measured impact on Neon query load.

Do not enable automatic grade import. Any future grade integration must be a separate teacher-approved action with an auditable record.

---

### Cycle 7 — Native SAGA Portal Chat and communications separation (draft PR #334; 19 December 2026)

**Priority:** P1 / gated feature delivery  
**Status:** Implemented on a feature branch and open as draft PR #334. All five required GitHub Actions succeeded on final application/test head `2181e2ff6113bb433b1a2244b03767c2654df7a1`: Learning Workspace `50428196670`, SAGA Class Messenger `50428196665`, Google Chat integration `50428196683`, Dependency Security `50428196705`, and Secret Scan `50428196662`. The communications rollout is available to every regular, authenticated, non-demo TEACHER/STUDENT account as soon as the reviewed Production deployment is live. No communications feature flag, internal School/User ID allowlist, UAT cohort, Vercel environment check or delayed activation is used. Pages, deep links, APIs and navigation are available across tenants, while each request still resolves the signed-in school and applies class ownership/enrollment, role, attachment ownership and approved Google OAuth-scope checks. Google Chat invitations are limited to active, verified, same-school students actually enrolled in the owning teacher's class. Google Chat validation passed isolated PostgreSQL migration guards, OAuth/Drive contract tests, TypeScript, and the full application build/test suite. Mobile viewport/focus fixes remain implemented and regression-covered. Rendered browser/device review across desktop, tablet and mobile remains developer QA; tenant-isolation/R2 review, legacy student/teacher OAuth cleanup, external Space-member reconciliation, guarded Production migration and rollback approval remain release gates. Broad teacher/student Production feedback is part of the PR #334 rollout itself: all regular authenticated teachers and students can use the communications features on deployment and report issues immediately. This acceptance is not restricted to a cohort and is not delayed until unrelated roadmap work finishes. PR #334 remains draft, open, unmerged and undeployed.
**Target effort:** Complete only after all authorization, migration, mobile and request-budget gates pass.

**Approved product architecture**

- **Portal Chat is the canonical internal class conversation.** Messages remain in SAGA's existing `ClassChatMessage` history and `ClassChatReadReceipt` records. Teachers access only classes they own; students access only same-school classes where they have a matching enrollment.
- **Google Chat is a separate optional integration.** It provisions/links external class Spaces, manages verified roster membership, and provides an external launch link. It is not an in-app messaging provider.
- **No SAGA Chat ↔ Google Chat bridge.** Do not sync messages in either direction, import/backfill Google history, add Pub/Sub/Workspace Events messaging, mirror sender identity, or request bridge-specific message scopes. PR #287 is closed as not planned.
- **School-wide Announcements and Class Announcements remain separate boards and data models.** The new `SchoolAnnouncement` model must not alter the class-scoped `Announcement` and `AnnouncementRead` lifecycle.

**Implementation in draft PR #334**

- Reuse the existing native class-chat access helper, cursor-paged message routes, throttling, read receipts and private R2 upload/discard/download handlers. Keep the 5 MB attachment cap and validated MIME/ownership checks.
- Replace the live Google Chat composer/inbox in Class Chats with the native Portal Chat class list and conversation interface.
- Remove the old in-app Google Chat message-create UI/API path and student-only Chat OAuth integration. Retain teacher-owned Google Chat Space administration and membership provisioning.
- Make Portal Chat, School Announcements and optional Google Chat management available to every regular authenticated teacher/student after the deliberate Production deployment. Do not add user/school allowlists or a communications activation feature flag. Continue to enforce account, tenant, class membership/ownership, private attachment and Google OAuth scope checks server-side. Detect saved teacher connections still carrying the retired `chat.messages.create` scope and block Space/membership operations until reauthorized. A reconnect must not silently reuse an old over-scoped refresh token. SAGA's Disconnect action removes local Chat tokens only; it does not call Google's project-wide revocation endpoint.
- Add a separate school-wide announcement board and student enrollment-scoped class announcement access; preserve public-demo isolation.
- Reuse existing `R2_*` configuration. Do not add a second storage provider or invent `BLOB_*` environment variables.

**Mandatory review / release gates**

1. **Five required CI workflows passed on the final code/test head** `2181e2ff6113bb433b1a2244b03767c2654df7a1`: [Learning Workspace](https://github.com/engrken/mysaga/actions/runs/50428196670), [SAGA Class Messenger](https://github.com/engrken/mysaga/actions/runs/50428196665), [Google Chat integration](https://github.com/engrken/mysaga/actions/runs/50428196683), [Dependency Security](https://github.com/engrken/mysaga/actions/runs/50428196705), and [Secret Scan](https://github.com/engrken/mysaga/actions/runs/50428196662). All jobs completed with success and no failed steps. The Google Chat run includes isolated PostgreSQL migration checks, OAuth/Drive contract tests, TypeScript and the full application build/test suite. CI does not replace rendered browser/device review or separately approved Production migration/OAuth steps.
2. The migration that removes `GoogleChatStudentConnection` must fail closed while any legacy student OAuth records remain; its isolated PostgreSQL test proves the guard aborts before schema changes. In addition, pre-existing teacher `GoogleChatConnection` records may still carry the retired `chat.messages.create` scope. SAGA now detects and blocks over-scoped teacher connections, rejects future authorization responses containing extra scopes, and will not retain an old over-scoped refresh token when Google does not issue a replacement. Before a deliberate Production release, any legacy student grants/records and any over-scoped teacher grants/refresh-token records must be cleaned up under separate explicit approval. Do not inspect or mutate Production data to discover or clean them in this implementation PR.
3. Review cross-tenant and unrelated-class denial paths for school announcements, class announcements, Portal Chat, and all attachment endpoints.
4. Verify attachment MIME/size/file-key ownership, R2 upload completion, HeadObject verification, private signed retrieval, and cleanup after failed message send.
5. Verify that optional Google Chat provisioning cannot block class creation; preserve Space link/replace and membership sync/retry. Roster summaries and invitations must include only active, verified same-school students enrolled in that class. Verify old teacher connections with `chat.messages.create` are detected, blocked, and require an approved grant cleanup/reconnect. Do not automatically revoke the Google grant: it may also invalidate SAGA's separate Drive authorization for that account.
6. Portal Chat v1 deliberately uses explicit manual refresh (and refreshes after the sender's own message); incoming messages are not automatically pushed. Keep this request-budget-conscious behavior for the first release rather than adding repeated database reads and read-receipt writes while Neon capacity is constrained. Reconsider visibility-aware bounded polling only after role-balanced production telemetry and real usage demonstrate a need. Do not introduce unbounded polling or a paid realtime service.
7. Complete developer-led desktop, tablet and mobile browser review before merge. Automated and technical QA must cover teacher/student roles, same-school access, wrong-school denial, unassigned-class denial, demo isolation and attachments. After the approved Production deployment, all regular authenticated teachers and students can immediately exercise the features and submit feedback; do not create a smaller UAT cohort or a second activation deployment.
8. Privacy Notice is version 2.20 (effective 19 December 2026), Terms are version 2026-12-19.2, the OAuth reviewer guide documents the teacher-only Space-management scopes and legacy grant cleanup, and fixed assistant guidance directs users to native Portal Chat. Keep disclosures aligned. Retain a rollback plan before a deliberate manual Production release.

**Explicit exclusions**

- No bidirectional Google Chat messaging bridge, Google history import, Pub/Sub, message mirroring or sender impersonation.
- No Production migration, live token cleanup, database query/seed, Neon branch or index operation in this implementation PR.
- No Preview or Production deployment, release/version/footer bump, or Vercel setting change until a separate approved release step.
- Formal teacher/student account-level acceptance remains a distinct consolidated gate after all planned technical implementations are complete and before the final Production release. Do not conduct it after each feature or use it to pause implementation.

---

### Additional cross-cycle workstream — Portal UI/UX modernization (proposed 17 December 2026)

**Priority:** P2 / quality and usability improvement; start only after the remaining P0/P1 security and reliability work is stable.  
**Status:** Proposed and source-audited; no UI implementation has been authorized or started.  
**Target effort:** Five separately reviewable implementation phases (Phases 1–5; Phase 0 is the completed audit), each delivered in small PRs and scheduled around Cycle 2 / Cycle 3 closure and the existing post-roadmap account-level acceptance plan.

**Objective and implementation principle**

Adapt the uploaded HTML prototype's clearer visual hierarchy, navigation rhythm, summary cards, gradebook presentation and student learning surfaces to SAGA's existing product. This is a progressive enhancement of the current Next.js/React/Bootstrap application, not a rewrite, new portal, new theme system or new data model. Reuse the existing server-authorized data sources and components; replace neither working workflows nor their business rules merely to reproduce mock screenshots.

**Phase 0 — completed read-only feasibility audit (17 December 2026)**

- Inspected the live main source for the portal shell (Portal.tsx), global stylesheet/import order, ThemeSync, role-aware mobile navigation, student dashboard modules, grade calculation/status helpers, LMS viewers, announcements, Class Chats, privacy-oriented tests and current production deployment policy.
- Confirmed the live portal uses a horizontal .portal-top-nav; the prototype's fixed desktop sidebar is not an existing active shell and cannot safely be layered over the current layout without a deliberate navigation migration.
- Confirmed existing student and teacher views already contain real dashboard, badge, grade, LMS, announcement and chat workflows. The work should restyle and improve information architecture rather than duplicate these functions.
- Audit was source-level and read-only. No application file, database, environment variable, OAuth setting, deployment, or live account was changed. Runtime/browser validation is still required when an implementation phase is separately approved.

**Phase 1 — shared portal shell and design foundations**

- Define a small SAGA design-token layer for spacing, typography, surface, border, elevation, focus and semantic states, while retaining Bootstrap components and current CSS ownership. Prefer scoped component styles or CSS Modules for new/refactored surfaces; avoid another all-at-once replacement of the large global stylesheet.
- Review the prototype's desktop rail idea against current role menus, teacher class selection, account/profile actions, tenant manager access and narrow-window behavior. Choose one coherent desktop navigation model; do not render a duplicate top bar and side rail or hide essential destinations to match a screenshot.
- Preserve school-specific primary colors, student accent/layout/wallpaper preferences, light/dark theme attributes, ThemeSync persistence and global footer theme synchronization. A tenant's configured brand must remain authoritative; never hard-code FCU or prototype tenant names/colors.
- Preserve route paths, entry/host routing, menu state, focus restoration, modal/overlay behavior, activity badges and role authorization. Keep the mobile bottom navigation role-specific with its current More drawer and badge behavior unless a separately tested replacement is approved.

**Phase 2 — role-aware dashboards and navigation clarity**

- Improve hierarchy and responsive layout for the existing Teacher Overview and student OverviewDashboard, StudentActionCenter and StudentAcademicDetails; use live API data and existing loading, empty, error and permission states.
- Refine the order and emphasis of pending LMS tasks, due work, class summaries, grades and Learning Hub shortcuts without inventing new status counts or changing which work is visible to each role.
- Preserve student draggable modules and their stored preferences unless usability testing demonstrates a specific conflict; do not reset user layouts as a side-effect of a visual refresh.
- Maintain teacher versus student navigation differences, role-scoped badges and current academic-year/term filtering. Demo fixtures must remain clearly demo-only.

**Phase 3 — ECR / scorebook visual and interaction refinement**

- Restyle the current desktop and mobile scorebook in place. Preserve the weighted hierarchy, conversion bases, rounding, raw/final display rules, Registrar verification and correction/resubmission history, profile-configured Generic/ISO headers, school branding and existing Generic/ISO/OOXML/PDF/CSV outputs.
- Preserve SAGA's canonical final-grade class remarks: PASSED, FAILED, INC, NP, and DROPPED. INCOMPLETE normalizes to INC; DROPPED exports as DRP. Do not add the prototype's EXC status. Assessment/attendance EXCUSED handling remains a separate domain and must not be conflated with final-grade class remarks.
- Scorebook save/export consistency is implemented, CI-verified, and deployed in SAGA `0.60.0-beta.3` (Production commit `e65b4f28771f41f3fc17e79a4cec3f490e8509a5`). Generic and ISO final-grade PDF/XLSX, Record Scores XLSX, and populated score CSV wait for both pending workbook-score and attendance queues; the gate rechecks queue emptiness, uses the latest committed class snapshot, and cancels if the active class changes while saves complete. Failed saves block output and preserve the existing retry/error path. Blank score-template CSV and class-roster exports remain independent. Complete teacher-led post-deployment acceptance for each export format and a forced-save-failure/retry scenario; do not alter grade formulas, remarks, or server authorization.
- Only add keyboard cell navigation, bulk-paste or spreadsheet-style interactions after validating accessibility, screen-reader labels, validation, undo/retry behavior and compatibility with existing score-save batching. Do not change grade formulas or server authorization as part of a presentation task.

**Phase 4 — LMS, lesson viewing and announcements**

- Apply the visual language to existing class activities, module/lesson outline, LessonStudentViewer, document previews, assignment/submission/review surfaces and SagaAnnouncements.
- Preserve published/draft/scheduled/expired states, availableAt gating, enrollment and tenant checks, progress persistence, rubric calculations, submission locking, private attachment URLs and existing authorized R2/Drive preview/download flows.
- Keep the database-backed announcement lifecycle (draft, publish/schedule, pin, expiry/archive and student read state); do not replace it with static prototype notices or a second announcement store.
- Test the viewer on desktop, tablet and common mobile browsers, including PDF range behavior, safe-area insets, no-content/permission-denied cases and a fallback to authorized open/download where inline preview is unavailable.

**Phase 5 — Class Chats presentation (visual-only scope)**

- Improve the existing live GoogleChatClassInbox layout and mobile master/detail experience without changing the Google Chat API contract, OAuth scopes, membership rules, provider permissions or privacy disclosures.
- The current live SAGA UI is a send-only Google Chat composer and links users to Google Chat for full conversation history. Keep that contract; do not silently turn the prototype's mock messages into live history, threaded replies, reactions, edits, deletes or pinned posts.
- Native SAGA Portal Chat and its use of the historical ClassChatMessage/read-receipt backend are now scoped separately in Cycle 7 / draft PR #334. This does not turn the visual-only Phase 5 into a messaging backend project or authorize chat threading, pins, edits, deletes or a Google Chat bridge.
- Preserve the current distinction between real accounts and the client-only demo experience. Do not move demo seed conversations into real accounts.

**Cross-cutting verification and Definition of Done**

- Verify all affected routes for teacher, student, tenant-manager-relevant navigation, and demo mode; verify school/tenant isolation and both permitted and denied access paths. No visual hide/show logic may replace server-side authorization.
- Test at minimum wide desktop, compact laptop, tablet portrait/landscape, and mobile widths around 360/390/430 CSS pixels. Check fixed headers/footers, bottom navigation, overlays, scorebook tools, draggable student modules and PDF viewers for stacking, focus, clipping and safe-area conflicts.
- Meet WCAG AA contrast for normal text (4.5:1) and non-text controls/focus indicators where applicable (3:1). Test actual rendered light/dark states, role-specific palettes, tenant primary colors, badges, disabled/error/success states and meaningful component boundaries; the existing theme-palette test alone is not a full rendered-state audit.
- Preserve keyboard operation, visible focus, semantic landmarks, accessible names, reduced-motion preferences and usable touch targets. Use 44×44 CSS pixels as SAGA's preferred touch target where layout permits; document any smaller exception rather than silently shrinking controls.
- Add targeted regression coverage beside the existing saga-ui-layout, student-spatial-portal, student-dashboard-2, scorebook-layout, grades, theme-palette, lms-workspace, announcements and class-messenger suites. Keep all affected files in lint/type-check/build gates. Visual browser checks must supplement source-string assertions where stacking, contrast or responsive behavior is involved.
- Do not add new polling, API round trips, database queries, indexes, migrations, Neon branches, paid UI libraries or third-party providers solely for the visual refresh. Avoid broad overflow-x:hidden fixes; find and correct the responsible component/viewport overflow.
- Do not introduce advertising into authenticated portal routes. AdSense remains restricted to its separately governed eligible public Learning Hub routes.
- Batch related work into the normal main-only release process. Update version/footer release metadata only in the eventual approved production release; do not create a separate deploy for each visual phase.

**Explicit exclusions / change-control**

- No new tenant/role entitlement, route rewrite, authentication change, Google OAuth scope expansion, Google Chat capability expansion, file-sharing change, academic formula change, grading-policy change, billing behavior, Prisma schema/migration or data backfill.
- No copying of the prototype's fictional schools/students/subjects, hard-coded ISO headers, fake grade-conversion formula, timeout-based Saved status, or in-memory chat messages into production.
- Any request for actual native SAGA chat history, message threading/replies, pins, new role behavior or new backend capabilities must be raised as a separate scoped milestone and reviewed for privacy notice, Terms, retention, tenant isolation and authorization impact.

**Release gates**

1. Reconfirm this scope against the current roadmap and production main immediately before coding.
2. Implement one phase at a time; review its exact changed files and preserve unrelated work.
3. Pass targeted regression tests, type-check, lint and the full production build on the exact candidate head. Use browser-level responsive/accessibility checks for the affected screens.
4. Review tenant/role boundaries, grade/export correctness, theme/contrast, private attachment handling and performance impact before merging.
5. Only then propose bundling the accepted work into one main-only Production deployment. No Preview deployment or Neon branch is part of this proposed workstream.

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
| P2 | Dependency alignment and ongoing package hygiene | PR #267 was closed without merging and is not an active blocker; reopen dependency work only if concrete package drift or a reproducible defect is identified. |
| P1 | Optimize badge authorization and database access | Reduce unnecessary Neon workload without weakening security |
| P1 | Mobile accessibility and core LMS workflow polish | Most student/teacher value comes from reliable daily use |
| P1 | LMS attachment reliability and native-file handling | Preserve private PDF/DOCX previews, accurate provider disclosures and authenticated original-file downloads |
| P1 | Paid onboarding, training, migration and premium support | Earlier revenue path than complex billing automation |
| P1 | Fixed-precision invoice/payment model and subscription entitlements | Foundation for reliable SaaS revenue |
| P2 | Learning Hub product catalogue, affiliate/sponsorship and compliant ads | Grow public reach after content quality and eligibility are stable |
| P2 | Live Quiz first-class teacher/student feature | Enable for all eligible authenticated teachers and students; retain a bounded per-session capacity ceiling |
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
| More features increase Neon and Vercel consumption | Release batching, branch TTL/cleanup, bounded query patterns and direct object-store delivery |
| Automated payments corrupt financial records | Fixed-precision amounts, immutable transaction references, idempotent webhooks and reconciliation |
| Live Quiz capacity outgrows measured database-backed SSE capacity | Retain the 50-participant per-session limit; require provider, E2E, scheduler, cleanup and load evidence before increasing it |

## 9. Roadmap decision summary

**Production baseline (19 December 2026):** Production remains SAGA `0.60.0-beta.3`, deployment `dpl_51AdFsv53SsYd6oAQ9msUHgdANPy` (`READY`, target `production`), sourced from application commit `e65b4f28771f41f3fc17e79a4cec3f490e8509a5`. The `main` source head is `91199f88059d219d6d6f74f1b54f03ab87df73f2` after PR #332; this newer main state has not yet been released to Production. The immediately prior Production deployment `dpl_5L5RveYBzfQ4KPrs4G7F6ZU42CTj` (`0.60.0-beta.2`) remains available as the rollback candidate. Git-triggered deployments remain disabled; releases are manual and exact-commit based.

**P0 implementation position:** The restricted Drive-upload foundation, FCU legacy-readiness/audit foundation, student identity self-link, and core Cycle 3 grade/LMS safeguards are implemented and deployed. Continue the technical roadmap using automated authorization regressions and synthetic fixtures; the live teacher/student attachment-to-submission acceptance journey is intentionally scheduled after the planned technical cycles. The bounded FCU legacy-file recipient-access pilot and any public/inherited ACL revocation also remain post-roadmap security gates: preserve existing permissions until intended recipients pass access checks and the owner separately approves a revocation plan. The previous six-file/two-folder browser audit is the baseline; do not repeat it unchanged.

**Cycle 2 position:** PR #291 activity-badge telemetry, PR #314 private file-delivery telemetry, PR #321 private R2 upload-URL telemetry and PR #322 private R2 read/download telemetry are merged and deployed. The combined R2 additions cover six upload URL issuance handlers and five read/download/image retrieval handlers. The currently available Production sample remains small and teacher-only; it is not representative and does not justify database changes. Collect role-balanced samples across active school days, distinguish handler setup from full file transfer, and do not install `pg_stat_statements` or pay for Observability Plus without separate approval.

**Cycle 3 position:** PR #301, PR #303 and PR #304 are merged and deployed. Grade correction/Registrar resubmission, review-gating, notice preference, analytics, scheduled-material safeguards, badge improvements, footer release notes and attachment-clarity safeguards are live. The short-lived engineering-file preview foundation from PR #306 was removed by PR #312; no CAD preview was activated. Authenticated teacher/student workflow acceptance remains outstanding.

**Next feature direction:** Engineering-file preview remains cancelled; no paid CAD provider is part of the plan. Cycle 5 Phases A–C remain complete, including the Decimal billing cutover and tenant-manager onboarding manual. Cycle 2 telemetry is deployed; representative role-balanced measurement remains open. The next approved feature work is the native SAGA Portal Chat / separated announcements package in draft PR #334: SAGA owns internal class messages, while Google Chat remains an optional Space provision/manage/invite/launch tool only. The old bidirectional bridge proposal #287 is closed as not planned. Do not merge PR #334 until its exact-head workflows and technical tenant-isolation/R2 reviews pass and migration/OAuth prerequisites are documented. Once those technical and operational release gates pass, deploy the communications features to all regular authenticated teachers/students together and collect their feedback immediately in Production; no smaller pilot cohort or follow-up activation deployment is required. Keep the roadmap's consolidated acceptance phase for other workflows separate from this communications rollout. Google project-level revocation may also invalidate Drive and must not be triggered automatically by SAGA. No real-time service or unbounded polling should be added without a measured request budget. After this technical work, continue remaining P0/P1 reliability, attachment-security, LMS/grade and operational work; complete the bounded live billing smoke test and teacher/student account-level acceptance after the planned technical cycles. Validate the school onboarding/training offer with pilot-school feedback before fixing service prices. Consider hosted checkout only after manual billing controls and demand are understood. Live Quiz is intended for every eligible authenticated non-demo teacher and student, without an account allowlist; interactive flags are staged for the next Production deployment. The initial session cap is now 50 while provider, E2E, scheduler, cleanup and load validation continue; the hard ceiling remains 100.

## 10. Reference links

- Google Drive API, create permissions: https://developers.google.com/workspace/drive/api/reference/rest/v3/permissions/create
- Vercel Functions limits: https://vercel.com/docs/functions/limitations

**Roadmap maintenance:** Review after each completed cycle, and re-order only when production evidence, customer feedback, security findings or infrastructure limits justify a change.


## Production deployment update — 2026-12-19

- PR #334 was squash-merged to `main` as `224a8073416f647d9b53f0a0eb5cbb2f1be23609`.
- Production deployment `dpl_5ZC1zXZ7xCWpJ1pFr26AGK6Jsrrt` is `READY` on Vercel, sourced from the exact merged `main` commit. Production aliases verified on the deployment: `my.sagaportal.online` and `sagaportal.online` (plus the existing Vercel hostnames). No alias error reported.
- Recovery snapshot created before schema change: `pre-saga-communications-release-2026-12-19` (`snap-flat-paper-b3kxh6u6`).
- Reviewed migration `20261218180000_school_announcements_native_chat` applied transactionally after confirming `GoogleChatStudentConnection` contained zero rows. The recorded Prisma checksum is `a26e01b3c780cffeb8c09771d614bd8c42175a72a23a1bfeb9aa0fa4fa4e8879`; the migration ledger row, `SchoolAnnouncement` table, indexes and foreign keys were verified. The empty legacy student-connection table was removed; teacher connection rows and external Space memberships were not modified.
- All five PR workflows passed on the exact PR head. Post-merge Dependency Security and Secret Scan also passed. The Vercel build completed the repository test suite, lint, Next.js compilation and TypeScript validation successfully.
- Initial Vercel runtime error/fatal log query (first 15 minutes) returned no matching entries. Authenticated browser/device smoke tests with real teacher and student sessions remain outstanding; this tooling session could not complete those signed-in UI checks.
- Production audit found two existing teacher Google Chat connections still carrying the retired `chat.messages.create` scope. The release keeps those integrations fail-closed until each affected teacher removes the legacy SAGA grant and reconnects with the approved Space-management scopes. Do not revoke the project-wide Google grant as routine cleanup because that can affect SAGA Drive access. No external Google Chat membership reconciliation or mutation was performed.
- The rollout is available to all regular authenticated teachers and students; there is no cohort allowlist or delayed activation gate. The existing FeedbackDialog is not a written feedback intake form, so the runbook's designated support contact remains the written-feedback path until a dedicated intake form is implemented.


### Live Quiz all-user access correction — 20 December 2026

- Owner decision: Live Quiz is a standard SAGA teacher/student capability, not an invitation-only or selected-teacher pilot.
- Removed the teacher-ID allowlist and the dependent student-side gate from session creation, PIN join, answers, event replay, heartbeat, leaderboard, feedback and session controls.
- Every regular authenticated non-demo teacher can host only a supported published quiz belonging to a class they own in their school. Students can join only through a valid six-digit PIN and an active same-school class enrollment; non-owners, cross-school accounts, non-enrolled students and demo users remain denied.
- Feedback is available to the session-owning teacher and authenticated students who participated. It remains anonymized in the teacher summary and is not connected to academic grading.
- The initial per-session capacity is raised to 25 (hard ceiling 100), not five. This cap limits PostgreSQL-backed SSE polling while Upstash remains unconfigured; it is not an account allowlist.
- The runtime, UI and teaser switches remain disabled in the current Vercel deployment until a new Production build can be published. The prior Vercel API response rejected deployment creation with HTTP 402 after the Hobby daily deployment allowance was exceeded; no alternate deployment channel is available here.
- No new Neon branch or schema migration is required for this access-policy change. The existing additive Live Quiz migration remains applied.


### Live Quiz development recovery — 20 December 2026

- The original PR #224 branch had drifted 215 commits behind `main` and was not mergeable. It is closed as superseded; do not merge or revive it.
- The implementation was re-created in draft [PR #337](https://github.com/engrken/mysaga/pull/337), branch `feature/live-quiz-engine-20261220`, based directly on `main` at `1e50b7aa1861353db73d9e3d546e3ef64a6c603d` (zero commits behind at creation).
- The refreshed branch preserves current Portal Chat / School Announcements / Google Drive schema and the latest build, test and deployment guardrails. It does not resurrect `GoogleChatStudentConnection` or the old Production migration hook.
- The migration is additive and isolated to disposable PostgreSQL CI. It has not been applied to Neon. Both interactive UI and server runtime flags remain false; no Upstash, join-code secret, scheduler or Vercel deployment has been configured.
- Keep PR #337 in draft pending exact-head CI, authenticated HTTP/browser E2E, real provider/reconnect verification, operations/alerting and dead-letter recovery, remaining question/review workflows, stale-session cleanup, mobile/accessibility/load checks, and a separately approved pilot/rollback plan.
- CI scope correction: the Google Chat/Google Drive and Class Messenger workflows were narrowed to their own integration routes, tests and migration paths. They no longer run merely because an unrelated Live Quiz PR changes the shared Prisma schema or package scripts. Learning Workspace regression and the dedicated Live Quiz PostgreSQL workflow remain enabled for this PR. Existing jobs queued before this trigger correction may still complete.


## LMS workstream — short-answer grading control (20 December 2026)

- In progress on `feat/lms-short-answer-grading-mode-20261220`: expose teacher-selected automatic exact-answer grading or manual review for regular LMS short-answer questions.
- Automatic matching is server-side, case-insensitive, whitespace-normalized, and uses existing question-level/quiz-level negative marking. Essay and manual-mode short-answer questions remain teacher-reviewed.
- Legacy quiz configurations default to manual review; no database migration or infrastructure change is required.
- Acceptance: focused LMS backend tests, TypeScript, affected-file lint, production build, and applicable GitHub Actions pass on the exact PR head. This is a separate LMS release from Live Quiz; no Preview deployment and no deployment until explicit release approval.


## Regular LMS Quiz — item analysis and safe item revision (20 December 2026; draft PR #340)

- Implement the regular LMS Quiz teacher item-analysis panel, including facility, fully-correct rate, distractor distribution, unanswered/manual-review counts, sample-qualified discrimination, and review recommendations.
- Group analysis by the exact question version stored in attempts; cap analysis at the latest 500 submitted attempts and disclose truncation.
- Allow “Revise this item” to reopen the affected quiz question. After any attempt exists, lock question identity/count/type/points and gradebook allocation; permit wording, choice, answer-key and explanation changes for future attempts only.
- Preserve attempt snapshots across in-progress answer saving, final grading, manual grading, and teacher review. No database migration is required.
- Automatic/manual short-answer grading remains part of the same focused release; manual is the legacy default.
- Acceptance gates: exact-head LMS backend and item-analysis tests, TypeScript, affected-file lint, Next.js build and applicable GitHub Actions pass. Release separately from Live Quiz, main-only and Production-only; no Preview deployment.

## 2026-12-21 — Consolidated regular LMS release candidate

- Consolidates the regular-LMS quiz work into one candidate branch from validated PR #340: explicit short-answer AUTO/MANUAL selection (MANUAL default for legacy questions), teacher item analysis, safe future-attempt question revisions, student result review, teacher-controlled post-grading answer release, student quiz performance overview, and teacher-authored learning topic/objective indicators.
- Preserves the Live Quiz foundation already merged to `main`; this release does not add another Live Quiz feature. Production is behind `main`, so the eventual single deployment must also include the already-merged Live Quiz main commits.
- Adds one additive migration `20261220000200_lms_quiz_answer_review_release` for `LmsQuiz.releaseAnswers` (default false). Learning topic/objective labels are stored in existing `LmsQuizQuestion.configJson`; no second migration is needed for them.
- Keep the release order: confirm Production migration state and backup; apply any required main-branch Live Quiz foundation migration before the answer-review release migration; merge the single validated candidate into `main`; run exactly one Production Vercel deployment; verify SAGA aliases and LMS smoke tests.
- Candidate is draft-only and not merged/deployed. Do not run Neon changes, apply migrations, or trigger a Vercel build before the final release approval. No Preview deployments or additional service dependencies are intended.

## 2026-12-21 — Release validation and deployment gates

- Consolidated draft PR: #344 (`release/lms-single-production-20261221`), exact validated head `1d577a5544939a2152a17dc700ce40c06202cd98`; all four required GitHub Actions workflows passed, including LMS/learning-workspace regressions, TypeScript, ESLint, Next.js production compilation, Live Quiz PostgreSQL integration, dependency security and secret scan.
- Latest observed Production deployment is `1e50b7aa1861353db73d9e3d546e3ef64a6c603d` (READY, 2026-12-19 11:25:45 Asia/Manila). `main` at `e025a0fdda6435b15ce096b9ae60bfe11ad4f647` is two commits ahead; one eventual Production build from post-merge `main` must include Live Quiz plus this LMS release.
- Production Neon migration status remains UNVERIFIED: the read-only Neon connection returned HTTP 401. Before release, restore authorized access, inspect `_prisma_migrations`, confirm recovery snapshot, and apply only pending migrations in order (`20261220000100_live_quiz_foundation`, then `20261220000200_lms_quiz_answer_review_release`). Never use `db push` or seed scripts for this release.
- Vercel Hobby deployment capacity must be checked before merging. Previous Production deployment was throttled with HTTP 402/daily-cap; no Preview build is planned. Reserve capacity for one consolidated Production deployment.


## 2026-12-21 — Responsive LMS Studio and student study-notes refinement

- Fix the shared full-screen LMS editor stacking defect by rendering Quiz, Lesson, Assignment and Resource Studio surfaces through a common root-level React portal. The layer must cover the desktop sidebar, mobile bottom navigation and global footer, lock background scrolling, make the underlying application inert, and restore all prior state when closed.
- Keep the authoring experience full-viewport on desktop/laptop and use a single-column question/content and settings layout for tablet portrait and narrower compact views (900px and below). Retain the existing mobile stacked layout and touch-safe controls.
- Remove the large inline Private Notes card from the student lesson reading flow. Preserve the existing student-owned per-lesson note records and authorization rules, but expose the feature as **My study notes** from the lesson reader header in a separate accessible responsive dialog. This must not add another entry to the teacher's lecture/lesson activity list or insert content between the lesson body, attachments and lesson navigation.
- No schema migration or database operation is required; existing LmsLessonNote records and /api/student/lms/lessons/[lessonId]/notes authorization remain unchanged.
- Add source regression coverage for root-level studio portals, scroll lock/inert restoration, tablet editor columns and the lesson-header-only notes entry point. Existing test:ui-layout and test:activities build suites cover these assertions.
- Development is branch/PR-only. Do not merge or deploy until exact-head Learning Workspace, Live Quiz PostgreSQL, Dependency Security and Secret Scan workflows pass and the owner separately approves the consolidated release.


## 2026-12-23 — Live Quiz initial capacity adjustment

- Raised the Live Quiz per-session default from 25 to 50 participants. The configurable hard ceiling remains 100; teacher ownership, same-school enrollment, participant authorization, PIN secrecy, and separation from academic grades are unchanged.
- Updated the runtime fallback, regression tests, example environment, Live Quiz runbook, and current roadmap statements. Historical entries describing the previous 25-participant decision remain as historical records.
- This is a capacity configuration change, not a load-certification claim. PostgreSQL-backed polling/SSE remains the fallback; monitor database and function usage, reconnect behavior, and errors at the 50-participant setting before considering any higher value.
- The Production environment override and deployment were not changed by this source-only development update. Set `SAGA_LIVE_QUIZ_MAX_PARTICIPANTS=50` in the approved Production release if an explicit lower value is currently configured; do not change the Live Quiz activation switches as part of this capacity adjustment.


## Production deployment update — Live Quiz capacity 50 (2026-12-23)

- PR #355 was squash-merged to `main` as `dbbc37da6a72e729eeb4e36f8a93031499dbf87a` after all four exact-head GitHub checks passed.
- The code default and Production-only `SAGA_LIVE_QUIZ_MAX_PARTICIPANTS` setting are both 50. The configurable hard ceiling remains 100.
- Vercel Production deployment `dpl_3s9cmKH5bWggCxQs3kYDhxKH6E8Y` is READY from that exact commit. Canonical domains `my.sagaportal.online` and `sagaportal.online` resolve to it; no alias error was reported.
- The first 10-minute post-deployment runtime error/fatal log scan returned no entries. This is not a substitute for authenticated teacher/student classroom acceptance or a sustained 50-participant load test.
- No Neon migration, database branch, RLS/role/grant change, paid service, or Live Quiz activation-switch update was part of this release. Application version/footer remains `0.60.0-beta.6`; no version bump was made for this capacity-only adjustment.


## Next development cycle — SAGA school tenant-isolation foundation (2026-12-25)

**Status:** repository-only foundation in progress; not yet ready for transaction-helper implementation  
**Development branch:** `feature/saga-tenant-isolation-foundation-20261225`

### Scope

This cycle is SAGA-only. CLEAR is excluded. The objective is to prepare complete application-level school isolation before designing or enabling table-by-table RLS.

1. Complete the model-to-route access map across all 58 Prisma models, including direct and inherited ownership, multi-parent relationships, ID-based handlers, nested writes and raw SQL.
2. Classify normal school requests, pre-session authentication/public discovery, Tenant Manager control-plane operations, and system/background workers separately.
3. Design a fail-closed, transaction-scoped `app.current_school_id` context using the verified server-side session principal and one interactive Prisma transaction client.
4. Migrate protected service/route operations in domain-sized increments, preserving existing authorization and using only the transaction client inside protected callbacks.
5. Validate two-school isolation using disposable PostgreSQL fixtures, including raw SQL, nested writes, multi-parent mismatch, rollback and pooled-connection reuse.
6. Prepare RLS policy/rollout proposals only after the application access paths and system exceptions are covered.

### Explicit separation from Production audit

PR #356 — guarded read-only Production PostgreSQL posture audit — is a separate assessment workstream, not a development-cycle implementation task or prerequisite for source-only engineering. It remains deferred while SAGA Neon CU consumption is at 100%. Do not query Neon, create branches, run migrations, apply RLS or change database roles/grants as part of this development cycle.

### Current foundation artifacts

- `docs/tenant-database-ownership-inventory.md`
- `docs/tenant-isolation-access-path-register.md`
- `docs/tenant-isolation-model-route-coverage.md`
- `docs/tenant-isolation-transaction-context-adr.md`
- `docs/tenant-isolation-development-cycle.md`

### Current status and gates

The first source-index pass has searched all 58 model names for direct read references and has run targeted create/upsert, update and delete searches. Representative raw SQL, row locks, scheduled billing, Live Quiz outbox, Google provider effects, Tenant Manager control-plane and authentication flows have been classified. Phase 0 remains open: route-ID-to-authorized-parent tracing and exhaustive update/delete/nested/raw-SQL coverage must be completed; Tenant Manager and system-worker database authority remain unresolved design gates.

No application code, schema, migration, environment, production database, Preview/Production deployment or workflow configuration was changed by this foundation work. All subsequent validation must remain off Neon until capacity is restored and separate authorization is provided.
