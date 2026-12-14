CREATE TYPE "GoogleDrivePermissionPurpose" AS ENUM ('CLASS_MATERIAL', 'STUDENT_SUBMISSION');
CREATE TYPE "GoogleDrivePermissionStatus" AS ENUM ('PENDING', 'ACTIVE', 'FAILED', 'REVOKED');

CREATE TABLE "GoogleIdentity" (
    "id" TEXT NOT NULL,
    "schoolId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "googleSubject" TEXT NOT NULL,
    "googleEmail" TEXT NOT NULL,
    "emailVerifiedAt" TIMESTAMP(3) NOT NULL,
    "lastSeenAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "GoogleIdentity_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "GoogleIdentity_userId_key" ON "GoogleIdentity"("userId");
CREATE UNIQUE INDEX "GoogleIdentity_schoolId_googleSubject_key"
    ON "GoogleIdentity"("schoolId", "googleSubject");
CREATE INDEX "GoogleIdentity_schoolId_googleEmail_idx"
    ON "GoogleIdentity"("schoolId", "googleEmail");

ALTER TABLE "GoogleIdentity"
    ADD CONSTRAINT "GoogleIdentity_schoolId_fkey"
    FOREIGN KEY ("schoolId") REFERENCES "School"("id")
    ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "GoogleIdentity"
    ADD CONSTRAINT "GoogleIdentity_userId_fkey"
    FOREIGN KEY ("userId") REFERENCES "User"("id")
    ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "GoogleDriveFilePermission" (
    "id" TEXT NOT NULL,
    "schoolId" TEXT NOT NULL,
    "fileId" TEXT NOT NULL,
    "permissionId" TEXT,
    "googleSubject" TEXT NOT NULL,
    "googleEmail" TEXT NOT NULL,
    "ownerUserId" TEXT NOT NULL,
    "recipientUserId" TEXT NOT NULL,
    "subjectId" TEXT NOT NULL,
    "activityId" TEXT,
    "lmsActivityId" TEXT,
    "submissionId" TEXT,
    "purpose" "GoogleDrivePermissionPurpose" NOT NULL,
    "status" "GoogleDrivePermissionStatus" NOT NULL DEFAULT 'PENDING',
    "managedBySaga" BOOLEAN NOT NULL DEFAULT false,
    "lastError" TEXT,
    "grantedAt" TIMESTAMP(3),
    "revokedAt" TIMESTAMP(3),
    "lastVerifiedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "GoogleDriveFilePermission_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "GoogleDriveFilePermission_schoolId_fileId_googleSubject_key"
    ON "GoogleDriveFilePermission"("schoolId", "fileId", "googleSubject");
CREATE INDEX "GoogleDriveFilePermission_schoolId_subjectId_purpose_status_idx"
    ON "GoogleDriveFilePermission"("schoolId", "subjectId", "purpose", "status");
CREATE INDEX "GoogleDriveFilePermission_schoolId_recipientUserId_status_idx"
    ON "GoogleDriveFilePermission"("schoolId", "recipientUserId", "status");
CREATE INDEX "GoogleDriveFilePermission_schoolId_ownerUserId_purpose_status_idx"
    ON "GoogleDriveFilePermission"("schoolId", "ownerUserId", "purpose", "status");

ALTER TABLE "GoogleDriveFilePermission"
    ADD CONSTRAINT "GoogleDriveFilePermission_schoolId_fkey"
    FOREIGN KEY ("schoolId") REFERENCES "School"("id")
    ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "GoogleDriveFilePermission"
    ADD CONSTRAINT "GoogleDriveFilePermission_ownerUserId_fkey"
    FOREIGN KEY ("ownerUserId") REFERENCES "User"("id")
    ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "GoogleDriveFilePermission"
    ADD CONSTRAINT "GoogleDriveFilePermission_recipientUserId_fkey"
    FOREIGN KEY ("recipientUserId") REFERENCES "User"("id")
    ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "GoogleDriveFilePermission"
    ADD CONSTRAINT "GoogleDriveFilePermission_subjectId_fkey"
    FOREIGN KEY ("subjectId") REFERENCES "Subject"("id")
    ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "GoogleDriveFilePermission"
    ADD CONSTRAINT "GoogleDriveFilePermission_activityId_fkey"
    FOREIGN KEY ("activityId") REFERENCES "ClassActivity"("id")
    ON DELETE SET NULL ON UPDATE CASCADE;
CREATE INDEX "GoogleDriveFilePermission_lmsActivityId_idx"
    ON "GoogleDriveFilePermission"("lmsActivityId");

ALTER TABLE "GoogleDriveFilePermission"
    ADD CONSTRAINT "GoogleDriveFilePermission_lmsActivityId_fkey"
    FOREIGN KEY ("lmsActivityId") REFERENCES "LmsActivity"("id")
    ON DELETE SET NULL ON UPDATE CASCADE;

CREATE INDEX "GoogleDriveFilePermission_lmsActivityId_idx"
    ON "GoogleDriveFilePermission"("lmsActivityId");

ALTER TABLE "GoogleDriveFilePermission"
    ADD CONSTRAINT "GoogleDriveFilePermission_lmsActivityId_fkey"
    FOREIGN KEY ("lmsActivityId") REFERENCES "LmsActivity"("id")
    ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "GoogleDriveFilePermission"
    ADD CONSTRAINT "GoogleDriveFilePermission_submissionId_fkey"
    FOREIGN KEY ("submissionId") REFERENCES "ActivitySubmission"("id")
    ON DELETE SET NULL ON UPDATE CASCADE;
