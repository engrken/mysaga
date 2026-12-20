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

export function isLiveQuizRuntimeEnabled(
  value = process.env.SAGA_LIVE_QUIZ_ENABLED
): boolean {
  return value === "true";
}


/**
 * Keep the first real-user pilot small while polling is the fallback transport.
 * Invalid values use the default; the hard ceiling is 100. Production's initial
 * approved pilot is overridden to five until usage and reconnect behavior are measured.
 */
export function getLiveQuizMaxParticipants(
  value = process.env.SAGA_LIVE_QUIZ_MAX_PARTICIPANTS
): number {
  if (typeof value !== "string" || !/^\d+$/.test(value)) return 25;
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed < 2) return 25;
  return Math.min(parsed, 100);
}
