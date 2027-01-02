import { randomBytes } from "node:crypto";
import { SignJWT, jwtVerify } from "jose";
import { withSchoolContextTransaction, withSchoolPrincipalContextTransaction } from "@/lib/tenant-context";
import { DEMO_SCHOOL_ID } from "@/lib/demo-access";
import { decryptGoogleToken, encryptGoogleToken } from "@/lib/google-chat";
import { readGoogleOAuthReturnTarget, type GoogleOAuthReturnTarget } from "@/lib/google-oauth-return";

export const GOOGLE_DRIVE_SCOPE = "https://www.googleapis.com/auth/drive.file";
const IDENTITY_SCOPES = ["openid", "https://www.googleapis.com/auth/userinfo.email"];

type DriveTokenConnection = {
  id: string;
  schoolId: string;
  teacherId: string;
  encryptedAccessToken: string;
  encryptedRefreshToken: string;
  accessTokenExpiresAt: Date;
};

function requiredEnv(name: string) {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`Missing ${name} configuration.`);
  return value;
}

function oauthKey() {
  const secret = requiredEnv("AUTH_SECRET");
  if (secret.length < 32) throw new Error("AUTH_SECRET must contain at least 32 characters.");
  return new TextEncoder().encode(secret);
}

export async function createGoogleDriveOAuthUrl(
  user: { id: string; schoolId: string },
  returnTarget: GoogleOAuthReturnTarget
) {
  const state = await new SignJWT({
    uid: user.id,
    sid: user.schoolId,
    purpose: "google-drive-oauth",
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
    scope: [...IDENTITY_SCOPES, GOOGLE_DRIVE_SCOPE].join(" "),
    access_type: "offline",
    prompt: "consent",
    include_granted_scopes: "false",
    state
  }).toString();
  return url.toString();
}

async function verifyGoogleDriveOAuthState(state: string) {
  const { payload } = await jwtVerify(state, oauthKey(), { algorithms: ["HS256"] });
  if (
    payload.purpose !== "google-drive-oauth" ||
    typeof payload.uid !== "string" ||
    typeof payload.sid !== "string"
  ) {
    throw new Error("Invalid Google Drive authorization state.");
  }
  return {
    payload,
    ...readGoogleOAuthReturnTarget(payload, new URL(requiredEnv("GOOGLE_REDIRECT_URI")).origin)
  };
}

export async function getGoogleDriveOAuthReturnTarget(state: string) {
  const { returnOrigin, returnTo } = await verifyGoogleDriveOAuthState(state);
  return { returnOrigin, returnTo };
}

export async function completeGoogleDriveOAuth(code: string, state: string) {
  const stateData = await verifyGoogleDriveOAuthState(state);
  const { payload } = stateData;
  const schoolId = payload.sid as string;
  const teacherId = payload.uid as string;
  if (schoolId === DEMO_SCHOOL_ID) throw new Error("Demo accounts cannot connect Google Drive.");

  const user = await withSchoolPrincipalContextTransaction(
    { id: teacherId, schoolId, role: "TEACHER" },
    tx => tx.user.findFirst({
      where: {
        id: teacherId,
        schoolId,
        role: "TEACHER",
        emailVerifiedAt: { not: null },
        disabledAt: null
      },
      select: { id: true, schoolId: true }
    })
  );
  if (!user) throw new Error("The teacher account is no longer available.");

  // Exchange authorization code and retrieve the verified Google identity
  // outside all database transactions.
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
    throw new Error("Google authorization did not return the required Drive access.");
  }

  const scopes = new Set((tokens.scope || [...IDENTITY_SCOPES, GOOGLE_DRIVE_SCOPE].join(" ")).split(/\s+/));
  if (!scopes.has(GOOGLE_DRIVE_SCOPE)) {
    throw new Error("Google did not grant the Drive file permission. Reconnect and approve the requested access.");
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
    throw new Error("Google did not return a verified email address for this Drive account.");
  }

  await withSchoolPrincipalContextTransaction(
    { id: user.id, schoolId: user.schoolId, role: "TEACHER" },
    async tx => {
      const existing = await tx.googleDriveConnection.findUnique({
        where: { schoolId_teacherId: { schoolId: user.schoolId, teacherId: user.id } },
        select: { encryptedRefreshToken: true, googleSubject: true }
      });
      if (existing && existing.googleSubject !== identity.sub) {
        throw new Error("Disconnect the previously linked Drive account before connecting a different Google account.");
      }
      if (!tokens.refresh_token && !existing) {
        throw new Error("Google did not grant offline Drive access. Reconnect and approve the requested access.");
      }

      await tx.googleDriveConnection.upsert({
        where: { schoolId_teacherId: { schoolId: user.schoolId, teacherId: user.id } },
        create: {
          schoolId: user.schoolId,
          teacherId: user.id,
          googleSubject: identity.sub!,
          googleEmail: identity.email!.toLowerCase(),
          encryptedAccessToken: encryptGoogleToken(tokens.access_token!),
          encryptedRefreshToken: tokens.refresh_token
            ? encryptGoogleToken(tokens.refresh_token)
            : existing!.encryptedRefreshToken,
          accessTokenExpiresAt: new Date(Date.now() + Math.max(60, tokens.expires_in ?? 3600) * 1000),
          scopes: tokens.scope ?? [...IDENTITY_SCOPES, GOOGLE_DRIVE_SCOPE].join(" ")
        },
        update: {
          googleEmail: identity.email!.toLowerCase(),
          encryptedAccessToken: encryptGoogleToken(tokens.access_token!),
          encryptedRefreshToken: tokens.refresh_token
            ? encryptGoogleToken(tokens.refresh_token)
            : existing!.encryptedRefreshToken,
          accessTokenExpiresAt: new Date(Date.now() + Math.max(60, tokens.expires_in ?? 3600) * 1000),
          scopes: tokens.scope ?? [...IDENTITY_SCOPES, GOOGLE_DRIVE_SCOPE].join(" ")
        }
      });
    }
  );

  return {
    email: identity.email.toLowerCase(),
    user,
    returnOrigin: stateData.returnOrigin,
    returnTo: stateData.returnTo
  };
}

