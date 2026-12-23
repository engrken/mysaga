-- SAGA tenant relationship integrity: prevent cross-school foreign-key links.
-- Fail closed before schema changes; no tenant data is rewritten.
BEGIN;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM "TenantInvitation" i JOIN "User" u ON u.id=i."createdById" WHERE i."schoolId" <> u."schoolId") THEN RAISE EXCEPTION 'SAGA tenant integrity preflight failed: TenantInvitation creator'; END IF;
  IF EXISTS (SELECT 1 FROM "Subject" s JOIN "User" u ON u.id=s."teacherId" WHERE s."schoolId" <> u."schoolId") THEN RAISE EXCEPTION 'SAGA tenant integrity preflight failed: Subject teacher'; END IF;
  IF EXISTS (SELECT 1 FROM "GoogleChatConnection" c JOIN "User" u ON u.id=c."teacherId" WHERE c."schoolId" <> u."schoolId") THEN RAISE EXCEPTION 'SAGA tenant integrity preflight failed: Google Chat connection teacher'; END IF;
  IF EXISTS (SELECT 1 FROM "GoogleDriveConnection" c JOIN "User" u ON u.id=c."teacherId" WHERE c."schoolId" <> u."schoolId") THEN RAISE EXCEPTION 'SAGA tenant integrity preflight failed: Google Drive connection teacher'; END IF;
  IF EXISTS (SELECT 1 FROM "GoogleDriveStudentConnection" c JOIN "User" u ON u.id=c."studentId" WHERE c."schoolId" <> u."schoolId") THEN RAISE EXCEPTION 'SAGA tenant integrity preflight failed: Google Drive student connection student'; END IF;
  IF EXISTS (SELECT 1 FROM "GoogleIdentity" g JOIN "User" u ON u.id=g."userId" WHERE g."schoolId" <> u."schoolId") THEN RAISE EXCEPTION 'SAGA tenant integrity preflight failed: Google identity user'; END IF;
  IF EXISTS (SELECT 1 FROM "GoogleDriveFilePermission" p JOIN "User" u ON u.id=p."ownerUserId" WHERE p."schoolId" <> u."schoolId") THEN RAISE EXCEPTION 'SAGA tenant integrity preflight failed: Google Drive permission owner'; END IF;
  IF EXISTS (SELECT 1 FROM "GoogleDriveFilePermission" p JOIN "User" u ON u.id=p."recipientUserId" WHERE p."schoolId" <> u."schoolId") THEN RAISE EXCEPTION 'SAGA tenant integrity preflight failed: Google Drive permission recipient'; END IF;
  IF EXISTS (SELECT 1 FROM "GoogleDriveFilePermission" p JOIN "Subject" s ON s.id=p."subjectId" WHERE p."schoolId" <> s."schoolId") THEN RAISE EXCEPTION 'SAGA tenant integrity preflight failed: Google Drive permission subject'; END IF;
  IF EXISTS (SELECT 1 FROM "GoogleChatSpace" c JOIN "Subject" s ON s.id=c."subjectId" WHERE c."schoolId" <> s."schoolId") THEN RAISE EXCEPTION 'SAGA tenant integrity preflight failed: Google Chat space subject'; END IF;
  IF EXISTS (SELECT 1 FROM "GoogleChatSpace" c JOIN "User" u ON u.id=c."teacherId" WHERE c."schoolId" <> u."schoolId") THEN RAISE EXCEPTION 'SAGA tenant integrity preflight failed: Google Chat space teacher'; END IF;
  IF EXISTS (SELECT 1 FROM "GoogleChatMembershipSync" m JOIN "Subject" s ON s.id=m."subjectId" WHERE m."schoolId" <> s."schoolId") THEN RAISE EXCEPTION 'SAGA tenant integrity preflight failed: Google Chat membership subject'; END IF;
  IF EXISTS (SELECT 1 FROM "GoogleChatMembershipSync" m JOIN "Enrollment" e ON e.id=m."enrollmentId" WHERE e."subjectId" <> m."subjectId") THEN RAISE EXCEPTION 'SAGA tenant integrity preflight failed: Google Chat membership enrollment subject'; END IF;
  IF EXISTS (SELECT 1 FROM "Announcement" a JOIN "Subject" s ON s.id=a."subjectId" WHERE a."schoolId" <> s."schoolId") THEN RAISE EXCEPTION 'SAGA tenant integrity preflight failed: Announcement subject'; END IF;
  IF EXISTS (SELECT 1 FROM "Announcement" a JOIN "User" u ON u.id=a."authorId" WHERE a."schoolId" <> u."schoolId") THEN RAISE EXCEPTION 'SAGA tenant integrity preflight failed: Announcement author'; END IF;
  IF EXISTS (SELECT 1 FROM "SchoolAnnouncement" a JOIN "User" u ON u.id=a."authorId" WHERE a."schoolId" <> u."schoolId") THEN RAISE EXCEPTION 'SAGA tenant integrity preflight failed: School announcement author'; END IF;
  IF EXISTS (SELECT 1 FROM "LmsLiveQuizSession" s JOIN "User" u ON u.id=s."hostTeacherId" WHERE s."schoolId" <> u."schoolId") THEN RAISE EXCEPTION 'SAGA tenant integrity preflight failed: Live Quiz session host'; END IF;
  IF EXISTS (SELECT 1 FROM "LmsLiveQuizFeedback" f JOIN "LmsLiveQuizSession" s ON s.id=f."sessionId" WHERE f."schoolId" <> s."schoolId") THEN RAISE EXCEPTION 'SAGA tenant integrity preflight failed: Live Quiz feedback session'; END IF;
  IF EXISTS (SELECT 1 FROM "LmsLiveQuizFeedback" f JOIN "User" u ON u.id=f."userId" WHERE f."schoolId" <> u."schoolId") THEN RAISE EXCEPTION 'SAGA tenant integrity preflight failed: Live Quiz feedback user'; END IF;
