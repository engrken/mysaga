CREATE TYPE "StudentDirectoryRequestStatus" AS ENUM ('PENDING', 'APPROVED', 'REJECTED');

CREATE TABLE "StudentDirectoryRequest" (
  "id" TEXT NOT NULL,
  "schoolId" TEXT NOT NULL,
  "studentNumber" TEXT NOT NULL,
  "firstName" TEXT NOT NULL,
  "middleName" TEXT,
  "lastName" TEXT NOT NULL,
  "fullName" TEXT NOT NULL,
  "email" TEXT NOT NULL,
  "courseProgram" TEXT NOT NULL,
  "yearLevel" TEXT NOT NULL,
  "section" TEXT NOT NULL DEFAULT 'A',
  "status" "StudentDirectoryRequestStatus" NOT NULL DEFAULT 'PENDING',
  "reviewedById" TEXT,
  "reviewedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "StudentDirectoryRequest_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "StudentDirectoryRequest_schoolId_fkey"
    FOREIGN KEY ("schoolId") REFERENCES "School"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX "StudentDirectoryRequest_schoolId_status_createdAt_idx"
  ON "StudentDirectoryRequest"("schoolId", "status", "createdAt");
CREATE INDEX "StudentDirectoryRequest_schoolId_studentNumber_idx"
  ON "StudentDirectoryRequest"("schoolId", "studentNumber");
CREATE UNIQUE INDEX "StudentDirectoryRequest_pending_school_student_key"
  ON "StudentDirectoryRequest"("schoolId", "studentNumber")
  WHERE "status" = 'PENDING';
