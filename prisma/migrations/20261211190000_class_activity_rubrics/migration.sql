ALTER TABLE "ClassActivity"
  ADD COLUMN "gradingMode" TEXT NOT NULL DEFAULT 'POINTS',
  ADD COLUMN "rubric" JSONB,
  ADD COLUMN "rubricLockedAt" TIMESTAMP(3);

CREATE TABLE "ActivityRubricEvaluation" (
  "id" TEXT NOT NULL,
  "submissionId" TEXT NOT NULL,
  "rubricSnapshot" JSONB NOT NULL,
  "criteria" JSONB NOT NULL,
  "totalPoints" DOUBLE PRECISION NOT NULL,
  "maximumPoints" DOUBLE PRECISION NOT NULL,
  "feedback" TEXT,
  "gradedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "ActivityRubricEvaluation_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "ActivityRubricEvaluation_submissionId_gradedAt_idx"
  ON "ActivityRubricEvaluation"("submissionId", "gradedAt");

ALTER TABLE "ActivityRubricEvaluation"
  ADD CONSTRAINT "ActivityRubricEvaluation_submissionId_fkey"
  FOREIGN KEY ("submissionId") REFERENCES "ActivitySubmission"("id")
  ON DELETE CASCADE ON UPDATE CASCADE;
