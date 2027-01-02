import { createHash, randomBytes } from "node:crypto";
import { createRemoteJWKSet, SignJWT, jwtVerify } from "jose";
import { cookies } from "next/headers";
import { prisma } from "@/lib/prisma";
import { withPublicClassInvitationUserContextInTransaction, withPublicGoogleClassInvitationContextTransaction } from "@/lib/tenant-context";
import { createSession, getSession, tenantManagerIdentity } from "@/lib/auth";
import { syncStudentClassMaterialDrivePermissions } from "@/lib/google-drive-permissions";
import { syncGoogleChatEnrollment } from "@/lib/google-chat";
import { syncGoogleChatMembershipsForStudent } from "@/lib/google-chat-provisioning";
import { ClassEnrollmentError, enrollVerifiedStudentInTransaction } from "@/lib/class-enrollment";
import bcrypt from "bcryptjs";

const NONCE_COOKIE = "saga_google_login_nonce";
const VERIFIER_COOKIE = "saga_google_login_verifier";
// Short-lived display cookie: the Google name/picture shown once after sign-in
// (userinfo.profile). Never stored in the database and never contains a token.
const PROFILE_COOKIE = "saga_google_profile";
const IDENTITY_LINK_NONCE_COOKIE = "saga_google_identity_link_nonce";
const IDENTITY_LINK_VERIFIER_COOKIE = "saga_google_identity_link_verifier";

export const CURRENT_TERMS_VERSION = "2026-12-17.1";
type GoogleClassInvitationState = {
  inviteHash: string;
  studentNumber: string;
  termsVersion: string;
  privacyAcknowledged: true;
  termsAcknowledged: true;
};
const GOOGLE_JWKS = createRemoteJWKSet(new URL("https://www.googleapis.com/oauth2/v3/certs"));

function requiredGoogleEnv(name: string) {
  const value = process.env[name]?.trim();
  if (!value) throw new GoogleSignInError("not-configured", "Google Sign-In is not configured yet.");
  return value;
}

function stateKey() {
  const secret = process.env.AUTH_SECRET;
  if (!secret || secret.length < 32) throw new GoogleSignInError("not-configured", "Google Sign-In is not configured yet.");
  return new TextEncoder().encode(secret);
}

const DRIVE_PERMISSION_SYNC_COOLDOWN_MS = 15 * 60 * 1000;

async function syncStudentClassMaterialDrivePermissionsIfDue(input: {
  studentId: string;
  schoolId: string;
  googleSubject: string;
  googleEmail: string;
}) {
  const now = new Date();
  const cutoff = new Date(now.getTime() - DRIVE_PERMISSION_SYNC_COOLDOWN_MS);
  // Claim one synchronization window atomically. This avoids a full Drive ACL
  // sweep on every student login and prevents parallel login callbacks from
  // duplicating provider calls. A failed attempt becomes retryable after 15 min.
  const claimed = await prisma.googleIdentity.updateMany({
    where: {
      userId: input.studentId,
      schoolId: input.schoolId,
      OR: [
        { lastDrivePermissionSyncAt: null },
        { lastDrivePermissionSyncAt: { lt: cutoff } }
      ]
    },
    data: { lastDrivePermissionSyncAt: now }
  });
  if (claimed.count !== 1) return;
  try {
    const result = await syncStudentClassMaterialDrivePermissions(input);
    if (result.failed || result.pending) {
      console.warn("Student Google Drive permission synchronization is incomplete:", {
        granted: result.granted,
        pending: result.pending,
        failed: result.failed
      });
    }
  } catch (cause) {
    console.error("Student Google Drive access synchronization deferred:", cause);
  }
}

export class GoogleSignInError extends Error {
  constructor(readonly code: string, message: string) {
    super(message);
    this.name = "GoogleSignInError";
  }
}

function callbackUri() {
  const value = requiredGoogleEnv("GOOGLE_SSO_REDIRECT_URI");
  try {
    const url = new URL(value);
    if (url.protocol !== "https:" && url.hostname !== "localhost") {
      throw new Error("Google Sign-In callback must use HTTPS.");
    }
    return url.toString();
  } catch {
    throw new GoogleSignInError("not-configured", "Google Sign-In callback URL is invalid.");
  }
}

const cookieOptions = {
  httpOnly: true,
  secure: process.env.NODE_ENV === "production",
  sameSite: "lax" as const,
  path: "/",
  maxAge: 10 * 60
};

