-- SAGA Portal Chat interaction foundation. Backfill the owning class tenant and
-- fail closed rather than silently relinking cross-school messages/read receipts.
BEGIN;
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM "ClassChatMessage" m
    JOIN "Subject" s ON s."id" = m."subjectId"
    JOIN "User" u ON u."id" = m."authorId"
    WHERE s."schoolId" <> u."schoolId"
  ) THEN
    RAISE EXCEPTION 'Portal Chat migration preflight failed: message author belongs to a different school than its class';
  END IF;
  IF EXISTS (
    SELECT 1 FROM "ClassChatReadReceipt" r
    JOIN "Subject" s ON s."id" = r."subjectId"
    JOIN "User" u ON u."id" = r."userId"
    WHERE s."schoolId" <> u."schoolId"
  ) THEN
    RAISE EXCEPTION 'Portal Chat migration preflight failed: read receipt user belongs to a different school than its class';
  END IF;
END $$;
ALTER TABLE "ClassChatMessage" ADD COLUMN "schoolId" TEXT;
UPDATE "ClassChatMessage" m SET "schoolId" = s."schoolId" FROM "Subject" s WHERE s."id" = m."subjectId";
ALTER TABLE "ClassChatMessage" ALTER COLUMN "schoolId" SET NOT NULL;
ALTER TABLE "ClassChatMessage" ADD COLUMN "replyToMessageId" TEXT, ADD COLUMN "editedAt" TIMESTAMP(3), ADD COLUMN "deletedAt" TIMESTAMP(3);
ALTER TABLE "ClassChatReadReceipt" ADD COLUMN "schoolId" TEXT;
UPDATE "ClassChatReadReceipt" r SET "schoolId" = s."schoolId" FROM "Subject" s WHERE s."id" = r."subjectId";
ALTER TABLE "ClassChatReadReceipt" ALTER COLUMN "schoolId" SET NOT NULL;

ALTER TABLE "ClassChatMessage" DROP CONSTRAINT "ClassChatMessage_subjectId_fkey";
ALTER TABLE "ClassChatMessage" DROP CONSTRAINT "ClassChatMessage_authorId_fkey";
ALTER TABLE "ClassChatReadReceipt" DROP CONSTRAINT "ClassChatReadReceipt_subjectId_fkey";
ALTER TABLE "ClassChatReadReceipt" DROP CONSTRAINT "ClassChatReadReceipt_userId_fkey";

CREATE UNIQUE INDEX "ClassChatMessage_schoolId_subjectId_id_key" ON "ClassChatMessage"("schoolId", "subjectId", "id");
CREATE INDEX "ClassChatMessage_schoolId_subjectId_createdAt_idx" ON "ClassChatMessage"("schoolId", "subjectId", "createdAt");
CREATE INDEX "ClassChatMessage_subjectId_replyToMessageId_idx" ON "ClassChatMessage"("subjectId", "replyToMessageId");
CREATE INDEX "ClassChatReadReceipt_schoolId_subjectId_lastReadAt_idx" ON "ClassChatReadReceipt"("schoolId", "subjectId", "lastReadAt");

ALTER TABLE "ClassChatMessage" ADD CONSTRAINT "ClassChatMessage_schoolId_subjectId_fkey"
  FOREIGN KEY ("schoolId", "subjectId") REFERENCES "Subject"("schoolId", "id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ClassChatMessage" ADD CONSTRAINT "ClassChatMessage_schoolId_authorId_fkey"
  FOREIGN KEY ("schoolId", "authorId") REFERENCES "User"("schoolId", "id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ClassChatMessage" ADD CONSTRAINT "ClassChatMessage_replyToMessage_fkey"
  FOREIGN KEY ("schoolId", "subjectId", "replyToMessageId")
  REFERENCES "ClassChatMessage"("schoolId", "subjectId", "id") ON DELETE NO ACTION ON UPDATE CASCADE;

ALTER TABLE "ClassChatReadReceipt" ADD CONSTRAINT "ClassChatReadReceipt_schoolId_subjectId_fkey"
  FOREIGN KEY ("schoolId", "subjectId") REFERENCES "Subject"("schoolId", "id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ClassChatReadReceipt" ADD CONSTRAINT "ClassChatReadReceipt_schoolId_userId_fkey"
  FOREIGN KEY ("schoolId", "userId") REFERENCES "User"("schoolId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "ClassChatMessageReaction" (
  "id" TEXT NOT NULL, "schoolId" TEXT NOT NULL, "subjectId" TEXT NOT NULL,
  "messageId" TEXT NOT NULL, "userId" TEXT NOT NULL, "emoji" VARCHAR(16) NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "ClassChatMessageReaction_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "ClassChatMessageReaction_schoolId_subjectId_messageId_userId_key"
  ON "ClassChatMessageReaction"("schoolId", "subjectId", "messageId", "userId");
CREATE INDEX "ClassChatMessageReaction_schoolId_subjectId_messageId_idx"
  ON "ClassChatMessageReaction"("schoolId", "subjectId", "messageId");
CREATE INDEX "ClassChatMessageReaction_schoolId_userId_createdAt_idx"
  ON "ClassChatMessageReaction"("schoolId", "userId", "createdAt");
ALTER TABLE "ClassChatMessageReaction" ADD CONSTRAINT "ClassChatMessageReaction_message_fkey"
  FOREIGN KEY ("schoolId", "subjectId", "messageId") REFERENCES "ClassChatMessage"("schoolId", "subjectId", "id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ClassChatMessageReaction" ADD CONSTRAINT "ClassChatMessageReaction_user_fkey"
  FOREIGN KEY ("schoolId", "userId") REFERENCES "User"("schoolId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "ClassChatMessagePin" (
  "id" TEXT NOT NULL, "schoolId" TEXT NOT NULL, "subjectId" TEXT NOT NULL,
  "messageId" TEXT NOT NULL, "pinnedById" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "ClassChatMessagePin_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "ClassChatMessagePin_schoolId_subjectId_messageId_key"
  ON "ClassChatMessagePin"("schoolId", "subjectId", "messageId");
CREATE INDEX "ClassChatMessagePin_schoolId_subjectId_createdAt_idx"
  ON "ClassChatMessagePin"("schoolId", "subjectId", "createdAt");
CREATE INDEX "ClassChatMessagePin_schoolId_pinnedById_createdAt_idx"
  ON "ClassChatMessagePin"("schoolId", "pinnedById", "createdAt");
ALTER TABLE "ClassChatMessagePin" ADD CONSTRAINT "ClassChatMessagePin_message_fkey"
  FOREIGN KEY ("schoolId", "subjectId", "messageId") REFERENCES "ClassChatMessage"("schoolId", "subjectId", "id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ClassChatMessagePin" ADD CONSTRAINT "ClassChatMessagePin_pinnedBy_fkey"
  FOREIGN KEY ("schoolId", "pinnedById") REFERENCES "User"("schoolId", "id") ON DELETE CASCADE ON UPDATE CASCADE;
COMMIT;
