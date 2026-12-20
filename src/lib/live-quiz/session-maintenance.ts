import { prisma } from "@/lib/prisma";
import { enqueueLiveQuizWakeup } from "@/lib/live-quiz/outbox";

export const LIVE_QUIZ_STALE_SESSION_INACTIVITY_MS = 24 * 60 * 60 * 1_000;
export const LIVE_QUIZ_STALE_SESSION_REASON = "STALE_SESSION_TIMEOUT";

type StaleSessionRow = {
  id: string;
  eventSequence: number;
  currentQuestionIndex: number;
};

/**
 * Close sessions that have had no host-side session update for 24 hours.
 * This is a state transition only: participant, answer, event and audit
 * records remain intact. The row locks serialize timeout with host controls.
 */
export async function expireStaleLiveQuizSessions(limit = 25, now = new Date()) {
  const boundedLimit = Math.max(1, Math.min(25, Math.trunc(limit)));
  const cutoff = new Date(now.getTime() - LIVE_QUIZ_STALE_SESSION_INACTIVITY_MS);

  const expiredSessions = await prisma.$transaction(async tx => {
    const candidates = await tx.$queryRawUnsafe<StaleSessionRow[]>(
      `SELECT "id", "eventSequence", "currentQuestionIndex"
       FROM "LmsLiveQuizSession"
       WHERE "status"::text IN ('WAITING', 'IN_PROGRESS', 'PAUSED')
         AND "updatedAt" <= $1
       ORDER BY "updatedAt" ASC, "id" ASC
       LIMIT $2
       FOR UPDATE SKIP LOCKED`,
      cutoff,
      boundedLimit
    );

    for (const session of candidates) {
      const sequence = session.eventSequence + 1;
      await tx.lmsLiveQuizSession.update({
        where: { id: session.id },
        data: {
          status: "CANCELLED",
          currentQuestionEndsAt: null,
          completedAt: now,
          eventSequence: sequence
        }
      });
      await tx.lmsLiveQuizEvent.create({
        data: {
          sessionId: session.id,
          sequence,
          eventType: "SESSION_CANCELLED",
          payload: {
            questionIndex: session.currentQuestionIndex,
            questionKey: null,
            cancelledAt: now.toISOString(),
            reason: LIVE_QUIZ_STALE_SESSION_REASON
          }
        }
      });
      await enqueueLiveQuizWakeup(tx, session.id, sequence);
    }

    return candidates.length;
  });

  return {
    expiredSessions,
    inactivityHours: 24,
    cutoffAt: cutoff.toISOString()
  };
}
