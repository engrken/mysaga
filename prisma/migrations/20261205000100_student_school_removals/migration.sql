ALTER TABLE "User" ADD COLUMN "disabledAt" TIMESTAMP(3);
CREATE TABLE "StudentSchoolRemoval" (
 "id" TEXT NOT NULL,"schoolId" TEXT NOT NULL,"studentNumber" TEXT NOT NULL,"fullName" TEXT NOT NULL,
 "email" TEXT,"reason" TEXT NOT NULL,"notes" TEXT,"removedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
 "removedById" TEXT NOT NULL,"restoredAt" TIMESTAMP(3),"restoredById" TEXT,
 CONSTRAINT "StudentSchoolRemoval_pkey" PRIMARY KEY ("id"),
 CONSTRAINT "StudentSchoolRemoval_schoolId_fkey" FOREIGN KEY ("schoolId") REFERENCES "School"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "StudentSchoolRemoval_schoolId_studentNumber_key" ON "StudentSchoolRemoval"("schoolId","studentNumber");
CREATE INDEX "StudentSchoolRemoval_schoolId_removedAt_idx" ON "StudentSchoolRemoval"("schoolId","removedAt");
CREATE INDEX "StudentSchoolRemoval_schoolId_restoredAt_idx" ON "StudentSchoolRemoval"("schoolId","restoredAt");