export async function googleDriveAccessToken(connection: DriveTokenConnection) {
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
    throw new Error("The Google Drive connection expired or was revoked. Ask the teacher to reconnect Google Drive.");
  }

  // School context only: refreshes also serve access removal, which must keep
  // working after the teacher or school is no longer active.
  const updated = await withSchoolContextTransaction(
    connection.schoolId,
    tx => tx.googleDriveConnection.updateMany({
      where: {
        id: connection.id,
        schoolId: connection.schoolId,
        teacherId: connection.teacherId,
        encryptedRefreshToken: connection.encryptedRefreshToken
      },
      data: {
        encryptedAccessToken: encryptGoogleToken(data.access_token!),
        accessTokenExpiresAt: new Date(Date.now() + Math.max(60, data.expires_in ?? 3600) * 1000)
      }
    })
  );
  if (updated.count !== 1) throw new Error("The Google Drive connection changed while refreshing. Reconnect the teacher's Google account.");
  return data.access_token;
}

/**
 * Refresh a Drive access token for a single operation without persisting the
 * refreshed credential. Used by explicitly confirmed, narrowly scoped pilot
 * actions where the caller has already revalidated the owner connection in a
 * school transaction.
 */
export async function googleDriveAccessTokenInMemory(connection: Omit<DriveTokenConnection, "schoolId" | "teacherId">) {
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
    throw new Error("The Google Drive connection expired or was revoked. Ask the teacher to reconnect Google Drive.");
  }
  return data.access_token;
}

export async function googleDriveRequest<T>(
  accessToken: string,
  path: string,
  init: RequestInit = {}
): Promise<T> {
  const response = await fetch(`https://www.googleapis.com/drive/v3/${path.replace(/^\//, "")}`, {
    ...init,
    headers: {
      Authorization: `Bearer ${accessToken}`,
      ...(init.headers || {})
    },
    cache: "no-store"
  });
  const payload = response.status === 204 ? null : await response.json().catch(() => null);
  if (!response.ok) {
    const message = payload && typeof payload === "object" && "error" in payload
      ? String((payload as { error?: { message?: string } }).error?.message || "Google Drive API request failed.")
      : "Google Drive API request failed.";
    const failure = new Error(message) as Error & { status?: number };
    failure.status = response.status;
    throw failure;
  }
  return payload as T;
}

export type GoogleDriveFile = {
  id: string;
  name: string;
  mimeType: string;
  size?: string;
  webViewLink?: string;
  appProperties?: Record<string, string>;
  owners?: Array<{ emailAddress?: string }>;
};

export async function getGoogleDriveFile(connection: DriveTokenConnection, fileId: string) {
  const token = await googleDriveAccessToken(connection);
  return googleDriveRequest<GoogleDriveFile>(
    token,
    `files/${encodeURIComponent(fileId)}?fields=id,name,mimeType,size,webViewLink,appProperties,owners(emailAddress)`
  );
}