export async function createGoogleSignInOAuthUrl(
  schoolId: string,
  classInvitation?: GoogleClassInvitationState
) {
  const clientId = requiredGoogleEnv("GOOGLE_CLIENT_ID");
  const redirectUri = callbackUri();
  const nonce = randomBytes(32).toString("base64url");
  const verifier = randomBytes(32).toString("base64url");
  const challenge = createHash("sha256").update(verifier).digest("base64url");
  if (classInvitation &&
      (!/^[a-f0-9]{64}$/.test(classInvitation.inviteHash) ||
       !classInvitation.studentNumber.trim() ||
       classInvitation.studentNumber.trim().length > 40 ||
       classInvitation.termsVersion !== CURRENT_TERMS_VERSION ||
       classInvitation.privacyAcknowledged !== true ||
       classInvitation.termsAcknowledged !== true)) {
    throw new GoogleSignInError("invalid-state", "The class invitation sign-in request is invalid.");
  }
  const statePayload = classInvitation
    ? {
        purpose: "google-login",
        schoolId,
        nonce,
        redirectUri,
        classInvitation: {
          inviteHash: classInvitation.inviteHash,
          studentNumber: classInvitation.studentNumber.trim().toUpperCase(),
          termsVersion: classInvitation.termsVersion,
          privacyAcknowledged: classInvitation.privacyAcknowledged,
          termsAcknowledged: classInvitation.termsAcknowledged
        }
      }
    : { purpose: "google-login", schoolId, nonce, redirectUri };
  const state = await new SignJWT(statePayload)
    .setProtectedHeader({ alg: "HS256" })
    .setIssuedAt()
    .setExpirationTime("10m")
    .setJti(randomBytes(16).toString("hex"))
    .sign(stateKey());

  const jar = await cookies();
  jar.set(NONCE_COOKIE, nonce, cookieOptions);
  jar.set(VERIFIER_COOKIE, verifier, cookieOptions);

  const url = new URL("https://accounts.google.com/o/oauth2/v2/auth");
  url.search = new URLSearchParams({
    client_id: clientId,
    redirect_uri: redirectUri,
    response_type: "code",
    scope: "openid email profile",
    state,
    nonce,
    code_challenge: challenge,
    code_challenge_method: "S256",
    prompt: "select_account"
  }).toString();
  return url.toString();
}

export async function clearGoogleSignInCookies() {
  const jar = await cookies();
  jar.delete(NONCE_COOKIE);
  jar.delete(VERIFIER_COOKIE);
}

// Keep only a plain display name and a Google-hosted avatar URL.
function profileDisplayValue(identity: { name?: unknown; picture?: unknown }) {
  const name = typeof identity.name === "string"
    ? identity.name.replace(/[\u0000-\u001f\u007f]/g, "").trim().slice(0, 80)
    : "";
  let picture = "";
  if (typeof identity.picture === "string") {
    try {
      const url = new URL(identity.picture);
      if (url.protocol === "https:" && url.hostname.endsWith(".googleusercontent.com")) picture = url.toString();
    } catch {
      picture = "";
    }
  }
  return name || picture ? JSON.stringify({ name, picture }) : "";
}

