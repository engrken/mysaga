# SAGA Security Incident Response and Recovery Runbook

**System:** SAGA Portal (Vercel, Neon PostgreSQL, Cloudflare R2, Google integrations).
**Status:** operational procedure draft; Production RTO/RPO and incident contacts must be assigned by the owner.
**Last reviewed:** 2026-12-25.

## 1. Activation and severity

Activate this procedure for suspected account compromise, cross-school data exposure, unauthorized grade/attendance changes, R2 object exposure/deletion, compromised OAuth credentials, suspicious GitHub workflow activity, sustained service outage, or possible database corruption.

Classify impact before acting:

- **P1 / critical:** verified cross-school exposure, privileged-account compromise, malicious grade/finance mutation, production database or R2 credential compromise, or loss/corruption of production records.
- **P2 / high:** unauthorized single-school record access, suspicious staff account, broken file authorization, confirmed secret in logs/artifact, or a production outage affecting essential teaching.
- **P3 / contained:** isolated failed requests, suspected abuse without confirmed data access, non-production workflow issue, or limited service degradation.

Record first observation time (UTC and Manila), affected deployment SHA, affected school IDs (use internal IDs only in the restricted incident record), request IDs, systems involved, and current containment status. Do not place student data, tokens, signed URLs, passwords, or database strings in GitHub issues or chat.

## 2. First-response steps (all severities)

1. Preserve evidence before cleanup: Vercel deployment and runtime logs, Neon branch/compute and query logs, GitHub workflow/job logs and audit history, Cloudflare R2 audit/object metadata, Google OAuth audit trail, and mail-delivery evidence.
2. Identify the exact Vercel Production deployment and Git SHA; do not assume the newest deployment is the one receiving traffic.
3. Preserve a fresh Neon recovery point and note its immutable snapshot ID and source branch ID. Do not finalize a restored branch, repoint Production, or run a migration as an incident shortcut.
4. Assign one incident lead and one recovery operator. Maintain an action log with actor, timestamp, command/action, reason, and observed result.
5. If there is confirmed exposure or ongoing abuse, contain the affected route/account/school first. Do not wait for a full root-cause report.

## 3. Identity and access containment

### SAGA user account
- Disable the affected account through the supported administrative path and verify that `getSession()` rejects the account on the next request.
- For a known compromised account, reset its password through the supported flow; the existing `passwordChangedAt` session check invalidates earlier signed sessions.
- The account-wide session-version revocation feature currently exists only on the unmerged branch `security/account-wide-session-revocation`. It is **not yet a Production control**. Do not assume the new “Sign out all devices” endpoint exists until the reviewed migration and release have been deployed.
- If many accounts may be affected, treat `AUTH_SECRET` rotation as a global session reset: coordinate a controlled rotation across Production and any active deployments, verify old deployments cannot continue accepting the previous secret, and communicate the forced reauthentication.

### Tenant manager / school admin
- Remove or disable the compromised manager/admin using the existing school-scoped authorization controls.
- Verify the account cannot change school settings, student roster, portal accounts, invitations, grades, attendance or school-owned content after revocation.
- Never convert a tenant identity into a global manager to restore access.

### Google / Drive / Chat
- Revoke the compromised OAuth credential or disconnect the affected integration in the provider and SAGA.
- Rotate the relevant client secret or refresh-token protection material only through the owner-authorized Google/Vercel process.
- Preserve owner-managed Drive permissions. Do **not** automatically revoke a file owner's existing sharing settings during class deletion or routine cleanup. Permission changes and cleanup must be explicit and owner-authorized.

## 4. R2 and upload incident containment

- Identify the affected bucket, key prefix, uploader, parent record, deployment SHA and object metadata using Cloudflare's audit/object tools.
- If a credential is suspected compromised, revoke that R2 access key in Cloudflare, create a least-privilege replacement scoped to the required bucket/actions, update the appropriate Vercel environment, redeploy the application, and verify the old credential no longer works. Never paste credential values into logs.
- Suspend the specific upload/download route or affected feature if ownership checks are bypassed; do not expose the whole bucket publicly as a workaround.
- For accidental deletion, stop lifecycle/cleanup jobs and preserve the object listing and metadata before restore.
- Do not bulk-delete orphan candidates based only on age or prefix. First reconcile every object key against database references and active uploads. Current app code has route-specific limits and post-upload object checks; it does not yet provide one universal upload ledger/reconciler for every abandoned upload.
- Current R2 environment inventory shows the project-level keys `R2_ENDPOINT`, `R2_ACCESS_KEY_ID`, and `R2_SECRET_ACCESS_KEY`; `R2_BUCKET_NAME` was not visible in the project-level inventory. It may be inherited from a shared/team setting, which could not be enumerated in this review. Confirm the effective Production value without exposing it before any recovery action.
- The project-level `BLOB_READ_WRITE_TOKEN` is separate from R2 credentials. Vercel flags a readable-secret security issue for it; treat that as a review/rotation item, not proof that the token has been leaked.