END $$;

CREATE UNIQUE INDEX "User_schoolId_id_key" ON "User"("schoolId", "id");
CREATE UNIQUE INDEX "Subject_schoolId_id_key" ON "Subject"("schoolId", "id");
CREATE UNIQUE INDEX "Enrollment_subjectId_id_key" ON "Enrollment"("subjectId", "id");
CREATE UNIQUE INDEX "LmsLiveQuizSession_schoolId_id_key" ON "LmsLiveQuizSession"("schoolId", "id");
CREATE UNIQUE INDEX "GoogleIdentity_schoolId_userId_key" ON "GoogleIdentity"("schoolId", "userId");
CREATE UNIQUE INDEX "GoogleChatSpace_schoolId_subjectId_key" ON "GoogleChatSpace"("schoolId", "subjectId");
CREATE UNIQUE INDEX "GoogleChatMembershipSync_subjectId_enrollmentId_key" ON "GoogleChatMembershipSync"("subjectId", "enrollmentId");

CREATE INDEX "TenantInvitation_schoolId_createdById_idx" ON "TenantInvitation"("schoolId", "createdById");
CREATE INDEX "GoogleChatMembershipSync_schoolId_subjectId_idx" ON "GoogleChatMembershipSync"("schoolId", "subjectId");
CREATE INDEX "Announcement_schoolId_subjectId_idx" ON "Announcement"("schoolId", "subjectId");
CREATE INDEX "Announcement_schoolId_authorId_idx" ON "Announcement"("schoolId", "authorId");
CREATE INDEX "SchoolAnnouncement_schoolId_authorId_idx" ON "SchoolAnnouncement"("schoolId", "authorId");
CREATE INDEX "LmsLiveQuizSession_schoolId_hostTeacherId_idx" ON "LmsLiveQuizSession"("schoolId", "hostTeacherId");
CREATE INDEX "LmsLiveQuizFeedback_schoolId_sessionId_idx" ON "LmsLiveQuizFeedback"("schoolId", "sessionId");
CREATE INDEX "LmsLiveQuizFeedback_schoolId_userId_idx" ON "LmsLiveQuizFeedback"("schoolId", "userId");

ALTER TABLE "TenantInvitation" DROP CONSTRAINT "TenantInvitation_createdById_fkey";
ALTER TABLE "TenantInvitation" ADD CONSTRAINT "TenantInvitation_schoolId_createdById_fkey" FOREIGN KEY ("schoolId", "createdById") REFERENCES "User"("schoolId", id) ON UPDATE CASCADE ON DELETE RESTRICT;

