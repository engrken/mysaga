import { randomBytes } from "node:crypto";
import { SignJWT, jwtVerify } from "jose";
import type { Prisma } from "@/generated/prisma/client";
import { prisma } from "@/lib/prisma";
import { withSchoolContextTransaction } from "@/lib/tenant-context";
import { decryptGoogleToken, encryptGoogleToken } from "@/lib/google-chat";
import { googleDriveRequest } from "@/lib/google-drive";
import { readGoogleOAuthReturnTarget, type GoogleOAuthReturnTarget } from "@/lib/google-oauth-return";

const DRIVE_SCOPE = "https://www.googleapis.com/auth/drive.file";
const IDENTITY_SCOPES = ["openid", "https://www.googleapis.com/auth/userinfo.email"];

function requiredEnv(name: string) {
  const value = process.env[name]?.trim();
  if (!value) throw new Error("Missing " + name + " configuration.");
  return value;
}

function oauthKey() {
  const secret = requiredEnv("AUTH_SECRET");
  if (secret.length < 32) throw new Error("AUTH_SECRET must contain at least 32 characters.");
  return new TextEncoder().encode(secret);
}

export type GoogleDriveStudentConnectionRecord = {
  id: string;
  schoolId: string;
  studentId: string;
  googleSubject: string;
  googleEmail: string;
  encryptedAccessToken: string;
  encryptedRefreshToken: string;
  accessTokenExpiresAt: Date;
};

export async function createGoogleDriveStudentOAuthUrl(
  student: { id: string; schoolId: string },
  returnTarget: GoogleOAuthReturnTarget
) {
  const state = await new SignJWT({
    uid: student.id,
    sid: student.schoolId,
    purpose: "google-drive-student-oauth",
    ...returnTarget
  })
    .setProtectedHeader({ alg: "HS256" })
    .setIssuedAt()
    .setExpirationTime("10m")
    .setJti(randomBytes(16).toString("hex"))
    .sign(oauthKey());

  const url = new URL("https://accounts.google.com/o/oauth2/v2/auth");
  url.search = new URLSearchParams({
    client_id: requiredEnv("GOOGLE_CLIENT_ID"),
    redirect_uri: requiredEnv("GOOGLE_REDIRECT_URI"),
    response_type: "code",
    scope: [...IDENTITY_SCOPES, DRIVE_SCOPE].join(" "),
    access_type: "offline",
    prompt: "consent",
    include_granted_scopes: "false",
    state
  }).toString();
  return url.toString();
}

async function findActiveStudentForGoogleDrive(
  transaction: Prisma.TransactionClient,
  studentId: string,
  schoolId: string
) {
  const lockedUsers = await transaction.$queryRaw<Array<{ id: string }>>`
    SELECT "id"
    FROM "User"
    WHERE "id" = ${studentId}
      AND "schoolId" = ${schoolId}
      AND "role" = 'STUDENT'
      AND "disabledAt" IS NULL
      AND "emailVerifiedAt" IS NOT NULL
    FOR SHARE
  `;
  if (lockedUsers.length !== 1) return null;

  const student = await transaction.user.findFirst({
    where: {
      id: studentId,
      schoolId,
      role: "STUDENT",
      disabledAt: null,
      emailVerifiedAt: { not: null }
    },
    select: { id: true, schoolId: true, studentNumber: true }
  });
  if (!student) return null;

  const schools = await transaction.$queryRaw<Array<{
    isActive: boolean;
    subscriptionStatus: string;
    subscriptionExpiresAt: Date | null;
  }>>`
    SELECT "isActive", "subscriptionStatus", "subscriptionExpiresAt"
    FROM "School"
    WHERE "id" = ${schoolId}
    FOR SHARE
  `;
  const school = schools[0];
  const now = new Date();
  if (!school || !school.isActive || school.subscriptionStatus !== "ACTIVE" ||
      (school.subscriptionExpiresAt && school.subscriptionExpiresAt <= now)) return null;

  if (student.studentNumber) {
    const removal = await transaction.studentSchoolRemoval.findFirst({
      where: { schoolId, studentNumber: student.studentNumber, restoredAt: null },
      select: { id: true }
    });
    if (removal) return null;
  }

  return student;
}

