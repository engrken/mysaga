/**
 * Feature switches are deliberately independent:
 * - teaser visibility is public UI-only
 * - runtime activation is server-only
 *
 * Both default to false. Enabling the teaser never enables the runtime.
 */

export function isLiveQuizTeaserEnabled(
  value = process.env.NEXT_PUBLIC_SAGA_LIVE_QUIZ_TEASER
): boolean {
  return value === "true";
}

function hasSecureProductionPubSubConfig(): boolean {
  const rawUrl = process.env.UPSTASH_REDIS_REST_URL ?? "";
  const token = process.env.UPSTASH_REDIS_REST_TOKEN ?? "";
  if (!rawUrl || !token) return false;
  try {
    const url = new URL(rawUrl);
    return url.protocol === "https:" && Boolean(url.hostname) &&
      !url.username && !url.password && !url.search && !url.hash;
  } catch {
    return false;
  }
}

function hasSecureJoinCodeSecret(): boolean {
  const secret = process.env.SAGA_LIVE_QUIZ_JOIN_CODE_SECRET ?? "";
  return Buffer.byteLength(secret, "utf8") >= 32;
}

export function isLiveQuizRuntimeEnabled(
  value = process.env.SAGA_LIVE_QUIZ_ENABLED
): boolean {
  if (value !== "true" || !hasSecureJoinCodeSecret()) return false;
  // Production classroom traffic must use shared Pub/Sub for cross-instance
  // wake-ups. PostgreSQL replay remains authoritative, but rapid polling for
  // every open student stream is not an acceptable production fallback.
  if (process.env.NODE_ENV === "production" && !hasSecureProductionPubSubConfig()) return false;
  return true;
}
