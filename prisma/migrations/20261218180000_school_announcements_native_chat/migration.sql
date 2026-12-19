-- Fail closed rather than silently deleting encrypted student OAuth credentials.
-- Complete the approved provider-token revocation and local-record cleanup first.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM "GoogleChatStudentConnection" LIMIT 1) THEN
    RAISE EXCEPTION 'GoogleChatStudentConnection still contains legacy student Google Chat OAuth records; revoke the grants and remove the records before applying this migration.';
  END IF;
END $$;

CREATE TABLE "SchoolAnnouncement" (
  "id" TEXT NOT NULL,
  "schoolId" TEXT NOT NULL,
  "authorId" TEXT NOT NULL,
  "title" TEXT NOT NULL,
  "body" TEXT NOT NULL,
  "status" "AnnouncementStatus" NOT NULL DEFAULT 'DRAFT',
  "isPinned" BOOLEAN NOT NULL DEFAULT false,
  "publishAt" TIMESTAMP(3),
  "expiresAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "SchoolAnnouncement_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "SchoolAnnouncement_schoolId_status_isPinned_publishAt_idx"
  ON "SchoolAnnouncement"("schoolId", "status", "isPinned", "publishAt");
CREATE INDEX "SchoolAnnouncement_authorId_createdAt_idx"
  ON "SchoolAnnouncement"("authorId", "createdAt");

ALTER TABLE "SchoolAnnouncement"
  ADD CONSTRAINT "SchoolAnnouncement_schoolId_fkey"
  FOREIGN KEY ("schoolId") REFERENCES "School"("id")
  ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "SchoolAnnouncement"
  ADD CONSTRAINT "SchoolAnnouncement_authorId_fkey"
  FOREIGN KEY ("authorId") REFERENCES "User"("id")
  ON DELETE RESTRICT ON UPDATE CASCADE;

-- Student-specific Chat OAuth existed only for the old SAGA-to-Google message sender.
-- Native Portal Chat uses SAGA sessions and private R2; class Space management keeps
-- its separate teacher-owned GoogleChatConnection.
DROP TABLE IF EXISTS "GoogleChatStudentConnection";
