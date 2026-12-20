import { prisma } from "@/lib/prisma";
import { enqueueLiveQuizWakeup } from "@/lib/live-quiz/outbox";
import {
  createStaleLiveQuizSessionExpirer,
  type StaleSessionTransaction,
  type StaleSessionTransactionRunner
} from "@/lib/live-quiz/session-maintenance-core";

const runInTransaction: StaleSessionTransactionRunner = <T>(
  work: (tx: StaleSessionTransaction) => Promise<T>
): Promise<T> => prisma.$transaction(tx => work(tx));

export const expireStaleLiveQuizSessions = createStaleLiveQuizSessionExpirer(
  runInTransaction,
  (tx, sessionId, sequence) => enqueueLiveQuizWakeup(
    tx as unknown as Parameters<typeof enqueueLiveQuizWakeup>[0],
    sessionId,
    sequence
  )
);

export {
  LIVE_QUIZ_STALE_SESSION_BATCH_LIMIT,
  LIVE_QUIZ_STALE_SESSION_INACTIVITY_MS,
  LIVE_QUIZ_STALE_SESSION_REASON
} from "@/lib/live-quiz/session-maintenance-core";