async function completeGoogleClassInvitationOAuth(
  schoolId: string,
  invitation: GoogleClassInvitationState,
  identity: { sub: string; email: string; name?: string; picture?: string }
) {
  const email = identity.email.trim().toLowerCase();
  const studentNumber = invitation.studentNumber.trim().toUpperCase();
  // Google-created accounts receive a random, undisclosed password hash.
  // Students can establish a SAGA password through the existing reset flow.
  const generatedPasswordHash = await bcrypt.hash(randomBytes(32).toString("base64url"), 12);

  let completed: {
    user: { id: string; role: "STUDENT"; schoolId: string; emailIdentityChangedAt: Date | null; sessionVersion: number };
    schoolSlug: string;
    enrollmentId: string;
    teacherId: string;
  };
  try {
    completed = await withPublicGoogleClassInvitationContextTransaction(
      {
        invitationHash: invitation.inviteHash,
        schoolId,
        email,
        studentNumber
      },
      async tx => {
      const lockedSchools = await tx.$queryRaw<Array<{
        id: string;
        isActive: boolean;
        subscriptionStatus: string;
        subscriptionExpiresAt: Date | null;
      }>>`
        SELECT "id", "isActive", "subscriptionStatus", "subscriptionExpiresAt"
        FROM "School"
        WHERE "id" = ${schoolId}
        FOR SHARE
      `;
      const lockedSchool = lockedSchools[0];
      if (!lockedSchool) {
        throw new GoogleSignInError(
          "class-invitation-invalid",
          "This class invitation is invalid, expired, or no longer accepting students."
        );
      }
      const lockedSubjects = await tx.$queryRaw<Array<{ id: string }>>`
        SELECT "id"
        FROM "Subject"
        WHERE "schoolId" = ${schoolId} AND "joinCodeHash" = ${invitation.inviteHash}
        FOR SHARE
      `;
      if (lockedSubjects.length !== 1) {
        throw new GoogleSignInError(
          "class-invitation-invalid",
          "This class invitation is invalid, expired, or no longer accepting students."
        );
      }
      const now = new Date();
      if (!lockedSchool.isActive || lockedSchool.subscriptionStatus !== "ACTIVE" ||
          (lockedSchool.subscriptionExpiresAt && lockedSchool.subscriptionExpiresAt <= now)) {
        throw new GoogleSignInError(
          "class-invitation-invalid",
          "This class invitation is invalid, expired, or no longer accepting students."
        );
      }
      const subject = await tx.subject.findFirst({
        where: {
          schoolId,
          joinCodeHash: invitation.inviteHash,
          joinCodeExpiresAt: { gt: now },
          gradeStatus: "DRAFT"
        },
        select: {
          id: true,
          teacherId: true,
          school: {
            select: {
              slug: true,
              isActive: true,
              subscriptionStatus: true,
              subscriptionExpiresAt: true
            }
          }
        }
      });
      if (!subject || !subject.school.isActive ||
          subject.school.subscriptionStatus !== "ACTIVE" ||
          (subject.school.subscriptionExpiresAt && subject.school.subscriptionExpiresAt <= now)) {
        throw new GoogleSignInError(
          "class-invitation-invalid",
          "This class invitation is invalid, expired, or no longer accepting students."
        );
      }

      const removed = await tx.studentSchoolRemoval.findFirst({
        where: { schoolId, studentNumber, restoredAt: null },
        select: { id: true }
      });
      if (removed) {
        throw new GoogleSignInError(
          "student-removed",
          "This student record was removed from the active school roster. Contact the school administrator."
        );
      }

      // Lock the approved directory row so its registered email cannot change
      // between verification and the account/identity/enrollment transaction.
      const directoryRows = await tx.$queryRaw<Array<{
        schoolId: string;
        studentNumber: string;
        fullName: string;
        email: string;
        courseProgram: string;
        yearLevel: string;
        section: string | null;
      }>>`
        SELECT "schoolId", "studentNumber", "fullName", "email", "courseProgram", "yearLevel", "section"
        FROM "StudentDirectory"
        WHERE "schoolId" = ${schoolId} AND "studentNumber" = ${studentNumber}
        FOR UPDATE
      `;
      const directoryProfile = directoryRows[0] ?? null;
      if (directoryProfile && directoryProfile.email.trim().toLowerCase() !== email) {
        throw new GoogleSignInError(
          "student-directory-mismatch",
          "Use the Google account with the exact email address listed in your school's Student Directory."
        );
      }

      const matchingUsers = await tx.user.findMany({
        where: {
          schoolId,
          OR: [
            { studentNumber: { equals: studentNumber, mode: "insensitive" } },
            { email: { equals: email, mode: "insensitive" } }
          ]
        },
        select: {
          id: true,
          role: true,
          schoolId: true,
          studentNumber: true,
          fullName: true,
          email: true,
          emailVerifiedAt: true,
          emailIdentityChangedAt: true,
          sessionVersion: true,
          disabledAt: true
        },
        take: 3
      });
      if (matchingUsers.length > 1) {
        throw new GoogleSignInError(
          "student-account-conflict",
          "The Student ID and email point to different SAGA accounts. Contact your school administrator."
        );
      }

      let user = matchingUsers[0] ?? null;
      if (user) {
        if (user.role !== "STUDENT" || user.schoolId !== schoolId ||
            user.studentNumber?.trim().toUpperCase() !== studentNumber ||
            user.email.trim().toLowerCase() !== email) {
          throw new GoogleSignInError(
            "student-account-conflict",
            "The Student ID or email does not match the existing student account. Contact your school administrator."
          );
        }
        if (user.disabledAt) {
          throw new GoogleSignInError(
            "account-disabled",
            "This student account is disabled. Contact your school administrator."
          );
        }
        if (!directoryProfile && !user.emailVerifiedAt) {
          throw new GoogleSignInError(
            "email-not-verified",
            "Verify the email address on your existing SAGA account before linking Google."
          );
        }
      } else {
        if (!directoryProfile) {
          throw new GoogleSignInError(
            "student-directory-required",
            "This Student ID is not yet approved in the school's Student Directory. Use the registration fallback to request approval."
          );
        }
        user = await tx.user.create({
          data: {
            schoolId,
            fullName: directoryProfile.fullName,
            email,
            passwordHash: generatedPasswordHash,
            role: "STUDENT",
            studentNumber: directoryProfile.studentNumber,
            courseProgram: directoryProfile.courseProgram,
            yearLevel: directoryProfile.yearLevel,
            section: directoryProfile.section ?? "A",
            emailVerifiedAt: now,
            privacyNoticeAcceptedAt: now,
            termsAcceptedAt: now,
            termsOfServiceVersion: invitation.termsVersion
          },
          select: {
            id: true,
            role: true,
            schoolId: true,
            studentNumber: true,
            fullName: true,
            email: true,
            emailVerifiedAt: true,
            emailIdentityChangedAt: true,
            sessionVersion: true,
            disabledAt: true
          }
        });
      }

      const lockedUsers = await tx.$queryRaw<Array<{ id: string }>>`
        SELECT "id"
        FROM "User"
        WHERE "id" = ${user.id}
          AND "schoolId" = ${schoolId}
          AND "role" = 'STUDENT'
          AND upper(btrim("studentNumber")) = ${studentNumber}
          AND lower(btrim("email")) = ${email}
          AND "disabledAt" IS NULL
        FOR UPDATE
      `;
      if (lockedUsers.length !== 1) {
        throw new GoogleSignInError(
          "student-account-conflict",
          "The student account changed while Google sign-in was completing. Start again."
        );
      }

      const currentUser = await tx.user.findUnique({
        where: { id: user.id },
        select: {
          id: true,
          role: true,
          schoolId: true,
          studentNumber: true,
          fullName: true,
          email: true,
          emailVerifiedAt: true,
          emailIdentityChangedAt: true,
          sessionVersion: true,
          disabledAt: true
        }
      });
      if (!currentUser || currentUser.role !== "STUDENT" ||
          currentUser.schoolId !== schoolId ||
          currentUser.studentNumber?.trim().toUpperCase() !== studentNumber ||
          currentUser.email.trim().toLowerCase() !== email || currentUser.disabledAt) {
        throw new GoogleSignInError(
          "student-account-conflict",
          "The student account changed while Google sign-in was completing. Start again."
        );
      }
      if (!directoryProfile && !currentUser.emailVerifiedAt) {
        throw new GoogleSignInError(
          "email-not-verified",
          "Verify the email address on your existing SAGA account before linking Google."
        );
      }

      return withPublicClassInvitationUserContextInTransaction(tx, currentUser.id, async userTx => {
        const bySubject = await userTx.googleIdentity.findUnique({
          where: { schoolId_googleSubject: { schoolId, googleSubject: identity.sub } },
          select: { userId: true }
        });
        if (bySubject && bySubject.userId !== user.id) {
          throw new GoogleSignInError(
            "identity-conflict",
            "This Google account is already linked to a different SAGA account at this school."
          );
        }
        const byUser = await userTx.googleIdentity.findUnique({
          where: { userId: user.id },
          select: { schoolId: true, googleSubject: true }
        });
        if (byUser && byUser.schoolId !== schoolId) {
          throw new GoogleSignInError(
            "identity-conflict",
            "This SAGA account is linked to a different school identity."
          );
        }
        if (byUser && byUser.googleSubject !== identity.sub) {
          throw new GoogleSignInError(
            "identity-already-linked",
            "This SAGA account is already linked to a different Google account."
          );
        }

        const verified = await userTx.user.updateMany({
          where: {
            id: user.id,
            schoolId,
            role: "STUDENT",
            studentNumber: { equals: studentNumber, mode: "insensitive" },
            email: { equals: email, mode: "insensitive" },
            disabledAt: null
          },
          data: {
            emailVerifiedAt: currentUser.emailVerifiedAt ?? now,
            privacyNoticeAcceptedAt: now,
            termsAcceptedAt: now,
            termsOfServiceVersion: invitation.termsVersion
          }
        });
        if (verified.count !== 1) {
          throw new GoogleSignInError(
            "student-account-conflict",
            "The student account changed while Google sign-in was completing. Start again."
          );
        }
        const verifiedUser = await userTx.user.findUnique({
          where: { id: user.id },
          select: {
            id: true,
            role: true,
            schoolId: true,
            studentNumber: true,
            fullName: true,
            email: true,
            emailVerifiedAt: true,
            emailIdentityChangedAt: true,
            sessionVersion: true
          }
        });
        if (!verifiedUser || verifiedUser.role !== "STUDENT" ||
            verifiedUser.schoolId !== schoolId || !verifiedUser.emailVerifiedAt) {
          throw new GoogleSignInError(
            "student-account-conflict",
            "The student account changed while Google sign-in was completing. Start again."
          );
        }

        await userTx.googleIdentity.upsert({
          where: { userId: user.id },
          create: {
            schoolId,
            userId: user.id,
            googleSubject: identity.sub,
            googleEmail: email,
            emailVerifiedAt: now,
            lastSeenAt: now
          },
          update: {
            googleEmail: email,
            emailVerifiedAt: now,
            lastSeenAt: now
          }
        });

        const enrollment = await enrollVerifiedStudentInTransaction(
          userTx,
          subject.id,
          schoolId,
          verifiedUser,
          verifiedUser.id,
          invitation.inviteHash
        );
        return {
          user: { ...verifiedUser, role: "STUDENT" as const },
          schoolSlug: subject.school.slug,
          enrollmentId: enrollment.enrollmentId,
          teacherId: subject.teacherId
        };
      });
      }
    );
  } catch (cause) {
    if (cause instanceof GoogleSignInError) throw cause;
    if (cause instanceof ClassEnrollmentError) {
      throw new GoogleSignInError("class-enrollment-failed", cause.message);
    }
    if (cause && typeof cause === "object" && "code" in cause && cause.code === "P2002") {
      throw new GoogleSignInError(
        "student-account-conflict",
        "A SAGA account or class roster entry already exists for this Student ID or email. Contact your school administrator."
      );
    }
    throw cause;
  }

  try {
    await syncGoogleChatEnrollment(completed.enrollmentId, schoolId, completed.teacherId);
  } catch {
    // Google Chat is optional; enrollment remains successful.
  }
  await syncStudentClassMaterialDrivePermissionsIfDue({
    studentId: completed.user.id,
    schoolId,
    googleSubject: identity.sub,
    googleEmail: email
  });

  await createSession({
    id: completed.user.id,
    role: completed.user.role,
    schoolId: completed.user.schoolId,
    emailIdentityChangedAt: completed.user.emailIdentityChangedAt,
    sessionVersion: completed.user.sessionVersion
  }, false, false);

  const profileValue = profileDisplayValue(identity);
  if (profileValue) {
    const jar = await cookies();
    jar.set(PROFILE_COOKIE, profileValue, {
      httpOnly: false,
      secure: process.env.NODE_ENV === "production",
      sameSite: "lax",
      path: "/",
      maxAge: 60
    });
  }

  return {
    redirectTo: `/${encodeURIComponent(completed.schoolSlug)}/overview?googleSignIn=success&classJoined=1`
  };
}

