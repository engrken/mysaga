import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { SignJWT, jwtVerify } from "jose";
import { withSchoolPrincipalContextTransaction } from "@/lib/tenant-context";
import { readGoogleOAuthReturnTarget, type GoogleOAuthReturnTarget } from "@/lib/google-oauth-return";
import { GOOGLE_CHAT_ADMIN_SCOPES, GOOGLE_CHAT_IDENTITY_SCOPES, GOOGLE_CHAT_SCOPE, hasGoogleChatScopes, hasApprovedGoogleChatScopes, hasOnlyGoogleChatScopes } from "@/lib/google-chat-scopes";
import { DEMO_SCHOOL_ID } from "@/lib/demo-access";

const GOOGLE_SCOPES = [...GOOGLE_CHAT_IDENTITY_SCOPES, ...GOOGLE_CHAT_ADMIN_SCOPES];

type GoogleChatTeacherPrincipal = {
  schoolId: string;
  teacherId: string;
};

function googleChatTeacherPrincipal(input: GoogleChatTeacherPrincipal) {
  return { id: input.teacherId, schoolId: input.schoolId, role: "TEACHER" as const };
}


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

function encryptionKey() {
  const raw = requiredEnv("GOOGLE_TOKEN_ENCRYPTION_KEY");
  let key = /^[a-f0-9]{64}$/i.test(raw) ? Buffer.from(raw, "hex") : Buffer.from(raw, "base64");
  if (key.length !== 32 && Buffer.byteLength(raw, "utf8") === 32) key = Buffer.from(raw, "utf8");
  if (key.length !== 32) throw new Error("GOOGLE_TOKEN_ENCRYPTION_KEY must encode exactly 32 random bytes (base64 or 64-character hex).");
  return key;
}

export function encryptGoogleToken(value: string) {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", encryptionKey(), iv);
  const ciphertext = Buffer.concat([cipher.update(value, "utf8"), cipher.final()]);
  return [iv, cipher.getAuthTag(), ciphertext].map(part => part.toString("base64url")).join(".");
}

export function decryptGoogleToken(value: string) {
  const [ivText, tagText, dataText] = value.split(".");
  if (!ivText || !tagText || !dataText) throw new Error("Stored Google token has an invalid format.");
  const decipher = createDecipheriv("aes-256-gcm", encryptionKey(), Buffer.from(ivText, "base64url"));
  decipher.setAuthTag(Buffer.from(tagText, "base64url"));
  return Buffer.concat([decipher.update(Buffer.from(dataText, "base64url")), decipher.final()]).toString("utf8");
}

export async function createGoogleOAuthUrl(
  user: { id: string; schoolId: string },
  returnTarget: GoogleOAuthReturnTarget
) {
  const clientId = requiredEnv("GOOGLE_CLIENT_ID");
  const redirectUri = requiredEnv("GOOGLE_REDIRECT_URI");
  const state = await new SignJWT({
    uid: user.id,
    sid: user.schoolId,
    purpose: "google-chat-oauth",
    ...returnTarget
  })
    .setProtectedHeader({ alg: "HS256" }).setIssuedAt().setExpirationTime("10m").setJti(randomBytes(16).toString("hex")).sign(oauthKey());
  const url = new URL("https://accounts.google.com/o/oauth2/v2/auth");
  url.search = new URLSearchParams({
    client_id: clientId,
    redirect_uri: redirectUri,
    response_type: "code",
    scope: GOOGLE_SCOPES.join(" "),
    access_type: "offline",
    prompt: "consent",
    include_granted_scopes: "false",
    state
  }).toString();
  return url.toString();
}

async function verifyGoogleOAuthState(state: string) {
  const { payload } = await jwtVerify(state, oauthKey(), { algorithms: ["HS256"] });
  if (payload.purpose !== "google-chat-oauth" || typeof payload.uid !== "string" || typeof payload.sid !== "string") {
    throw new Error("Invalid Google authorization state.");
  }
  const returnTarget = readGoogleOAuthReturnTarget(payload, new URL(requiredEnv("GOOGLE_REDIRECT_URI")).origin);
  return { payload, ...returnTarget };
}

export async function getGoogleOAuthReturnTarget(state: string) {
  const { returnOrigin, returnTo } = await verifyGoogleOAuthState(state);
  return { returnOrigin, returnTo };
}

