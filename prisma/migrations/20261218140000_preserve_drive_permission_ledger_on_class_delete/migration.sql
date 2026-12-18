ALTER TABLE "GoogleDriveFilePermission"
    DROP CONSTRAINT "GoogleDriveFilePermission_subjectId_fkey";

ALTER TABLE "GoogleDriveFilePermission"
    ALTER COLUMN "subjectId" DROP NOT NULL;

ALTER TABLE "GoogleDriveFilePermission"
    ADD CONSTRAINT "GoogleDriveFilePermission_subjectId_fkey"
    FOREIGN KEY ("subjectId") REFERENCES "Subject"("id")
    ON DELETE SET NULL ON UPDATE CASCADE;
