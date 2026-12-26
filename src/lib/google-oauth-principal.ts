import "server-only";
import type { Prisma } from "@/generated/prisma/client";
import type { JWTPayload } from "jose";
import { withSchoolPrincipalContextTransaction } from "@/lib/tenant-context";

export type GoogleOAuthStatePayload = JWTPayload & {
  purpose: string;
  uid: string;
  sid: string;
  sessionVersion: number;
};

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
    sessionVersion: principal.sessionVersion,
    isDemo: false
  }, async transaction => {
    // FOR SHARE linearizes OAuth credential persistence against account-wide
    // session revocation. A concurrent sessionVersion UPDATE must either finish
    // first (and make this check fail) or wait until this connection is stored.
    const current = await transaction.$queryRaw<Array<{
      id: string;
      schoolIsActive: boolean;
      schoolSubscriptionStatus: string;
      schoolSubscriptionExpiresAt: Date | null;
    }>>`
      SELECT
        u."id",
        school."isActive" AS "schoolIsActive",
        school."subscriptionStatus" AS "schoolSubscriptionStatus",
        school."subscriptionExpiresAt" AS "schoolSubscriptionExpiresAt"
      FROM "User" AS u
      INNER JOIN "School" AS school ON school."id" = u."schoolId"
      WHERE u."id" = ${principal.id}
        AND u."schoolId" = ${principal.schoolId}
        AND u."role" = ${principal.role}::"Role"
        AND u."disabledAt" IS NULL
        AND u."emailVerifiedAt" IS NOT NULL
        AND u."sessionVersion" = ${principal.sessionVersion}
      FOR SHARE OF u
    `;
    const account = current[0];
    if (
      current.length !== 1 ||
      !account ||
      !account.schoolIsActive ||
      account.schoolSubscriptionStatus !== "ACTIVE" ||
      (account.schoolSubscriptionExpiresAt && account.schoolSubscriptionExpiresAt <= new Date())
    ) {
      throw new GoogleOAuthSessionInvalidError();
    }
    return operation(transaction);
  });
}