async function verifyGoogleDriveStudentOAuthState(state: string) {
  const { payload } = await jwtVerify(state, oauthKey(), { algorithms: ["HS256"] });
  if (
    payload.purpose !== "google-drive-student-oauth" ||
    typeof payload.uid !== "string" ||
    typeof payload.sid !== "string"
  ) throw new Error("Invalid student Google Drive authorization state.");
  return {
    payload,
    ...readGoogleOAuthReturnTarget(payload, new URL(requiredEnv("GOOGLE_REDIRECT_URI")).origin)
  };
}

export async function getGoogleDriveStudentOAuthReturnTarget(state: string) {
  const { returnOrigin, returnTo } = await verifyGoogleDriveStudentOAuthState(state);
  return { returnOrigin, returnTo };
}

export async function completeGoogleDriveStudentOAuth(code: string, state: string) {
  const stateData = await verifyGoogleDriveStudentOAuthState(state);
  const { payload } = stateData;
  const studentId = payload.uid as string;
  const schoolId = payload.sid as string;

  // Preflight before exchanging the provider code, then repeat the same
  // authority check in the transaction that persists the connection.
  const candidate = await withSchoolContextTransaction(
    schoolId,
    transaction => findActiveStudentForGoogleDrive(transaction, studentId, schoolId)
  );
  if (!candidate) throw new Error("The verified student account is no longer available.");

  const response = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      code,
      client_id: requiredEnv("GOOGLE_CLIENT_ID"),
      client_secret: requiredEnv("GOOGLE_CLIENT_SECRET"),
      redirect_uri: requiredEnv("GOOGLE_REDIRECT_URI"),
      grant_type: "authorization_code"
    }),
    cache: "no-store"
  });
  const tokens = await response.json().catch(() => null) as null | {
    access_token?: string; refresh_token?: string; expires_in?: number; scope?: string;
  };
  if (!response.ok || !tokens?.access_token) throw new Error("Google authorization did not return the required Drive access.");
  const scopes = new Set((tokens.scope || [...IDENTITY_SCOPES, DRIVE_SCOPE].join(" ")).split(/\s+/));
  if (!scopes.has(DRIVE_SCOPE)) throw new Error("Google did not grant the Drive file permission.");

  const identityResponse = await fetch("https://openidconnect.googleapis.com/v1/userinfo", {
    headers: { Authorization: "Bearer " + tokens.access_token },
    cache: "no-store"
  });
  const identity = await identityResponse.json().catch(() => null) as null | {
    sub?: string; email?: string; email_verified?: boolean;
  };
  if (!identityResponse.ok || !identity?.sub || !identity.email || identity.email_verified !== true) {
    throw new Error("Google did not return a verified email address for this Drive account.");
  }

  const student = await withSchoolContextTransaction(schoolId, async transaction => {
    // Serialize concurrent attempts to attach different Google accounts to
    // the same student. The lock is transaction-scoped and keyed by tenant.
    await transaction.$queryRaw`
      SELECT pg_advisory_xact_lock(
        hashtextextended(${"google-drive-student-oauth:" + schoolId + ":" + studentId}, 0)
      )
    `;

    const currentStudent = await findActiveStudentForGoogleDrive(transaction, studentId, schoolId);
    if (!currentStudent) throw new Error("The verified student account is no longer available.");

    const existing = await transaction.googleDriveStudentConnection.findUnique({
      where: { schoolId_studentId: { schoolId, studentId } },
      select: { encryptedRefreshToken: true, googleSubject: true }
    });
    if (existing && existing.googleSubject !== identity.sub) {
      throw new Error("Disconnect the previously linked student Drive account before connecting another Google account.");
    }
    if (!tokens.refresh_token && !existing) {
      throw new Error("Google did not grant offline Drive access. Reconnect and approve the requested access.");
    }

    const encryptedAccessToken = encryptGoogleToken(tokens.access_token!);
    const encryptedRefreshToken = tokens.refresh_token
      ? encryptGoogleToken(tokens.refresh_token)
      : existing!.encryptedRefreshToken;
    const accessTokenExpiresAt = new Date(
      Date.now() + Math.max(60, tokens.expires_in ?? 3600) * 1000
    );

    await transaction.googleDriveStudentConnection.upsert({
      where: { schoolId_studentId: { schoolId, studentId } },
      create: {
        schoolId,
        studentId,
        googleSubject: identity.sub!,
        googleEmail: identity.email!.toLowerCase(),
        encryptedAccessToken,
        encryptedRefreshToken,
        accessTokenExpiresAt,
        scopes: tokens.scope ?? [...IDENTITY_SCOPES, DRIVE_SCOPE].join(" ")
      },
      update: {
        googleEmail: identity.email!.toLowerCase(),
        encryptedAccessToken,
        encryptedRefreshToken,
        accessTokenExpiresAt,
        scopes: tokens.scope ?? [...IDENTITY_SCOPES, DRIVE_SCOPE].join(" ")
      }
    });

    return currentStudent;
  });

  return {
    email: identity.email.toLowerCase(),
    student,
    returnOrigin: stateData.returnOrigin,
    returnTo: stateData.returnTo
  };
}

