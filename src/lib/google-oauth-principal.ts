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
    isDemo: false
  }, async transaction => {
    // FOR SHARE linearizes OAuth credential persistence against account-wide
    // session revocation. A concurrent sessionVersion UPDATE must either finish
    // first (and make this check fail) or wait until this connection is stored.
    const current = await transaction.$queryRaw<Array<{ id: string }>>`
      SELECT "id"
      FROM "User"
      WHERE "id" = ${principal.id}
        AND "schoolId" = ${principal.schoolId}
        AND "role" = ${principal.role}::"Role"
        AND "disabledAt" IS NULL
        AND "emailVerifiedAt" IS NOT NULL
        AND "sessionVersion" = ${principal.sessionVersion}
      FOR SHARE
    `;
    if (current.length !== 1) throw new GoogleOAuthSessionInvalidError();
    return operation(transaction);
  });
}
