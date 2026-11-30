// One feature = one consent request = one connection record (incremental, least privilege).
// include_granted_scopes stays "false" on purpose: Drive, Chat and Sign-In must not
// silently accumulate each other's scopes, and every consent screen shows exactly its own list.

import { GoogleAuthError } from "@/lib/google-oauth-errors";

const EMAIL = "https://www.googleapis.com/auth/userinfo.email";
const PROFILE = "https://www.googleapis.com/auth/userinfo.profile";

export const GOOGLE_FEATURES = {
  signin: ["openid", EMAIL, PROFILE],
  drive: ["openid", EMAIL, "https://www.googleapis.com/auth/drive.file"],
  chat: [
    "openid",
    EMAIL,
    "https://www.googleapis.com/auth/chat.spaces.readonly",
    "https://www.googleapis.com/auth/chat.spaces.create",
    "https://www.googleapis.com/auth/chat.memberships",
    "https://www.googleapis.com/auth/chat.messages.create"
  ]
} as const;

export type GoogleFeature = keyof typeof GOOGLE_FEATURES;

// Google may return short aliases ("email", "profile") instead of full URLs.
const ALIASES: Record<string, string> = { email: EMAIL, profile: PROFILE };
const normalize = (scope: string) => ALIASES[scope] ?? scope;

export function missingScopes(granted: string | null | undefined, feature: GoogleFeature): string[] {
  const have = new Set((granted ?? "").split(/\s+/).filter(Boolean).map(normalize));
  return GOOGLE_FEATURES[feature].filter(scope => !have.has(scope));
}

/** Call before every API request with the scopes stored on the connection record. */
export function assertScopes(granted: string | null | undefined, feature: GoogleFeature) {
  const missing = missingScopes(granted, feature);
  if (missing.length) {
    throw new GoogleAuthError("SCOPE_MISSING", "A required Google permission is missing. Reconnect and approve every requested permission.", 403, missing);
  }
}

export function buildGoogleAuthUrl(input: {
  feature: GoogleFeature;
  state: string;
  redirectUri: string;
  clientId: string;
  loginHint?: string;
  extra?: Record<string, string>; // e.g. PKCE/nonce for sign-in
}) {
  const url = new URL("https://accounts.google.com/o/oauth2/v2/auth");
  const params: Record<string, string> = {
    client_id: input.clientId,
    redirect_uri: input.redirectUri,
    response_type: "code",
    scope: GOOGLE_FEATURES[input.feature].join(" "),
    state: input.state,
    include_granted_scopes: "false",
    ...(input.feature === "signin"
      ? { prompt: "select_account" }
      : { access_type: "offline", prompt: "consent" }),
    ...(input.loginHint ? { login_hint: input.loginHint } : {}),
    ...(input.extra ?? {})
  };
  url.search = new URLSearchParams(params).toString();
  return url.toString();
}
