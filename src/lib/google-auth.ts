import { createHash, randomBytes } from "node:crypto";
import { createRemoteJWKSet, SignJWT, jwtVerify } from "jose";
import { cookies } from "next/headers";
import { prisma } from "@/lib/prisma";
import { createSession, tenantManagerIdentity } from "@/lib/auth";
import { syncStudentClassMaterialDrivePermissions } from "@/lib/google-drive-permissions";

const NONCE_COOKIE = "saga_google_login_nonce";
const VERIFIER_COOKIE = "saga_google_login_verifier";
// Short-lived display cookie: the Google name/picture shown once after sign-in
// (userinfo.profile). Never stored in the database and never contains a token.
const PROFILE_COOKIE = "saga_google_profile";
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

export async function createGoogleSignInOAuthUrl(schoolId: string) {
  const clientId = requiredGoogleEnv("GOOGLE_CLIENT_ID");
  const redirectUri = callbackUri();
  const nonce = randomBytes(32).toString("base64url");
  const verifier = randomBytes(32).toString("base64url");
  const challenge = createHash("sha256").update(verifier).digest("base64url");
  const state = await new SignJWT({ purpose: "google-login", schoolId, nonce, redirectUri })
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
    try {
      await syncStudentClassMaterialDrivePermissions({
        studentId: user.id,
        schoolId: user.schoolId,
        googleSubject: identity.sub,
        googleEmail: email
      });
    } catch (cause) {
      // Authentication succeeds even when Drive is temporarily unavailable.
      // A subsequent sign-in retries synchronization; no public permission is created.
      console.error("Student Google Drive access synchronization deferred:", cause);
    }
  }

  const managerVerified = (await tenantManagerIdentity(user)) !== null;
  await createSession({
    id: user.id,
    role: user.role,
    schoolId: user.schoolId,
    emailIdentityChangedAt: user.emailIdentityChangedAt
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
