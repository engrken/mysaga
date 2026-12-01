CREATE TABLE "GoogleDriveStudentConnection" (
    "id" TEXT NOT NULL,
    "schoolId" TEXT NOT NULL,
    "studentId" TEXT NOT NULL,
    "googleSubject" TEXT NOT NULL,
    "googleEmail" TEXT NOT NULL,
    "encryptedAccessToken" TEXT NOT NULL,
    "encryptedRefreshToken" TEXT NOT NULL,
    "accessTokenExpiresAt" TIMESTAMP(3) NOT NULL,
    "scopes" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "GoogleDriveStudentConnection_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "GoogleDriveStudentConnection_schoolId_studentId_key"
    ON "GoogleDriveStudentConnection"("schoolId", "studentId");
CREATE INDEX "GoogleDriveStudentConnection_schoolId_googleEmail_idx"
    ON "GoogleDriveStudentConnection"("schoolId", "googleEmail");

ALTER TABLE "GoogleDriveStudentConnection"
    ADD CONSTRAINT "GoogleDriveStudentConnection_schoolId_fkey"
    FOREIGN KEY ("schoolId") REFERENCES "School"("id")
    ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "GoogleDriveStudentConnection"
    ADD CONSTRAINT "GoogleDriveStudentConnection_studentId_fkey"
    FOREIGN KEY ("studentId") REFERENCES "User"("id")
    ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "ClassActivityAttachment" (
    "id" TEXT NOT NULL,
    "activityId" TEXT NOT NULL,
    "storageProvider" "StorageProvider" NOT NULL,
    "fileKey" TEXT,
    "fileUrl" TEXT,
    "driveFileId" TEXT,
    "fileName" TEXT NOT NULL,
    "fileSize" BIGINT NOT NULL,
    "mimeType" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "ClassActivityAttachment_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "ClassActivityAttachment_fileKey_key"
    ON "ClassActivityAttachment"("fileKey");
CREATE INDEX "ClassActivityAttachment_activityId_createdAt_idx"
    ON "ClassActivityAttachment"("activityId", "createdAt");

ALTER TABLE "ClassActivityAttachment"
    ADD CONSTRAINT "ClassActivityAttachment_activityId_fkey"
    FOREIGN KEY ("activityId") REFERENCES "ClassActivity"("id")
    ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "ActivitySubmissionFile" ADD COLUMN "driveFileId" TEXT;
CREATE INDEX "ActivitySubmissionFile_driveFileId_idx"
    ON "ActivitySubmissionFile"("driveFileId");
