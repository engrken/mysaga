import type { Prisma } from "@/generated/prisma/client";
import { prisma } from "@/lib/prisma";
import { isLiveQuizRuntimeEnabled } from "@/lib/live-quiz/feature-flags";
import {
  createUpstashLiveQuizTransport,
  isUpstashLiveQuizTransportConfigured
} from "@/lib/live-quiz/upstash-redis-transport";
import {
  createLiveQuizOutboxDispatcher,
  createCoalescedLiveQuizOutboxDrain
} from "@/lib/live-quiz/outbox-dispatcher";
import {
  LIVE_QUIZ_OUTBOX_CLAIM_SQL,
  LIVE_QUIZ_OUTBOX_MARK_PUBLISHED_SQL,
  LIVE_QUIZ_OUTBOX_SCHEDULE_RETRY_SQL,
  LIVE_QUIZ_OUTBOX_CLEANUP_SQL,
  LIVE_QUIZ_OUTBOX_DEAD_COUNT_SQL
} from "@/lib/live-quiz/outbox-sql";

type ClaimedRow = {
  id: string;
  sessionId: string;
  sequence: number;
  attemptCount: number;
  schoolId: string;
};

export async function enqueueLiveQuizWakeup(
  tx: Prisma.TransactionClient,
  sessionId: string,
  sequence: number
): Promise<void> {
  if (!isUpstashLiveQuizTransportConfigured()) return;
  await tx.lmsLiveQuizOutbox.create({
    data: { sessionId, sequence }
  });
}

async function runPendingLiveQuizOutbox(limit: number) {
  const transport = createUpstashLiveQuizTransport();
  if (!transport.configured) {
    return { configured: false, cleaned: 0, deadLetterCount: 0, claimed: 0, published: 0, retried: 0, lostClaims: 0 };
  }

  const store = {
    async claimDue(input: {
      limit: number;
      leaseExpiredBefore: Date;
      claimToken: string;
    }) {
      const rows = await prisma.$queryRawUnsafe<ClaimedRow[]>(
        LIVE_QUIZ_OUTBOX_CLAIM_SQL,
        input.limit,
        input.claimToken,
        input.leaseExpiredBefore
      );
      return rows.map(row => ({ ...row, claimToken: input.claimToken }));
    },
    async markPublished(item: { id: string; claimToken: string }, publishedAt: Date) {
      const changed = await prisma.$executeRawUnsafe(
        LIVE_QUIZ_OUTBOX_MARK_PUBLISHED_SQL,
        item.id,
        item.claimToken,
        publishedAt
      );
      return changed === 1;
    },
    async scheduleRetry(
      item: { id: string; claimToken: string },
      availableAt: Date,
      errorCode: string,
      deadAt: Date | null
    ) {
      const changed = await prisma.$executeRawUnsafe(
        LIVE_QUIZ_OUTBOX_SCHEDULE_RETRY_SQL,
        item.id,
        item.claimToken,
        availableAt,
        errorCode,
        deadAt
      );
      return changed === 1;
    }
  };

  const dispatcher = createLiveQuizOutboxDispatcher({
    store,
    publish: (schoolId, sessionId, sequence) =>
      transport.publish(schoolId, sessionId, sequence)
  });
  const result = await dispatcher.dispatchBatch(limit);
  return { configured: true, cleaned: 0, deadLetterCount: 0, ...result };
}

const coalescedOutboxDrain = createCoalescedLiveQuizOutboxDrain(runPendingLiveQuizOutbox);

export function dispatchPendingLiveQuizOutbox(limit = 10) {
  return coalescedOutboxDrain(limit);
}

/**
 * Run the infrequent retention/dead-letter maintenance only from the protected
 * operations endpoint, not from every student answer or heartbeat request.
 */
export async function maintainAndDispatchPendingLiveQuizOutbox(limit = 25) {
  const runtimeEnabled = isLiveQuizRuntimeEnabled();
  const result = runtimeEnabled
    ? await dispatchPendingLiveQuizOutbox(limit)
    : {
        configured: isUpstashLiveQuizTransportConfigured(),
        claimed: 0,
        published: 0,
        retried: 0,
        deadLettered: 0,
        lostClaims: 0
      };

  // The runtime flag is a kill switch for provider delivery. Retention and
  // dead-letter counts remain available to the authenticated operations cron.
  const retentionCutoff = new Date(Date.now() - 7 * 24 * 60 * 60 * 1_000);
  const cleaned = await prisma.$executeRawUnsafe(
    LIVE_QUIZ_OUTBOX_CLEANUP_SQL,
    retentionCutoff,
    500
  );
  const deadRows = await prisma.$queryRawUnsafe<Array<{ count: number }>>(LIVE_QUIZ_OUTBOX_DEAD_COUNT_SQL);
  return {
    ...result,
    runtimeEnabled,
    providerConfigured: isUpstashLiveQuizTransportConfigured(),
    cleaned,
    deadLetterCount: deadRows[0]?.count ?? 0
  };
}