export async function completeGoogleSignInOAuth(code: string, state: string) {
  const jar = await cookies();
  const nonceCookie = jar.get(NONCE_COOKIE)?.value;
  const verifierCookie = jar.get(VERIFIER_COOKIE)?.value;
  await clearGoogleSignInCookies();

  let statePayload;
  try {
    const verifiedState = await jwtVerify(state, stateKey(), { algorithms: ["HS256"] });
    statePayload = verifiedState.payload;
  } catch {
    throw new GoogleSignInError("invalid-state", "This Google sign-in request expired. Please try again.");
  }

  const expectedRedirectUri = callbackUri();
  if (statePayload.purpose !== "google-login" ||
      typeof statePayload.schoolId !== "string" ||
      typeof statePayload.nonce !== "string" ||
      statePayload.redirectUri !== expectedRedirectUri ||
      !nonceCookie ||
      nonceCookie !== statePayload.nonce ||
      !verifierCookie) {
    throw new GoogleSignInError("invalid-state", "This Google sign-in request expired. Please try again.");
  }

  const clientId = requiredGoogleEnv("GOOGLE_CLIENT_ID");
  const tokenResponse = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      code,
      client_id: clientId,
      client_secret: requiredGoogleEnv("GOOGLE_CLIENT_SECRET"),
      redirect_uri: expectedRedirectUri,
      grant_type: "authorization_code",
      code_verifier: verifierCookie
    }),
    cache: "no-store"
  });
  const tokens = await tokenResponse.json().catch(() => null) as null | { id_token?: string };
  if (!tokenResponse.ok || !tokens?.id_token) {
    throw new GoogleSignInError("token-exchange-failed", "Google could not complete sign-in. Please try again.");
  }

  let identity: { sub?: string; email?: string; email_verified?: boolean; nonce?: string; name?: string; picture?: string };
  try {
    const verifiedToken = await jwtVerify(tokens.id_token, GOOGLE_JWKS, {
      algorithms: ["RS256"],
      issuer: ["accounts.google.com", "https://accounts.google.com"],
      audience: clientId
    });
    identity = verifiedToken.payload as typeof identity;
  } catch {
    throw new GoogleSignInError("identity-unverified", "Google could not verify this account. Please try again.");
  }

  if (identity.nonce !== nonceCookie ||
      typeof identity.sub !== "string" || !identity.sub ||
      typeof identity.email !== "string" || identity.email_verified !== true) {
    throw new GoogleSignInError("identity-unverified", "Google must provide a verified email address for this account.");
  }

  if (statePayload.classInvitation !== undefined) {
    const invitation = statePayload.classInvitation as Partial<GoogleClassInvitationState> | null;
    if (!invitation ||
        typeof invitation.inviteHash !== "string" || !/^[a-f0-9]{64}$/.test(invitation.inviteHash) ||
        typeof invitation.studentNumber !== "string" || !invitation.studentNumber.trim() ||
        invitation.studentNumber.length > 40 || invitation.termsVersion !== CURRENT_TERMS_VERSION ||
        invitation.privacyAcknowledged !== true || invitation.termsAcknowledged !== true ||
        typeof identity.sub !== "string" || typeof identity.email !== "string") {
      throw new GoogleSignInError("invalid-state", "This class invitation sign-in request could not be verified.");
    }
    return completeGoogleClassInvitationOAuth(
      statePayload.schoolId as string,
      invitation as GoogleClassInvitationState,
      { sub: identity.sub, email: identity.email, name: identity.name, picture: identity.picture }
    );
  }

  const email = identity.email.trim().toLowerCase();
  const existingGoogleIdentity = await prisma.googleIdentity.findUnique({
    where: {
      schoolId_googleSubject: {
        schoolId: statePayload.schoolId,
        googleSubject: identity.sub
      }
    },
    select: { userId: true }
  });
  const user = await prisma.user.findFirst({
    where: existingGoogleIdentity
      ? { id: existingGoogleIdentity.userId, schoolId: statePayload.schoolId }
      : {
          schoolId: statePayload.schoolId,
          email: { equals: email, mode: "insensitive" }
        },
    select: {
      id: true,
      role: true,
      schoolId: true,
      email: true,
      emailVerifiedAt: true,
      emailIdentityChangedAt: true,
      sessionVersion: true,
      disabledAt: true,
      tenantManagerEmail: true,
      school: {
        select: {
          slug: true,
          isActive: true,
          subscriptionStatus: true,
          subscriptionExpiresAt: true
        }
      }
    }
  });

  if (!user || !["TEACHER", "STUDENT"].includes(user.role)) {
    throw new GoogleSignInError(
      "account-not-found",
      "This Google email is not registered for the selected school. Use the email linked to your SAGA account or contact your school administrator."
    );
  }
  if (user.disabledAt) throw new GoogleSignInError("account-disabled", "This student account has been removed from the active school roster. Contact your school administrator.");
  if (!user.school.isActive || user.school.subscriptionStatus !== "ACTIVE" ||
      (user.school.subscriptionExpiresAt && user.school.subscriptionExpiresAt <= new Date())) {
    throw new GoogleSignInError("school-inactive", "This school workspace is inactive or its subscription has expired.");
  }

  // Preserve SAGA's existing OTP verification policy. Google login does not
  // silently verify a newly registered or still-pending SAGA account.
  if (!user.emailVerifiedAt) {
    throw new GoogleSignInError(
      "email-not-verified",
      "Verify your SAGA account using its email code before signing in with Google."
    );
  }

  // Link verified Google identities by Google's stable subject, scoped to the
  // school tenant. Email is only the first-link check; it is not the durable key.
  try {
    await prisma.$transaction(async tx => {
      const bySubject = await tx.googleIdentity.findUnique({
        where: {
          schoolId_googleSubject: {
            schoolId: user.schoolId,
            googleSubject: identity.sub!
          }
        },
        select: { userId: true }
      });
      if (bySubject && bySubject.userId !== user.id) {
        throw new GoogleSignInError(
          "identity-conflict",
          "This Google account is already linked to a different SAGA account at this school. Contact your school administrator."
        );
      }
      const byUser = await tx.googleIdentity.findUnique({
        where: { userId: user.id },
        select: { schoolId: true, googleSubject: true }
      });
      if (byUser && byUser.schoolId !== user.schoolId) {
        throw new GoogleSignInError(
          "identity-conflict",
          "This Google identity is linked to a different school account. Contact your school administrator."
        );
      }
      if (byUser && byUser.googleSubject !== identity.sub) {
        throw new GoogleSignInError(
          "identity-already-linked",
          "This SAGA account is already linked to another Google account. Use the linked Google account or contact your school administrator."
        );
      }
      await tx.googleIdentity.upsert({
        where: { userId: user.id },
        create: {
          schoolId: user.schoolId,
          userId: user.id,
          googleSubject: identity.sub!,
          googleEmail: email,
          emailVerifiedAt: new Date(),
          lastSeenAt: new Date()
        },
        update: {
          googleEmail: email,
          emailVerifiedAt: new Date(),
          lastSeenAt: new Date()
        }
      });
    });
  } catch (cause) {
    if (cause instanceof GoogleSignInError) throw cause;
    const linked = await prisma.googleIdentity.findUnique({
      where: {
        schoolId_googleSubject: {
          schoolId: user.schoolId,
          googleSubject: identity.sub
        }
      },
      select: { userId: true }
    }).catch(() => null);
    if (linked?.userId !== user.id) {
      throw new GoogleSignInError(
        "identity-conflict",
        "This Google account could not be linked safely. Contact your school administrator."
      );
    }
  }

  if (user.role === "STUDENT") {
    await syncStudentClassMaterialDrivePermissionsIfDue({
      studentId: user.id,
      schoolId: user.schoolId,
      googleSubject: identity.sub,
      googleEmail: email
    });
  }

  if (user.role === "STUDENT") {
    try {
      await syncGoogleChatMembershipsForStudent({ studentId: user.id, schoolId: user.schoolId });
    } catch (cause) {
      console.warn("Student Google Chat membership synchronization deferred:", cause);
    }
  }

  const managerVerified = (await tenantManagerIdentity(user)) !== null;
  await createSession({
    id: user.id,
    role: user.role,
    schoolId: user.schoolId,
    emailIdentityChangedAt: user.emailIdentityChangedAt,
    sessionVersion: user.sessionVersion
  }, managerVerified, false);

  // userinfo.profile: show the Google name/picture once after sign-in.
  // 60-second, non-HttpOnly display cookie; nothing is stored in the database.
  const profileValue = profileDisplayValue(identity);
  if (profileValue) {
    jar.set(PROFILE_COOKIE, profileValue, {
      httpOnly: false,
      secure: process.env.NODE_ENV === "production",
      sameSite: "lax",
      path: "/",
      maxAge: 60
    });
  }

  return { redirectTo: `/${encodeURIComponent(user.school.slug)}/overview?googleSignIn=success` };
}


