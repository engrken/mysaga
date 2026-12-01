export type GoogleOAuthReturnTarget = {
  returnOrigin: string;
  returnTo: string;
};

const KNOWN_SAGA_ORIGINS = [
  "https://my.sagaportal.online",
  "https://sagaportal.online",
  "https://mysaga.vercel.app",
  "https://faculty-grade-portal-kentbsece-7567.vercel.app",
  "https://faculty-grade-portal-git-main-kentbsece-7567.vercel.app"
];

function allowedOrigins() {
  const origins = new Set(KNOWN_SAGA_ORIGINS);
  for (const value of [
    process.env.APP_URL,
    process.env.NEXT_PUBLIC_APP_URL,
    process.env.GOOGLE_REDIRECT_URI,
    process.env.NEXT_PUBLIC_GOOGLE_OAUTH_CALLBACK_ORIGIN
  ]) {
    if (!value) continue;
    try {
      const url = new URL(value);
      if (url.protocol === "https:" || (process.env.NODE_ENV !== "production" && url.hostname === "localhost")) {
        origins.add(url.origin);
      }
    } catch {
      // Ignore malformed optional URL configuration.
    }
  }
  if (process.env.NODE_ENV !== "production") origins.add("http://localhost:3000");
  return origins;
}

function trustedOrigin(value: string) {
  const url = new URL(value);
  if (url.origin !== value || !allowedOrigins().has(url.origin)) {
    throw new Error("The Google OAuth return origin is not an approved SAGA Portal domain.");
  }
  return url.origin;
}

function safeReturnPath(value: unknown, origin: string) {
  if (typeof value !== "string" || !value.startsWith("/") || value.startsWith("//") || value.includes("\\\\") || /[\\r\\n]/.test(value)) {
    return "/";
  }
  try {
    const url = new URL(value, origin);
    if (url.origin !== origin) return "/";
    return url.pathname + url.search + url.hash;
  } catch {
    return "/";
  }
}

/**
 * Captures the same-origin page that initiated OAuth. Only known SAGA domains
 * are accepted, and returnTo is reduced to a local path to prevent open redirects.
 */
export function createGoogleOAuthReturnTarget(requestUrl: string, returnTo?: string | null): GoogleOAuthReturnTarget {
  const returnOrigin = trustedOrigin(new URL(requestUrl).origin);
  return {
    returnOrigin,
    returnTo: safeReturnPath(returnTo ?? "/", returnOrigin)
  };
}

/**
 * Reads a previously signed OAuth return target after the caller has verified
 * the JWT signature. The fallback keeps OAuth flows started before this claim
 * was introduced compatible during the short state-token lifetime.
 */
export function readGoogleOAuthReturnTarget(
  payload: { returnOrigin?: unknown; returnTo?: unknown },
  callbackOrigin: string
): GoogleOAuthReturnTarget {
  const fallback = process.env.APP_URL || process.env.NEXT_PUBLIC_APP_URL || callbackOrigin;
  const returnOrigin = typeof payload.returnOrigin === "string"
    ? trustedOrigin(payload.returnOrigin)
    : trustedOrigin(new URL(fallback).origin);
  return {
    returnOrigin,
    returnTo: safeReturnPath(payload.returnTo, returnOrigin)
  };
}
