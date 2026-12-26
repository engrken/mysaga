-- Enforce school identity for Live Quiz participants and session identity for answers.
-- Existing rows are checked before schoolId is backfilled; mismatches abort the migration.
BEGIN;

DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM "LmsLiveQuizParticipant" AS participant
    JOIN "LmsLiveQuizSession" AS session
      ON session."id" = participant."sessionId"
    JOIN "User" AS student
      ON student."id" = participant."studentId"
    WHERE session."schoolId" IS DISTINCT FROM student."schoolId"
  ) THEN
    RAISE EXCEPTION 'SAGA Live Quiz integrity preflight failed: participant student belongs to a different school than the session';
  END IF;
END $$;

ALTER TABLE "LmsLiveQuizParticipant"
  ADD COLUMN "schoolId" TEXT;

UPDATE "LmsLiveQuizParticipant" AS participant
SET "schoolId" = session."schoolId"
FROM "LmsLiveQuizSession" AS session
WHERE session."id" = participant."sessionId";

DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM "LmsLiveQuizParticipant"
    WHERE "schoolId" IS NULL
  ) THEN
    RAISE EXCEPTION 'SAGA Live Quiz integrity backfill failed: participant has no owning session school';
  END IF;
END $$;

ALTER TABLE "LmsLiveQuizParticipant"
  ALTER COLUMN "schoolId" SET NOT NULL;

CREATE UNIQUE INDEX "LmsLiveQuizParticipant_sessionId_id_key"
  ON "LmsLiveQuizParticipant"("sessionId", "id");
CREATE INDEX "LmsLiveQuizParticipant_schoolId_studentId_idx"
  ON "LmsLiveQuizParticipant"("schoolId", "studentId");

ALTER TABLE "LmsLiveQuizParticipant"
  DROP CONSTRAINT "LmsLiveQuizParticipant_sessionId_fkey";
ALTER TABLE "LmsLiveQuizParticipant"
  ADD CONSTRAINT "LmsLiveQuizParticipant_schoolId_sessionId_fkey"
  FOREIGN KEY ("schoolId", "sessionId")
  REFERENCES "LmsLiveQuizSession"("schoolId", "id")
  ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE "LmsLiveQuizParticipant"
  DROP CONSTRAINT "LmsLiveQuizParticipant_studentId_fkey";
ALTER TABLE "LmsLiveQuizParticipant"
  ADD CONSTRAINT "LmsLiveQuizParticipant_schoolId_studentId_fkey"
  FOREIGN KEY ("schoolId", "studentId")
  REFERENCES "User"("schoolId", "id")
  ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE "LmsLiveQuizAnswer"
  DROP CONSTRAINT "LmsLiveQuizAnswer_participantId_fkey";
ALTER TABLE "LmsLiveQuizAnswer"
  ADD CONSTRAINT "LmsLiveQuizAnswer_sessionId_participantId_fkey"
  FOREIGN KEY ("sessionId", "participantId")
  REFERENCES "LmsLiveQuizParticipant"("sessionId", "id")
  ON UPDATE CASCADE ON DELETE CASCADE;

COMMIT;
