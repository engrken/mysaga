CREATE TABLE "R2UploadIntent" (
  "id" TEXT NOT NULL,
  "schoolId" VARCHAR(128),
  "actorId" VARCHAR(128),
  "purpose" VARCHAR(48) NOT NULL,
  "scopeId" VARCHAR(128),
  "contextId" VARCHAR(128),
  "bucketName" VARCHAR(255),
  "storageEndpoint" VARCHAR(512),
  "fileKey" VARCHAR(1024) NOT NULL,
  "fileName" VARCHAR(180) NOT NULL,
  "expectedMimeType" VARCHAR(255) NOT NULL,
  "expectedBytes" BIGINT NOT NULL,
  "status" VARCHAR(24) NOT NULL DEFAULT 'PENDING',
  "isLegacy" BOOLEAN NOT NULL DEFAULT false,
  "uploadExpiresAt" TIMESTAMPTZ(3),
  "cleanupAfter" TIMESTAMPTZ(3),
  "committedAt" TIMESTAMPTZ(3),
  "deletingAt" TIMESTAMPTZ(3),
  "deletedAt" TIMESTAMPTZ(3),
  "lastCheckedAt" TIMESTAMPTZ(3),
  "deleteAttempts" INTEGER NOT NULL DEFAULT 0,
  "lastError" VARCHAR(500),
  "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "R2UploadIntent_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "R2UploadIntent_status_check"
    CHECK ("status" IN ('PENDING','COMMITTED','DELETE_PENDING','DELETING','DELETED','MANUAL_REVIEW')),
  CONSTRAINT "R2UploadIntent_expected_bytes_check" CHECK ("expectedBytes" >= 0)
);

CREATE UNIQUE INDEX "R2UploadIntent_fileKey_key" ON "R2UploadIntent"("fileKey");
CREATE INDEX "R2UploadIntent_cleanup_idx"
  ON "R2UploadIntent"("status", "cleanupAfter", "createdAt");
CREATE INDEX "R2UploadIntent_tenant_actor_idx"
  ON "R2UploadIntent"("schoolId", "actorId", "status");
CREATE INDEX "R2UploadIntent_scope_purpose_idx"
  ON "R2UploadIntent"("scopeId", "purpose");

-- Preserve existing object references, but do not guess which bucket/endpoint
-- currently contains them. Legacy entries require explicit destination review.
INSERT INTO "R2UploadIntent" (
  "id","schoolId","actorId","purpose","scopeId","contextId",
  "fileKey","fileName","expectedMimeType","expectedBytes","status","isLegacy",
  "committedAt","createdAt","updatedAt"
)
SELECT
  'legacy_' || md5(s."fileKey"), subj."schoolId", e."studentUserId", 'STUDENT_SUBMISSION', a."id", NULL,
  s."fileKey", left(coalesce(s."fileName",'legacy submission file'),180),
  coalesce(s."mimeType",'application/octet-stream'), greatest(coalesce(s."fileSize",0),0)::bigint,
  'COMMITTED', true, s."submittedAt", s."submittedAt", CURRENT_TIMESTAMP
FROM "ActivitySubmission" s
JOIN "ClassActivity" a ON a."id" = s."activityId"
JOIN "Subject" subj ON subj."id" = a."subjectId"
JOIN "Enrollment" e ON e."id" = s."enrollmentId"
WHERE s."fileKey" IS NOT NULL AND s."fileKey" LIKE 'assignments/%'
ON CONFLICT ("fileKey") DO NOTHING;

INSERT INTO "R2UploadIntent" (
  "id","schoolId","actorId","purpose","scopeId","contextId",
  "fileKey","fileName","expectedMimeType","expectedBytes","status","isLegacy",
  "committedAt","createdAt","updatedAt"
)
SELECT
  'legacy_' || md5(f."fileKey"), subj."schoolId", e."studentUserId", 'STUDENT_SUBMISSION', a."id", NULL,
  f."fileKey", left(f."fileName",180), f."mimeType", greatest(f."fileSize",0),
  'COMMITTED', true, f."createdAt", f."createdAt", CURRENT_TIMESTAMP
FROM "ActivitySubmissionFile" f
JOIN "ActivitySubmission" s ON s."id" = f."submissionId"
JOIN "ClassActivity" a ON a."id" = s."activityId"
JOIN "Subject" subj ON subj."id" = a."subjectId"
JOIN "Enrollment" e ON e."id" = s."enrollmentId"
WHERE f."fileKey" IS NOT NULL AND f."storageProvider"::text = 'CLOUDFLARE_R2'
ON CONFLICT ("fileKey") DO NOTHING;

