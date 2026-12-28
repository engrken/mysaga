import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { SignJWT, jwtVerify } from "jose";
import type { Prisma } from "@/generated/prisma/client";
import { withSchoolContextTransaction } from "@/lib/tenant-context";
import { readGoogleOAuthReturnTarget, type GoogleOAuthReturnTarget } from "@/lib/google-oauth-return";
import { withGoogleOAuthPrincipalTransaction, type GoogleOAuthStatePayload } from "@/lib/google-oauth-principal";
import { GOOGLE_CHAT_ADMIN_SCOPES, GOOGLE_CHAT_IDENTITY_SCOPES, GOOGLE_CHAT_SCOPE, hasGoogleChatScopes, hasApprovedGoogleChatScopes, hasOnlyGoogleChatScopes } from "@/lib/google-chat-scopes";
import { DEMO_SCHOOL_ID } from "@/lib/demo-access";

const GOOGLE_SCOPES = [...GOOGLE_CHAT_IDENTITY_SCOPES, ...GOOGLE_CHAT_ADMIN_SCOPES];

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
  user: { id: string; schoolId: string; sessionVersion: number },
  returnTarget: GoogleOAuthReturnTarget
) {
  const clientId = requiredEnv("GOOGLE_CLIENT_ID");
  const redirectUri = requiredEnv("GOOGLE_REDIRECT_URI");
  const state = await new SignJWT({
    uid: user.id,
    sid: user.schoolId,
    purpose: "google-chat-oauth",
    sessionVersion: user.sessionVersion,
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
  if (payload.purpose !== "google-chat-oauth" || typeof payload.uid !== "string" || typeof payload.sid !== "string" ||
      typeof payload.sessionVersion !== "number" || !Number.isSafeInteger(payload.sessionVersion) || payload.sessionVersion < 0) {
    throw new Error("Invalid Google authorization state.");
  }
  const returnTarget = readGoogleOAuthReturnTarget(payload, new URL(requiredEnv("GOOGLE_REDIRECT_URI")).origin);
  return { payload: payload as GoogleOAuthStatePayload, ...returnTarget };
}

export async function getGoogleOAuthReturnTarget(state: string) {
  const { returnOrigin, returnTo } = await verifyGoogleOAuthState(state);
  return { returnOrigin, returnTo };
}

export async function completeGoogleOAuth(code: string, state: string) {
  const stateData = await verifyGoogleOAuthState(state);
  const { payload } = stateData;
  if (payload.sid === DEMO_SCHOOL_ID) throw new Error("Demo accounts cannot connect Google Chat.");
  const principal = {
    id: payload.uid,
    schoolId: payload.sid,
    role: "TEACHER" as const,
    sessionVersion: payload.sessionVersion
  };
  const user = await withGoogleOAuthPrincipalTransaction(principal, async transaction =>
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
  if (!user) throw new Error("The teacher account is no longer available.");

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
    access_token?: string; refresh_token?: string; expires_in?: number; scope?: string; error?: string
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
    headers: { Authorization: `Bearer ${tokens.access_token}` }, cache: "no-store"
  });
  const identity = await identityResponse.json().catch(() => null) as null | {
    sub?: string; email?: string; email_verified?: boolean
  };
  if (!identityResponse.ok || !identity?.sub || !identity.email || identity.email_verified !== true) {
    throw new Error("Google did not return a verified email address for this account.");
  }

  await withGoogleOAuthPrincipalTransaction(principal, async transaction => {
    const existingConnection = await transaction.googleChatConnection.findUnique({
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
      const linkedSpaces = await transaction.googleChatSpace.count({ where: { schoolId: user.schoolId, teacherId: user.id } });
      if (linkedSpaces > 0) {
        throw new Error("This teacher already has class Spaces linked to a different Google account. Reconnect with the original account or unlink those Spaces first.");
      }
    }

    await transaction.googleChatConnection.upsert({
      where: { schoolId_teacherId: { schoolId: user.schoolId, teacherId: user.id } },
      create: {
        schoolId: user.schoolId, teacherId: user.id, googleSubject: identity.sub!,
        googleEmail: identity.email!.toLowerCase(),
        encryptedAccessToken: encryptGoogleToken(tokens.access_token!),
        encryptedRefreshToken: tokens.refresh_token ? encryptGoogleToken(tokens.refresh_token) : existingConnection!.encryptedRefreshToken,
        accessTokenExpiresAt: new Date(Date.now() + Math.max(60, tokens.expires_in ?? 3600) * 1000),
        scopes: tokens.scope!
      },
      update: {
        googleSubject: identity.sub!, googleEmail: identity.email!.toLowerCase(),
        encryptedAccessToken: encryptGoogleToken(tokens.access_token!),
        encryptedRefreshToken: tokens.refresh_token ? encryptGoogleToken(tokens.refresh_token) : existingConnection!.encryptedRefreshToken,
        accessTokenExpiresAt: new Date(Date.now() + Math.max(60, tokens.expires_in ?? 3600) * 1000),
        scopes: tokens.scope!
      }
    });
  });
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
  if (!response.ok || !data?.access_token) {
    throw new Error("Google connection expired or was revoked. Ask the teacher to reconnect Google Chat.");
  }
  const refreshedAt = new Date();
  await withSchoolContextTransaction(connection.schoolId, transaction =>
    transaction.googleChatConnection.update({
      where: { id: connection.id, schoolId: connection.schoolId },
      data: {
        encryptedAccessToken: encryptGoogleToken(data.access_token!),
        accessTokenExpiresAt: new Date(refreshedAt.getTime() + Math.max(60, data.expires_in ?? 3600) * 1000)
      }
    })
  );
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

    await withSchoolContextTransaction(input.schoolId, async transaction => {
      const removed = await transaction.googleChatSpace.deleteMany({
        where: {
          schoolId: input.schoolId,
          subjectId: input.subjectId,
          teacherId: input.teacherId,
          spaceName: input.spaceName
        }
      });
      if (removed.count > 0) {
        await transaction.googleChatMembershipSync.updateMany({
          where: { schoolId: input.schoolId, subjectId: input.subjectId },
          data: {
            googleMembershipName: null,
            status: "PENDING",
            lastError: null
          }
        });
      }
    });
    return { space: null, deleted: true };
  }
}

export async function syncGoogleChatEnrollment(enrollmentId: string, schoolId: string) {
  if (schoolId === DEMO_SCHOOL_ID) return { synced: false, reason: "demo-school" };

  // Keep every database read/write in a school-scoped transaction. Google
  // token exchange and Chat API calls deliberately occur after this transaction
  // closes, never while a database connection is held across the network.
  const state = await withSchoolContextTransaction(schoolId, async transaction => {
    const enrollment = await transaction.enrollment.findFirst({
      where: {
        id: enrollmentId,
        subject: { schoolId },
        student: {
          is: {
            schoolId,
            role: "STUDENT",
            emailVerifiedAt: { not: null },
            disabledAt: null
          }
        }
      },
      select: {
        id: true,
        student: {
          select: {
            id: true,
            googleIdentity: {
              select: {
                schoolId: true,
                googleSubject: true,
                googleEmail: true,
                emailVerifiedAt: true
              }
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
    if (!enrollment || !enrollment.subject.googleChatSpace) {
      return { kind: "skip" as const, reason: "not-configured" };
    }
    const studentId = enrollment.student?.id;
    if (!studentId) return { kind: "skip" as const, reason: "student-account-not-linked" };

    const participants = await transaction.user.findMany({
      where: { id: { in: [studentId, enrollment.subject.teacherId] }, schoolId, disabledAt: null },
      select: { id: true, schoolId: true, role: true }
    });
    const studentUser = participants.find(item => item.id === studentId);
    const teacherUser = participants.find(item => item.id === enrollment.subject.teacherId);
    if (!studentUser || studentUser.role !== "STUDENT" ||
        !teacherUser || teacherUser.role !== "TEACHER") {
      return { kind: "skip" as const, reason: "class-participant-unavailable" };
    }

    const identity = enrollment.student?.googleIdentity;
    if (!identity || identity.schoolId !== schoolId || !identity.googleEmail || !identity.emailVerifiedAt) {
      return { kind: "skip" as const, reason: "missing-google-identity" };
    }

    const [connection] = await transaction.googleChatConnection.findMany({
      where: { schoolId, teacherId: enrollment.subject.teacherId },
      take: 1
    });
    if (!connection) return { kind: "skip" as const, reason: "teacher-not-connected" };
    if (!hasApprovedGoogleChatScopes(connection.scopes) ||
        !hasGoogleChatScopes(connection.scopes, [GOOGLE_CHAT_SCOPE.memberships])) {
      return { kind: "skip" as const, reason: "teacher-membership-scope-required" };
    }

    const spaceName = enrollment.subject.googleChatSpace.spaceName;
    const studentEmail = identity.googleEmail.trim().toLowerCase();
    const sync = await transaction.googleChatMembershipSync.upsert({
      where: { enrollmentId },
      create: {
        schoolId,
        subjectId: enrollment.subject.id,
        enrollmentId,
        studentEmail,
        status: "PENDING"
      },
      update: { studentEmail, status: "PENDING", lastError: null }
    });

    return {
      kind: "ready" as const,
      connection,
      sync,
      spaceName,
      subjectId: enrollment.subject.id,
      teacherId: enrollment.subject.teacherId,
      studentEmail
    };
  });

  if (state.kind === "skip") return { synced: false, reason: state.reason };

  try {
    const token = await googleChatAccessToken(state.connection);
    const membership = await googleChatRequest<{ name?: string; state?: string }>(
      token,
      `${state.spaceName}/members`,
      { method: "POST", body: JSON.stringify({ member: { name: `users/${state.studentEmail}`, type: "HUMAN" } }) }
    );
    await withSchoolContextTransaction(schoolId, transaction =>
      transaction.googleChatMembershipSync.update({
        where: { id: state.sync.id, schoolId },
        data: {
          googleMembershipName: membership.name ?? null,
          status: membership.state === "INVITED" ? "INVITED" : "MEMBER",
          attempts: { increment: 1 },
          lastAttemptAt: new Date(),
          lastError: null
        }
      })
    );
    return { synced: true, status: membership.state === "INVITED" ? "INVITED" : "MEMBER" };
  } catch (error) {
    const status = error && typeof error === "object" && "status" in error ? Number(error.status) : 0;
    const message = error instanceof Error ? error.message.slice(0, 500) : "Google Chat sync failed.";

    if (status === 404 || status === 410) {
      try {
        const token = await googleChatAccessToken(state.connection);
        const liveSpace = await getLiveGoogleChatSpace({
          accessToken: token,
          schoolId,
          subjectId: state.subjectId,
          teacherId: state.teacherId,
          spaceName: state.spaceName
        });
        if (liveSpace.deleted) return { synced: false, reason: "space-deleted" };
      } catch {
        // Preserve the original invitation failure unless Google confirms deletion.
      }
    }

    await withSchoolContextTransaction(schoolId, transaction =>
      transaction.googleChatMembershipSync.update({
        where: { id: state.sync.id, schoolId },
        data: {
          status: "FAILED",
          attempts: { increment: 1 },
          lastAttemptAt: new Date(),
          lastError: message
        }
      })
    );

    if (status === 409) {
      try {
        const token = await googleChatAccessToken(state.connection);
        const existing = await googleChatRequest<{ name?: string; state?: string }>(
          token,
          `${state.spaceName}/members/${encodeURIComponent(state.studentEmail)}`
        );
        await withSchoolContextTransaction(schoolId, transaction =>
          transaction.googleChatMembershipSync.update({
            where: { id: state.sync.id, schoolId },
            data: {
              googleMembershipName: existing.name ?? null,
              status: existing.state === "INVITED" ? "INVITED" : "MEMBER",
              lastError: null
            }
          })
        );
        return { synced: true, status: existing.state === "INVITED" ? "INVITED" : "MEMBER" };
      } catch {
        // A conflict is only treated as an existing membership after Google confirms it.
      }
    }
    return { synced: false, reason: message };
  }
}

export async function removeGoogleChatEnrollment(enrollmentId: string, schoolId: string) {
  if (schoolId === DEMO_SCHOOL_ID) return { ok: true, skipped: true };

  const state = await withSchoolContextTransaction(schoolId, async transaction => {
    const sync = await transaction.googleChatMembershipSync.findFirst({
      where: { enrollmentId, schoolId },
      select: {
        id: true,
        studentEmail: true,
        googleMembershipName: true,
        subject: {
          select: {
            teacherId: true,
            googleChatSpace: { select: { spaceName: true } }
          }
        }
      }
    });
    if (!sync) return { kind: "missing" as const };

    const teacher = await transaction.user.findFirst({
      where: { id: sync.subject.teacherId, schoolId, role: "TEACHER", disabledAt: null },
      select: { id: true }
    });
    if (!teacher) return { kind: "skipped" as const };

    if (!sync.subject.googleChatSpace) {
      await transaction.googleChatMembershipSync.update({
        where: { id: sync.id, schoolId },
        data: { status: "REMOVED", lastError: null }
      });
      return { kind: "removed" as const };
    }

    const connection = await transaction.googleChatConnection.findUnique({
      where: { schoolId_teacherId: { schoolId, teacherId: sync.subject.teacherId } }
    });
    if (!connection) return { kind: "no-connection" as const };
    if (!hasApprovedGoogleChatScopes(connection.scopes) ||
        !hasGoogleChatScopes(connection.scopes, [GOOGLE_CHAT_SCOPE.memberships])) {
      return { kind: "missing-scope" as const };
    }

    return {
      kind: "ready" as const,
      syncId: sync.id,
      studentEmail: sync.studentEmail,
      membershipName: sync.googleMembershipName,
      spaceName: sync.subject.googleChatSpace.spaceName,
      connection
    };
  });

  if (state.kind === "missing" || state.kind === "removed") return { ok: true };
  if (state.kind === "skipped") return { ok: true, skipped: true };
  if (state.kind === "no-connection") {
    return { ok: false, error: "Reconnect the teacher's Google account before removing this member." };
  }
  if (state.kind === "missing-scope") {
    return { ok: false, error: "Reconnect Google Chat and approve chat.memberships before removing this member." };
  }

  const updateSync = (data: Parameters<Prisma.TransactionClient["googleChatMembershipSync"]["update"]>[0]["data"]) =>
    withSchoolContextTransaction(schoolId, transaction =>
      transaction.googleChatMembershipSync.update({
        where: { id: state.syncId, schoolId },
        data
      })
    );

  try {
    const token = await googleChatAccessToken(state.connection);
    let membershipName = state.membershipName;
    if (!membershipName) {
      try {
        const existing = await googleChatRequest<{ name?: string }>(
          token,
          `${state.spaceName}/members/${encodeURIComponent(state.studentEmail)}`
        );
        membershipName = existing.name ?? null;
      } catch (error) {
        const status = error && typeof error === "object" && "status" in error ? Number(error.status) : 0;
        if (status === 404 || status === 410) {
          await updateSync({ status: "REMOVED", lastError: null });
          return { ok: true };
        }
        throw error;
      }
    }

    if (membershipName) {
      await googleChatRequest<unknown>(token, membershipName, { method: "DELETE" });
    }
    await updateSync({ status: "REMOVED", lastError: null, lastAttemptAt: new Date() });
    return { ok: true };
  } catch (error) {
    const status = error && typeof error === "object" && "status" in error ? Number(error.status) : 0;
    if (status === 404 || status === 410) {
      await updateSync({ status: "REMOVED", lastError: null });
      return { ok: true };
    }
    const message = error instanceof Error ? error.message.slice(0, 500) : "Google Chat member removal failed.";
    await updateSync({
      status: "FAILED",
      attempts: { increment: 1 },
      lastAttemptAt: new Date(),
      lastError: message
    });
    return { ok: false, error: message };
  }
}

export async function removeGoogleChatSubjectMembers(subjectId: string, schoolId: string) {
  const records = await withSchoolContextTransaction(schoolId, transaction =>
    transaction.googleChatMembershipSync.findMany({
      where: { subjectId, schoolId, status: { not: "REMOVED" } },
      select: { enrollmentId: true }
    })
  );
  for (const record of records) {
    const result = await removeGoogleChatEnrollment(record.enrollmentId, schoolId);
    if (!result.ok) return result;
  }
  return { ok: true };
}
