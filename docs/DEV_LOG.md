# SAGA Portal Development Log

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

- GitHub CI: pending on the final PR head.
- Prisma schema/migration validation: pending in isolated CI.
- Neon database: untouched; migration not applied.
- Vercel: no preview or production deployment created.
- Production: unchanged at release commit `9d416dc390f20fc00dca90eb255dd16b95e93cce`.

### Remaining Cycle 1 gates (not completed by this phase)

1. Build the invitation-code-first Google OAuth onboarding journey, including server-side pending invitation state, Student ID and StudentDirectory checks, first-time account creation/linking, and a secure password fallback.
2. Add retry/operations surfaces for failed Drive grants and reconnect-required teacher connections.
3. Implement withdrawal, transfer, unpublish, account-change and file-deletion reconciliation. Revoke only SAGA-managed direct permissions after confirming no remaining class or submission entitlement; never remove inherited or unrelated permissions.
4. Run a read-only legacy Drive permissions inventory, including inherited/shared-drive permissions and owner/connection mismatches.
5. Pilot restricted access with one teacher, one class, two linked students and an unrelated Google account. Verify that enrolled recipients can open files and unrelated/cross-tenant/non-enrolled accounts cannot.
6. Only after successful pilot, plan a reversible, per-file legacy migration. Do not bulk revoke public links before replacement access has been tested for every intended recipient.

### Operational note

This phase intentionally does not promise that all existing Drive files are private. It changes the code path for new SAGA-managed uploads and documents the outstanding legacy exposure and migration gates.