export async function googleDriveStudentAccessToken(connection: GoogleDriveStudentConnectionRecord) {
  if (connection.accessTokenExpiresAt.getTime() > Date.now() + 60_000) {
    return decryptGoogleToken(connection.encryptedAccessToken);
  }

  const response = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: requiredEnv("GOOGLE_CLIENT_ID"),
      client_secret: requiredEnv("GOOGLE_CLIENT_SECRET"),
      refresh_token: decryptGoogleToken(connection.encryptedRefreshToken),
      grant_type: "refresh_token"
    }),
    cache: "no-store"
  });
  const data = await response.json().catch(() => null) as null | { access_token?: string; expires_in?: number };
  if (!response.ok || !data?.access_token) {
    throw new Error("Your Google Drive connection expired or was revoked. Reconnect Drive to continue.");
  }

  // Captured outside the transaction callback so the checked type is preserved.
  const refreshedAccessToken = data.access_token;
  const encryptedAccessToken = encryptGoogleToken(refreshedAccessToken);
  const accessTokenExpiresAt = new Date(
    Date.now() + Math.max(60, data.expires_in ?? 3600) * 1000
  );

  return withSchoolContextTransaction(connection.schoolId, async transaction => {
    const student = await findActiveStudentForGoogleDrive(
      transaction,
      connection.studentId,
      connection.schoolId
    );
    if (!student) {
      throw new Error("The verified student account is no longer available.");
    }

    const current = await transaction.googleDriveStudentConnection.findUnique({
      where: { id: connection.id },
      select: {
        id: true,
        schoolId: true,
        studentId: true,
        googleSubject: true,
        encryptedAccessToken: true,
        encryptedRefreshToken: true,
        accessTokenExpiresAt: true
      }
    });
    if (!current ||
        current.schoolId !== connection.schoolId ||
        current.studentId !== connection.studentId ||
        current.googleSubject !== connection.googleSubject) {
      throw new Error("Your Google Drive connection changed. Reconnect Drive to continue.");
    }

    // Another request may have refreshed the same connection while this
    // provider request was in flight. Prefer its persisted token over a late
    // result so an older refresh cannot overwrite the newer connection state.
    if (current.accessTokenExpiresAt.getTime() > Date.now() + 60_000) {
      return decryptGoogleToken(current.encryptedAccessToken);
    }

    const updated = await transaction.googleDriveStudentConnection.updateMany({
      where: {
        id: connection.id,
        schoolId: connection.schoolId,
        studentId: connection.studentId,
        googleSubject: connection.googleSubject,
        encryptedRefreshToken: connection.encryptedRefreshToken,
        accessTokenExpiresAt: connection.accessTokenExpiresAt
      },
      data: {
        encryptedAccessToken,
        accessTokenExpiresAt
      }
    });
    if (updated.count === 1) return refreshedAccessToken;

    const latest = await transaction.googleDriveStudentConnection.findUnique({
      where: { id: connection.id },
      select: {
        schoolId: true,
        studentId: true,
        googleSubject: true,
        encryptedAccessToken: true,
        accessTokenExpiresAt: true
      }
    });
    if (
      latest &&
      latest.schoolId === connection.schoolId &&
      latest.studentId === connection.studentId &&
      latest.googleSubject === connection.googleSubject &&
      latest.accessTokenExpiresAt.getTime() > Date.now() + 60_000
    ) {
      return decryptGoogleToken(latest.encryptedAccessToken);
    }
    throw new Error("Your Google Drive connection changed. Reconnect Drive to continue.");
  });
}

export async function getGoogleDriveStudentFile(connection: GoogleDriveStudentConnectionRecord, fileId: string) {
  const token = await googleDriveStudentAccessToken(connection);
  return googleDriveRequest<{
    id: string;
    name: string;
    mimeType: string;
    size?: string;
    webViewLink?: string;
    appProperties?: Record<string, string>;
  }>(token, "files/" + encodeURIComponent(fileId) +
    "?fields=id,name,mimeType,size,webViewLink,appProperties");
}
