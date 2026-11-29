CREATE TYPE "LmsActivityType" AS ENUM ('QUIZ', 'LESSON', 'ASSIGNMENT', 'RESOURCE');
CREATE TYPE "LmsLessonCompletionTrigger" AS ENUM ('MANUAL', 'SCROLL_90', 'VIDEO_COMPLETE');
CREATE TYPE "LmsQuizDisplayMode" AS ENUM ('SINGLE', 'FULL');
CREATE TYPE "LmsQuizFeedbackMode" AS ENUM ('DEFAULT', 'INSTANT', 'RETRY');
CREATE TYPE "LmsQuizQuestionType" AS ENUM (
  'SINGLE_CHOICE', 'MULTIPLE_CHOICE', 'TRUE_FALSE', 'FILL_BLANK', 'SHORT_ANSWER',
  'ESSAY', 'MATCHING', 'ORDERING', 'IMAGE_CHOICE', 'IMAGE_MARKING', 'RANGE_SLIDER'
);
CREATE TYPE "LmsQuizAttemptStatus" AS ENUM ('IN_PROGRESS', 'SUBMITTED', 'NEEDS_MANUAL_GRADING');

CREATE TABLE "LmsModule" (
  "id" TEXT NOT NULL,
  "classId" TEXT NOT NULL,
  "title" VARCHAR(160) NOT NULL,
  "description" TEXT,
  "orderIndex" INTEGER NOT NULL DEFAULT 0,
  "isPublished" BOOLEAN NOT NULL DEFAULT false,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "LmsModule_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "LmsActivity" (
  "id" TEXT NOT NULL,
  "moduleId" TEXT NOT NULL,
  "type" "LmsActivityType" NOT NULL,
  "title" VARCHAR(160) NOT NULL,
  "orderIndex" INTEGER NOT NULL DEFAULT 0,
  "isPublished" BOOLEAN NOT NULL DEFAULT false,
  "practice" BOOLEAN NOT NULL DEFAULT false,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "LmsActivity_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "LmsLesson" (
  "id" TEXT NOT NULL,
  "activityId" TEXT NOT NULL,
  "content" TEXT NOT NULL DEFAULT '',
  "videoType" VARCHAR(32),
  "videoUrl" VARCHAR(2048),
  "videoDuration" INTEGER,
  "isPreview" BOOLEAN NOT NULL DEFAULT false,
  "isLocked" BOOLEAN NOT NULL DEFAULT false,
  "completionTrigger" "LmsLessonCompletionTrigger" NOT NULL DEFAULT 'MANUAL',
  "prerequisiteId" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "LmsLesson_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "LmsLessonAttachment" (
  "id" TEXT NOT NULL,
  "lessonId" TEXT NOT NULL,
  "fileName" VARCHAR(255) NOT NULL,
  "fileKey" VARCHAR(1024) NOT NULL,
  "fileType" VARCHAR(120) NOT NULL,
  "fileSize" BIGINT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "LmsLessonAttachment_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "LmsLessonProgress" (
  "id" TEXT NOT NULL,
  "studentId" TEXT NOT NULL,
  "lessonId" TEXT NOT NULL,
  "isCompleted" BOOLEAN NOT NULL DEFAULT false,
  "completedAt" TIMESTAMP(3),
  "lastScrollPosition" DOUBLE PRECISION NOT NULL DEFAULT 0,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "LmsLessonProgress_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "LmsQuiz" (
  "id" TEXT NOT NULL,
  "activityId" TEXT NOT NULL,
  "timeLimitMinutes" INTEGER,
  "hideTimer" BOOLEAN NOT NULL DEFAULT false,
  "displayMode" "LmsQuizDisplayMode" NOT NULL DEFAULT 'SINGLE',
  "preventBacktracking" BOOLEAN NOT NULL DEFAULT false,
  "randomizeQuestions" BOOLEAN NOT NULL DEFAULT false,
  "shuffleChoices" BOOLEAN NOT NULL DEFAULT false,
  "questionPoolSize" INTEGER,
  "feedbackMode" "LmsQuizFeedbackMode" NOT NULL DEFAULT 'DEFAULT',
  "passThresholdPercent" DOUBLE PRECISION NOT NULL DEFAULT 80,
  "partialCredit" BOOLEAN NOT NULL DEFAULT true,
  "maxAttempts" INTEGER NOT NULL DEFAULT 1,
  "negativeMarkingFactor" DOUBLE PRECISION NOT NULL DEFAULT 0,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "LmsQuiz_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "LmsQuizQuestion" (
  "id" TEXT NOT NULL,
  "quizId" TEXT NOT NULL,
  "questionType" "LmsQuizQuestionType" NOT NULL,
  "prompt" TEXT NOT NULL,
  "points" DOUBLE PRECISION NOT NULL DEFAULT 1,
  "orderIndex" INTEGER NOT NULL DEFAULT 0,
  "configJson" JSONB NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "LmsQuizQuestion_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "LmsQuizAttempt" (
  "id" TEXT NOT NULL,
  "quizId" TEXT NOT NULL,
  "studentId" TEXT NOT NULL,
  "enrollmentId" TEXT,
  "attemptNumber" INTEGER NOT NULL,
  "startedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "submittedAt" TIMESTAMP(3),
  "scoreRaw" DOUBLE PRECISION,
  "scoreMax" DOUBLE PRECISION,
  "scorePercent" DOUBLE PRECISION,
  "isPassed" BOOLEAN,
  "status" "LmsQuizAttemptStatus" NOT NULL DEFAULT 'IN_PROGRESS',
  "isLate" BOOLEAN NOT NULL DEFAULT false,
  "questionOrder" JSONB,
  "questionSnapshot" JSONB,
  "settingsSnapshot" JSONB,
  "choiceOrders" JSONB,
  "lastQuestionIndex" INTEGER NOT NULL DEFAULT 0,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "LmsQuizAttempt_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "LmsQuizResponse" (
  "id" TEXT NOT NULL,
  "attemptId" TEXT NOT NULL,
  "questionId" TEXT NOT NULL,
  "sourceQuestionId" TEXT,
  "studentAnswerJson" JSONB,
  "isCorrect" BOOLEAN,
  "pointsEarned" DOUBLE PRECISION,
  "instructorFeedback" TEXT,
  "answeredAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "LmsQuizResponse_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "LmsLesson_activityId_key" ON "LmsLesson"("activityId");
CREATE UNIQUE INDEX "LmsLessonAttachment_fileKey_key" ON "LmsLessonAttachment"("fileKey");
CREATE UNIQUE INDEX "LmsLessonProgress_studentId_lessonId_key" ON "LmsLessonProgress"("studentId", "lessonId");
CREATE UNIQUE INDEX "LmsQuiz_activityId_key" ON "LmsQuiz"("activityId");
CREATE UNIQUE INDEX "LmsQuizAttempt_quizId_studentId_attemptNumber_key"
  ON "LmsQuizAttempt"("quizId", "studentId", "attemptNumber");
CREATE UNIQUE INDEX "LmsQuizResponse_attemptId_questionId_key"
  ON "LmsQuizResponse"("attemptId", "questionId");

CREATE INDEX "LmsModule_classId_orderIndex_idx" ON "LmsModule"("classId", "orderIndex");
CREATE INDEX "LmsModule_classId_isPublished_orderIndex_idx" ON "LmsModule"("classId", "isPublished", "orderIndex");
CREATE INDEX "LmsActivity_moduleId_orderIndex_idx" ON "LmsActivity"("moduleId", "orderIndex");
CREATE INDEX "LmsActivity_moduleId_isPublished_orderIndex_idx" ON "LmsActivity"("moduleId", "isPublished", "orderIndex");
CREATE INDEX "LmsActivity_type_isPublished_idx" ON "LmsActivity"("type", "isPublished");
CREATE INDEX "LmsLesson_prerequisiteId_idx" ON "LmsLesson"("prerequisiteId");
CREATE INDEX "LmsLessonAttachment_lessonId_createdAt_idx" ON "LmsLessonAttachment"("lessonId", "createdAt");
CREATE INDEX "LmsLessonProgress_lessonId_isCompleted_idx" ON "LmsLessonProgress"("lessonId", "isCompleted");
CREATE INDEX "LmsQuiz_feedbackMode_idx" ON "LmsQuiz"("feedbackMode");
CREATE INDEX "LmsQuizQuestion_quizId_orderIndex_idx" ON "LmsQuizQuestion"("quizId", "orderIndex");
CREATE INDEX "LmsQuizAttempt_quizId_studentId_status_idx" ON "LmsQuizAttempt"("quizId", "studentId", "status");
CREATE INDEX "LmsQuizAttempt_studentId_submittedAt_idx" ON "LmsQuizAttempt"("studentId", "submittedAt");
CREATE INDEX "LmsQuizAttempt_enrollmentId_idx" ON "LmsQuizAttempt"("enrollmentId");
CREATE INDEX "LmsQuizResponse_questionId_idx" ON "LmsQuizResponse"("questionId");
CREATE INDEX "LmsQuizResponse_sourceQuestionId_idx" ON "LmsQuizResponse"("sourceQuestionId");

ALTER TABLE "LmsModule"
  ADD CONSTRAINT "LmsModule_classId_fkey"
  FOREIGN KEY ("classId") REFERENCES "Subject"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "LmsActivity"
  ADD CONSTRAINT "LmsActivity_moduleId_fkey"
  FOREIGN KEY ("moduleId") REFERENCES "LmsModule"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "LmsLesson"
  ADD CONSTRAINT "LmsLesson_activityId_fkey"
  FOREIGN KEY ("activityId") REFERENCES "LmsActivity"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "LmsLesson"
  ADD CONSTRAINT "LmsLesson_prerequisiteId_fkey"
  FOREIGN KEY ("prerequisiteId") REFERENCES "LmsLesson"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "LmsLessonAttachment"
  ADD CONSTRAINT "LmsLessonAttachment_lessonId_fkey"
  FOREIGN KEY ("lessonId") REFERENCES "LmsLesson"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "LmsLessonProgress"
  ADD CONSTRAINT "LmsLessonProgress_studentId_fkey"
  FOREIGN KEY ("studentId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "LmsLessonProgress"
  ADD CONSTRAINT "LmsLessonProgress_lessonId_fkey"
  FOREIGN KEY ("lessonId") REFERENCES "LmsLesson"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "LmsQuiz"
  ADD CONSTRAINT "LmsQuiz_activityId_fkey"
  FOREIGN KEY ("activityId") REFERENCES "LmsActivity"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "LmsQuizQuestion"
  ADD CONSTRAINT "LmsQuizQuestion_quizId_fkey"
  FOREIGN KEY ("quizId") REFERENCES "LmsQuiz"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "LmsQuizAttempt"
  ADD CONSTRAINT "LmsQuizAttempt_quizId_fkey"
  FOREIGN KEY ("quizId") REFERENCES "LmsQuiz"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "LmsQuizAttempt"
  ADD CONSTRAINT "LmsQuizAttempt_studentId_fkey"
  FOREIGN KEY ("studentId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "LmsQuizAttempt"
  ADD CONSTRAINT "LmsQuizAttempt_enrollmentId_fkey"
  FOREIGN KEY ("enrollmentId") REFERENCES "Enrollment"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "LmsQuizResponse"
  ADD CONSTRAINT "LmsQuizResponse_attemptId_fkey"
  FOREIGN KEY ("attemptId") REFERENCES "LmsQuizAttempt"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "LmsQuizResponse"
  ADD CONSTRAINT "LmsQuizResponse_sourceQuestionId_fkey"
  FOREIGN KEY ("sourceQuestionId") REFERENCES "LmsQuizQuestion"("id") ON DELETE SET NULL ON UPDATE CASCADE;