INSERT INTO "R2UploadIntent" (
  "id","schoolId","actorId","purpose","scopeId","contextId",
  "fileKey","fileName","expectedMimeType","expectedBytes","status","isLegacy",
  "committedAt","createdAt","updatedAt"
)
SELECT
  'legacy_' || md5(f."fileKey"), subj."schoolId", subj."teacherId",
  CASE WHEN f."fileKey" LIKE 'content-images/activity/%' THEN 'CONTENT_IMAGE' ELSE 'TEACHER_ACTIVITY_ATTACHMENT' END,
  subj."id",
  CASE WHEN f."fileKey" LIKE 'content-images/activity/%' THEN 'CLASS_ACTIVITY' ELSE NULL END,
  f."fileKey", left(f."fileName",180), f."mimeType", greatest(f."fileSize",0),
  'COMMITTED', true, f."createdAt", f."createdAt", CURRENT_TIMESTAMP
FROM "ClassActivityAttachment" f
JOIN "ClassActivity" a ON a."id" = f."activityId"
JOIN "Subject" subj ON subj."id" = a."subjectId"
WHERE f."fileKey" IS NOT NULL AND f."storageProvider"::text = 'CLOUDFLARE_R2'
ON CONFLICT ("fileKey") DO NOTHING;

INSERT INTO "R2UploadIntent" (
  "id","schoolId","actorId","purpose","scopeId","contextId",
  "fileKey","fileName","expectedMimeType","expectedBytes","status","isLegacy",
  "committedAt","createdAt","updatedAt"
)
SELECT
  'legacy_' || md5(f."fileKey"), subj."schoolId", subj."teacherId",
  CASE WHEN f."fileKey" LIKE 'content-images/lms/%' THEN 'CONTENT_IMAGE' ELSE 'LMS_LESSON_ATTACHMENT' END,
  subj."id",
  CASE WHEN f."fileKey" LIKE 'content-images/lms/%' THEN 'LMS_LESSON' ELSE NULL END,
  f."fileKey", left(f."fileName",180), f."fileType", greatest(f."fileSize",0),
  'COMMITTED', true, f."createdAt", f."createdAt", CURRENT_TIMESTAMP
FROM "LmsLessonAttachment" f
JOIN "LmsLesson" l ON l."id" = f."lessonId"
JOIN "LmsActivity" a ON a."id" = l."activityId"
JOIN "LmsModule" m ON m."id" = a."moduleId"
JOIN "Subject" subj ON subj."id" = m."classId"
WHERE f."fileKey" IS NOT NULL AND f."storageProvider"::text = 'CLOUDFLARE_R2'
ON CONFLICT ("fileKey") DO NOTHING;

INSERT INTO "R2UploadIntent" (
  "id","schoolId","actorId","purpose","scopeId","contextId",
  "fileKey","fileName","expectedMimeType","expectedBytes","status","isLegacy",
  "committedAt","createdAt","updatedAt"
)
SELECT
  'legacy_' || md5(m."fileKey"), subj."schoolId", m."authorId", 'CLASS_CHAT_ATTACHMENT', subj."id", NULL,
  m."fileKey", left(coalesce(m."fileName",'legacy class chat file'),180),
  coalesce(m."mimeType",'application/octet-stream'), greatest(coalesce(m."fileSize",0),0)::bigint,
  'COMMITTED', true, m."createdAt", m."createdAt", CURRENT_TIMESTAMP
FROM "ClassChatMessage" m
JOIN "Subject" subj ON subj."id" = m."subjectId"
WHERE m."fileKey" IS NOT NULL
ON CONFLICT ("fileKey") DO NOTHING;

INSERT INTO "R2UploadIntent" (
  "id","schoolId","actorId","purpose","scopeId","contextId",
  "fileKey","fileName","expectedMimeType","expectedBytes","status","isLegacy",
  "committedAt","createdAt","updatedAt"
)
SELECT
  'legacy_' || md5(att->>'fileKey'), subj."schoolId", attempt."studentId", 'QUIZ_RESPONSE_ATTACHMENT',
  attempt."id", response."questionId",
  att->>'fileKey', left(coalesce(att->>'fileName','legacy quiz response file'),180),
  coalesce(att->>'mimeType','application/octet-stream'),
  CASE WHEN coalesce(att->>'fileSize','') ~ '^[0-9]+$' THEN (att->>'fileSize')::bigint ELSE 0 END,
  'COMMITTED', true, response."updatedAt", response."updatedAt", CURRENT_TIMESTAMP
FROM "LmsQuizResponse" response
JOIN "LmsQuizAttempt" attempt ON attempt."id" = response."attemptId"
JOIN "LmsQuiz" quiz ON quiz."id" = attempt."quizId"
JOIN "LmsActivity" activity ON activity."id" = quiz."activityId"
JOIN "LmsModule" module ON module."id" = activity."moduleId"
JOIN "Subject" subj ON subj."id" = module."classId"
CROSS JOIN LATERAL jsonb_array_elements(
  CASE WHEN jsonb_typeof(response."studentAnswerJson"->'attachments') = 'array'
    THEN response."studentAnswerJson"->'attachments'
    ELSE '[]'::jsonb END
) AS attachment(att)
WHERE jsonb_typeof(att) = 'object'
  AND coalesce(att->>'fileKey','') <> ''
  AND att->>'fileKey' LIKE 'quiz-responses/%'
ON CONFLICT ("fileKey") DO NOTHING;