export async function completeGoogleOAuth(code: string, state: string) {
  const stateData = await verifyGoogleOAuthState(state);
  const { payload } = stateData;
  if (payload.sid === DEMO_SCHOOL_ID) throw new Error("Demo accounts cannot connect Google Chat.");

  const user = await withSchoolPrincipalContextTransaction(
    googleChatTeacherPrincipal({
      teacherId: payload.uid as string,
      schoolId: payload.sid as string
    }),
    tx => tx.user.findFirst({
      where: {
        id: payload.uid as string,
        schoolId: payload.sid as string,
        role: "TEACHER",
        emailVerifiedAt: { not: null },
        disabledAt: null
      },
      select: { id: true, schoolId: true }
    })
  );
  if (!user) throw new Error("The teacher account is no longer available.");

  // Exchange the signed-state authorization code with Google outside any
  // database transaction; the signed state remains bound to this teacher.
  const tokenResponse = await fetch("https://oauth2.googleapis.com/token", {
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
  const tokens = await tokenResponse.json().catch(() => null) as null | {
    access_token?: string;
    refresh_token?: string;
    expires_in?: number;
    scope?: string;
    error?: string;
  };
  if (!tokenResponse.ok || !tokens?.access_token) {
    throw new Error("Google authorization did not return the required offline access. Reconnect and approve the requested access.");
  }
  if (!hasGoogleChatScopes(tokens.scope, GOOGLE_SCOPES)) {
    throw new Error("Google authorization did not include all approved Google Chat Space-management permissions and the required identity scopes. Reconnect and approve the displayed permissions.");
  }
  if (!hasOnlyGoogleChatScopes(tokens.scope)) {
    throw new Error("Google returned extra permissions from an older SAGA integration. SAGA will not store this authorization. Remove the old SAGA grant in Google Account Security Settings, then reconnect with only the three Space-management permissions. This may require reconnecting Google Drive afterward.");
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
    throw new Error("Google did not return a verified email address for this account.");
  }

  const saved = await withSchoolPrincipalContextTransaction(
    googleChatTeacherPrincipal({ schoolId: user.schoolId, teacherId: user.id }),
    async tx => {
      const existingConnection = await tx.googleChatConnection.findUnique({
        where: { schoolId_teacherId: { schoolId: user.schoolId, teacherId: user.id } },
        select: { encryptedRefreshToken: true, googleSubject: true, scopes: true }
      });
      if (!tokens.refresh_token && !existingConnection) {
        throw new Error("Google did not grant offline access. Reconnect and approve the requested access.");
      }
      if (existingConnection && !tokens.refresh_token && !hasApprovedGoogleChatScopes(existingConnection.scopes)) {
        throw new Error("Google did not issue a replacement refresh token with the reduced Space-only permissions. Remove SAGA's existing Google grant in Google Account Security Settings, then reconnect. This may require reconnecting Google Drive afterward.");
      }
      if (existingConnection && existingConnection.googleSubject !== identity.sub) {
        const linkedSpaces = await tx.googleChatSpace.count({
          where: { schoolId: user.schoolId, teacherId: user.id }
        });
        if (linkedSpaces > 0) {
          throw new Error("This teacher already has class Spaces linked to a different Google account. Reconnect with the original account or unlink those Spaces first.");
        }
      }

      return tx.googleChatConnection.upsert({
        where: { schoolId_teacherId: { schoolId: user.schoolId, teacherId: user.id } },
        create: {
          schoolId: user.schoolId,
          teacherId: user.id,
          googleSubject: identity.sub!,
          googleEmail: identity.email!.toLowerCase(),
          encryptedAccessToken: encryptGoogleToken(tokens.access_token!),
          encryptedRefreshToken: tokens.refresh_token
            ? encryptGoogleToken(tokens.refresh_token)
            : existingConnection!.encryptedRefreshToken,
          accessTokenExpiresAt: new Date(Date.now() + Math.max(60, tokens.expires_in ?? 3600) * 1000),
          scopes: tokens.scope!
        },
        update: {
          googleSubject: identity.sub!,
          googleEmail: identity.email!.toLowerCase(),
          encryptedAccessToken: encryptGoogleToken(tokens.access_token!),
          encryptedRefreshToken: tokens.refresh_token
            ? encryptGoogleToken(tokens.refresh_token)
            : existingConnection!.encryptedRefreshToken,
          accessTokenExpiresAt: new Date(Date.now() + Math.max(60, tokens.expires_in ?? 3600) * 1000),
          scopes: tokens.scope!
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

export async function googleChatAccessToken(connection: {
  id: string;
  schoolId: string;
  teacherId: string;
  encryptedAccessToken: string;
  encryptedRefreshToken: string;
  accessTokenExpiresAt: Date;
}) {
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
  if (!response.ok || !data?.access_token) throw new Error("Google connection expired or was revoked. Ask the teacher to reconnect Google Chat.");
  const updated = await withSchoolPrincipalContextTransaction(
    googleChatTeacherPrincipal({ schoolId: connection.schoolId, teacherId: connection.teacherId }),
    tx => tx.googleChatConnection.updateMany({
      where: {
        id: connection.id,
        schoolId: connection.schoolId,
        teacherId: connection.teacherId
      },
      data: {
        encryptedAccessToken: encryptGoogleToken(data.access_token!),
        accessTokenExpiresAt: new Date(Date.now() + Math.max(60, data.expires_in ?? 3600) * 1000)
      }
    })
  );
  if (updated.count !== 1) throw new Error("Google Chat connection changed while refreshing. Reconnect the teacher's Google account.");
  return data.access_token;
}
export async function googleChatRequest<T>(accessToken: string, path: string, init: RequestInit = {}) {
  const response = await fetch(`https://chat.googleapis.com/v1/${path.replace(/^\//, "")}`, {
    ...init,
    headers: {
      Authorization: `Bearer ${accessToken}`,
      "Content-Type": "application/json",
      ...(init.headers || {})
    },
    cache: "no-store"
  });
  const data = await response.json().catch(() => null) as T | null;
  if (!response.ok) {
    const error = data && typeof data === "object" && "error" in data
      ? String((data as { error?: { message?: string } }).error?.message || "Google Chat API request failed.")
      : "Google Chat API request failed.";
    const failure = new Error(error) as Error & { status?: number };
    failure.status = response.status;
    throw failure;
  }
  return data as T;
}

export type GoogleChatSpaceDetails = {
  name: string;
  displayName?: string;
  spaceUri?: string;
  externalUserAllowed?: boolean;
};

/**
 * Reads the linked Space from Google, not just SAGA's cached database record.
 * A definitive 404/410 clears only the matching school/class/teacher link.
 * Membership sync records are retained but reset so they can be retried if a
 * new Space is linked later.
 */
export async function getLiveGoogleChatSpace(input: {
  accessToken: string;
  schoolId: string;
  subjectId: string;
  teacherId: string;
  spaceName: string;
}): Promise<{ space: GoogleChatSpaceDetails | null; deleted: boolean }> {
  try {
    const space = await googleChatRequest<GoogleChatSpaceDetails>(input.accessToken, input.spaceName);
    return { space, deleted: false };
  } catch (error) {
    const status = error && typeof error === "object" && "status" in error
      ? Number(error.status)
      : 0;
    if (status !== 404 && status !== 410) throw error;

    await withSchoolPrincipalContextTransaction(
      googleChatTeacherPrincipal({ schoolId: input.schoolId, teacherId: input.teacherId }),
      async tx => {
        const removed = await tx.googleChatSpace.deleteMany({
          where: {
            schoolId: input.schoolId,
            subjectId: input.subjectId,
            teacherId: input.teacherId,
            spaceName: input.spaceName
          }
        });
        if (removed.count > 0) {
          await tx.googleChatMembershipSync.updateMany({
            where: { schoolId: input.schoolId, subjectId: input.subjectId },
            data: {
              googleMembershipName: null,
              status: "PENDING",
              lastError: null
            }
          });
        }
      }
    );
    return { space: null, deleted: true };
  }
}


export async function syncGoogleChatEnrollment(enrollmentId: string, schoolId: string, teacherId: string) {
  if (schoolId === DEMO_SCHOOL_ID) return { synced: false, reason: "demo-school" };

  const prepared = await withSchoolPrincipalContextTransaction(
    googleChatTeacherPrincipal({ schoolId, teacherId }),
    async tx => {
      const enrollment = await tx.enrollment.findFirst({
        where: {
          id: enrollmentId,
          studentUserId: { not: null },
          subject: { schoolId, teacherId, googleChatSpace: { isNot: null } },
          student: { is: { schoolId, role: "STUDENT", emailVerifiedAt: { not: null }, disabledAt: null } }
        },
        select: {
          id: true,
          student: {
            select: {
              id: true,
              googleIdentity: {
                select: { schoolId: true, googleSubject: true, googleEmail: true, emailVerifiedAt: true }
              }
            }
          },
          subject: {
            select: {
              id: true,
              schoolId: true,
              teacherId: true,
              googleChatSpace: { select: { spaceName: true } }
            }
          }
        }
      });
      if (!enrollment?.student?.id || !enrollment.subject.googleChatSpace) {
        return { kind: "not-configured" as const };
      }
      const identity = enrollment.student.googleIdentity;
      if (!identity || identity.schoolId !== schoolId || !identity.googleEmail || !identity.emailVerifiedAt) {
        return { kind: "missing-google-identity" as const };
      }
      const connection = await tx.googleChatConnection.findUnique({
        where: { schoolId_teacherId: { schoolId, teacherId } }
      });
      if (!connection) return { kind: "teacher-not-connected" as const };
      if (!hasApprovedGoogleChatScopes(connection.scopes) || !hasGoogleChatScopes(connection.scopes, [GOOGLE_CHAT_SCOPE.memberships])) {
        return { kind: "teacher-membership-scope-required" as const };
      }

      const studentEmail = identity.googleEmail.trim().toLowerCase();
      const existing = await tx.googleChatMembershipSync.findFirst({
        where: { enrollmentId, schoolId, subjectId: enrollment.subject.id },
        select: { id: true }
      });
      const sync = existing
        ? await tx.googleChatMembershipSync.update({
            where: { id: existing.id },
            data: { studentEmail, status: "PENDING", lastError: null }
          })
        : await tx.googleChatMembershipSync.create({
            data: { schoolId, subjectId: enrollment.subject.id, enrollmentId, studentEmail, status: "PENDING" }
          });
      return {
        kind: "ready" as const,
        syncId: sync.id,
        subjectId: enrollment.subject.id,
        spaceName: enrollment.subject.googleChatSpace.spaceName,
        studentEmail,
        connection
      };
    }
  );

  if (prepared.kind !== "ready") {
    return { synced: false, reason: prepared.kind === "not-configured" ? "not-configured" : prepared.kind };
  }

  const save = (data: {
    googleMembershipName?: string | null;
    status: "PENDING" | "INVITED" | "MEMBER" | "REMOVED" | "FAILED";
    attempts?: { increment: number };
    lastAttemptAt?: Date;
    lastError?: string | null;
  }) => withSchoolPrincipalContextTransaction(
    googleChatTeacherPrincipal({ schoolId, teacherId }),
    tx => tx.googleChatMembershipSync.updateMany({
      where: { id: prepared.syncId, schoolId, subjectId: prepared.subjectId, enrollmentId },
      data
    })
  );

  try {
    const token = await googleChatAccessToken(prepared.connection);
    const membership = await googleChatRequest<{ name?: string; state?: string }>(
      token,
      prepared.spaceName + "/members",
      { method: "POST", body: JSON.stringify({ member: { name: "users/" + prepared.studentEmail, type: "HUMAN" } }) }
    );
    const status = membership.state === "INVITED" ? "INVITED" : "MEMBER";
    await save({
      googleMembershipName: membership.name ?? null,
      status,
      attempts: { increment: 1 },
      lastAttemptAt: new Date(),
      lastError: null
    });
    return { synced: true, status };
  } catch (error) {
    const status = error && typeof error === "object" && "status" in error ? Number(error.status) : 0;
    const message = error instanceof Error ? error.message.slice(0, 500) : "Google Chat sync failed.";

    if (status === 404 || status === 410) {
      try {
        const token = await googleChatAccessToken(prepared.connection);
        const liveSpace = await getLiveGoogleChatSpace({
          accessToken: token,
          schoolId,
          subjectId: prepared.subjectId,
          teacherId,
          spaceName: prepared.spaceName
        });
        if (liveSpace.deleted) return { synced: false, reason: "space-deleted" };
      } catch {
        // Preserve the original invitation failure unless Google confirms deletion.
      }
    }

    await save({
      status: "FAILED",
      attempts: { increment: 1 },
      lastAttemptAt: new Date(),
      lastError: message
    });

    if (status === 409) {
      try {
        const token = await googleChatAccessToken(prepared.connection);
        const existing = await googleChatRequest<{ name?: string; state?: string }>(
          token,
          prepared.spaceName + "/members/" + encodeURIComponent(prepared.studentEmail)
        );
        const memberStatus = existing.state === "INVITED" ? "INVITED" : "MEMBER";
        await save({
          googleMembershipName: existing.name ?? null,
          status: memberStatus,
          lastError: null
        });
        return { synced: true, status: memberStatus };
      } catch {
        // A conflict is treated as an existing membership only after Google confirms it.
      }
    }
    return { synced: false, reason: message };
  }
}


export async function removeGoogleChatEnrollment(enrollmentId: string, schoolId: string, teacherId: string) {
  if (schoolId === DEMO_SCHOOL_ID) return { ok: true, skipped: true };

  const prepared = await withSchoolPrincipalContextTransaction(
    googleChatTeacherPrincipal({ schoolId, teacherId }),
    async tx => {
      const sync = await tx.googleChatMembershipSync.findFirst({
        where: {
          enrollmentId,
          schoolId,
          subject: { schoolId, teacherId }
        },
        select: {
          id: true,
          studentEmail: true,
          googleMembershipName: true,
          subject: { select: { id: true, teacherId: true, googleChatSpace: { select: { spaceName: true } } } }
        }
      });
      if (!sync) return { kind: "missing" as const };
      if (!sync.subject.googleChatSpace) {
        await tx.googleChatMembershipSync.updateMany({
          where: { id: sync.id, schoolId, subjectId: sync.subject.id, enrollmentId },
          data: { status: "REMOVED" }
        });
        return { kind: "no-space" as const };
      }
      const connection = await tx.googleChatConnection.findUnique({
        where: { schoolId_teacherId: { schoolId, teacherId } }
      });
      return {
        kind: "ready" as const,
        sync,
        connection,
        spaceName: sync.subject.googleChatSpace.spaceName
      };
    }
  );

  if (prepared.kind === "missing" || prepared.kind === "no-space") return { ok: true };
  if (!prepared.connection) return { ok: false, error: "Reconnect the teacher's Google account before removing this member." };
  if (!hasApprovedGoogleChatScopes(prepared.connection.scopes) || !hasGoogleChatScopes(prepared.connection.scopes, [GOOGLE_CHAT_SCOPE.memberships])) {
    return { ok: false, error: "Reconnect Google Chat and approve chat.memberships before removing this member." };
  }

  const save = (data: {
    status: "REMOVED" | "FAILED";
    lastError?: string | null;
    lastAttemptAt?: Date;
    attempts?: { increment: number };
  }) => withSchoolPrincipalContextTransaction(
    googleChatTeacherPrincipal({ schoolId, teacherId }),
    tx => tx.googleChatMembershipSync.updateMany({
      where: {
        id: prepared.sync.id,
        schoolId,
        subjectId: prepared.sync.subject.id,
        enrollmentId
      },
      data
    })
  );

  try {
    const token = await googleChatAccessToken(prepared.connection);
    let membershipName = prepared.sync.googleMembershipName;
    if (!membershipName) {
      try {
        const existing = await googleChatRequest<{ name?: string }>(
          token,
          prepared.spaceName + "/members/" + encodeURIComponent(prepared.sync.studentEmail)
        );
        membershipName = existing.name ?? null;
      } catch (error) {
        const status = error && typeof error === "object" && "status" in error ? Number(error.status) : 0;
        if (status === 404 || status === 410) {
          await save({ status: "REMOVED", lastError: null });
          return { ok: true };
        }
        throw error;
      }
    }
    if (membershipName) await googleChatRequest<unknown>(token, membershipName, { method: "DELETE" });
    await save({ status: "REMOVED", lastError: null, lastAttemptAt: new Date() });
    return { ok: true };
  } catch (error) {
    const status = error && typeof error === "object" && "status" in error ? Number(error.status) : 0;
    if (status === 404 || status === 410) {
      await save({ status: "REMOVED", lastError: null });
      return { ok: true };
    }
    const message = error instanceof Error ? error.message.slice(0, 500) : "Google Chat member removal failed.";
    await save({ status: "FAILED", lastError: message, lastAttemptAt: new Date(), attempts: { increment: 1 } });
    return { ok: false, error: message };
  }
}

export async function removeGoogleChatSubjectMembers(subjectId: string, schoolId: string, teacherId: string) {
  const records = await withSchoolPrincipalContextTransaction(
    googleChatTeacherPrincipal({ schoolId, teacherId }),
    tx => tx.googleChatMembershipSync.findMany({
      where: { subjectId, schoolId, subject: { schoolId, teacherId }, status: { not: "REMOVED" } },
      select: { enrollmentId: true }
    })
  );
  for (const record of records) {
    const result = await removeGoogleChatEnrollment(record.enrollmentId, schoolId, teacherId);
    if (!result.ok) return result;
  }
  return { ok: true };
}
