import type { Prisma } from "@/generated/prisma/client";
import { prisma } from "@/lib/prisma";
import {
  withLiveQuizOutboxWorkerContextTransaction,
  withSchoolPrincipalContextTransaction,
  type SchoolTransactionPrincipal
} from "@/lib/tenant-context";
import {
  createUpstashLiveQuizTransport,
  isUpstashLiveQuizTransportConfigured
} from "@/lib/live-quiz/upstash-redis-transport";
import { createLiveQuizOutboxDispatcher } from "@/lib/live-quiz/outbox-dispatcher";
import {
  LIVE_QUIZ_OUTBOX_CLAIM_SQL,
  LIVE_QUIZ_OUTBOX_CLAIM_FOR_SCHOOL_SQL,
  LIVE_QUIZ_OUTBOX_MARK_PUBLISHED_SQL,
  LIVE_QUIZ_OUTBOX_MARK_PUBLISHED_FOR_SCHOOL_SQL,
  LIVE_QUIZ_OUTBOX_SCHEDULE_RETRY_SQL,
  LIVE_QUIZ_OUTBOX_SCHEDULE_RETRY_FOR_SCHOOL_SQL,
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

type OutboxTransactionRunner = <TResult>(
  operation: (transaction: Prisma.TransactionClient) => Promise<TResult>
) => Promise<TResult>;

function createOutboxStore(input: {
  runTransaction: OutboxTransactionRunner;
  claimSql: string;
  markPublishedSql: string;
  scheduleRetrySql: string;
  schoolId?: string;
}) {
  const schoolScoped = typeof input.schoolId === "string";
  return {
    async claimDue(request: {
      limit: number;
      leaseExpiredBefore: Date;
      claimToken: string;
    }) {
      const rows = await input.runTransaction(transaction =>
        transaction.$queryRawUnsafe<ClaimedRow[]>(
          input.claimSql,
          request.limit,
          request.claimToken,
          request.leaseExpiredBefore,
          ...(schoolScoped ? [input.schoolId] : [])
        )
      );
      return rows.map(row => ({ ...row, claimToken: request.claimToken }));
    },
    async markPublished(item: { id: string; claimToken: string }, publishedAt: Date) {
      const changed = await input.runTransaction(transaction =>
        transaction.$executeRawUnsafe(
          input.markPublishedSql,
          item.id,
          item.claimToken,
          publishedAt,
          ...(schoolScoped ? [input.schoolId] : [])
        )
      );
      return changed === 1;
    },
    async scheduleRetry(
      item: { id: string; claimToken: string },
      availableAt: Date,
      errorCode: string,
      deadAt: Date | null
    ) {
      const changed = await input.runTransaction(transaction =>
        transaction.$executeRawUnsafe(
          input.scheduleRetrySql,
          item.id,
          item.claimToken,
          availableAt,
          errorCode,
          deadAt,
          ...(schoolScoped ? [input.schoolId] : [])
        )
      );
      return changed === 1;
    }
  };
}

function createDispatcher(transport: ReturnType<typeof createUpstashLiveQuizTransport>, store: ReturnType<typeof createOutboxStore>) {
  return createLiveQuizOutboxDispatcher({
    store,
    // Provider I/O stays outside each short database claim/update transaction.
    publish: (schoolId, sessionId, sequence) =>
      transport.publish(schoolId, sessionId, sequence)
  });
}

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

/**
 * Dispatches only the authenticated principal's school's outbox rows.
 * Used after teacher/student Live Quiz requests; each claim and state update
 * revalidates the principal in a fresh school-context transaction.
 * Global cleanup and dead-letter aggregation are deliberately cron-only.
 */
export async function dispatchPendingLiveQuizOutboxForSchool(
  principal: SchoolTransactionPrincipal,
  limit = 10
) {
  const transport = createUpstashLiveQuizTransport();
  if (!transport.configured) {
    return { configured: false, scope: "school" as const, claimed: 0, published: 0, retried: 0, deadLettered: 0, lostClaims: 0 };
  }

  const runTransaction: OutboxTransactionRunner = operation =>
    withSchoolPrincipalContextTransaction(principal, operation);
  const store = createOutboxStore({
    runTransaction,
    claimSql: LIVE_QUIZ_OUTBOX_CLAIM_FOR_SCHOOL_SQL,
    markPublishedSql: LIVE_QUIZ_OUTBOX_MARK_PUBLISHED_FOR_SCHOOL_SQL,
    scheduleRetrySql: LIVE_QUIZ_OUTBOX_SCHEDULE_RETRY_FOR_SCHOOL_SQL,
    schoolId: principal.schoolId
  });
  const result = await createDispatcher(transport, store).dispatchBatch(limit);
  return { configured: true, scope: "school" as const, ...result };
}

/**
 * Cross-school dispatch is reserved for the CRON_SECRET-protected worker route.
 * Each database operation carries a fixed transaction-local worker marker;
 * network publishing remains outside the transaction and claim-token fencing
 * still prevents stale workers from acknowledging a newer claim.
 */
export async function dispatchPendingLiveQuizOutboxFromCron(limit = 10) {
  const transport = createUpstashLiveQuizTransport();
  if (!transport.configured) {
    return { configured: false, cleaned: 0, deadLetterCount: 0, claimed: 0, published: 0, retried: 0, deadLettered: 0, lostClaims: 0 };
  }

  const runTransaction: OutboxTransactionRunner = operation =>
    withLiveQuizOutboxWorkerContextTransaction(operation);
  const cleaned = await runTransaction(transaction =>
    transaction.$executeRawUnsafe(
      LIVE_QUIZ_OUTBOX_CLEANUP_SQL,
      new Date(Date.now() - 7 * 24 * 60 * 60 * 1_000),
      500
    )
  );
  const store = createOutboxStore({
    runTransaction,
    claimSql: LIVE_QUIZ_OUTBOX_CLAIM_SQL,
    markPublishedSql: LIVE_QUIZ_OUTBOX_MARK_PUBLISHED_SQL,
    scheduleRetrySql: LIVE_QUIZ_OUTBOX_SCHEDULE_RETRY_SQL
  });
  const result = await createDispatcher(transport, store).dispatchBatch(limit);
  const deadRows = await runTransaction(transaction =>
    transaction.$queryRawUnsafe<Array<{ count: number }>>(LIVE_QUIZ_OUTBOX_DEAD_COUNT_SQL)
  );
  return { configured: true, cleaned, deadLetterCount: deadRows[0]?.count ?? 0, ...result };
}
