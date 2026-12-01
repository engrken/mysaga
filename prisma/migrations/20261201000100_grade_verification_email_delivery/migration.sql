CREATE TYPE "GradeEmailDeliveryStatus" AS ENUM ('PENDING', 'SENDING', 'SENT', 'FAILED', 'SKIPPED');

CREATE TABLE "GradeVerificationEmailDelivery" (
  "id" TEXT NOT NULL,
  "subjectId" TEXT NOT NULL,
  "enrollmentId" TEXT NOT NULL,
  "verificationAt" TIMESTAMP(3) NOT NULL,
  "status" "GradeEmailDeliveryStatus" NOT NULL DEFAULT 'PENDING',
  "attempts" INTEGER NOT NULL DEFAULT 0,
  "lastAttemptAt" TIMESTAMP(3),
  "sentAt" TIMESTAMP(3),
  "lastError" VARCHAR(500),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "GradeVerificationEmailDelivery_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "GradeVerificationEmailDelivery_subject_enrollment_verified_key"
  ON "GradeVerificationEmailDelivery"("subjectId", "enrollmentId", "verificationAt");
CREATE INDEX "GradeVerificationEmailDelivery_subject_status_idx"
  ON "GradeVerificationEmailDelivery"("subjectId", "verificationAt", "status");
CREATE INDEX "GradeVerificationEmailDelivery_status_attempt_idx"
  ON "GradeVerificationEmailDelivery"("status", "lastAttemptAt");

ALTER TABLE "GradeVerificationEmailDelivery"
  ADD CONSTRAINT "GradeVerificationEmailDelivery_subjectId_fkey"
  FOREIGN KEY ("subjectId") REFERENCES "Subject"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "GradeVerificationEmailDelivery"
  ADD CONSTRAINT "GradeVerificationEmailDelivery_enrollmentId_fkey"
  FOREIGN KEY ("enrollmentId") REFERENCES "Enrollment"("id") ON DELETE CASCADE ON UPDATE CASCADE;
