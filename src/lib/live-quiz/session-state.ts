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

  const receivedAt = input.serverReceivedAt instanceof Date
    ? input.serverReceivedAt.getTime()
    : Date.parse(input.serverReceivedAt);
  if (!Number.isFinite(receivedAt)) return "SESSION_NOT_ACTIVE";

  if (input.deadlineAt === null) return "ACCEPTED";

  const deadline = input.deadlineAt instanceof Date
    ? input.deadlineAt.getTime()
    : Date.parse(input.deadlineAt);
  if (!Number.isFinite(deadline)) return "SESSION_NOT_ACTIVE";

  const graceSeconds = Number.isFinite(input.gracePeriodSeconds)
    ? Math.max(0, Math.min(90, Math.trunc(input.gracePeriodSeconds)))
    : 0;

  if (receivedAt <= deadline) return "ACCEPTED";
  if (receivedAt <= deadline + graceSeconds * 1000) return "ACCEPTED_GRACE";
  return "LATE_REJECTED";
}

export type LiveQuizTimelineEvent = {
  eventType: string;
  sequence: number;
  payload: unknown;
};

export type LiveQuizAnswerTimeline = {
  isOpenAtReceipt: boolean;
  deadlineAt: Date | null;
  closedAt: Date | null;
  activeElapsedMs: number;
};

/**
 * Reconstructs the active answer window as it existed at server receipt time.
 * This handles the race where a timely answer waits on the session row lock
 * while the host advances, pauses, or completes the session.
 */
export function resolveLiveQuizAnswerTimeline(input: {
  questionKey: string;
  serverReceivedAt: Date | string;
  events: LiveQuizTimelineEvent[];
}): LiveQuizAnswerTimeline {
  const receivedAt = input.serverReceivedAt instanceof Date
    ? input.serverReceivedAt.getTime()
    : Date.parse(input.serverReceivedAt);
  if (!Number.isFinite(receivedAt) || !input.questionKey) {
    return { isOpenAtReceipt: false, deadlineAt: null, closedAt: null, activeElapsedMs: 0 };
  }

  const matching = input.events
    .filter(event => {
      if (!event.payload || typeof event.payload !== "object" || Array.isArray(event.payload)) return false;
      return (event.payload as Record<string, unknown>).questionKey === input.questionKey;
    })
    .sort((left, right) => left.sequence - right.sequence);

  let activeStartedAt: number | null = null;
  let totalActiveMs = 0;
  let deadlineAt: Date | null = null;
  let closedAt: Date | null = null;
  let sawOpen = false;

  const readTime = (payload: Record<string, unknown>, key: string) => {
    const value = payload[key];
    if (typeof value !== "string" && !(value instanceof Date)) return null;
    const parsed = value instanceof Date ? value.getTime() : Date.parse(value);
    return Number.isFinite(parsed) ? parsed : null;
  };

  for (const event of matching) {
    const payload = event.payload as Record<string, unknown>;

    if (event.eventType === "QUESTION_OPENED" || event.eventType === "SESSION_RESUMED") {
      const startedAt = readTime(payload, event.eventType === "QUESTION_OPENED" ? "openedAt" : "resumedAt");
      const nextDeadline = readTime(payload, "deadlineAt");
      if (startedAt === null || startedAt > receivedAt) continue;

      if (activeStartedAt !== null) {
        totalActiveMs += Math.max(0, startedAt - activeStartedAt);
      }
      activeStartedAt = startedAt;
      deadlineAt = nextDeadline === null ? null : new Date(nextDeadline);
      closedAt = null;
      sawOpen = true;
      continue;
    }

    if (event.eventType === "SESSION_PAUSED") {
      const pausedAt = readTime(payload, "pausedAt");
      if (pausedAt === null || pausedAt > receivedAt) continue;
      if (activeStartedAt !== null) {
        totalActiveMs += Math.max(0, pausedAt - activeStartedAt);
      }
      activeStartedAt = null;
      closedAt = new Date(pausedAt);
      continue;
    }

    if (event.eventType === "QUESTION_CLOSED") {
      const questionClosedAt = readTime(payload, "closedAt");
      if (questionClosedAt === null || questionClosedAt > receivedAt) continue;
      if (activeStartedAt !== null) {
        totalActiveMs += Math.max(0, questionClosedAt - activeStartedAt);
      }
      activeStartedAt = null;
      closedAt = new Date(questionClosedAt);
      continue;
    }

    if (event.eventType === "SESSION_COMPLETED" || event.eventType === "SESSION_CANCELLED") {
      const terminalAt = readTime(payload, event.eventType === "SESSION_COMPLETED" ? "completedAt" : "cancelledAt");
      if (terminalAt === null || terminalAt > receivedAt) continue;
      if (activeStartedAt !== null) {
        totalActiveMs += Math.max(0, terminalAt - activeStartedAt);
      }
      activeStartedAt = null;
      closedAt = new Date(terminalAt);
    }
  }

  if (activeStartedAt !== null) {
    totalActiveMs += Math.max(0, receivedAt - activeStartedAt);
  }

  return {
    isOpenAtReceipt: sawOpen && activeStartedAt !== null,
    deadlineAt,
    closedAt,
    activeElapsedMs: Math.max(0, totalActiveMs)
  };
}

