/**
 * Spaced-repetition scheduling and daily-quota day keys for AI Study Sets.
 * Leaf module: no local imports, so it can be unit tested with node --experimental-strip-types.
 */
export const LEITNER_INTERVAL_DAYS = [1, 2, 4, 7, 14] as const;
export const LEITNER_MAX_BOX = LEITNER_INTERVAL_DAYS.length;

export type ReviewResult = "got_it" | "again";

const DAY_MS = 24 * 60 * 60 * 1000;

export function nextReview(currentBox: number, result: ReviewResult, now: Date = new Date()) {
  const current = Number.isFinite(currentBox)
    ? Math.min(Math.max(Math.trunc(currentBox), 1), LEITNER_MAX_BOX)
    : 1;
  const box = result === "got_it" ? Math.min(current + 1, LEITNER_MAX_BOX) : 1;
  const days = LEITNER_INTERVAL_DAYS[box - 1];
  return { box, dueAt: new Date(now.getTime() + days * DAY_MS) };
}

/** YYYY-MM-DD in Philippine time, used as the daily quota bucket. */
export function studyDayKey(now: Date = new Date()) {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Manila",
    year: "numeric",
    month: "2-digit",
    day: "2-digit"
  }).format(now);
}
