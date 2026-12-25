import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { spawnSync } from "node:child_process";

const containerId = process.env.POSTGRES_CONTAINER_ID ?? "";
if (process.env.CI !== "true" || process.env.SAGA_R2_INTENT_MIGRATION_TEST_ENABLED !== "1") {
  throw new Error("Refusing to run: this test is restricted to its explicitly enabled CI workflow.");
}
if (!/^[a-f0-9]{12,64}$/i.test(containerId)) {
  throw new Error("Refusing to run: POSTGRES_CONTAINER_ID must be the isolated PostgreSQL service container ID.");
}

const migration = await readFile(
  new URL("../prisma/migrations/20261226000100_r2_upload_intents/migration.sql", import.meta.url),
  "utf8"
);

const sql = `
BEGIN;
CREATE TYPE "StorageProvider" AS ENUM ('CLOUDFLARE_R2', 'GOOGLE_DRIVE', 'EXTERNAL_LINK');
CREATE TABLE "Subject" ("id" TEXT PRIMARY KEY, "schoolId" TEXT NOT NULL, "teacherId" TEXT NOT NULL);
CREATE TABLE "Enrollment" ("id" TEXT PRIMARY KEY, "studentUserId" TEXT);
CREATE TABLE "ClassActivity" ("id" TEXT PRIMARY KEY, "subjectId" TEXT NOT NULL);
CREATE TABLE "ActivitySubmission" (
  "id" TEXT PRIMARY KEY, "activityId" TEXT NOT NULL, "enrollmentId" TEXT NOT NULL,
  "fileKey" TEXT, "fileName" TEXT, "mimeType" TEXT, "fileSize" INTEGER,
  "submittedAt" TIMESTAMPTZ(3) NOT NULL, "files" JSONB
);
CREATE TABLE "ActivitySubmissionFile" (
  "id" TEXT PRIMARY KEY, "submissionId" TEXT NOT NULL, "storageProvider" "StorageProvider" NOT NULL,
  "fileKey" TEXT, "fileName" TEXT NOT NULL, "fileSize" BIGINT NOT NULL,
  "mimeType" TEXT NOT NULL, "createdAt" TIMESTAMPTZ(3) NOT NULL
);
CREATE TABLE "ClassActivityAttachment" (
  "id" TEXT PRIMARY KEY, "activityId" TEXT NOT NULL, "storageProvider" "StorageProvider" NOT NULL,
  "fileKey" TEXT, "fileName" TEXT NOT NULL, "fileSize" BIGINT NOT NULL,
  "mimeType" TEXT NOT NULL, "createdAt" TIMESTAMPTZ(3) NOT NULL
);
CREATE TABLE "LmsModule" ("id" TEXT PRIMARY KEY, "classId" TEXT NOT NULL);
CREATE TABLE "LmsActivity" ("id" TEXT PRIMARY KEY, "moduleId" TEXT NOT NULL);
CREATE TABLE "LmsLesson" ("id" TEXT PRIMARY KEY, "activityId" TEXT NOT NULL);
CREATE TABLE "LmsLessonAttachment" (
  "id" TEXT PRIMARY KEY, "lessonId" TEXT NOT NULL, "fileName" VARCHAR(255) NOT NULL,
  "fileKey" VARCHAR(1024), "storageProvider" "StorageProvider" NOT NULL,
  "fileType" VARCHAR(120) NOT NULL, "fileSize" BIGINT NOT NULL, "createdAt" TIMESTAMPTZ(3) NOT NULL
);
CREATE TABLE "ClassChatMessage" (
  "id" TEXT PRIMARY KEY, "subjectId" TEXT NOT NULL, "authorId" TEXT NOT NULL,
  "fileKey" TEXT, "fileName" TEXT, "fileSize" BIGINT, "mimeType" TEXT, "createdAt" TIMESTAMPTZ(3) NOT NULL
);
CREATE TABLE "LmsQuiz" ("id" TEXT PRIMARY KEY, "activityId" TEXT NOT NULL);
CREATE TABLE "LmsQuizAttempt" ("id" TEXT PRIMARY KEY, "quizId" TEXT NOT NULL, "studentId" TEXT NOT NULL);
CREATE TABLE "LmsQuizResponse" (
  "id" TEXT PRIMARY KEY, "attemptId" TEXT NOT NULL, "questionId" TEXT NOT NULL,
  "studentAnswerJson" JSONB, "updatedAt" TIMESTAMPTZ(3) NOT NULL
);

INSERT INTO "Subject" VALUES ('subject-1','school-1','teacher-1');
INSERT INTO "Enrollment" VALUES ('enrollment-1','student-1');
INSERT INTO "ClassActivity" VALUES ('activity-1','subject-1');
INSERT INTO "ActivitySubmission" (
  "id","activityId","enrollmentId","fileKey","fileName","mimeType","fileSize","submittedAt","files"
) VALUES (
  'submission-1','activity-1','enrollment-1',
  'assignments/activity-1/student-1-legacy.pdf','legacy-submission.pdf',
  'application/pdf',1024,CURRENT_TIMESTAMP,'[]'::jsonb
);
INSERT INTO "ActivitySubmissionFile" (
  "id","submissionId","storageProvider","fileKey","fileName","fileSize","mimeType","createdAt"
) VALUES (
  'submission-file-1','submission-1','CLOUDFLARE_R2',
  'assignments/activity-1/student-1-attachment.pdf','attachment.pdf',2048,'application/pdf',CURRENT_TIMESTAMP
), (
  'submission-drive-1','submission-1','GOOGLE_DRIVE',NULL,'drive-file.pdf',4096,'application/pdf',CURRENT_TIMESTAMP
);
INSERT INTO "ClassActivityAttachment" (
  "id","activityId","storageProvider","fileKey","fileName","fileSize","mimeType","createdAt"
) VALUES (
  'activity-material-1','activity-1','CLOUDFLARE_R2',
  'activity-materials/subject-1/teacher-1-material.pdf','material.pdf',3072,'application/pdf',CURRENT_TIMESTAMP
), (
  'activity-image-1','activity-1','CLOUDFLARE_R2',
  'content-images/activity/subject-1/teacher-1/image-1','inline.png',512,'image/png',CURRENT_TIMESTAMP
);
INSERT INTO "LmsModule" VALUES ('module-1','subject-1');
INSERT INTO "LmsActivity" VALUES ('lesson-activity-1','module-1'), ('quiz-activity-1','module-1');
INSERT INTO "LmsLesson" VALUES ('lesson-1','lesson-activity-1');
INSERT INTO "LmsLessonAttachment" (
  "id","lessonId","fileName","fileKey","storageProvider","fileType","fileSize","createdAt"
) VALUES (
  'lesson-file-1','lesson-1','lesson.pdf','lms-lessons/subject-1/teacher-1-lesson.pdf',
  'CLOUDFLARE_R2','application/pdf',6144,CURRENT_TIMESTAMP
), (
  'lesson-image-1','lesson-1','inline.png','content-images/lms/subject-1/teacher-1/image-2',
  'CLOUDFLARE_R2','image/png',768,CURRENT_TIMESTAMP
);
INSERT INTO "ClassChatMessage" (
  "id","subjectId","authorId","fileKey","fileName","fileSize","mimeType","createdAt"
) VALUES (
  'chat-1','subject-1','teacher-1','class-chat-messages/subject-1/teacher-1/chat.pdf',
  'chat.pdf',8192,'application/pdf',CURRENT_TIMESTAMP
);
INSERT INTO "LmsQuiz" VALUES ('quiz-1','quiz-activity-1');
INSERT INTO "LmsQuizAttempt" VALUES ('attempt-1','quiz-1','student-1');
INSERT INTO "LmsQuizResponse" ("id","attemptId","questionId","studentAnswerJson","updatedAt")
VALUES (
  'response-1','attempt-1','question-1',
  jsonb_build_object('attachments', jsonb_build_array(
    jsonb_build_object('fileKey','quiz-responses/quiz-1/attempt-1/student-1/essay.pdf',
      'fileName','essay.pdf','fileSize',9216,'mimeType','application/pdf'),
    jsonb_build_object('fileKey','drive://not-an-r2-key',
      'fileName','drive.pdf','fileSize',10240,'mimeType','application/pdf')
  )),
  CURRENT_TIMESTAMP
);

${migration}

DO $r2_intent_backfill$
DECLARE total_rows INTEGER;
BEGIN
  SELECT COUNT(*) INTO total_rows FROM "R2UploadIntent";
  IF total_rows <> 8 THEN
    RAISE EXCEPTION 'Expected 8 legacy R2 upload intents, found %', total_rows;
  END IF;
  IF EXISTS (
    SELECT 1 FROM "R2UploadIntent"
    WHERE NOT "isLegacy" OR "status" <> 'COMMITTED'
       OR "bucketName" IS NOT NULL OR "storageEndpoint" IS NOT NULL
  ) THEN
    RAISE EXCEPTION 'Legacy rows must be committed, marked legacy and remain unpinned';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM "R2UploadIntent"
    WHERE "fileKey" = 'assignments/activity-1/student-1-legacy.pdf'
      AND "purpose" = 'STUDENT_SUBMISSION' AND "schoolId" = 'school-1'
      AND "actorId" = 'student-1' AND "scopeId" = 'activity-1' AND "expectedBytes" = 1024
  ) THEN
    RAISE EXCEPTION 'Legacy assignment submission was not backfilled accurately';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM "R2UploadIntent"
    WHERE "fileKey" = 'content-images/activity/subject-1/teacher-1/image-1'
      AND "purpose" = 'CONTENT_IMAGE' AND "contextId" = 'CLASS_ACTIVITY'
  ) THEN
    RAISE EXCEPTION 'Class activity inline image context was not backfilled accurately';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM "R2UploadIntent"
    WHERE "fileKey" = 'content-images/lms/subject-1/teacher-1/image-2'
      AND "purpose" = 'CONTENT_IMAGE' AND "contextId" = 'LMS_LESSON'
  ) THEN
    RAISE EXCEPTION 'LMS inline image context was not backfilled accurately';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM "R2UploadIntent"
    WHERE "fileKey" = 'quiz-responses/quiz-1/attempt-1/student-1/essay.pdf'
      AND "purpose" = 'QUIZ_RESPONSE_ATTACHMENT'
      AND "scopeId" = 'attempt-1' AND "contextId" = 'question-1'
  ) THEN
    RAISE EXCEPTION 'Quiz JSON attachment was not backfilled accurately';
  END IF;
  IF EXISTS (SELECT 1 FROM "R2UploadIntent" WHERE "fileKey" = 'drive://not-an-r2-key') THEN
    RAISE EXCEPTION 'Non-R2 quiz attachment was incorrectly backfilled';
  END IF;
END
$r2_intent_backfill$;
ROLLBACK;
SELECT 'PASS';
`;

const result = spawnSync("docker", [
  "exec", "-i", containerId, "psql", "-X", "-qAt", "-v", "ON_ERROR_STOP=1",
  "-U", "saga_ci", "-d", "saga_security_ci"
], { input: sql, encoding: "utf8", timeout: 30_000 });
if (result.error) throw result.error;
assert.equal(result.status, 0, `Isolated PostgreSQL R2 migration validation failed.\n${result.stderr || result.stdout}`);
assert.equal(result.stdout.trim(), "PASS", "PostgreSQL validation did not emit its PASS marker.");
console.log("PASS: R2 upload-intent migration backfills all existing reference families without pinning legacy destinations.");
