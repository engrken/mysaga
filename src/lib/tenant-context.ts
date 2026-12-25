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


export class SchoolPrincipalContextError extends Error {
  constructor() {
    super("The authenticated school membership is no longer valid.");
    this.name = "SchoolPrincipalContextError";
  }
}

export type SchoolTransactionPrincipal = {
  id: string;
  schoolId: string;
  role: "TEACHER" | "STUDENT";
  isDemo?: boolean;
};

/**
 * Installs school context, then revalidates ordinary teacher/student membership
 * with the same transaction client before protected work. Use only transaction
 * client queries in the callback; root Prisma queries escape this boundary.
 */
async function runWithValidatedSchoolPrincipal<TResult>(
  transaction: Prisma.TransactionClient,
  principal: SchoolTransactionPrincipal,
  operation: (transaction: Prisma.TransactionClient) => Promise<TResult>
): Promise<TResult> {
  const user = await transaction.user.findFirst({
    where: {
      id: principal.id,
      schoolId: principal.schoolId,
      role: principal.role,
      disabledAt: null,
      emailVerifiedAt: { not: null }
    },
    select: {
      id: true,
      school: {
        select: {
          isActive: true,
          subscriptionStatus: true,
          subscriptionExpiresAt: true
        }
      }
    }
  });
  const now = new Date();
  if (!user || !user.school.isActive || user.school.subscriptionStatus !== "ACTIVE" ||
      (user.school.subscriptionExpiresAt && user.school.subscriptionExpiresAt <= now)) {
    throw new SchoolPrincipalContextError();
  }
  return operation(transaction);
}

/** Installs context on an already-open transaction without nesting a transaction. */
export function withSchoolPrincipalContextInTransaction<TResult>(
  transaction: Prisma.TransactionClient,
  principal: SchoolTransactionPrincipal,
  operation: (transaction: Prisma.TransactionClient) => Promise<TResult>
): Promise<TResult> {
  if (principal.isDemo) throw new SchoolPrincipalContextError();
  return withTransactionLocalTenantContext<Prisma.TransactionClient, TResult>(
    async callback => callback(transaction),
    principal.schoolId,
    TENANT_CONTEXT_SETTING_NAMES.school,
    contextualTransaction => runWithValidatedSchoolPrincipal(contextualTransaction, principal, operation)
  );
}

/** Opens a transaction and revalidates ordinary teacher/student membership inside it. */
export function withSchoolPrincipalContextTransaction<TResult>(
  principal: SchoolTransactionPrincipal,
  operation: (transaction: Prisma.TransactionClient) => Promise<TResult>
): Promise<TResult> {
  if (principal.isDemo) throw new SchoolPrincipalContextError();
  return withSchoolContextTransaction(
    principal.schoolId,
    transaction => runWithValidatedSchoolPrincipal(transaction, principal, operation)
  );
}
