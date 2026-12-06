CREATE TABLE "ClassChatMessage" (
    "id" TEXT NOT NULL,
    "subjectId" TEXT NOT NULL,
    "authorId" TEXT NOT NULL,
    "text" TEXT NOT NULL DEFAULT '',
    "fileKey" TEXT,
    "fileName" TEXT,
    "fileSize" BIGINT,
    "mimeType" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "ClassChatMessage_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "ClassChatReadReceipt" (
    "id" TEXT NOT NULL,
    "subjectId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "lastReadAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "ClassChatReadReceipt_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "ClassChatMessage_fileKey_key" ON "ClassChatMessage"("fileKey");
CREATE INDEX "ClassChatMessage_subjectId_createdAt_idx" ON "ClassChatMessage"("subjectId", "createdAt");
CREATE INDEX "ClassChatMessage_authorId_createdAt_idx" ON "ClassChatMessage"("authorId", "createdAt");
CREATE UNIQUE INDEX "ClassChatReadReceipt_subjectId_userId_key" ON "ClassChatReadReceipt"("subjectId", "userId");
CREATE INDEX "ClassChatReadReceipt_userId_lastReadAt_idx" ON "ClassChatReadReceipt"("userId", "lastReadAt");

ALTER TABLE "ClassChatMessage"
  ADD CONSTRAINT "ClassChatMessage_subjectId_fkey"
  FOREIGN KEY ("subjectId") REFERENCES "Subject"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ClassChatMessage"
  ADD CONSTRAINT "ClassChatMessage_authorId_fkey"
  FOREIGN KEY ("authorId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "ClassChatReadReceipt"
  ADD CONSTRAINT "ClassChatReadReceipt_subjectId_fkey"
  FOREIGN KEY ("subjectId") REFERENCES "Subject"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ClassChatReadReceipt"
  ADD CONSTRAINT "ClassChatReadReceipt_userId_fkey"
  FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
