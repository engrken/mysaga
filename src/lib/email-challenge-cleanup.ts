import type { Prisma } from "@/generated/prisma/client";

/** Expired rows are kept this long before removal. */
export const EMAIL_CHALLENGE_RETENTION_MS = 24 * 60 * 60 * 1000;
export const EMAIL_CHALLENGE_CLEANUP_BATCH_SIZE = 500;
export const EMAIL_CHALLENGE_CLEANUP_MAX_BATCHES = 10;

type TransactionRunner = <TResult>(
  operation: (transaction: Prisma.TransactionClient) => Promise<TResult>
) => Promise<TResult>;

/**
 * Removes long-expired verification challenges in short, bounded transactions.
 * `moreRemaining` means the run hit its ceiling; the next run continues.
 */
export async function pruneExpiredEmailChallenges(runTransaction: TransactionRunner, now = new Date()) {
  const cutoff = new Date(now.getTime() - EMAIL_CHALLENGE_RETENTION_MS);
  let deleted = 0;

  for (let batch = 0; batch < EMAIL_CHALLENGE_CLEANUP_MAX_BATCHES; batch += 1) {
    const result = await runTransaction(async transaction => {
      const rows = await transaction.emailVerificationChallenge.findMany({
        where: { expiresAt: { lt: cutoff } },
        orderBy: { expiresAt: "asc" },
        take: EMAIL_CHALLENGE_CLEANUP_BATCH_SIZE,
        select: { id: true }
      });
      if (!rows.length) return { found: 0, removed: 0 };
      const { count } = await transaction.emailVerificationChallenge.deleteMany({
        where: { id: { in: rows.map(row => row.id) }, expiresAt: { lt: cutoff } }
      });
      return { found: rows.length, removed: count };
    });

    deleted += result.removed;
    if (result.found < EMAIL_CHALLENGE_CLEANUP_BATCH_SIZE) return { deleted, moreRemaining: false };
  }

  return { deleted, moreRemaining: true };
}
