# SAGA Communications — Production UAT Runbook

**Status:** Release preparation only. Do not merge, migrate, configure Production environment variables, or deploy from this runbook without a separate release approval.  
**Feature PR:** [#334 — Native Portal Chat, separated announcements and Google Chat management](https://github.com/engrken/mysaga/pull/334)

## 1. Release model

Deploy the feature code to Production with communications UAT disabled. The application contains a server-enforced, default-deny allowlist. UAT is activated later by changing Production environment configuration and creating a new deliberate Production deployment at the scheduled start.

Vercel environment-variable edits do not affect existing deployments; they are applied only to new deployments. Therefore **both scheduled activation and deactivation require a new Production deployment** built from the approved exact `main` commit. This is not a live toggle on an already-running deployment. See [Vercel environment variables](https://vercel.com/docs/environment-variables) and [Managing environment variables](https://vercel.com/docs/environment-variables/managing-environment-variables).

The gate protects three surfaces:

- **Portal Chat:** canonical SAGA class messaging. Teachers are restricted to classes they own; students must have matching same-school enrollment.
- **School-wide Announcements:** separate from the existing class Announcement/AnnouncementRead lifecycle.
- **Google Chat management:** optional external Space provisioning/linking, roster membership administration and launch only. It is not an internal message bridge.

Class Chat message, upload, discard and private attachment retrieval routes share the central class-chat access gate. The ordinary class-announcement workflow is intentionally not gated by this communications rollout.

## 2. Production-only feature configuration

The code recognizes these server-side environment variables:

| Variable | Required value / purpose |
|---|---|
| `SAGA_COMMUNICATIONS_UAT_ENABLED` | Exact string `true` to activate the feature. Any other or missing value disables it. |
| `SAGA_COMMUNICATIONS_UAT_SCHOOL_IDS` | Comma-separated internal `School.id` values approved for UAT. |
| `SAGA_COMMUNICATIONS_UAT_USER_IDS` | Comma-separated internal `User.id` values for approved teacher and student accounts. |

All three are mandatory. A user must have the allowed role (TEACHER or STUDENT), must not be a demo account, and must match both their own school ID and user ID. Lists are parsed as exact, trimmed comma-separated IDs, not prefixes or partial matches.

Additional runtime protection: the gate activates only when Vercel system variables are explicitly `VERCEL=1` and `VERCEL_ENV=production`. Local runtimes, Preview, Development and any runtime where system variables are not exposed stay disabled even if the three SAGA feature variables are accidentally populated. Before scheduled UAT activation, verify the Vercel project has **Automatically expose System Environment Variables** enabled; Vercel documents both variables as available at build and runtime. See [Vercel system environment variables](https://vercel.com/docs/environment-variables/system-environment-variables).

**Use internal database IDs only.** Do not use school slugs, student numbers, names, emails, or other public identifiers. Obtain IDs from the approved school/account administration process. Never use `NEXT_PUBLIC_*` variables or expose these identifiers in client code.

### Configuration sequence

1. For the initial dormant Production deployment, leave all three variables unset (or set the enable switch to a value other than exact `true`). This ensures every school/user remains blocked.
2. Before the scheduled UAT start, obtain written approval for the exact school and account cohort. Add the school/user ID lists and set `SAGA_COMMUNICATIONS_UAT_ENABLED=true` in the Vercel **Production** environment.
3. Create a new deliberate Production deployment from the exact previously approved, validated `main` commit. Environment-variable changes will not reach the existing deployment until this new deployment is created.
4. At the scheduled start, verify an allowlisted teacher and student can access the feature and that a non-allowlisted account, a wrong-school account and a demo account remain blocked.
5. At the end of UAT, first complete any approved external Google Chat membership cleanup. Then set the enable switch to `false` (or remove the lists) and create another deliberate Production deployment from the approved exact `main` commit. A settings edit alone does not disable the running deployment.

No Production variables are configured by this runbook.

## 3. Behavior outside the UAT cohort

When the feature is disabled or an account is not on the allowlist:

- The `/chats`, `/google-chat`, and `/school-announcements` page routes redirect to the school overview.
- Portal and mobile navigation omit the new links. The student class workspace does not show its Portal Chat link.
- Portal Chat, Google Chat Space-management and School Announcements APIs return a not-found response before loading protected data.
- Shared class-chat authorization denies message and attachment operations.
- New class creation remains available, but it does not create a Google Chat Space.
- Google Chat OAuth initiation and completion are rejected. Student identity-link callbacks cannot create Google Chat invitations outside the UAT cohort.
- Automated Google Chat invitations require both the teacher and student to be allowlisted in the same UAT school. The roster summary and pending invitation query also count only approved student account IDs, not the entire class roster. Removal of an existing member remains possible for an allowlisted teacher managing a UAT-owned class while the feature is enabled.

The gate does not grant class access. Existing teacher ownership, same-school enrollment, tenant isolation, attachment ownership, MIME/size validation and private R2 retrieval checks remain mandatory.

**Important external-membership boundary:** disabling the SAGA interface or API does not remove anyone already admitted to an external Google Chat Space. Existing Google Chat memberships may remain usable directly in Google Chat even when a user is not on the SAGA UAT allowlist. Before activating UAT for any class with a linked Space, reconcile the actual Space member list and the local `GoogleChatMembershipSync` records. Remove any non-UAT members through an explicitly approved teacher-led cleanup, and verify the external member list. Do not assume the new invitation gate retroactively revokes old external access.

## 4. Migration and OAuth preflight

The SchoolAnnouncement migration is intentionally fail-closed:

- It checks for any row in `GoogleChatStudentConnection` before changing schema.
- If a legacy student Google Chat OAuth row exists, migration execution aborts before DDL.
- Only after separately approved provider-grant revocation and local token-record cleanup may migration proceed. It creates `SchoolAnnouncement` and drops obsolete `GoogleChatStudentConnection`.
- The migration passed isolated PostgreSQL CI. That does not prove Production readiness.

Teacher `GoogleChatConnection` cleanup is a separate prerequisite. Existing records that include retired `chat.messages.create` scope are detected and blocked from Space operations. Reauthorization must use only approved Space/membership scopes. Do not use project-wide Google grant revocation as routine automation: it may also invalidate a teacher's separate SAGA Google Drive grant, requiring Drive reconnection.

Before any Production migration:

1. Obtain separate approval for a read-only audit of legacy student and teacher Chat OAuth records.
2. Establish and execute the approved provider-grant cleanup/reconnect plan.
3. Verify the legacy student connection table is empty using an authorized read-only check.
4. Reconcile any existing external Google Chat Space members for each UAT class; do not leave non-UAT accounts with direct Space access.
5. Confirm the approved recovery backup and record the migration checksum and exact target `main` commit.
6. Obtain explicit approval for `prisma migrate deploy` against Production. Never apply this migration as part of an unreviewed build or Preview deployment.

No Production data access, OAuth grant mutation, external membership cleanup or migration is included in the current preparation.

## 5. Deployment sequence

1. Finish exact-head CI and developer technical review. All required workflows must pass on the latest application/test head.
2. Complete rendered browser/device review at desktop, tablet and mobile widths, including keyboard/screen-reader focus, short viewports, safe areas and actual teacher/student layouts.
3. Review tenant/enrollment denial paths, private R2 upload/discard/download ownership, the 5 MB cap, signed retrieval and failed-send cleanup.
4. Complete migration, OAuth and existing external Space-member preflight in Section 4 under separate approval.
5. Approve and merge PR #334 to `main`. Git-triggered Vercel deployments remain disabled; merging is not deployment.
6. Apply the approved database migration deliberately against Production after verifying the exact validated `main` commit and legacy OAuth prerequisites.
7. Keep UAT disabled. Create one deliberate Vercel Production deployment from the exact approved `main` commit. Verify deployment readiness, both Production aliases, runtime errors and rollback target.
8. Verify that non-allowlisted teacher/student accounts cannot see the navigation, open protected pages or use protected APIs. Confirm new class creation does not provision external Spaces for those accounts.
9. At the scheduled UAT start, configure the approved Production school/user lists and exact enable switch, then create a new deliberate Production deployment from the same approved `main` commit. Confirm the cohort and denial cases.
10. Run consolidated teacher/student UAT with the scheduled participants. Formal acceptance remains one consolidated phase after planned implementation work, not per-feature sign-off.

## 6. UAT smoke and acceptance checks

- Teacher sees only classes they own in Portal Chat; student sees only matching same-school enrollments.
- Wrong-school, unassigned-class, non-allowlisted and demo accounts are denied on pages and APIs.
- Messages, read receipts, unread badges, manual refresh and pagination work.
- Private R2 attachments stay private, respect type/size and ownership validation, and retrieve only through authenticated SAGA routes.
- School announcements are school-scoped; publish/schedule/expire works; class announcements are not replaced or altered.
- Google Chat Space create/link/sync/launch is available only to allowlisted teachers. Invitations are sent only when both teacher and student are in UAT.
- Existing external Space membership is reconciled; only approved UAT people retain access during the UAT window.
- Google Chat remains optional; provider failure never blocks SAGA class creation.
- No polling, websocket service or unbounded recurring database reads are introduced during UAT.

## 7. Rollback

For an application-level UAT stop, change `SAGA_COMMUNICATIONS_UAT_ENABLED` to anything other than exact `true` (or remove the lists), then create a new deliberate Production deployment from the approved `main` commit. Vercel will not apply the changed variables to the currently running deployment until a new deployment is created.

Disabling the gate does not reverse the database migration, delete `SchoolAnnouncement` data, remove external Google Chat Spaces or revoke external Google Chat membership. Complete any approved external membership cleanup before disabling the UAT gate; Space deletion/revocation is a separate explicit action.

For an application regression, redeploy the previously approved Production commit under the normal manual-release procedure. Confirm the rollback deployment uses UAT disabled. Do not force-delete database records or reverse the migration as an improvised rollback.

## 8. Infrastructure guardrails

- No Vercel Preview deployment; no Git-triggered Production deployment.
- One deliberate Production build per approved release/activation boundary, using an exact validated `main` commit.
- No unnecessary Neon branch, seed, index, query or schema operations.
- No real-time push/polling addition without measured request-budget approval.
- Do not change Google Drive scopes, Drive ACLs, R2 bucket privacy or unrelated billing configuration as part of this UAT.