ALTER TABLE "Subject" DROP CONSTRAINT "Subject_teacherId_fkey";
ALTER TABLE "Subject" ADD CONSTRAINT "Subject_schoolId_teacherId_fkey" FOREIGN KEY ("schoolId", "teacherId") REFERENCES "User"("schoolId", id) ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE "GoogleChatConnection" DROP CONSTRAINT "GoogleChatConnection_teacherId_fkey";
ALTER TABLE "GoogleChatConnection" ADD CONSTRAINT "GoogleChatConnection_schoolId_teacherId_fkey" FOREIGN KEY ("schoolId", "teacherId") REFERENCES "User"("schoolId", id) ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE "GoogleDriveConnection" DROP CONSTRAINT "GoogleDriveConnection_teacherId_fkey";
ALTER TABLE "GoogleDriveConnection" ADD CONSTRAINT "GoogleDriveConnection_schoolId_teacherId_fkey" FOREIGN KEY ("schoolId", "teacherId") REFERENCES "User"("schoolId", id) ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE "GoogleDriveStudentConnection" DROP CONSTRAINT "GoogleDriveStudentConnection_studentId_fkey";
ALTER TABLE "GoogleDriveStudentConnection" ADD CONSTRAINT "GoogleDriveStudentConnection_schoolId_studentId_fkey" FOREIGN KEY ("schoolId", "studentId") REFERENCES "User"("schoolId", id) ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE "GoogleIdentity" DROP CONSTRAINT "GoogleIdentity_userId_fkey";
ALTER TABLE "GoogleIdentity" ADD CONSTRAINT "GoogleIdentity_schoolId_userId_fkey" FOREIGN KEY ("schoolId", "userId") REFERENCES "User"("schoolId", id) ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE "GoogleDriveFilePermission" DROP CONSTRAINT "GoogleDriveFilePermission_ownerUserId_fkey";
ALTER TABLE "GoogleDriveFilePermission" ADD CONSTRAINT "GoogleDriveFilePermission_schoolId_ownerUserId_fkey" FOREIGN KEY ("schoolId", "ownerUserId") REFERENCES "User"("schoolId", id) ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE "GoogleDriveFilePermission" DROP CONSTRAINT "GoogleDriveFilePermission_recipientUserId_fkey";
ALTER TABLE "GoogleDriveFilePermission" ADD CONSTRAINT "GoogleDriveFilePermission_schoolId_recipientUserId_fkey" FOREIGN KEY ("schoolId", "recipientUserId") REFERENCES "User"("schoolId", id) ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE "GoogleDriveFilePermission" DROP CONSTRAINT "GoogleDriveFilePermission_subjectId_fkey";
ALTER TABLE "GoogleDriveFilePermission" ADD CONSTRAINT "GoogleDriveFilePermission_schoolId_subjectId_fkey" FOREIGN KEY ("schoolId", "subjectId") REFERENCES "Subject"("schoolId", id) ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE "GoogleChatSpace" DROP CONSTRAINT "GoogleChatSpace_subjectId_fkey";
ALTER TABLE "GoogleChatSpace" ADD CONSTRAINT "GoogleChatSpace_schoolId_subjectId_fkey" FOREIGN KEY ("schoolId", "subjectId") REFERENCES "Subject"("schoolId", id) ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE "GoogleChatSpace" DROP CONSTRAINT "GoogleChatSpace_teacherId_fkey";
ALTER TABLE "GoogleChatSpace" ADD CONSTRAINT "GoogleChatSpace_schoolId_teacherId_fkey" FOREIGN KEY ("schoolId", "teacherId") REFERENCES "User"("schoolId", id) ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE "GoogleChatMembershipSync" DROP CONSTRAINT "GoogleChatMembershipSync_subjectId_fkey";
ALTER TABLE "GoogleChatMembershipSync" ADD CONSTRAINT "GoogleChatMembershipSync_schoolId_subjectId_fkey" FOREIGN KEY ("schoolId", "subjectId") REFERENCES "Subject"("schoolId", id) ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE "GoogleChatMembershipSync" DROP CONSTRAINT "GoogleChatMembershipSync_enrollmentId_fkey";
ALTER TABLE "GoogleChatMembershipSync" ADD CONSTRAINT "GoogleChatMembershipSync_subjectId_enrollmentId_fkey" FOREIGN KEY ("subjectId", "enrollmentId") REFERENCES "Enrollment"("subjectId", id) ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE "Announcement" DROP CONSTRAINT "Announcement_subjectId_fkey";
ALTER TABLE "Announcement" ADD CONSTRAINT "Announcement_schoolId_subjectId_fkey" FOREIGN KEY ("schoolId", "subjectId") REFERENCES "Subject"("schoolId", id) ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE "Announcement" DROP CONSTRAINT "Announcement_authorId_fkey";
ALTER TABLE "Announcement" ADD CONSTRAINT "Announcement_schoolId_authorId_fkey" FOREIGN KEY ("schoolId", "authorId") REFERENCES "User"("schoolId", id) ON UPDATE CASCADE ON DELETE RESTRICT;

ALTER TABLE "SchoolAnnouncement" DROP CONSTRAINT "SchoolAnnouncement_authorId_fkey";
ALTER TABLE "SchoolAnnouncement" ADD CONSTRAINT "SchoolAnnouncement_schoolId_authorId_fkey" FOREIGN KEY ("schoolId", "authorId") REFERENCES "User"("schoolId", id) ON UPDATE CASCADE ON DELETE RESTRICT;

ALTER TABLE "LmsLiveQuizSession" DROP CONSTRAINT "LmsLiveQuizSession_hostTeacherId_fkey";
ALTER TABLE "LmsLiveQuizSession" ADD CONSTRAINT "LmsLiveQuizSession_schoolId_hostTeacherId_fkey" FOREIGN KEY ("schoolId", "hostTeacherId") REFERENCES "User"("schoolId", id) ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE "LmsLiveQuizFeedback" DROP CONSTRAINT "LmsLiveQuizFeedback_sessionId_fkey";
ALTER TABLE "LmsLiveQuizFeedback" ADD CONSTRAINT "LmsLiveQuizFeedback_schoolId_sessionId_fkey" FOREIGN KEY ("schoolId", "sessionId") REFERENCES "LmsLiveQuizSession"("schoolId", id) ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE "LmsLiveQuizFeedback" DROP CONSTRAINT "LmsLiveQuizFeedback_userId_fkey";
ALTER TABLE "LmsLiveQuizFeedback" ADD CONSTRAINT "LmsLiveQuizFeedback_schoolId_userId_fkey" FOREIGN KEY ("schoolId", "userId") REFERENCES "User"("schoolId", id) ON UPDATE CASCADE ON DELETE CASCADE;

COMMIT;
