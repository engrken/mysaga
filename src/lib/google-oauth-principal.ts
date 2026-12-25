import "server-only";
import type { Prisma } from "@/generated/prisma/client";
import { withSchoolPrincipalContextTransaction } from "@/lib/tenant-context";

export type GoogleOAuthPrincipal = {
  id: string;
  schoolId: string;
  role: "TEACHER" | "STUDENT";
  sessionVersion: number;
};

export class GoogleOAuthSessionInvalidError extends Error {
  constructor() {
    super("The SAGA account session changed or is no longer active.");
    this.name = "GoogleOAuthSessionInvalidError";
  }
}

/**
 * Installs the transaction-scoped school context and checks that the exact
 * account generation that initiated Google OAuth is still current. Call this
 * once before exchanging the provider code and again inside the transaction
 * that persists provider credentials.
 */
export function withGoogleOAuthPrincipalTransaction<TResult>(
  principal: GoogleOAuthPrincipal,
  operation: (transaction: Prisma.TransactionClient) => Promise<TResult>
): Promise<TResult> {
  if (!Number.isSafeInteger(principal.sessionVersion) || principal.sessionVersion < 0) {
    throw new GoogleOAuthSessionInvalidError();
  }

  return withSchoolPrincipalContextTransaction({
    id: principal.id,
    schoolId: principal.schoolId,
    role: principal.role,
    isDemo: false
  }, async transaction => {
    const current = await transaction.user.findFirst({
      where: {
        id: principal.id,
        schoolId: principal.schoolId,
        role: principal.role,
        disabledAt: null,
        emailVerifiedAt: { not: null },
        sessionVersion: principal.sessionVersion
      },
      select: { id: true }
    });
    if (!current) throw new GoogleOAuthSessionInvalidError();
    return operation(transaction);
  });
}
