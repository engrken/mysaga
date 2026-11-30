// Thin Drive v3 and Chat v1 wrappers with revoked-token / missing-scope handling.
// Pass an already-refreshed access token; refresh with refreshAccessToken() below.

import { GoogleAuthError, parseGoogleApiError, parseTokenError } from "@/lib/google-oauth-errors";

async function call<T>(url: string, token: string, init: RequestInit = {}): Promise<T> {
  const response = await fetch(url, {
    ...init,
    headers: { Authorization: `Bearer ${token}`, ...(init.headers ?? {}) },
    cache: "no-store"
  });
  const body = response.status === 204 ? null : await response.json().catch(() => null);
  if (!response.ok) throw parseGoogleApiError(response.status, body);
  return body as T;
}

/** Refresh helper: maps invalid_grant to GoogleAuthError("REVOKED"). */
export async function refreshAccessToken(refreshToken: string) {
  const clientId = process.env.GOOGLE_CLIENT_ID?.trim();
  const clientSecret = process.env.GOOGLE_CLIENT_SECRET?.trim();
  if (!clientId || !clientSecret) throw new GoogleAuthError("API_ERROR", "Google integration is not configured.", 500);
  const response = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: clientId,
      client_secret: clientSecret,
      refresh_token: refreshToken,
      grant_type: "refresh_token"
    }),
    cache: "no-store"
  });
  const body = await response.json().catch(() => null);
  if (!response.ok || !body?.access_token) throw parseTokenError(response.status, body);
  return { accessToken: body.access_token as string, expiresIn: Number(body.expires_in ?? 3600) };
}

// ---------------------------------------------------------------- Drive v3 (drive.file)
const DRIVE = "https://www.googleapis.com/drive/v3";
const DRIVE_UPLOAD = "https://www.googleapis.com/upload/drive/v3";
const DRIVE_FIELDS = "id,name,mimeType,size,webViewLink,appProperties";

export type DriveFile = { id: string; name: string; mimeType: string; size?: string; webViewLink?: string; appProperties?: Record<string, string> };

/** With drive.file this only ever returns files created by SAGA for this user. */
export function listAppFiles(token: string, pageToken?: string) {
  const q = new URLSearchParams({ pageSize: "50", q: "trashed = false", fields: `nextPageToken,files(${DRIVE_FIELDS})` });
  if (pageToken) q.set("pageToken", pageToken);
  return call<{ files: DriveFile[]; nextPageToken?: string }>(`${DRIVE}/files?${q}`, token);
}

export function getFile(token: string, fileId: string) {
  return call<DriveFile>(`${DRIVE}/files/${encodeURIComponent(fileId)}?fields=${DRIVE_FIELDS}`, token);
}

/** Starts a resumable upload. The browser then PUTs bytes to the returned URL directly. */
export async function createResumableUpload(token: string, meta: {
  name: string; mimeType: string; size: number; origin: string; appProperties?: Record<string, string>;
}) {
  const response = await fetch(`${DRIVE_UPLOAD}/files?uploadType=resumable&fields=${DRIVE_FIELDS}`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json; charset=UTF-8",
      "X-Upload-Content-Type": meta.mimeType,
      "X-Upload-Content-Length": String(meta.size),
      Origin: meta.origin // lets Google answer the browser's CORS preflight for the session URL
    },
    body: JSON.stringify({ name: meta.name, mimeType: meta.mimeType, appProperties: meta.appProperties }),
    cache: "no-store"
  });
  if (!response.ok) throw parseGoogleApiError(response.status, await response.json().catch(() => null));
  const uploadUrl = response.headers.get("location");
  if (!uploadUrl) throw new GoogleAuthError("API_ERROR", "Google did not return an upload session.", 502);
  return { uploadUrl };
}

// ---------------------------------------------------------------- Chat v1
const CHAT = "https://chat.googleapis.com/v1";

export type ChatSpace = { name: string; displayName?: string; spaceType?: string };

// chat.spaces.readonly
export async function listSpaces(token: string) {
  const spaces: ChatSpace[] = [];
  let pageToken: string | undefined;
  do {
    const q = new URLSearchParams({ pageSize: "100", filter: 'spaceType = "SPACE"' });
    if (pageToken) q.set("pageToken", pageToken);
    const page = await call<{ spaces?: ChatSpace[]; nextPageToken?: string }>(`${CHAT}/spaces?${q}`, token);
    spaces.push(...(page.spaces ?? []));
    pageToken = page.nextPageToken;
  } while (pageToken);
  return spaces;
}

// chat.spaces.create  (requestId makes a retried click idempotent)
export function createSpace(token: string, displayName: string, requestId: string) {
  return call<ChatSpace>(`${CHAT}/spaces?requestId=${encodeURIComponent(requestId)}`, token, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ spaceType: "SPACE", displayName: displayName.slice(0, 128) })
  });
}

// chat.memberships
export function addMember(token: string, spaceName: string, email: string) {
  return call<{ name?: string; state?: string }>(`${CHAT}/${spaceName}/members`, token, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ member: { name: `users/${email.toLowerCase()}`, type: "HUMAN" } })
  });
}

export function removeMember(token: string, membershipName: string) {
  return call<unknown>(`${CHAT}/${membershipName}`, token, { method: "DELETE" });
}

// chat.messages.create  (plain text; card messages need app authentication)
export function postText(token: string, spaceName: string, text: string) {
  return call<{ name?: string }>(`${CHAT}/${spaceName}/messages`, token, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ text: text.slice(0, 4000) })
  });
}
