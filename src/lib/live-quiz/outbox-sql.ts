export const LIVE_QUIZ_OUTBOX_CLAIM_SQL = `
WITH due AS (
  SELECT outbox."id"
  FROM "LmsLiveQuizOutbox" AS outbox
  WHERE outbox."publishedAt" IS NULL
    AND outbox."deadAt" IS NULL
    AND outbox."availableAt" <= NOW()
    AND (outbox."claimedAt" IS NULL OR outbox."claimedAt" < $3)
  ORDER BY outbox."availableAt" ASC, outbox."createdAt" ASC
  LIMIT $1
  FOR UPDATE SKIP LOCKED
)
UPDATE "LmsLiveQuizOutbox" AS outbox
SET "claimedAt" = NOW(),
    "claimToken" = $2,
    "attemptCount" = outbox."attemptCount" + 1
FROM due, "LmsLiveQuizSession" AS liveSession
WHERE outbox."id" = due."id"
  AND liveSession."id" = outbox."sessionId"
RETURNING
  outbox."id",
  outbox."sessionId",
  outbox."sequence",
  outbox."attemptCount",
  liveSession."schoolId";
`;

export const LIVE_QUIZ_OUTBOX_CLAIM_FOR_SCHOOL_SQL = `
WITH due AS (
  SELECT outbox."id"
  FROM "LmsLiveQuizOutbox" AS outbox
  INNER JOIN "LmsLiveQuizSession" AS liveSession
    ON liveSession."id" = outbox."sessionId"
  WHERE liveSession."schoolId" = $4
    AND outbox."publishedAt" IS NULL
    AND outbox."deadAt" IS NULL
    AND outbox."availableAt" <= NOW()
    AND (outbox."claimedAt" IS NULL OR outbox."claimedAt" < $3)
  ORDER BY outbox."availableAt" ASC, outbox."createdAt" ASC
  LIMIT $1
  FOR UPDATE OF outbox SKIP LOCKED
)
UPDATE "LmsLiveQuizOutbox" AS outbox
SET "claimedAt" = NOW(),
    "claimToken" = $2,
    "attemptCount" = outbox."attemptCount" + 1
FROM due, "LmsLiveQuizSession" AS liveSession
WHERE outbox."id" = due."id"
  AND liveSession."id" = outbox."sessionId"
  AND liveSession."schoolId" = $4
RETURNING
  outbox."id",
  outbox."sessionId",
  outbox."sequence",
  outbox."attemptCount",
  liveSession."schoolId";
`;

export const LIVE_QUIZ_OUTBOX_MARK_PUBLISHED_SQL = `
UPDATE "LmsLiveQuizOutbox"
SET "publishedAt" = $3,
    "claimedAt" = NULL,
    "claimToken" = NULL,
    "lastErrorCode" = NULL
WHERE "id" = $1
  AND "claimToken" = $2
  AND "publishedAt" IS NULL;
`;

export const LIVE_QUIZ_OUTBOX_MARK_PUBLISHED_FOR_SCHOOL_SQL = `
UPDATE "LmsLiveQuizOutbox"
SET "publishedAt" = $3,
    "claimedAt" = NULL,
    "claimToken" = NULL,
    "lastErrorCode" = NULL
WHERE "id" = $1
  AND "claimToken" = $2
  AND "publishedAt" IS NULL
  AND EXISTS (
    SELECT 1
    FROM "LmsLiveQuizSession" AS liveSession
    WHERE liveSession."id" = "LmsLiveQuizOutbox"."sessionId"
      AND liveSession."schoolId" = $4
  );
`;

export const LIVE_QUIZ_OUTBOX_SCHEDULE_RETRY_SQL = `
UPDATE "LmsLiveQuizOutbox"
SET "availableAt" = $3,
    "claimedAt" = NULL,
    "claimToken" = NULL,
    "lastErrorCode" = $4,
    "deadAt" = $5
WHERE "id" = $1
  AND "claimToken" = $2
  AND "publishedAt" IS NULL;
`;
export const LIVE_QUIZ_OUTBOX_SCHEDULE_RETRY_FOR_SCHOOL_SQL = `
UPDATE "LmsLiveQuizOutbox"
SET "availableAt" = $3,
    "claimedAt" = NULL,
    "claimToken" = NULL,
    "lastErrorCode" = $4,
    "deadAt" = $5
WHERE "id" = $1
  AND "claimToken" = $2
  AND "publishedAt" IS NULL
  AND EXISTS (
    SELECT 1
    FROM "LmsLiveQuizSession" AS liveSession
    WHERE liveSession."id" = "LmsLiveQuizOutbox"."sessionId"
      AND liveSession."schoolId" = $6
  );
`;

export const LIVE_QUIZ_OUTBOX_CLEANUP_SQL = `
WITH expired AS (
  SELECT "id"
  FROM "LmsLiveQuizOutbox"
  WHERE "publishedAt" IS NOT NULL
    AND "publishedAt" < $1
  ORDER BY "publishedAt" ASC
  LIMIT $2
)
DELETE FROM "LmsLiveQuizOutbox" AS outbox
USING expired
WHERE outbox."id" = expired."id";
`;

export const LIVE_QUIZ_OUTBOX_DEAD_COUNT_SQL = `
SELECT COUNT(*)::int AS "count"
FROM "LmsLiveQuizOutbox"
WHERE "deadAt" IS NOT NULL;
`;
