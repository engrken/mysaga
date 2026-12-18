ALTER TABLE "User"
ADD COLUMN "canManageSchoolAnnouncements" BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE "Announcement"
ALTER COLUMN "subjectId" DROP NOT NULL;

CREATE INDEX "Announcement_schoolId_status_isPinned_publishAt_idx"
ON "Announcement"("schoolId", "status", "isPinned", "publishAt");
