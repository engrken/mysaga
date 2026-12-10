import { randomBytes } from "node:crypto";
import { SignJWT, jwtVerify } from "jose";
import { prisma } from "@/lib/prisma";
import {
  CHAT_MESSAGES_CREATE_SCOPE,
  CHAT_MESSAGES_MANAGE_SCOPE,
  decryptGoogleToken,
  encryptGoogleToken
} from "@/lib/google-chat";
import { readGoogleOAuthReturnTarget, type GoogleOAuthReturnTarget } from "@/lib/google-oauth-return";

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

export type GoogleChatStudentConnectionRecord = {
  id: string;
  schoolId: string;
  studentId: string;
  googleSubject: string;
  googleEmail: string;
  encryptedAccessToken: string;
  encryptedRefreshToken: string;
  accessTokenExpiresAt: Date;
  scopes: string;
};

export async function createGoogleChatStudentOAuthUrl(
  student: { id: string; schoolId: string },
  returnTarget: GoogleOAuthReturnTarget,
  requestMessageManagement = false
) {
  const state = await new SignJWT({
    uid: student.id,
    sid: student.schoolId,
    purpose: "google-chat-student-oauth",
    ...returnTarget,
    requestMessageManagement
  })
    .setProtectedHeader({ alg: "HS256" })
    .setIssuedAt()
    .setExpirationTime("10m")
    .setJti(randomBytes(16).toString("hex"))
    .sign(oauthKey());

  const requestedScopes = [
    ...IDENTITY_SCOPES,
    CHAT_MESSAGES_CREATE_SCOPE,
    ...(requestMessageManagement ? [CHAT_MESSAGES_MANAGE_SCOPE] : [])
  ];
  const url = new URL("https://accounts.google.com/o/oauth2/v2/auth");
  url.search = new URLSearchParams({
    client_id: requiredEnv("GOOGLE_CLIENT_ID"),
    redirect_uri: requiredEnv("GOOGLE_REDIRECT_URI"),
    response_type: "code",
    scope: requestedScopes.join(" "),
    access_type: "offline",
    prompt: "consent",
    include_granted_scopes: requestMessageManagement ? "true" : "false",
    state
  }).toString();
  return url.toString();
}

async function verifyGoogleChatStudentOAuthState(state: string) {
  const { payload } = await jwtVerify(state, oauthKey(), { algorithms: ["HS256"] });
  if (
    payload.purpose !== "google-chat-student-oauth" ||
    typeof payload.uid !== "string" ||
    typeof payload.sid !== "string"
  ) throw new Error("Invalid student Google Chat authorization state.");
  return {
    payload,
    ...readGoogleOAuthReturnTarget(payload, new URL(requiredEnv("GOOGLE_REDIRECT_URI")).origin)
  };
}

export async function getGoogleChatStudentOAuthReturnTarget(state: string) {
  const { returnOrigin, returnTo } = await verifyGoogleChatStudentOAuthState(state);
  return { returnOrigin, returnTo };
}

export async function completeGoogleChatStudentOAuth(code: string, state: string) {
  const stateData = await verifyGoogleChatStudentOAuthState(state);
  const { payload } = stateData;
  const student = await prisma.user.findFirst({
    where: {
      id: payload.uid as string,
      schoolId: payload.sid as string,
      role: "STUDENT",
      emailVerifiedAt: { not: null },
      disabledAt: null
    },
    select: { id: true, schoolId: true, email: true }
  });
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
    access_token?: string;
    refresh_token?: string;
    expires_in?: number;
    scope?: string;
  };
  if (!response.ok || !tokens?.access_token) {
    throw new Error("Google authorization did not return the required Chat access.");
  }

  if (typeof tokens.scope !== "string" || !tokens.scope.trim()) {
    throw new Error("Google did not return the granted Chat permissions.");
  }
  const requiredScopes = [
    ...IDENTITY_SCOPES,
    CHAT_MESSAGES_CREATE_SCOPE,
    ...(payload.requestMessageManagement === true ? [CHAT_MESSAGES_MANAGE_SCOPE] : [])
  ];
  const scopes = new Set(tokens.scope.split(/\s+/));
  if (requiredScopes.some(scope => !scopes.has(scope))) {
    throw new Error("Google did not grant every requested Chat permission.");
  }

  const identityResponse = await fetch("https://openidconnect.googleapis.com/v1/userinfo", {
    headers: { Authorization: "Bearer " + tokens.access_token },
    cache: "no-store"
  });
  const identity = await identityResponse.json().catch(() => null) as null | {
    sub?: string;
    email?: string;
    email_verified?: boolean;
  };
  if (!identityResponse.ok || !identity?.sub || !identity.email || identity.email_verified !== true) {
    throw new Error("Google did not return a verified email address for this Chat account.");
  }
  const googleEmail = identity.email.trim().toLowerCase();
  if (googleEmail !== student.email.trim().toLowerCase()) {
    throw new Error("Connect the Google Chat account that uses the same verified email address as your SAGA student account.");
  }

  const existing = await prisma.googleChatStudentConnection.findUnique({
    where: { schoolId_studentId: { schoolId: student.schoolId, studentId: student.id } },
    select: { encryptedRefreshToken: true, googleSubject: true }
  });
  if (existing && existing.googleSubject !== identity.sub) {
    throw new Error("Disconnect the previously linked student Google Chat account before connecting another account.");
  }
  if (!tokens.refresh_token && !existing) {
    throw new Error("Google did not grant offline access. Reconnect and approve the requested Chat permission.");
  }

  await prisma.googleChatStudentConnection.upsert({
    where: { schoolId_studentId: { schoolId: student.schoolId, studentId: student.id } },
    create: {
      schoolId: student.schoolId,
      studentId: student.id,
      googleSubject: identity.sub,
      googleEmail,
      encryptedAccessToken: encryptGoogleToken(tokens.access_token),
      encryptedRefreshToken: tokens.refresh_token ? encryptGoogleToken(tokens.refresh_token) : existing!.encryptedRefreshToken,
      accessTokenExpiresAt: new Date(Date.now() + Math.max(60, tokens.expires_in ?? 3600) * 1000),
      scopes: tokens.scope
    },
    update: {
      googleEmail,
      encryptedAccessToken: encryptGoogleToken(tokens.access_token),
      encryptedRefreshToken: tokens.refresh_token ? encryptGoogleToken(tokens.refresh_token) : existing!.encryptedRefreshToken,
      accessTokenExpiresAt: new Date(Date.now() + Math.max(60, tokens.expires_in ?? 3600) * 1000),
      scopes: tokens.scope ?? requiredScopes.join(" ")
    }
  });

  return {
    email: googleEmail,
    student,
    returnOrigin: stateData.returnOrigin,
    returnTo: stateData.returnTo
  };
}

export async function googleChatStudentAccessToken(connection: GoogleChatStudentConnectionRecord) {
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
  const data = await response.json().catch(() => null) as null | {
    access_token?: string;
    expires_in?: number;
  };
  if (!response.ok || !data?.access_token) {
    throw new Error("Your Google Chat connection expired or was revoked. Reconnect your Google Chat account to send messages in SAGA.");
  }

  await prisma.googleChatStudentConnection.update({
    where: { id: connection.id },
    data: {
      encryptedAccessToken: encryptGoogleToken(data.access_token),
      accessTokenExpiresAt: new Date(Date.now() + Math.max(60, data.expires_in ?? 3600) * 1000)
    }
  });
  return data.access_token;
}
