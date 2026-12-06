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
