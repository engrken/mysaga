CREATE TABLE "LmsLessonNote" (
  "id" TEXT NOT NULL,
  "studentId" TEXT NOT NULL,
  "lessonId" TEXT NOT NULL,
  "content" TEXT NOT NULL DEFAULT '',
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "LmsLessonNote_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "LmsLessonNote_studentId_lessonId_key" ON "LmsLessonNote"("studentId", "lessonId");
CREATE INDEX "LmsLessonNote_lessonId_updatedAt_idx" ON "LmsLessonNote"("lessonId", "updatedAt");
ALTER TABLE "LmsLessonNote" ADD CONSTRAINT "LmsLessonNote_studentId_fkey"
  FOREIGN KEY ("studentId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "LmsLessonNote" ADD CONSTRAINT "LmsLessonNote_lessonId_fkey"
  FOREIGN KEY ("lessonId") REFERENCES "LmsLesson"("id") ON DELETE CASCADE ON UPDATE CASCADE;
