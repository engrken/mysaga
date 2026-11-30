// Typed errors so API routes can tell the UI exactly what to do:
// reconnect (revoked / missing scope) vs. retry (transient API error).

export type GoogleAuthErrorCode = "NOT_CONNECTED" | "REVOKED" | "SCOPE_MISSING" | "API_ERROR";

export class GoogleAuthError extends Error {
  constructor(
    readonly code: GoogleAuthErrorCode,
    message: string,
    readonly status = 0,
    readonly missingScopes: string[] = []
  ) {
    super(message);
    this.name = "GoogleAuthError";
  }
  get needsReconnect() {
    return this.code !== "API_ERROR";
  }
}

type GoogleErrorBody = {
  error?: {
    code?: number;
    message?: string;
    status?: string;
    errors?: Array<{ reason?: string }>;
    details?: Array<{ reason?: string }>;
  } | string;
  error_description?: string;
};

/** Convert a failed Google REST response into a GoogleAuthError. */
export function parseGoogleApiError(status: number, body: unknown): GoogleAuthError {
  const payload = (body ?? {}) as GoogleErrorBody;
  const err = typeof payload.error === "object" ? payload.error : undefined;
  const message = err?.message || (typeof payload.error === "string" ? payload.error : "") || "Google API request failed.";
  const reasons = [...(err?.details ?? []), ...(err?.errors ?? [])].map(item => item.reason);

  if (status === 401 || err?.status === "UNAUTHENTICATED") {
    return new GoogleAuthError("REVOKED", "Google access was revoked or expired. Please reconnect your Google account.", status);
  }
  if (status === 403 && (reasons.includes("ACCESS_TOKEN_SCOPE_INSUFFICIENT") || /insufficient authentication scopes/i.test(message))) {
    return new GoogleAuthError("SCOPE_MISSING", "A required Google permission was not granted. Reconnect and approve every requested permission.", status);
  }
  return new GoogleAuthError("API_ERROR", message.slice(0, 300), status);
}

/** Token endpoint failures: `invalid_grant` means the refresh token was revoked or expired. */
export function parseTokenError(status: number, body: unknown): GoogleAuthError {
  const payload = (body ?? {}) as GoogleErrorBody;
  const code = typeof payload.error === "string" ? payload.error : "";
  if (code === "invalid_grant") {
    return new GoogleAuthError("REVOKED", "Your Google connection was revoked or expired. Please reconnect.", status);
  }
  return new GoogleAuthError("API_ERROR", "Google could not refresh the connection. Please try again.", status);
}

/** Use inside Next.js route handlers: return a consistent JSON shape the UI understands. */
export function googleErrorResponse(error: unknown) {
  if (error instanceof GoogleAuthError) {
    return Response.json(
      { ok: false, code: error.code, reconnect: error.needsReconnect, error: error.message },
      { status: error.needsReconnect ? 409 : error.status >= 400 && error.status < 600 ? error.status : 502 }
    );
  }
  return Response.json({ ok: false, code: "API_ERROR", reconnect: false, error: "Unexpected Google integration error." }, { status: 500 });
}