export class GoogleIdentityLinkError extends Error {
  constructor(readonly code: string, message: string) {
    super(message);
    this.name = "GoogleIdentityLinkError";
  }
}

/**
 * Starts an identity-only link for the currently authenticated student.
 * It deliberately uses only OpenID identity scopes and does not synchronize or
 * provision any class-material Drive permissions.
 */
export async function createGoogleIdentityLinkOAuthUrl() {
  const student = await getSession();
  if (!student || student.role !== "STUDENT" || student.isDemo || !student.emailVerifiedAt) {
    throw new GoogleIdentityLinkError(
      "account-unavailable",
      "Only a signed-in, verified student account can link a Google identity."
    );
  }

  const clientId = requiredGoogleEnv("GOOGLE_CLIENT_ID");
  const redirectUri = callbackUri();
  const nonce = randomBytes(32).toString("base64url");
  const verifier = randomBytes(32).toString("base64url");
  const challenge = createHash("sha256").update(verifier).digest("base64url");
  const state = await new SignJWT({
    purpose: "google-identity-link",
    userId: student.id,
    schoolId: student.schoolId,
    nonce,
    redirectUri
  })
    .setProtectedHeader({ alg: "HS256" })
    .setIssuedAt()
    .setExpirationTime("10m")
    .setJti(randomBytes(16).toString("hex"))
    .sign(stateKey());

  const jar = await cookies();
  jar.set(IDENTITY_LINK_NONCE_COOKIE, nonce, cookieOptions);
  jar.set(IDENTITY_LINK_VERIFIER_COOKIE, verifier, cookieOptions);

  const url = new URL("https://accounts.google.com/o/oauth2/v2/auth");
  url.search = new URLSearchParams({
    client_id: clientId,
    redirect_uri: redirectUri,
    response_type: "code",
    scope: "openid email profile",
    state,
    nonce,
    code_challenge: challenge,
    code_challenge_method: "S256",
    prompt: "select_account"
  }).toString();
  return url.toString();
}

