ALTER TABLE "LmsActivity"
  ADD COLUMN "categoryId" TEXT,
  ADD COLUMN "itemWeight" DOUBLE PRECISION,
  ADD COLUMN "availableAt" TIMESTAMP(3),
  ADD COLUMN "dueAt" TIMESTAMP(3),
  ADD COLUMN "assessmentId" TEXT;

CREATE UNIQUE INDEX "LmsActivity_assessmentId_key" ON "LmsActivity"("assessmentId");

ALTER TABLE "LmsActivity"
  ADD CONSTRAINT "LmsActivity_assessmentId_fkey"
  FOREIGN KEY ("assessmentId") REFERENCES "Assessment"("id")
  ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "LmsLessonAttachment"
  ALTER COLUMN "fileKey" DROP NOT NULL,
  ADD COLUMN "fileUrl" VARCHAR(2048),
  ADD COLUMN "storageProvider" "StorageProvider" NOT NULL DEFAULT 'CLOUDFLARE_R2';

ALTER TABLE "LmsLesson" ADD COLUMN "videoPosterUrl" VARCHAR(2048);

ALTER TABLE "LmsQuiz" ADD COLUMN "gradingMethod" TEXT NOT NULL DEFAULT 'HIGHEST';
