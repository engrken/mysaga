export type LiveQuizImageMarkPoint = { x: number; y: number };

export const LIVE_QUIZ_MAX_IMAGE_MARKERS = 100;

const movement: Record<string, { x: number; y: number }> = {
  ArrowLeft: { x: -2, y: 0 },
  ArrowRight: { x: 2, y: 0 },
  ArrowUp: { x: 0, y: -2 },
  ArrowDown: { x: 0, y: 2 }
};

/**
 * Moves the last image marker using the keyboard. When no marker exists,
 * arrow navigation starts at the image center so keyboard users can place
 * the first marker without needing pointer coordinates.
 */
export function moveLastLiveQuizImageMarker(
  points: LiveQuizImageMarkPoint[],
  key: string
): LiveQuizImageMarkPoint[] {
  const delta = movement[key];
  if (!delta) return points;

  const current = points.at(-1) ?? { x: 50, y: 50 };
  const next = {
    x: Math.round(Math.min(100, Math.max(0, current.x + delta.x)) * 100) / 100,
    y: Math.round(Math.min(100, Math.max(0, current.y + delta.y)) * 100) / 100
  };
  return points.length ? [...points.slice(0, -1), next] : [next];
}

/** Adds a marker at the image center for keyboard Enter/Space activation. */
export function addKeyboardLiveQuizImageMarker(
  points: LiveQuizImageMarkPoint[]
): LiveQuizImageMarkPoint[] {
  return points.length >= LIVE_QUIZ_MAX_IMAGE_MARKERS
    ? points
    : [...points, { x: 50, y: 50 }];
}
