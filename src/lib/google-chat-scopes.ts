export const GOOGLE_CHAT_SCOPE = {
  spacesReadonly: "https://www.googleapis.com/auth/chat.spaces.readonly",
  memberships: "https://www.googleapis.com/auth/chat.memberships",
  messagesCreate: "https://www.googleapis.com/auth/chat.messages.create",
  spacesCreate: "https://www.googleapis.com/auth/chat.spaces.create"
} as const;

export const GOOGLE_CHAT_IDENTITY_SCOPES = [
  "openid",
  "https://www.googleapis.com/auth/userinfo.email"
] as const;

export const GOOGLE_CHAT_ADMIN_SCOPES = [
  GOOGLE_CHAT_SCOPE.spacesReadonly,
  GOOGLE_CHAT_SCOPE.memberships,
  GOOGLE_CHAT_SCOPE.messagesCreate,
  GOOGLE_CHAT_SCOPE.spacesCreate
] as const;

export const GOOGLE_CHAT_STUDENT_SCOPES = [
  ...GOOGLE_CHAT_IDENTITY_SCOPES,
  GOOGLE_CHAT_SCOPE.messagesCreate
] as const;

export function hasGoogleChatScopes(
  grantedScopeValue: string | null | undefined,
  requiredScopes: readonly string[]
) {
  const granted = new Set((grantedScopeValue ?? "").split(/\s+/).filter(Boolean));
  return requiredScopes.every(scope => granted.has(scope));
}