## 5. Database recovery

1. Freeze only the affected writes with a controlled feature/maintenance flag or route-level containment. Confirm which scheduled jobs and deployment instances could still write.
2. Capture a fresh Neon snapshot from the verified Production branch. Record snapshot ID, source branch ID, capture time and operator.
3. Restore with an explicit **non-finalizing** option into an independent child branch. Verify that it is not default/primary and that Production continues to use its original branch.
4. Compare schema/migration status, row counts, tenant counts, grade/attendance/submission aggregates, critical audit events, and selected record fingerprints against the incident evidence.
5. Use a read-only application/runtime against the recovery copy or a separate isolated app deployment. Do not point the Production Vercel project at the recovery branch during testing.
6. Determine the recovery point and replay requirements with the owner. A point-in-time restore can lose later valid work; reconciliation/replay must be explicit and auditable.
7. Promote/restore to Production only after the owner separately authorizes the exact snapshot, source/destination branch IDs, data-loss window, write freeze, migration state and recovery operator.

The normal SAGA application backup/export (where configured) is not a substitute for Neon-native point-in-time recovery. Verify what tables, uploaded objects and secrets a backup includes before relying on it.

## 6. R2 object recovery and retention

Cloudflare bucket-level lifecycle/retention, versioning and soft-delete settings were not accessible in this review. Therefore no retention period, versioning guarantee or restore capability is claimed.

Before Production recovery relies on R2:
- Export the bucket's current lifecycle, CORS, public-access, versioning/retention and object-lock settings into the restricted operations record.
- Confirm Production and Preview use separate buckets/credentials or document the approved sharing design.
- Maintain a database-to-object reference inventory and reconcile object counts/bytes by prefix.
- Run a restore rehearsal for one synthetic object, including metadata/content-type and authorized download.
- Define retention per object class (student submissions, teacher resources, quiz responses, class-chat attachments, inline images, temporary upload staging). Do not apply one blanket expiry to all prefixes.
- Set a temporary-object expiration only for a dedicated staging prefix whose objects are proven not to have been committed to live records.

## 7. GitHub Actions and secret containment

- On suspected workflow compromise, pause the affected workflow or disable the compromised workflow file, stop queued runs, and inspect all runs and artifacts since the suspected time.
- Revoke/recreate compromised GitHub, Vercel, Neon, Expo, Google or Cloudflare credentials at the issuer. Check for unauthorized secrets, environment protection changes, deploy keys, workflow edits and branch-protection bypasses.
- Use `permissions: contents: read` by default. Any write job must state why it needs write, scope it to a narrow job, and avoid automatic source commits unless explicitly approved.
- Use pinned full-SHA action references where practical; set checkout `persist-credentials: false` for jobs that do not push.
- Pass secrets through environment variables to the exact step that needs them; never echo them, put them in command-line arguments, store them as artifacts, or include them in test output.
- Restrict Production secrets to protected environments and explicitly approved manual workflows. The legacy one-shot Activities source-transfer workflow is a write-enabled branch-specific exception; verify it is obsolete before removing it. It must not be used as a routine deployment mechanism.

## 8. Recovery verification and closure

Before reopening the affected route/school:
- Verify a clean account can authenticate; compromised sessions are rejected.
- Verify a normal teacher/student can access only their own school/class/records and a foreign-school identity is denied.
- Verify grade/attendance/submission mutations and downloads remain scoped to the correct class and student.
- Verify an R2 object is private, metadata matches, and only authorized users can download it.
- Verify scheduled jobs are idempotent and do not replay duplicated messages or billing reminders.
- Confirm Neon Production branch identity, schema/migration status and critical data fingerprints.
- Record cause, scope, time to contain/recover, data-loss window, user notifications, credential rotations, follow-up fixes and approvals.

Do not close an incident solely because the website responds with HTTP 200. Retain the evidence according to the institution's approved retention and privacy requirements.

## 9. Preparedness items still requiring owner decisions

- Business service RTO and RPO by data category.
- Named incident lead, recovery operator, privacy/data-protection contact and escalation route.
- Approved communication/notification procedure and legal/regulatory reporting assessment.
- Cloudflare access for independent verification of R2 lifecycle, backup and credential scope.
- A scheduled isolated Neon + R2 recovery rehearsal and signed evidence.
- Decide whether the account-wide session revocation branch should be reviewed and released.
