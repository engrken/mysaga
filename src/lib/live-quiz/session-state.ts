import type { LiveQuizSessionStatus } from "./contracts";

const transitions: Record<LiveQuizSessionStatus, readonly LiveQuizSessionStatus[]> = {
  WAITING: ["IN_PROGRESS", "CANCELLED"],
  IN_PROGRESS: ["PAUSED", "COMPLETED", "CANCELLED"],
  PAUSED: ["IN_PROGRESS", "COMPLETED", "CANCELLED"],
  COMPLETED: [],
  CANCELLED: []
};

export function canTransitionLiveQuizSession(
  current: LiveQuizSessionStatus,
  next: LiveQuizSessionStatus
): boolean {
  return transitions[current].includes(next);
}

export type LiveQuizAnswerWindowResult =
  | "ACCEPTED"
  | "ACCEPTED_GRACE"
  | "LATE_REJECTED"
  | "SESSION_NOT_ACTIVE";

export function classifyLiveQuizAnswerReceipt(input: {
  sessionStatus: LiveQuizSessionStatus;
  serverReceivedAt: Date | string;
  deadlineAt: Date | string | null;
  gracePeriodSeconds: number;
}): LiveQuizAnswerWindowResult {
  if (input.sessionStatus !== "IN_PROGRESS") return "SESSION_NOT_ACTIVE";

  const receivedAt = new Date(input.serverReceivedAt).getTime();
  if (!Number.isFinite(receivedAt)) return "SESSION_NOT_ACTIVE";

  if (input.deadlineAt === null) return "ACCEPTED";

  const deadline = new Date(input.deadlineAt).getTime();
  if (!Number.isFinite(deadline)) return "SESSION_NOT_ACTIVE";

  const graceSeconds = Number.isFinite(input.gracePeriodSeconds)
    ? Math.max(0, Math.min(90, Math.trunc(input.gracePeriodSeconds)))
    : 0;

  if (receivedAt <= deadline) return "ACCEPTED";
  if (receivedAt <= deadline + graceSeconds * 1000) return "ACCEPTED_GRACE";
  return "LATE_REJECTED";
}
