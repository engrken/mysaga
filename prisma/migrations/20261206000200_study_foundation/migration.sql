-- CreateEnum
CREATE TYPE "StudySourceType" AS ENUM ('LESSON', 'NOTES', 'FILE', 'DRIVE');

-- AlterTable
ALTER TABLE "School" ADD COLUMN "studyAiEnabled" BOOLEAN NOT NULL DEFAULT false;

-- CreateTable
CREATE TABLE "StudySet" (
    "id" TEXT NOT NULL,
    "schoolId" TEXT NOT NULL,
    "studentId" TEXT NOT NULL,
    "lessonId" TEXT,
    "title" VARCHAR(160) NOT NULL,
    "sourceType" "StudySourceType" NOT NULL,
    "sourceHash" VARCHAR(64) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "StudySet_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "StudyItem" (
    "id" TEXT NOT NULL,
    "setId" TEXT NOT NULL,
    "question" TEXT NOT NULL,
    "answer" TEXT NOT NULL,
    "distractors" JSONB NOT NULL,
    "explanation" TEXT,
    "difficulty" VARCHAR(16) NOT NULL DEFAULT 'medium',
    "position" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "StudyItem_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "StudyProgress" (
    "id" TEXT NOT NULL,
    "studentId" TEXT NOT NULL,
    "itemId" TEXT NOT NULL,
    "box" INTEGER NOT NULL DEFAULT 1,
    "dueAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastReviewedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "StudyProgress_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "StudyUsage" (
    "studentId" TEXT NOT NULL,
    "day" VARCHAR(10) NOT NULL,
    "kind" VARCHAR(24) NOT NULL,
    "count" INTEGER NOT NULL DEFAULT 0,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "StudyUsage_pkey" PRIMARY KEY ("studentId","day","kind")
);

-- CreateIndex
CREATE INDEX "StudySet_studentId_createdAt_idx" ON "StudySet"("studentId", "createdAt");

-- CreateIndex
CREATE INDEX "StudySet_schoolId_lessonId_sourceHash_idx" ON "StudySet"("schoolId", "lessonId", "sourceHash");

-- CreateIndex
CREATE INDEX "StudyItem_setId_position_idx" ON "StudyItem"("setId", "position");

-- CreateIndex
CREATE INDEX "StudyProgress_studentId_dueAt_idx" ON "StudyProgress"("studentId", "dueAt");

-- CreateIndex
CREATE UNIQUE INDEX "StudyProgress_studentId_itemId_key" ON "StudyProgress"("studentId", "itemId");

-- AddForeignKey
ALTER TABLE "StudySet" ADD CONSTRAINT "StudySet_schoolId_fkey" FOREIGN KEY ("schoolId") REFERENCES "School"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StudySet" ADD CONSTRAINT "StudySet_studentId_fkey" FOREIGN KEY ("studentId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StudyItem" ADD CONSTRAINT "StudyItem_setId_fkey" FOREIGN KEY ("setId") REFERENCES "StudySet"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StudyProgress" ADD CONSTRAINT "StudyProgress_studentId_fkey" FOREIGN KEY ("studentId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StudyProgress" ADD CONSTRAINT "StudyProgress_itemId_fkey" FOREIGN KEY ("itemId") REFERENCES "StudyItem"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StudyUsage" ADD CONSTRAINT "StudyUsage_studentId_fkey" FOREIGN KEY ("studentId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
