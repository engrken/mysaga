import type { LiveQuizAnswerStatus } from "./contracts";

export type LiveQuizGameScoreInput = {
  /** Must come from server-side grading, never from the student's browser. */
  isCorrect: boolean;
  /** Correct-answer game points; independent of any SAGA assessment score. */
  basePoints: number;
  answerStatus: LiveQuizAnswerStatus;
  /** Server receipt time, not clientQueuedAt. */
  serverReceivedAt: Date | string;
  questionOpenedAt: Date | string;
  questionDeadlineAt: Date | string | null;
  speedBonusEnabled: boolean;
  maxSpeedBonusPoints: number;
};

export type LiveQuizGameScore = {
  gamePoints: number;
  speedBonusPoints: number;
};

function timestamp(value: Date | string | null): number | null {
  if (value === null) return null;
  const parsed = value instanceof Date ? value.getTime() : Date.parse(value);
  return Number.isFinite(parsed) ? parsed : null;
}

/**
 * Calculates game-only points. It must never be written to LmsQuizAttempt,
 * Assessment, or Record Scores. The academic quiz engine remains authoritative.
 *
 * Grace-period answers may receive correctness points but never a speed bonus.
 * Late-rejected and incorrect answers receive zero game points.
 */
export function calculateLiveQuizGameScore(input: LiveQuizGameScoreInput): LiveQuizGameScore {
  if (!Number.isSafeInteger(input.basePoints) || input.basePoints < 1 || input.basePoints > 10_000) {
    throw new Error("Live Quiz base game points must be an integer from 1 to 10000.");
  }
  if (!Number.isSafeInteger(input.maxSpeedBonusPoints) ||
      input.maxSpeedBonusPoints < 0 || input.maxSpeedBonusPoints > 1_000) {
    throw new Error("Live Quiz speed bonus must be an integer from 0 to 1000.");
  }

  if (input.answerStatus === "LATE_REJECTED" || !input.isCorrect) {
    return { gamePoints: 0, speedBonusPoints: 0 };
  }

  if (input.answerStatus === "ACCEPTED_GRACE" || !input.speedBonusEnabled ||
      input.maxSpeedBonusPoints === 0) {
    return { gamePoints: input.basePoints, speedBonusPoints: 0 };
  }

  const receivedAt = timestamp(input.serverReceivedAt);
  const openedAt = timestamp(input.questionOpenedAt);
  const deadlineAt = timestamp(input.questionDeadlineAt);

  if (receivedAt === null || openedAt === null || deadlineAt === null ||
      deadlineAt <= openedAt || receivedAt < openedAt || receivedAt > deadlineAt) {
    return { gamePoints: input.basePoints, speedBonusPoints: 0 };
  }

  const duration = deadlineAt - openedAt;
  const remaining = deadlineAt - receivedAt;
  const speedRatio = Math.max(0, Math.min(1, remaining / duration));
  const speedBonusPoints = Math.round(input.maxSpeedBonusPoints * speedRatio);

  return {
    gamePoints: input.basePoints + speedBonusPoints,
    speedBonusPoints
  };
}
