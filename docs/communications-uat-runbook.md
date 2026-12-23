# SAGA Communications — Production UAT and Feedback Runbook

**Status:** Release preparation only. This runbook does not itself authorize merge, Production migration, or deployment.  
**Feature PR:** [#334 — Native Portal Chat, separated announcements and Google Chat management](https://github.com/engrken/mysaga/pull/334)

## 1. Rollout model

The communications features are released to **all regular, authenticated SAGA teachers and students** when the reviewed application is deployed to Production. There is no communications UAT feature switch, school allowlist, user allowlist, cohort membership, or delayed activation step.

The deployment is a broad user-acceptance rollout, not an invitation-only pilot. Teachers and students can use the features available to their roles and submit feedback through the support/contact channel designated by their school or SAGA operator. This increases coverage across real classes while keeping every request subject to the normal server-side access controls.

**Feedback-intake limitation:** the current reusable SAGA FeedbackDialog displays operational success/error messages; it is not a user-feedback submission form and does not collect written reports. PR #334 does not add a new feedback database or intake endpoint. Before announcing the rollout, publish or confirm the school/operator contact route that should receive feedback. Do not describe this as an in-app feedback form.

Demo/sample accounts remain excluded from live communication surfaces so demonstration content cannot mix with real school conversations or external Google Chat memberships.

## 2. What each role can access

- **Portal Chat:** the canonical internal SAGA class conversation. Teachers see only subjects they own in their school; students see only classes with a matching same-school enrollment. Message, reply, reaction, pin and read-receipt actions resolve class access on the server. Portal Chat is group-only; private one-to-one conversations and attachments are not supported.
- **School-wide Announcements:** a board scoped to the signed-in user's school. It is distinct from the existing Class Announcements workflow. Publishing and editing remain subject to the current teacher/author/school-manager permissions.
- **Google Chat:** an optional external integration for teachers to connect their own Google account, create/link a Space for a class they own, sync enrolled students and open that Space. Students do not receive teacher management controls. Google Chat is not bridged to Portal Chat; messages remain separate and SAGA does not mirror, import or synchronize message content.

## 3. Security boundaries retained

Removal of the cohort gate does **not** remove authorization:

- Every communication API requires an authenticated, eligible, non-demo account.
- The school identifier is resolved from the signed-in session. A user cannot select another school's tenant by changing a URL, request body or class ID.
- Teachers can administer only classes they own.
- Students can access class conversations and class announcements only when enrolled in that same-school class.
- School announcements are always queried and written with the session's school identifier; teacher-only mutation rules continue to apply.
- Portal Chat does not expose upload or attachment-retrieval routes. Historical private R2 chat objects, if any, are retained pending a separate review; this branch does not purge them.
- Google Chat Space management requires the teacher's own linked Google authorization and the approved Space/membership scopes. Automated invitations are restricted to active, verified, same-school students actually enrolled in the class. The teacher's roster sync is bounded to that teacher-owned class.
- Disabled and demo accounts are not invited to external Spaces. Google OAuth completion checks the account is still an active, non-demo teacher in the school encoded in the signed OAuth state.

## 4. Production release sequence

1. Finish the exact-head CI and developer technical review recorded on PR #334.
2. Complete the read-only Production audit for legacy GoogleChatStudentConnection rows and teacher Google Chat connections carrying retired message scopes. The migration is guarded and must not be forced past its legacy-record precondition.
3. Confirm a current recovery backup. Review the new SchoolAnnouncement / native chat migration and its isolated PostgreSQL validation against the current Production schema.
4. After separate merge/release approval, merge the reviewed PR to main, run the approved Production prisma migrate deploy once, and create one deliberate Production deployment from the exact merged commit. Repository safeguards keep ordinary Git changes from automatically creating deployments.
5. Verify Vercel reports the deployment READY and that https://my.sagaportal.online and https://sagaportal.online resolve to that deployment.
6. Perform authenticated smoke checks with at least one teacher and one student from each intended school context available to the owner. Verify access and denials before broad feedback is treated as representative.
7. Announce that Portal Chat, School Announcements and optional Google Chat management are available to all eligible users. Provide the designated school/operator feedback contact in the announcement; this PR does not create a structured in-app feedback form. Triage reports by tenant, role, device and feature without copying message bodies, student data or attachment contents into public issue reports.

## 5. Smoke-test and feedback checklist

- Teacher sees only classes owned by their account; student sees only matching enrolled classes.
- A user from School A cannot read or modify School B announcements, messages, read receipts, class records, attachment metadata or attachment bytes.
- An unrelated student or teacher cannot access another class by guessing a subject ID.
- New text/emoji messages, same-class replies, reactions, teacher-only pin/unpin, read receipts and manual refresh behave correctly.
- No Portal Chat attachment picker, upload route, download route, or media preview is available.
- School-wide announcements are distinct from class announcements; students can read published items, while non-published and edit/delete operations respect the existing author/school-manager rules.
- Google Chat is optional. A teacher without a Google Chat connection can still use native Portal Chat. Space creation/linking and roster sync require valid approved scopes, and only the actual same-school class roster is processed.
- Desktop, tablet and mobile views are checked, including keyboard focus, short viewport behavior and emoji picker, reply preview, reaction controls and teacher pin controls.
- Feedback reports include feature, role, device/browser, approximate time and a description of the symptom. Do not request passwords, OAuth tokens, private message contents, student records or signed attachment URLs.

## 6. Rollback and incident response

- Do not disable the whole communications feature with a shared cohort flag; that flag no longer exists.
- For a code regression, use the verified previous Production deployment as the Vercel rollback candidate and follow the normal release rollback procedure. A rollback does not reverse database migrations or erase messages.
- For a narrowly affected feature, prefer a reviewed code fix or a server-side permission correction rather than broadening access or editing tenant data manually.
- If an external Google Chat Space has incorrect membership, reconcile membership through the owning teacher's connected account and the affected class roster. Hiding a SAGA link does not revoke direct access in Google Chat.
- Do not revoke project-wide Google OAuth grants as a routine rollback; that can affect the separate SAGA Google Drive integration.
- Preserve audit evidence while avoiding message bodies, attachment bytes, tokens and student personal data in logs or incident reports.

## 7. Infrastructure and release constraints

- Keep the single manual Production deployment policy; do not create routine Vercel Preview deployments or Neon branches for this rollout.
- Keep the current explicit-refresh chat behavior. Do not add polling, websockets, chat storage providers or background services without separate measured justification. Historical private R2 chat objects are outside this source-only change.
- The only Production schema change in this feature is the reviewed Prisma migration included in PR #334. No seed or bulk tenant-data update is planned.
- No SAGA_COMMUNICATIONS_UAT_*, user-ID allowlist, school-ID allowlist, or feature activation environment variable is required.

## 8. Completion criteria

The rollout is complete when the reviewed migration and Production deployment are verified, teacher/student access and denial smoke tests pass, the custom domains point to the intended deployment, and the first round of user feedback has been triaged. Broad availability is intentional; authorization remains least-privilege at the individual school, class, account and external-provider boundaries.


## Actual Production rollout — 2026-12-19

**Released to all eligible users.** The communications feature set is live on the first Production deployment; there is no allowlisted pilot or delayed activation gate.

- Merged commit: `224a8073416f647d9b53f0a0eb5cbb2f1be23609`.
- Vercel Production deployment: `dpl_5ZC1zXZ7xCWpJ1pFr26AGK6Jsrrt` — `READY`, no alias error. Verified aliases: `my.sagaportal.online` and `sagaportal.online`.
- Neon recovery snapshot: `snap-flat-paper-b3kxh6u6` (`pre-saga-communications-release-2026-12-19`). The reviewed migration `20261218180000_school_announcements_native_chat` was applied transactionally. Its checksum and migration-ledger entry were verified; the student connection table had zero rows and was removed. The two existing teacher Google Chat connection rows were preserved.
- Five PR CI workflows passed on the exact head, both post-merge security workflows passed, and the Vercel full test/lint/compile/TypeScript build completed successfully.
- Initial deployment runtime error/fatal logs: no entries in the first 15 minutes.

### Follow-up still required

1. Complete signed-in teacher/student smoke tests on desktop, tablet and mobile, including wrong-school/unassigned-class denials, attachment authorization, message/read receipts, and school/class announcement permissions. This session did not have authenticated browser access to real teacher/student sessions; automated tests are not a substitute for those checks.
2. Two existing teacher Google Chat connections still include the retired `chat.messages.create` scope. Their optional external Space management remains fail-closed until each account's old SAGA grant is cleaned up and reconnected with only the approved Space-management scopes. Do not revoke the project-wide Google grant as routine cleanup because it may affect SAGA Drive access. Existing external Space membership was not changed or reconciled during deployment.
3. Written feedback still goes through the designated school/operator support contact. The current reusable FeedbackDialog does not collect free-text feedback; add a dedicated intake form separately if centralized written feedback is required.

The user-facing rollout announcement should state that all regular authenticated teachers and students can now test Portal Chat and the school-wide Announcement Board, while continuing to report issues through the designated support contact.


## Portal Chat upgrade foundation — 2026-12-23 (development branch)

- Portal Chat remains a shared class group conversation: the owning teacher and same-school enrolled students only. No one-to-one conversation model or route is introduced.
- The composer is text-and-emoji only. Active attachment UI, upload, discard and retrieval routes are removed. Existing database attachment metadata and historical private R2 objects are retained for a separately authorized retention/cleanup review; no objects are deleted.
- Replies reference only messages in the same school and class. Reactions are stored per message/member (one reaction per member per message, changeable or removable); pin/unpin is restricted to the owning teacher.
- Message, reaction and pin actions check the signed-in member's class access. Tenant identifiers come from the verified class record, not request-supplied school IDs.
- The additive migration preflights message-author and read-receipt tenant consistency before adding school-scoped composite foreign keys. A mismatch aborts the migration.
- This branch has not been migrated against Neon, merged, deployed, or run through GitHub Actions. Exact-head schema, lint, type and regression validation remains pending approved consolidated validation.


### Mobile message gesture checks — Portal Chat upgrade

- On a touch device, press and hold a message bubble to open the reaction picker for that message.
- Swipe a message bubble to the right to start a reply; verify the composer displays the correct reply target and receives focus.
- Scroll vertically through the thread and confirm ordinary scrolling does not trigger a reply or reaction.
- Confirm a short tap does not trigger a gesture.
- On desktop, confirm the explicit Reply and React controls continue to work; teacher-only Pin/Unpin remains visible and authorized only for the class teacher.
- Verify long-press and swipe behavior with both teacher and student accounts, with reduced-motion/accessibility settings where available.

 
### School-wide announcement login prompts and notifications

- Sign in as a student and confirm active, published school-wide announcements appear in a modal after the Portal loads. Verify Important notices appear before ordinary notices.
- Move through multiple notices using Previous/Next. Close without checking the preference; confirm the popup does not repeat while navigating between Portal sections in the same sign-in session, but appears again after logout and a fresh sign-in.
- Check **Do Not Show This Announcement Again**, close the modal, sign out and back in, and confirm only that student/announcement pair is suppressed. The notice must remain in the School Announcements board and other students must still receive it.
- Publish a new school-wide notice while the student remains signed in, including publishing a previously saved draft. Confirm the notification is discovered by the periodic refresh, is clickable, opens the full announcement body, and fades out after 60 seconds when ignored. Create a scheduled notice and keep a student signed in through its publication time; confirm it appears then. Edit an active notice and confirm its updated content can also trigger a notification.
- Confirm future announcements continue to prompt even after one older notice was suppressed.
- Verify only school administrators/tenant managers can set or change the Important flag. Confirm Important notices receive prominent treatment and priority ordering.
- Repeat with a student in another school and attempt a receipt update using another school's announcement ID; confirm the request is denied/not found and no cross-school preference is created.
- Confirm class announcements are unchanged and remain separate from school-wide announcements.
