ALTER TABLE "ClassActivity" ADD COLUMN "publishAt" TIMESTAMP(3);

CREATE INDEX "ClassActivity_subjectId_status_publishAt_idx"
  ON "ClassActivity"("subjectId", "status", "publishAt");
