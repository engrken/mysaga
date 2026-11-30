ALTER TYPE "StorageProvider" ADD VALUE IF NOT EXISTS 'EXTERNAL_LINK';

CREATE TABLE "GoogleDriveConnection" (
    "id" TEXT NOT NULL,
    "schoolId" TEXT NOT NULL,
    "teacherId" TEXT NOT NULL,
    "googleSubject" TEXT NOT NULL,
    "googleEmail" TEXT NOT NULL,
    "encryptedAccessToken" TEXT NOT NULL,
    "encryptedRefreshToken" TEXT NOT NULL,
    "accessTokenExpiresAt" TIMESTAMP(3) NOT NULL,
    "scopes" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "GoogleDriveConnection_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "GoogleDriveConnection_schoolId_teacherId_key"
    ON "GoogleDriveConnection"("schoolId", "teacherId");
CREATE INDEX "GoogleDriveConnection_schoolId_googleEmail_idx"
    ON "GoogleDriveConnection"("schoolId", "googleEmail");

ALTER TABLE "GoogleDriveConnection"
    ADD CONSTRAINT "GoogleDriveConnection_schoolId_fkey"
    FOREIGN KEY ("schoolId") REFERENCES "School"("id")
    ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "GoogleDriveConnection"
    ADD CONSTRAINT "GoogleDriveConnection_teacherId_fkey"
    FOREIGN KEY ("teacherId") REFERENCES "User"("id")
    ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "LmsLessonAttachment" ADD COLUMN "driveFileId" TEXT;
CREATE INDEX "LmsLessonAttachment_driveFileId_idx" ON "LmsLessonAttachment"("driveFileId");
