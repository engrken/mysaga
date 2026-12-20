export const LIVE_QUIZ_STALE_SESSION_INACTIVITY_MS = 24 * 60 * 60 * 1_000;
export const LIVE_QUIZ_STALE_SESSION_REASON = "STALE_SESSION_TIMEOUT";
export const LIVE_QUIZ_STALE_SESSION_BATCH_LIMIT = 5;

type StaleSessionRow = {
  id: string;
  eventSequence: number;
  currentQuestionIndex: number;
};

export type StaleSessionTransaction = {
  $queryRawUnsafe<T = unknown>(query: string, ...values: unknown[]): Promise<T>;
  lmsLiveQuizSession: {
    update(args: {
      where: { id: string };
      data: {
        status: "CANCELLED";
        currentQuestionEndsAt: null;
        completedAt: Date;
        eventSequence: number;
      };
    }): Promise<unknown>;
  };
  lmsLiveQuizEvent: {
    create(args: {
      data: {
        sessionId: string;
        sequence: number;
        eventType: "SESSION_CANCELLED";
        payload: {
          questionIndex: number;
          questionKey: null;
          cancelledAt: string;
          reason: string;
        };
      };
    }): Promise<unknown>;
  };
};

export type StaleSessionTransactionRunner = <T>(
  work: (tx: StaleSessionTransaction) => Promise<T>
) => Promise<T>;

export type StaleSessionWakeupEnqueuer = (
  tx: StaleSessionTransaction,
  sessionId: string,
  sequence: number
) => Promise<void>;

/**
 * Build bounded stale-session maintenance around a single transaction runner.
 * Only sessions with no session-row update for 24 hours are cancelled. The
 * participant, answer, event and audit history is not deleted.
 */
export function createStaleLiveQuizSessionExpirer(
  runTransaction: StaleSessionTransactionRunner,
  enqueueWakeup: StaleSessionWakeupEnqueuer
) {
  return async function expireStaleLiveQuizSessions(limit = LIVE_QUIZ_STALE_SESSION_BATCH_LIMIT, now = new Date()) {
    if (!(now instanceof Date) || !Number.isFinite(now.getTime())) {
      throw new TypeError("now must be a valid Date.");
    }

    const requestedLimit = Number.isFinite(limit)
      ? Math.trunc(limit)
      : LIVE_QUIZ_STALE_SESSION_BATCH_LIMIT;
    const boundedLimit = Math.max(1, Math.min(LIVE_QUIZ_STALE_SESSION_BATCH_LIMIT, requestedLimit));
    const cutoff = new Date(now.getTime() - LIVE_QUIZ_STALE_SESSION_INACTIVITY_MS);

    const expiredSessions = await runTransaction(async tx => {
      const candidates = await tx.$queryRawUnsafe<StaleSessionRow[]>(
        "SELECT \"id\", \"eventSequence\", \"currentQuestionIndex\"\n" +
        "FROM \"LmsLiveQuizSession\"\n" +
        "WHERE \"status\"::text IN ('WAITING', 'IN_PROGRESS', 'PAUSED')\n" +
        "  AND \"updatedAt\" <= $1\n" +
        "ORDER BY \"updatedAt\" ASC, \"id\" ASC\n" +
        "LIMIT $2\n" +
        "FOR UPDATE SKIP LOCKED",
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
        await enqueueWakeup(tx, session.id, sequence);
      }

      return candidates.length;
    });

    return {
      expiredSessions,
      inactivityHours: 24,
      cutoffAt: cutoff.toISOString()
    };
  };
}
