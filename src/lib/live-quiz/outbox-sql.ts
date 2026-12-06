export const LIVE_QUIZ_OUTBOX_CLAIM_SQL = `
WITH due AS (
  SELECT outbox."id"
  FROM "LmsLiveQuizOutbox" AS outbox
  WHERE outbox."publishedAt" IS NULL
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

export const LIVE_QUIZ_OUTBOX_SCHEDULE_RETRY_SQL = `
UPDATE "LmsLiveQuizOutbox"
SET "availableAt" = $3,
    "claimedAt" = NULL,
    "claimToken" = NULL,
    "lastErrorCode" = $4
WHERE "id" = $1
  AND "claimToken" = $2
  AND "publishedAt" IS NULL;
`;