export async function isGoogleIdentityLinkOAuthState(state: string) {
  try {
    const { payload } = await jwtVerify(state, stateKey(), { algorithms: ["HS256"] });
    return payload.purpose === "google-identity-link";
  } catch {
    return false;
  }
}

export async function clearGoogleIdentityLinkCookies() {
  const jar = await cookies();
  jar.delete(IDENTITY_LINK_NONCE_COOKIE);
  jar.delete(IDENTITY_LINK_VERIFIER_COOKIE);
}

export async function completeGoogleIdentityLinkOAuth(code: string, state: string) {
  const jar = await cookies();
  const nonceCookie = jar.get(IDENTITY_LINK_NONCE_COOKIE)?.value;
  const verifierCookie = jar.get(IDENTITY_LINK_VERIFIER_COOKIE)?.value;
  await clearGoogleIdentityLinkCookies();

  let statePayload;
  try {
    const verifiedState = await jwtVerify(state, stateKey(), { algorithms: ["HS256"] });
    statePayload = verifiedState.payload;
  } catch {
    throw new GoogleIdentityLinkError("invalid-state", "This Google identity-link request expired. Please try again.");
  }

  const expectedRedirectUri = callbackUri();
  if (
    statePayload.purpose !== "google-identity-link" ||
    typeof statePayload.userId !== "string" ||
    typeof statePayload.schoolId !== "string" ||
    typeof statePayload.nonce !== "string" ||
    statePayload.redirectUri !== expectedRedirectUri ||
    !nonceCookie ||
    nonceCookie !== statePayload.nonce ||
    !verifierCookie
  ) {
    throw new GoogleIdentityLinkError("invalid-state", "This Google identity-link request expired. Please try again.");
  }

  const clientId = requiredGoogleEnv("GOOGLE_CLIENT_ID");
  const tokenResponse = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      code,
      client_id: clientId,
      client_secret: requiredGoogleEnv("GOOGLE_CLIENT_SECRET"),
      redirect_uri: expectedRedirectUri,
      grant_type: "authorization_code",
      code_verifier: verifierCookie
    }),
    cache: "no-store"
  });
  const tokens = await tokenResponse.json().catch(() => null) as null | { id_token?: string };
  if (!tokenResponse.ok || !tokens?.id_token) {
    throw new GoogleIdentityLinkError("token-exchange-failed", "Google could not complete identity verification. Please try again.");
  }

  let identity: { sub?: string; email?: string; email_verified?: boolean; nonce?: string };
  try {
    const verifiedToken = await jwtVerify(tokens.id_token, GOOGLE_JWKS, {
      algorithms: ["RS256"],
      issuer: ["accounts.google.com", "https://accounts.google.com"],
      audience: clientId
    });
    identity = verifiedToken.payload as typeof identity;
  } catch {
    throw new GoogleIdentityLinkError("identity-unverified", "Google could not verify this account. Please try again.");
  }

  if (
    identity.nonce !== nonceCookie ||
    typeof identity.sub !== "string" ||
    !identity.sub ||
    typeof identity.email !== "string" ||
    identity.email_verified !== true
  ) {
    throw new GoogleIdentityLinkError("identity-unverified", "Google must provide a verified email address for this account.");
  }

  // The student must still be signed into the exact SAGA account that began
  // the link. Never infer account ownership from an email supplied by the browser.
  const sessionStudent = await getSession();
  if (
    !sessionStudent ||
    sessionStudent.role !== "STUDENT" ||
    sessionStudent.isDemo ||
    sessionStudent.id !== statePayload.userId ||
    sessionStudent.schoolId !== statePayload.schoolId ||
    !sessionStudent.emailVerifiedAt
  ) {
    throw new GoogleIdentityLinkError("session-required", "Sign in to the same verified student account and try again.");
  }

  const email = identity.email.trim().toLowerCase();
  const student = await prisma.user.findFirst({
    where: {
      id: statePayload.userId,
      schoolId: statePayload.schoolId,
      role: "STUDENT",
      disabledAt: null,
      emailVerifiedAt: { not: null }
    },
    select: {
      id: true,
      schoolId: true,
      email: true,
      school: { select: { slug: true, isActive: true, subscriptionStatus: true, subscriptionExpiresAt: true } }
    }
  });
  if (
    !student ||
    !student.school.isActive ||
    student.school.subscriptionStatus !== "ACTIVE" ||
    (student.school.subscriptionExpiresAt && student.school.subscriptionExpiresAt <= new Date())
  ) {
    throw new GoogleIdentityLinkError("account-unavailable", "This verified student account is no longer available.");
  }
  if (
    student.email.trim().toLowerCase() !== email ||
    sessionStudent.email.trim().toLowerCase() !== email
  ) {
    throw new GoogleIdentityLinkError(
      "email-mismatch",
      "Choose the Google account with the exact same verified email address as your SAGA student account."
    );
  }

  try {
    await prisma.$transaction(async tx => {
      const bySubject = await tx.googleIdentity.findUnique({
        where: { schoolId_googleSubject: { schoolId: student.schoolId, googleSubject: identity.sub! } },
        select: { userId: true }
      });
      if (bySubject && bySubject.userId !== student.id) {
        throw new GoogleIdentityLinkError(
          "identity-conflict",
          "This Google account is already linked to a different SAGA account at this school."
        );
      }

      const byUser = await tx.googleIdentity.findUnique({
        where: { userId: student.id },
        select: { schoolId: true, googleSubject: true }
      });
      if (byUser && (byUser.schoolId !== student.schoolId || byUser.googleSubject !== identity.sub)) {
        throw new GoogleIdentityLinkError(
          "identity-already-linked",
          "This SAGA account is already linked to a different Google account. Contact your school administrator."
        );
      }

      await tx.googleIdentity.upsert({
        where: { userId: student.id },
        create: {
          schoolId: student.schoolId,
          userId: student.id,
          googleSubject: identity.sub!,
          googleEmail: email,
          emailVerifiedAt: new Date(),
          lastSeenAt: new Date()
        },
        update: {
          googleEmail: email,
          emailVerifiedAt: new Date(),
          lastSeenAt: new Date()
        }
      });

      await tx.auditEvent.create({
        data: {
          actorId: student.id,
          action: "linked verified Google sign-in identity",
          entity: "user",
          entityId: student.id
        }
      });
    });
  } catch (cause) {
    if (cause instanceof GoogleIdentityLinkError) throw cause;
    if (cause && typeof cause === "object" && "code" in cause && cause.code === "P2002") {
      throw new GoogleIdentityLinkError("identity-conflict", "This Google account is already linked to another SAGA account.");
    }
    throw cause;
  }

  // Identity linking must not trigger Drive ACL grants; the FCU administrator
  // separately controls the one-file/two-student grant-only pilot. Google Chat
  // membership invites are separate and are safe to retry for already-enrolled
  // classes that have a teacher-linked Space.
  try {
    await syncGoogleChatMembershipsForStudent({ studentId: student.id, schoolId: student.schoolId });
  } catch (cause) {
    console.warn("Student Google Chat membership synchronization deferred after identity linking:", cause);
  }

  return {
    redirectTo: `/${encodeURIComponent(student.school.slug)}/profile?googleIdentityLink=success`
  };
}
