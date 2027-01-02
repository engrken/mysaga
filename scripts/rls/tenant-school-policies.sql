-- Rehearsal only. NOT a Prisma migration: do not apply to Production.
-- Restricts each school-keyed table to the transaction's school.
-- A custom setting can be set by anyone able to run SQL, so this guards against
-- missing query filters, not against SQL injection or a stolen credential.
-- Generated from prisma/schema.prisma.
BEGIN;
ALTER TABLE "TenantPayment" ENABLE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "TenantPayment"
  USING ("schoolId" = NULLIF(current_setting('app.current_school_id', true), ''))
  WITH CHECK ("schoolId" = NULLIF(current_setting('app.current_school_id', true), ''));
ALTER TABLE "User" ENABLE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "User"
  USING ("schoolId" = NULLIF(current_setting('app.current_school_id', true), ''))
  WITH CHECK ("schoolId" = NULLIF(current_setting('app.current_school_id', true), ''));
ALTER TABLE "TenantInvitation" ENABLE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "TenantInvitation"
  USING ("schoolId" = NULLIF(current_setting('app.current_school_id', true), ''))
  WITH CHECK ("schoolId" = NULLIF(current_setting('app.current_school_id', true), ''));
ALTER TABLE "TenantInvoice" ENABLE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "TenantInvoice"
  USING ("schoolId" = NULLIF(current_setting('app.current_school_id', true), ''))
  WITH CHECK ("schoolId" = NULLIF(current_setting('app.current_school_id', true), ''));
ALTER TABLE "StudentDirectoryRequest" ENABLE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "StudentDirectoryRequest"
  USING ("schoolId" = NULLIF(current_setting('app.current_school_id', true), ''))
  WITH CHECK ("schoolId" = NULLIF(current_setting('app.current_school_id', true), ''));
ALTER TABLE "StudentDirectory" ENABLE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "StudentDirectory"
  USING ("schoolId" = NULLIF(current_setting('app.current_school_id', true), ''))
  WITH CHECK ("schoolId" = NULLIF(current_setting('app.current_school_id', true), ''));
ALTER TABLE "StudentSchoolRemoval" ENABLE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "StudentSchoolRemoval"
  USING ("schoolId" = NULLIF(current_setting('app.current_school_id', true), ''))
  WITH CHECK ("schoolId" = NULLIF(current_setting('app.current_school_id', true), ''));
ALTER TABLE "Subject" ENABLE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "Subject"
  USING ("schoolId" = NULLIF(current_setting('app.current_school_id', true), ''))
  WITH CHECK ("schoolId" = NULLIF(current_setting('app.current_school_id', true), ''));
ALTER TABLE "GoogleChatConnection" ENABLE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "GoogleChatConnection"
  USING ("schoolId" = NULLIF(current_setting('app.current_school_id', true), ''))
  WITH CHECK ("schoolId" = NULLIF(current_setting('app.current_school_id', true), ''));
ALTER TABLE "GoogleDriveConnection" ENABLE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "GoogleDriveConnection"
  USING ("schoolId" = NULLIF(current_setting('app.current_school_id', true), ''))
  WITH CHECK ("schoolId" = NULLIF(current_setting('app.current_school_id', true), ''));
ALTER TABLE "GoogleDriveStudentConnection" ENABLE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "GoogleDriveStudentConnection"
  USING ("schoolId" = NULLIF(current_setting('app.current_school_id', true), ''))
  WITH CHECK ("schoolId" = NULLIF(current_setting('app.current_school_id', true), ''));
ALTER TABLE "GoogleIdentity" ENABLE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "GoogleIdentity"
  USING ("schoolId" = NULLIF(current_setting('app.current_school_id', true), ''))
  WITH CHECK ("schoolId" = NULLIF(current_setting('app.current_school_id', true), ''));
ALTER TABLE "GoogleDriveFilePermission" ENABLE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "GoogleDriveFilePermission"
  USING ("schoolId" = NULLIF(current_setting('app.current_school_id', true), ''))
  WITH CHECK ("schoolId" = NULLIF(current_setting('app.current_school_id', true), ''));
ALTER TABLE "GoogleChatSpace" ENABLE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "GoogleChatSpace"
  USING ("schoolId" = NULLIF(current_setting('app.current_school_id', true), ''))
  WITH CHECK ("schoolId" = NULLIF(current_setting('app.current_school_id', true), ''));
ALTER TABLE "GoogleChatMembershipSync" ENABLE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "GoogleChatMembershipSync"
  USING ("schoolId" = NULLIF(current_setting('app.current_school_id', true), ''))
  WITH CHECK ("schoolId" = NULLIF(current_setting('app.current_school_id', true), ''));
ALTER TABLE "Announcement" ENABLE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "Announcement"
  USING ("schoolId" = NULLIF(current_setting('app.current_school_id', true), ''))
  WITH CHECK ("schoolId" = NULLIF(current_setting('app.current_school_id', true), ''));
ALTER TABLE "SchoolAnnouncement" ENABLE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "SchoolAnnouncement"
  USING ("schoolId" = NULLIF(current_setting('app.current_school_id', true), ''))
  WITH CHECK ("schoolId" = NULLIF(current_setting('app.current_school_id', true), ''));
ALTER TABLE "LmsLiveQuizSession" ENABLE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "LmsLiveQuizSession"
  USING ("schoolId" = NULLIF(current_setting('app.current_school_id', true), ''))
  WITH CHECK ("schoolId" = NULLIF(current_setting('app.current_school_id', true), ''));
ALTER TABLE "LmsLiveQuizParticipant" ENABLE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "LmsLiveQuizParticipant"
  USING ("schoolId" = NULLIF(current_setting('app.current_school_id', true), ''))
  WITH CHECK ("schoolId" = NULLIF(current_setting('app.current_school_id', true), ''));
ALTER TABLE "LmsLiveQuizFeedback" ENABLE ROW LEVEL SECURITY;
CREATE POLICY "tenant_isolation" ON "LmsLiveQuizFeedback"
  USING ("schoolId" = NULLIF(current_setting('app.current_school_id', true), ''))
  WITH CHECK ("schoolId" = NULLIF(current_setting('app.current_school_id', true), ''));
COMMIT;
