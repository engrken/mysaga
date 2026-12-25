import "server-only";
import type { Prisma } from "@/generated/prisma/client";
import { prisma } from "@/lib/prisma";
import {
  TENANT_CONTEXT_SETTING_NAMES,
  withTransactionLocalTenantContext
} from "@/lib/tenant-context-core";

const TENANT_TRANSACTION_OPTIONS = {
  maxWait: 10_000,
  timeout: 30_000
} as const;

/**
 * Installs app.current_school_id inside one interactive Prisma transaction.
 * schoolId must come from the authenticated server-side principal and a
 * verified school-membership check. All work must use the supplied tx client.
 *
 * This is not an isolation boundary until reviewed RLS policies are installed.
 * It is intentionally not wired into existing application flows yet.
 */
export function withSchoolContextTransaction<TResult>(
  schoolId: string,
  operation: (transaction: Prisma.TransactionClient) => Promise<TResult>
): Promise<TResult> {
  const runTransaction = <T>(
    callback: (transaction: Prisma.TransactionClient) => Promise<T>
  ) => prisma.$transaction(callback, TENANT_TRANSACTION_OPTIONS);

  return withTransactionLocalTenantContext(
    runTransaction,
    schoolId,
    TENANT_CONTEXT_SETTING_NAMES.school,
    operation
  );
}
