CREATE TABLE "GoogleChatStudentConnection" (
  "id" TEXT NOT NULL,
  "schoolId" TEXT NOT NULL,
  "studentId" TEXT NOT NULL,
  "googleSubject" TEXT NOT NULL,
  "googleEmail" TEXT NOT NULL,
  "encryptedAccessToken" TEXT NOT NULL,
  "encryptedRefreshToken" TEXT NOT NULL,
  "accessTokenExpiresAt" TIMESTAMP(3) NOT NULL,
  "scopes" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "GoogleChatStudentConnection_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "GoogleChatStudentConnection_schoolId_studentId_key"
  ON "GoogleChatStudentConnection"("schoolId", "studentId");
CREATE INDEX "GoogleChatStudentConnection_schoolId_googleEmail_idx"
  ON "GoogleChatStudentConnection"("schoolId", "googleEmail");

ALTER TABLE "GoogleChatStudentConnection"
  ADD CONSTRAINT "GoogleChatStudentConnection_schoolId_fkey"
  FOREIGN KEY ("schoolId") REFERENCES "School"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "GoogleChatStudentConnection"
  ADD CONSTRAINT "GoogleChatStudentConnection_studentId_fkey"
  FOREIGN KEY ("studentId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
