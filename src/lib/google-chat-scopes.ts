export const GOOGLE_CHAT_SCOPE = {
  spacesReadonly: "https://www.googleapis.com/auth/chat.spaces.readonly",
  memberships: "https://www.googleapis.com/auth/chat.memberships",
  spacesCreate: "https://www.googleapis.com/auth/chat.spaces.create"
} as const;

export const GOOGLE_CHAT_IDENTITY_SCOPES = [
  "openid",
  "https://www.googleapis.com/auth/userinfo.email"
] as const;

export const GOOGLE_CHAT_ADMIN_SCOPES = [
  GOOGLE_CHAT_SCOPE.spacesReadonly,
  GOOGLE_CHAT_SCOPE.memberships,
  GOOGLE_CHAT_SCOPE.spacesCreate
] as const;

export const GOOGLE_CHAT_RETIRED_MESSAGE_SCOPES = [
  "https://www.googleapis.com/auth/chat.messages.create"
] as const;

export const GOOGLE_CHAT_ALLOWED_SCOPES = [
  ...GOOGLE_CHAT_IDENTITY_SCOPES,
  ...GOOGLE_CHAT_ADMIN_SCOPES
] as const;

export function hasGoogleChatScopes(
  grantedScopeValue: string | null | undefined,
  requiredScopes: readonly string[]
) {
  const granted = new Set((grantedScopeValue ?? "").split(/\s+/).filter(Boolean));
  return requiredScopes.every(scope => granted.has(scope));
}

export function hasOnlyGoogleChatScopes(grantedScopeValue: string | null | undefined) {
  const granted = (grantedScopeValue ?? "").split(/\s+/).filter(Boolean);
  const allowed = new Set<string>(GOOGLE_CHAT_ALLOWED_SCOPES);
  return granted.length > 0 && granted.every(scope => allowed.has(scope));
}

export function hasApprovedGoogleChatScopes(grantedScopeValue: string | null | undefined) {
  return hasOnlyGoogleChatScopes(grantedScopeValue) &&
    hasGoogleChatScopes(grantedScopeValue, GOOGLE_CHAT_ALLOWED_SCOPES);
}

export function hasRetiredGoogleChatMessageScope(grantedScopeValue: string | null | undefined) {
  const granted = new Set((grantedScopeValue ?? "").split(/\s+/).filter(Boolean));
  return GOOGLE_CHAT_RETIRED_MESSAGE_SCOPES.some(scope => granted.has(scope));
}
