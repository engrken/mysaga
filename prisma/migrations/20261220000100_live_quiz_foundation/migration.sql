CREATE TYPE "LmsLiveQuizSessionStatus" AS ENUM (
  'WAITING', 'IN_PROGRESS', 'PAUSED', 'COMPLETED', 'CANCELLED'
);
CREATE TYPE "LmsLiveQuizMode" AS ENUM ('STANDARD', 'RESILIENT');
CREATE TYPE "LmsLiveQuizParticipantStatus" AS ENUM ('CONNECTED', 'DISCONNECTED', 'LEFT');
CREATE TYPE "LmsLiveQuizAnswerStatus" AS ENUM ('ACCEPTED', 'ACCEPTED_GRACE', 'LATE_REJECTED');

CREATE TABLE "LmsLiveQuizSession" (
  "id" TEXT NOT NULL,
  "quizId" TEXT NOT NULL,
  "schoolId" TEXT NOT NULL,
  "hostTeacherId" TEXT NOT NULL,
  "joinCodeHash" VARCHAR(64) NOT NULL,
  "status" "LmsLiveQuizSessionStatus" NOT NULL DEFAULT 'WAITING',
  "mode" "LmsLiveQuizMode" NOT NULL DEFAULT 'RESILIENT',
  "currentQuestionIndex" INTEGER NOT NULL DEFAULT -1,
  "gracePeriodSeconds" INTEGER NOT NULL DEFAULT 15,
  "settingsSnapshot" JSONB NOT NULL,
  "questionSnapshot" JSONB NOT NULL,
  "eventSequence" INTEGER NOT NULL DEFAULT 0,
  "currentQuestionStartedAt" TIMESTAMP(3),
  "currentQuestionEndsAt" TIMESTAMP(3),
  "openedAt" TIMESTAMP(3),
  "completedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "LmsLiveQuizSession_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "LmsLiveQuizParticipant" (
  "id" TEXT NOT NULL,
  "sessionId" TEXT NOT NULL,
  "studentId" TEXT NOT NULL,
  "status" "LmsLiveQuizParticipantStatus" NOT NULL DEFAULT 'CONNECTED',
  "joinedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "lastSeenAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "lastAcknowledgedSequence" INTEGER NOT NULL DEFAULT 0,
  "answerCount" INTEGER NOT NULL DEFAULT 0,
  "correctCount" INTEGER NOT NULL DEFAULT 0,
  "gamePoints" INTEGER NOT NULL DEFAULT 0,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "LmsLiveQuizParticipant_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "LmsLiveQuizAnswer" (
  "id" TEXT NOT NULL,
  "sessionId" TEXT NOT NULL,
  "participantId" TEXT NOT NULL,
  "questionKey" VARCHAR(128) NOT NULL,
  "idempotencyKey" VARCHAR(96) NOT NULL,
  "answerJson" JSONB NOT NULL,
  "status" "LmsLiveQuizAnswerStatus" NOT NULL DEFAULT 'ACCEPTED',
  "clientQueuedAt" TIMESTAMP(3),
  "serverReceivedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "eventSequence" INTEGER NOT NULL DEFAULT 0,
  "isCorrect" BOOLEAN,
  "gamePoints" INTEGER NOT NULL DEFAULT 0,
  "speedBonusPoints" INTEGER NOT NULL DEFAULT 0,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "LmsLiveQuizAnswer_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "LmsLiveQuizEvent" (
  "id" TEXT NOT NULL,
  "sessionId" TEXT NOT NULL,
  "sequence" INTEGER NOT NULL,
  "eventType" VARCHAR(48) NOT NULL,
  "payload" JSONB NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "LmsLiveQuizEvent_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "LmsLiveQuizOutbox" (
  "id" TEXT NOT NULL,
  "sessionId" TEXT NOT NULL,
  "sequence" INTEGER NOT NULL,
  "attemptCount" INTEGER NOT NULL DEFAULT 0,
  "availableAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "claimedAt" TIMESTAMP(3),
  "claimToken" VARCHAR(64),
  "publishedAt" TIMESTAMP(3),
  "deadAt" TIMESTAMP(3),
  "lastErrorCode" VARCHAR(64),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "LmsLiveQuizOutbox_pkey" PRIMARY KEY ("id")
);


CREATE UNIQUE INDEX "LmsLiveQuizSession_joinCodeHash_key"
  ON "LmsLiveQuizSession"("joinCodeHash");
CREATE INDEX "LmsLiveQuizSession_schoolId_status_createdAt_idx"
  ON "LmsLiveQuizSession"("schoolId", "status", "createdAt");
CREATE INDEX "LmsLiveQuizSession_quizId_status_idx"
  ON "LmsLiveQuizSession"("quizId", "status");
CREATE INDEX "LmsLiveQuizSession_hostTeacherId_status_idx"
  ON "LmsLiveQuizSession"("hostTeacherId", "status");

CREATE UNIQUE INDEX "LmsLiveQuizParticipant_sessionId_studentId_key"
  ON "LmsLiveQuizParticipant"("sessionId", "studentId");
CREATE INDEX "LmsLiveQuizParticipant_sessionId_status_idx"
  ON "LmsLiveQuizParticipant"("sessionId", "status");
CREATE INDEX "LmsLiveQuizParticipant_studentId_lastSeenAt_idx"
  ON "LmsLiveQuizParticipant"("studentId", "lastSeenAt");

CREATE UNIQUE INDEX "LmsLiveQuizAnswer_idempotencyKey_key"
  ON "LmsLiveQuizAnswer"("idempotencyKey");
CREATE UNIQUE INDEX "LmsLiveQuizAnswer_participantId_questionKey_key"
  ON "LmsLiveQuizAnswer"("participantId", "questionKey");
CREATE INDEX "LmsLiveQuizAnswer_sessionId_questionKey_status_idx"
  ON "LmsLiveQuizAnswer"("sessionId", "questionKey", "status");

CREATE UNIQUE INDEX "LmsLiveQuizEvent_sessionId_sequence_key"
  ON "LmsLiveQuizEvent"("sessionId", "sequence");
CREATE INDEX "LmsLiveQuizEvent_sessionId_createdAt_idx"
  ON "LmsLiveQuizEvent"("sessionId", "createdAt");
CREATE UNIQUE INDEX "LmsLiveQuizOutbox_sessionId_sequence_key"
  ON "LmsLiveQuizOutbox"("sessionId", "sequence");
CREATE INDEX "LmsLiveQuizOutbox_pending_idx"
  ON "LmsLiveQuizOutbox"("publishedAt", "availableAt", "claimedAt", "createdAt");


ALTER TABLE "LmsLiveQuizSession"
  ADD CONSTRAINT "LmsLiveQuizSession_quizId_fkey"
  FOREIGN KEY ("quizId") REFERENCES "LmsQuiz"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "LmsLiveQuizSession"
  ADD CONSTRAINT "LmsLiveQuizSession_schoolId_fkey"
  FOREIGN KEY ("schoolId") REFERENCES "School"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "LmsLiveQuizSession"
  ADD CONSTRAINT "LmsLiveQuizSession_hostTeacherId_fkey"
  FOREIGN KEY ("hostTeacherId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "LmsLiveQuizParticipant"
  ADD CONSTRAINT "LmsLiveQuizParticipant_sessionId_fkey"
  FOREIGN KEY ("sessionId") REFERENCES "LmsLiveQuizSession"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "LmsLiveQuizParticipant"
  ADD CONSTRAINT "LmsLiveQuizParticipant_studentId_fkey"
  FOREIGN KEY ("studentId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "LmsLiveQuizAnswer"
  ADD CONSTRAINT "LmsLiveQuizAnswer_sessionId_fkey"
  FOREIGN KEY ("sessionId") REFERENCES "LmsLiveQuizSession"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "LmsLiveQuizAnswer"
  ADD CONSTRAINT "LmsLiveQuizAnswer_participantId_fkey"
  FOREIGN KEY ("participantId") REFERENCES "LmsLiveQuizParticipant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "LmsLiveQuizEvent"
  ADD CONSTRAINT "LmsLiveQuizEvent_sessionId_fkey"
  FOREIGN KEY ("sessionId") REFERENCES "LmsLiveQuizSession"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "LmsLiveQuizOutbox"
  ADD CONSTRAINT "LmsLiveQuizOutbox_sessionId_fkey"
  FOREIGN KEY ("sessionId") REFERENCES "LmsLiveQuizSession"("id") ON DELETE CASCADE ON UPDATE CASCADE;



-- One role-aware feedback record per real participant/host and Live Quiz session.
CREATE TABLE "LmsLiveQuizFeedback" (
  "id" TEXT NOT NULL,
  "sessionId" TEXT NOT NULL,
  "schoolId" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "role" VARCHAR(16) NOT NULL,
  "rating" INTEGER NOT NULL,
  "tags" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  "comment" VARCHAR(1500),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "LmsLiveQuizFeedback_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "LmsLiveQuizFeedback_rating_check" CHECK ("rating" BETWEEN 1 AND 5),
  CONSTRAINT "LmsLiveQuizFeedback_role_check" CHECK ("role" IN ('TEACHER', 'STUDENT')),
  CONSTRAINT "LmsLiveQuizFeedback_tags_check" CHECK (COALESCE(array_length("tags", 1), 0) <= 5)
);

CREATE UNIQUE INDEX "LmsLiveQuizFeedback_sessionId_userId_key"
  ON "LmsLiveQuizFeedback"("sessionId", "userId");
CREATE INDEX "LmsLiveQuizFeedback_schoolId_createdAt_idx"
  ON "LmsLiveQuizFeedback"("schoolId", "createdAt");
CREATE INDEX "LmsLiveQuizFeedback_sessionId_role_idx"
  ON "LmsLiveQuizFeedback"("sessionId", "role");

ALTER TABLE "LmsLiveQuizFeedback"
  ADD CONSTRAINT "LmsLiveQuizFeedback_sessionId_fkey"
  FOREIGN KEY ("sessionId") REFERENCES "LmsLiveQuizSession"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "LmsLiveQuizFeedback"
  ADD CONSTRAINT "LmsLiveQuizFeedback_schoolId_fkey"
  FOREIGN KEY ("schoolId") REFERENCES "School"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "LmsLiveQuizFeedback"
  ADD CONSTRAINT "LmsLiveQuizFeedback_userId_fkey"
  FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
