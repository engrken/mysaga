import { randomBytes } from "node:crypto";
import { SignJWT, jwtVerify } from "jose";
import { prisma } from "@/lib/prisma";
import { decryptGoogleToken, encryptGoogleToken } from "@/lib/google-chat";
import { googleDriveRequest } from "@/lib/google-drive";
import { readGoogleOAuthReturnTarget, type GoogleOAuthReturnTarget } from "@/lib/google-oauth-return";
import { withGoogleOAuthPrincipalTransaction, type GoogleOAuthStatePayload } from "@/lib/google-oauth-principal";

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
  student: { id: string; schoolId: string; sessionVersion: number },
  returnTarget: GoogleOAuthReturnTarget
) {
  const state = await new SignJWT({
    uid: student.id,
    sid: student.schoolId,
    purpose: "google-drive-student-oauth",
    sessionVersion: student.sessionVersion,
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

async function verifyGoogleDriveStudentOAuthState(state: string) {
  const { payload } = await jwtVerify(state, oauthKey(), { algorithms: ["HS256"] });
  if (
    payload.purpose !== "google-drive-student-oauth" ||
    typeof payload.uid !== "string" ||
    typeof payload.sid !== "string" ||
    typeof payload.sessionVersion !== "number" ||
    !Number.isSafeInteger(payload.sessionVersion) ||
    payload.sessionVersion < 0
  ) throw new Error("Invalid student Google Drive authorization state.");
  return {
    payload: payload as GoogleOAuthStatePayload,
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

  const principal = {
    id: payload.uid,
    schoolId: payload.sid,
    role: "STUDENT" as const,
    sessionVersion: payload.sessionVersion
  };
  const student = await withGoogleOAuthPrincipalTransaction(principal, async transaction =>
    await transaction.user.findFirst({
      where: {
        id: principal.id,
        schoolId: principal.schoolId,
        role: principal.role,
        sessionVersion: principal.sessionVersion,
        disabledAt: null,
        emailVerifiedAt: { not: null }
      },
      select: { id: true, schoolId: true }
    })
  );
  if (!student) throw new Error("The verified student account is no longer available.");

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

  await withGoogleOAuthPrincipalTransaction(principal, async transaction => {
    const existing = await transaction.googleDriveStudentConnection.findUnique({
      where: { schoolId_studentId: { schoolId: student.schoolId, studentId: student.id } },
      select: { encryptedRefreshToken: true, googleSubject: true }
    });
    if (existing && existing.googleSubject !== identity.sub) {
      throw new Error("Disconnect the previously linked student Drive account before connecting another Google account.");
    }
    if (!tokens.refresh_token && !existing) {
      throw new Error("Google did not grant offline Drive access. Reconnect and approve the requested access.");
    }

    await transaction.googleDriveStudentConnection.upsert({
      where: { schoolId_studentId: { schoolId: student.schoolId, studentId: student.id } },
      create: {
        schoolId: student.schoolId,
        studentId: student.id,
        googleSubject: identity.sub!,
        googleEmail: identity.email!.toLowerCase(),
        encryptedAccessToken: encryptGoogleToken(tokens.access_token!),
        encryptedRefreshToken: tokens.refresh_token ? encryptGoogleToken(tokens.refresh_token) : existing!.encryptedRefreshToken,
        accessTokenExpiresAt: new Date(Date.now() + Math.max(60, tokens.expires_in ?? 3600) * 1000),
        scopes: tokens.scope ?? [...IDENTITY_SCOPES, DRIVE_SCOPE].join(" ")
      },
      update: {
        googleEmail: identity.email!.toLowerCase(),
        encryptedAccessToken: encryptGoogleToken(tokens.access_token!),
        encryptedRefreshToken: tokens.refresh_token ? encryptGoogleToken(tokens.refresh_token) : existing!.encryptedRefreshToken,
        accessTokenExpiresAt: new Date(Date.now() + Math.max(60, tokens.expires_in ?? 3600) * 1000),
        scopes: tokens.scope ?? [...IDENTITY_SCOPES, DRIVE_SCOPE].join(" ")
      }
    });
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

  await prisma.googleDriveStudentConnection.update({
    where: { id: connection.id },
    data: {
      encryptedAccessToken: encryptGoogleToken(data.access_token),
      accessTokenExpiresAt: new Date(Date.now() + Math.max(60, data.expires_in ?? 3600) * 1000)
    }
  });
  return data.access_token;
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
