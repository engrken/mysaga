-- Per-student preferences for school-wide announcement prompts.
-- Adds an optional importance marker and an isolated receipt row for each
-- student/announcement pair. This migration is additive and has not been run.
BEGIN;

ALTER TABLE "SchoolAnnouncement"
  ADD COLUMN "isImportant" BOOLEAN NOT NULL DEFAULT false;

CREATE UNIQUE INDEX "SchoolAnnouncement_schoolId_id_key"
  ON "SchoolAnnouncement"("schoolId", "id");

CREATE TABLE "SchoolAnnouncementReceipt" (
  "id" TEXT NOT NULL,
  "schoolId" TEXT NOT NULL,
  "announcementId" TEXT NOT NULL,
  "studentId" TEXT NOT NULL,
  "doNotShowAgain" BOOLEAN NOT NULL DEFAULT false,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "SchoolAnnouncementReceipt_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "SchoolAnnouncementReceipt_schoolId_announcementId_studentId_key"
  ON "SchoolAnnouncementReceipt"("schoolId", "announcementId", "studentId");
CREATE INDEX "SchoolAnnouncementReceipt_schoolId_studentId_doNotShowAgain_idx"
  ON "SchoolAnnouncementReceipt"("schoolId", "studentId", "doNotShowAgain");
CREATE INDEX "SchoolAnnouncementReceipt_schoolId_announcementId_idx"
  ON "SchoolAnnouncementReceipt"("schoolId", "announcementId");

ALTER TABLE "SchoolAnnouncementReceipt"
  ADD CONSTRAINT "SchoolAnnouncementReceipt_schoolId_fkey"
  FOREIGN KEY ("schoolId") REFERENCES "School"("id")
  ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "SchoolAnnouncementReceipt"
  ADD CONSTRAINT "SchoolAnnouncementReceipt_schoolId_announcementId_fkey"
  FOREIGN KEY ("schoolId", "announcementId")
  REFERENCES "SchoolAnnouncement"("schoolId", "id")
  ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "SchoolAnnouncementReceipt"
  ADD CONSTRAINT "SchoolAnnouncementReceipt_schoolId_studentId_fkey"
  FOREIGN KEY ("schoolId", "studentId")
  REFERENCES "User"("schoolId", "id")
  ON DELETE CASCADE ON UPDATE CASCADE;

COMMIT;
