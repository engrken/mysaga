import "server-only";
import type { Prisma } from "@/generated/prisma/client";
import { prisma } from "@/lib/prisma";
import { configuredTenantManagerEmail } from "@/lib/auth";

const TENANT_MANAGER_TRANSACTION_OPTIONS = {
  maxWait: 10_000,
  timeout: 30_000
} as const;

export class TenantManagerAuthorizationError extends Error {
  constructor() {
    super("The configured platform administrator identity is no longer valid.");
    this.name = "TenantManagerAuthorizationError";
  }
}

export type TenantManagerTransactionActor = {
  id: string;
  email: string;
  tenantManagerEmail: string | null;
};

/**
 * Revalidate and lock the configured platform-manager identity for the full
 * transaction. This is an application authorization boundary, not a dedicated
 * PostgreSQL platform-manager RLS capability or restricted runtime role.
 */
export function withTenantManagerAuthorizationTransaction<TResult>(
  manager: { id: string; email: string },
  operation: (
    transaction: Prisma.TransactionClient,
    actor: TenantManagerTransactionActor
  ) => Promise<TResult>
): Promise<TResult> {
  return prisma.$transaction(async transaction => {
    const actors = await transaction.$queryRaw<TenantManagerTransactionActor[]> `
      SELECT "id", "email", "tenantManagerEmail"
      FROM "User"
      WHERE "id" = ${manager.id}
        AND lower("email") = ${manager.email.trim().toLowerCase()}
        AND "role" = 'TEACHER'
        AND "disabledAt" IS NULL
        AND "emailVerifiedAt" IS NOT NULL
      FOR SHARE
    `;
    const actor = actors[0];
    const configuredEmail = configuredTenantManagerEmail();
    if (!actor || !configuredEmail) throw new TenantManagerAuthorizationError();

    let identityValid = actor.tenantManagerEmail?.trim().toLowerCase() === configuredEmail;
    if (!identityValid && actor.email.trim().toLowerCase() === configuredEmail) {
      const linkedOwner = await transaction.user.findFirst({
        where: {
          id: { not: actor.id },
          tenantManagerEmail: configuredEmail
        },
        select: { id: true }
      });
      identityValid = linkedOwner === null;
    }
    if (!identityValid) throw new TenantManagerAuthorizationError();

    return operation(transaction, actor);
  }, TENANT_MANAGER_TRANSACTION_OPTIONS);
}
