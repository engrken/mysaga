import { randomUUID } from "node:crypto";

export type LiveQuizOutboxItem = {
  id: string;
  sessionId: string;
  schoolId: string;
  sequence: number;
  attemptCount: number;
  claimToken: string;
};

export type LiveQuizOutboxStore = {
  claimDue(input: {
    limit: number;
    leaseExpiredBefore: Date;
    claimToken: string;
  }): Promise<LiveQuizOutboxItem[]>;
  markPublished(item: LiveQuizOutboxItem, publishedAt: Date): Promise<boolean>;
  scheduleRetry(item: LiveQuizOutboxItem, availableAt: Date, errorCode: string, deadAt: Date | null): Promise<boolean>;
};

export type LiveQuizOutboxPublisher = (
  schoolId: string,
  sessionId: string,
  sequence: number
) => Promise<boolean>;

export function createLiveQuizOutboxDispatcher(input: {
  store: LiveQuizOutboxStore;
  publish: LiveQuizOutboxPublisher;
  now?: () => Date;
  leaseMs?: number;
}) {
  const now = input.now ?? (() => new Date());
  const leaseMs = input.leaseMs ?? 30_000;

  return {
    async dispatchBatch(requestedLimit = 10) {
      const limit = Math.max(1, Math.min(50, Math.floor(requestedLimit)));
      const startedAt = now();
      const claimToken = randomUUID();
      const items = await input.store.claimDue({
        limit,
        leaseExpiredBefore: new Date(startedAt.getTime() - leaseMs),
        claimToken
      });

      let published = 0;
      let retried = 0;
      let lostClaims = 0;
      let deadLettered = 0;

      await Promise.all(items.map(async item => {
        let delivered = false;
        try {
          delivered = await input.publish(item.schoolId, item.sessionId, item.sequence);
        } catch {
          delivered = false;
        }

        if (delivered) {
          const marked = await input.store.markPublished(item, now());
          if (marked) published += 1;
          else lostClaims += 1;
          return;
        }

        const exponent = Math.max(0, Math.min(8, item.attemptCount - 1));
        const retryDelayMs = Math.min(300_000, 1_000 * (2 ** exponent));
        const retryAt = new Date(now().getTime() + retryDelayMs);
        const isDeadLetter = item.attemptCount >= 12;
        const scheduled = await input.store.scheduleRetry(
          item,
          retryAt,
          isDeadLetter ? "MAX_ATTEMPTS_REACHED" : "PROVIDER_UNAVAILABLE",
          isDeadLetter ? now() : null
        );
        if (scheduled && isDeadLetter) deadLettered += 1;
        else if (scheduled) retried += 1;
        else lostClaims += 1;
      }));

      return { claimed: items.length, published, retried, deadLettered, lostClaims };
    }
  };
}

/**
 * Coalesces overlapping in-process drain requests. PostgreSQL lease claims
 * remain responsible for coordination across separate serverless instances.
 */
export function createCoalescedLiveQuizOutboxDrain<T>(
  run: (limit: number) => Promise<T>
) {
  let inFlight: Promise<T> | null = null;
  return (limit = 10): Promise<T> => {
    if (inFlight) return inFlight;
    const current = run(limit);
    const shared = current.finally(() => {
      if (inFlight === shared) inFlight = null;
    });
    inFlight = shared;
    return shared;
  };
}

