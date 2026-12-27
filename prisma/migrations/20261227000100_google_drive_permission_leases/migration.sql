-- Serialize SAGA grant and revocation operations for one Drive file/recipient pair.
-- Rows are retained until the external provider operation and entitlement ledger update
-- are both complete. Uncertain operations remain locked for explicit reconciliation.
BEGIN;

CREATE TYPE "GoogleDrivePermissionLeaseAction" AS ENUM ('GRANT', 'REVOKE');
CREATE TYPE "GoogleDrivePermissionLeaseStatus" AS ENUM ('ACTIVE', 'RECOVERY_REQUIRED');

CREATE TABLE "GoogleDrivePermissionLease" (
    "schoolId" TEXT NOT NULL,
    "fileId" TEXT NOT NULL,
    "googleSubject" TEXT NOT NULL,
    "action" "GoogleDrivePermissionLeaseAction" NOT NULL,
    "status" "GoogleDrivePermissionLeaseStatus" NOT NULL DEFAULT 'ACTIVE',
    "operationToken" TEXT NOT NULL,
    "ownerUserId" TEXT NOT NULL,
    "recipientUserId" TEXT NOT NULL,
    "recipientGoogleEmail" TEXT NOT NULL,
    "managedBySaga" BOOLEAN NOT NULL DEFAULT false,
    "ownerGoogleSubject" TEXT NOT NULL,
    "subjectId" TEXT NOT NULL,
    "activityId" TEXT,
    "lmsActivityId" TEXT,
    "submissionId" TEXT,
    "purpose" "GoogleDrivePermissionPurpose" NOT NULL,
    "entitlementKey" TEXT,
    "permissionRecordId" TEXT,
    "permissionId" TEXT,
    "lastError" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "GoogleDrivePermissionLease_pkey"
      PRIMARY KEY ("schoolId", "fileId", "googleSubject")
);

CREATE UNIQUE INDEX "GoogleDrivePermissionLease_operationToken_key"
  ON "GoogleDrivePermissionLease"("operationToken");
CREATE INDEX "GoogleDrivePermissionLease_school_status_updated_idx"
  ON "GoogleDrivePermissionLease"("schoolId", "status", "updatedAt");
CREATE INDEX "GoogleDrivePermissionLease_school_owner_status_idx"
  ON "GoogleDrivePermissionLease"("schoolId", "ownerUserId", "status");

ALTER TABLE "GoogleDrivePermissionLease"
  ADD CONSTRAINT "GoogleDrivePermissionLease_schoolId_fkey"
  FOREIGN KEY ("schoolId") REFERENCES "School"("id")
  ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "GoogleDrivePermissionLease"
  ADD CONSTRAINT "GoogleDrivePermissionLease_schoolId_ownerUserId_fkey"
  FOREIGN KEY ("schoolId", "ownerUserId") REFERENCES "User"("schoolId", "id")
  ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "GoogleDrivePermissionLease"
  ADD CONSTRAINT "GoogleDrivePermissionLease_schoolId_recipientUserId_fkey"
  FOREIGN KEY ("schoolId", "recipientUserId") REFERENCES "User"("schoolId", "id")
  ON DELETE CASCADE ON UPDATE CASCADE;

COMMIT;
