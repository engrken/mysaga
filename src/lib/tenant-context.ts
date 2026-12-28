import "server-only";
import type { Prisma, Role } from "@/generated/prisma/client";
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
/** Installs the fixed CRON_SECRET-only tenant billing reminder worker marker.
 * The route must authenticate its scheduler request before invoking this helper.
 * This marker is for future RLS policy evaluation, not a substitute for cron auth.
 */
export function withTenantBillingReminderWorkerContextTransaction<TResult>(
  operation: (transaction: Prisma.TransactionClient) => Promise<TResult>
): Promise<TResult> {
  const runTransaction = <T>(
    callback: (transaction: Prisma.TransactionClient) => Promise<T>
  ) => prisma.$transaction(callback, TENANT_TRANSACTION_OPTIONS);

  return withTransactionLocalTenantContext(
    runTransaction,
    "tenant-billing-reminder-cron-v1",
    TENANT_CONTEXT_SETTING_NAMES.tenantBillingReminderWorker,
    operation
  );
}

/** Installs the fixed cron-only Live Quiz outbox worker marker in one transaction.
 * The cron route must authenticate its request before calling this helper.
 * This marker is a capability label for future RLS policies, not a substitute
 * for the cron secret or a Production RLS rollout.
 */
export function withLiveQuizOutboxWorkerContextTransaction<TResult>(
  operation: (transaction: Prisma.TransactionClient) => Promise<TResult>
): Promise<TResult> {
  const runTransaction = <T>(
    callback: (transaction: Prisma.TransactionClient) => Promise<T>
  ) => prisma.$transaction(callback, TENANT_TRANSACTION_OPTIONS);

  return withTransactionLocalTenantContext(
    runTransaction,
    "live-quiz-outbox-cron-v1",
    TENANT_CONTEXT_SETTING_NAMES.liveQuizOutboxWorker,
    operation
  );
}

export type PublicClassInvitationCandidate = {
  id: string;
  code: string;
  title: string;
  schoolId: string;
  joinCodeHash: string | null;
  joinCodeExpiresAt: Date | null;
  gradeStatus: string;
  school: {
    id: string;
    name: string;
    isActive: boolean;
    subscriptionStatus: string;
    subscriptionExpiresAt: Date | null;
  };
};

export type PublicClassInvitationStudent = {
  id: string;
  schoolId: string;
  role: Role;
  fullName: string;
  studentNumber: string | null;
  email: string;
  passwordHash: string;
  sessionVersion: number;
  disabledAt: Date | null;
  emailVerifiedAt: Date | null;
  emailIdentityChangedAt: Date | null;
};

export type PublicGoogleClassInvitationScope = {
  invitationHash: string;
  schoolId: string;
  email: string;
  studentNumber: string;
};

/**
 * Pre-session Google class-invitation scope. The signed OAuth state supplies
 * invitation hash/student number; the verified Google ID token supplies email.
 * All exact selectors are installed before protected directory or account reads.
 */
export function withPublicGoogleClassInvitationContextTransaction<TResult>(
  scope: PublicGoogleClassInvitationScope,
  operation: (transaction: Prisma.TransactionClient) => Promise<TResult>
): Promise<TResult> {
  const invitationHash = typeof scope?.invitationHash === "string" ? scope.invitationHash.trim().toLowerCase() : "";
  const schoolId = typeof scope?.schoolId === "string" ? scope.schoolId.trim() : "";
  const email = typeof scope?.email === "string" ? scope.email.trim().toLowerCase() : "";
  const studentNumber = typeof scope?.studentNumber === "string" ? scope.studentNumber.trim().toUpperCase() : "";
  if (!/^[a-f0-9]{64}$/.test(invitationHash) || !schoolId || schoolId.length > 255 ||
      !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ||
      !studentNumber || studentNumber.length > 40) {
    throw new Error("A verified Google class-invitation identity scope is required.");
  }

  const runTransaction = <T>(
    callback: (transaction: Prisma.TransactionClient) => Promise<T>
  ) => prisma.$transaction(callback, TENANT_TRANSACTION_OPTIONS);

  return withTransactionLocalTenantContext<Prisma.TransactionClient, TResult>(
    runTransaction,
    invitationHash,
    TENANT_CONTEXT_SETTING_NAMES.publicClassInvitationHash,
    async invitationTx => withTransactionLocalTenantContext<Prisma.TransactionClient, TResult>(
      async callback => callback(invitationTx),
      schoolId,
      TENANT_CONTEXT_SETTING_NAMES.publicClassInvitationSchoolId,
      async schoolTx => withTransactionLocalTenantContext<Prisma.TransactionClient, TResult>(
        async callback => callback(schoolTx),
        email,
        TENANT_CONTEXT_SETTING_NAMES.publicClassInvitationEmail,
        async emailTx => withTransactionLocalTenantContext<Prisma.TransactionClient, TResult>(
          async callback => callback(emailTx),
          studentNumber,
          TENANT_CONTEXT_SETTING_NAMES.publicClassInvitationStudentNumber,
          operation
        )
      )
    )
  );
}

/** Add the exact server-resolved or generated User ID inside an active invitation transaction. */
export function withPublicClassInvitationUserContextInTransaction<TResult>(
  transaction: Prisma.TransactionClient,
  userId: string,
  operation: (transaction: Prisma.TransactionClient) => Promise<TResult>
): Promise<TResult> {
  const normalizedUserId = typeof userId === "string" ? userId.trim() : "";
  if (!normalizedUserId || normalizedUserId.length > 255) {
    throw new Error("An exact class-invitation User ID is required.");
  }
  return withTransactionLocalTenantContext<Prisma.TransactionClient, TResult>(
    async callback => callback(transaction),
    normalizedUserId,
    TENANT_CONTEXT_SETTING_NAMES.publicClassInvitationUserId,
    operation
  );
}

export type PublicClassInvitationScope = {
  invitationHash: string;
  schoolId: string;
  email: string;
  userId: string;
};

/** Read-only exact invitation-hash lookup; no school list or class enumeration. */
export async function findPublicClassInvitation(
  invitationHash: string
): Promise<PublicClassInvitationCandidate | null> {
  const normalizedHash = typeof invitationHash === "string" ? invitationHash.trim().toLowerCase() : "";
  if (!/^[a-f0-9]{64}$/.test(normalizedHash)) {
    throw new Error("A valid class invitation digest is required.");
  }
  return prisma.$transaction(async transaction => {
    await transaction.$executeRawUnsafe("SET TRANSACTION READ ONLY");
    return withTransactionLocalTenantContext<Prisma.TransactionClient, PublicClassInvitationCandidate | null>(
      async callback => callback(transaction),
      normalizedHash,
      TENANT_CONTEXT_SETTING_NAMES.publicClassInvitationHash,
      async invitationTx => invitationTx.subject.findFirst({
        where: {
          joinCodeHash: normalizedHash,
          joinCodeExpiresAt: { gt: new Date() },
          gradeStatus: "DRAFT"
        },
        select: {
          id: true, code: true, title: true, schoolId: true,
          joinCodeHash: true, joinCodeExpiresAt: true, gradeStatus: true,
          school: {
            select: {
              id: true, name: true, isActive: true,
              subscriptionStatus: true, subscriptionExpiresAt: true
            }
          }
        }
      })
    );
  }, TENANT_TRANSACTION_OPTIONS);
}

/** Read-only exact school/email user lookup for a public class invitation. */
export async function findPublicClassInvitationStudent(
  schoolId: string,
  email: string
): Promise<PublicClassInvitationStudent | null> {
  const normalizedSchoolId = typeof schoolId === "string" ? schoolId.trim() : "";
  const normalizedEmail = typeof email === "string" ? email.trim().toLowerCase() : "";
  if (!normalizedSchoolId || normalizedSchoolId.length > 255 ||
      !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalizedEmail)) {
    throw new Error("A valid school-scoped student identity is required.");
  }
  return prisma.$transaction(async transaction => {
    await transaction.$executeRawUnsafe("SET TRANSACTION READ ONLY");
    return withTransactionLocalTenantContext<Prisma.TransactionClient, PublicClassInvitationStudent | null>(
      async callback => callback(transaction),
      normalizedSchoolId,
      TENANT_CONTEXT_SETTING_NAMES.publicClassInvitationSchoolId,
      async schoolTx => withTransactionLocalTenantContext<Prisma.TransactionClient, PublicClassInvitationStudent | null>(
        async callback => callback(schoolTx),
        normalizedEmail,
        TENANT_CONTEXT_SETTING_NAMES.publicClassInvitationEmail,
        async emailTx => emailTx.user.findUnique({
          where: { schoolId_email: { schoolId: normalizedSchoolId, email: normalizedEmail } },
          select: {
            id: true, schoolId: true, role: true, sessionVersion: true, fullName: true,
            studentNumber: true, email: true, passwordHash: true,
            disabledAt: true, emailVerifiedAt: true, emailIdentityChangedAt: true
          }
        })
      )
    );
  }, TENANT_TRANSACTION_OPTIONS);
}

/** Same transaction, successively bound to the invitation, school, email and exact user. */
export function withPublicClassInvitationUserContextTransaction<TResult>(
  scope: PublicClassInvitationScope,
  operation: (transaction: Prisma.TransactionClient) => Promise<TResult>
): Promise<TResult> {
  const invitationHash = typeof scope?.invitationHash === "string" ? scope.invitationHash.trim().toLowerCase() : "";
  const schoolId = typeof scope?.schoolId === "string" ? scope.schoolId.trim() : "";
  const email = typeof scope?.email === "string" ? scope.email.trim().toLowerCase() : "";
  const userId = typeof scope?.userId === "string" ? scope.userId.trim() : "";
  if (!/^[a-f0-9]{64}$/.test(invitationHash) || !schoolId || schoolId.length > 255 ||
      !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || !userId || userId.length > 255) {
    throw new Error("A verified class invitation user scope is required.");
  }
  const runTransaction = <T>(
    callback: (transaction: Prisma.TransactionClient) => Promise<T>
  ) => prisma.$transaction(callback, TENANT_TRANSACTION_OPTIONS);
  return withTransactionLocalTenantContext<Prisma.TransactionClient, TResult>(
    runTransaction, invitationHash, TENANT_CONTEXT_SETTING_NAMES.publicClassInvitationHash,
    async invitationTx => withTransactionLocalTenantContext<Prisma.TransactionClient, TResult>(
      async callback => callback(invitationTx),
      schoolId, TENANT_CONTEXT_SETTING_NAMES.publicClassInvitationSchoolId,
      async schoolTx => withTransactionLocalTenantContext<Prisma.TransactionClient, TResult>(
        async callback => callback(schoolTx),
        email, TENANT_CONTEXT_SETTING_NAMES.publicClassInvitationEmail,
        async emailTx => withTransactionLocalTenantContext<Prisma.TransactionClient, TResult>(
          async callback => callback(emailTx),
          userId, TENANT_CONTEXT_SETTING_NAMES.publicClassInvitationUserId,
          operation
        )
      )
    )
  );
}

/** Adds the exact opaque EmailVerificationChallenge row to an existing scope. */
export function withPublicEmailChallengeContextInTransaction<TResult>(
  transaction: Prisma.TransactionClient,
  input: { id: string; bindingHash: string },
  operation: (transaction: Prisma.TransactionClient) => Promise<TResult>
): Promise<TResult> {
  const id = typeof input?.id === "string" ? input.id.trim().toLowerCase() : "";
  const bindingHash = typeof input?.bindingHash === "string" ? input.bindingHash.trim().toLowerCase() : "";
  if (!/^[a-f0-9]{48}$/.test(id) || !/^[a-f0-9]{64}$/.test(bindingHash)) {
    throw new Error("A verified email challenge scope is required.");
  }
  return withTransactionLocalTenantContext<Prisma.TransactionClient, TResult>(
    async callback => callback(transaction),
    id, TENANT_CONTEXT_SETTING_NAMES.publicEmailChallengeId,
    async challengeIdTx => withTransactionLocalTenantContext<Prisma.TransactionClient, TResult>(
      async callback => callback(challengeIdTx),
      bindingHash, TENANT_CONTEXT_SETTING_NAMES.publicEmailChallengeBindingHash,
      operation
    )
  );
}
export type PublicPasswordRecoveryScope = {
  schoolId: string;
  email: string;
  userId: string;
};

/**
 * Writable transaction for an already-resolved public password-recovery user.
 * School/email selectors are bound before the User ID; token writes then run
 * with the exact user capability as well.
 */
export function withPublicPasswordRecoveryUserContextTransaction<TResult>(
  scope: PublicPasswordRecoveryScope,
  operation: (transaction: Prisma.TransactionClient) => Promise<TResult>
): Promise<TResult> {
  const schoolId = typeof scope?.schoolId === "string" ? scope.schoolId.trim() : "";
  const email = typeof scope?.email === "string" ? scope.email.trim().toLowerCase() : "";
  const userId = typeof scope?.userId === "string" ? scope.userId.trim() : "";
  if (!schoolId || schoolId.length > 255 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ||
      !userId || userId.length > 255) {
    throw new Error("A verified password recovery scope is required.");
  }

  const runTransaction = <T>(
    callback: (transaction: Prisma.TransactionClient) => Promise<T>
  ) => prisma.$transaction(callback, TENANT_TRANSACTION_OPTIONS);

  return withTransactionLocalTenantContext<Prisma.TransactionClient, TResult>(
    runTransaction,
    schoolId,
    TENANT_CONTEXT_SETTING_NAMES.publicPasswordRecoverySchoolId,
    async schoolTx => withTransactionLocalTenantContext<Prisma.TransactionClient, TResult>(
      async callback => callback(schoolTx),
      email,
      TENANT_CONTEXT_SETTING_NAMES.publicPasswordRecoveryEmail,
      async emailTx => withTransactionLocalTenantContext<Prisma.TransactionClient, TResult>(
        async callback => callback(emailTx),
        userId,
        TENANT_CONTEXT_SETTING_NAMES.publicPasswordRecoveryUserId,
        operation
      )
    )
  );
}

/**
 * Locks one account in the requested school and issues a single-use reset token.
 * The hashed email/school scope is installed before the row lock; token writes
 * are then constrained by the exact returned user ID. Email delivery stays out.
 */
export async function issuePublicPasswordRecoveryToken(input: {
  schoolId: string;
  email: string;
  tokenHash: string;
  expiresAt: Date;
}): Promise<{ userId: string } | null> {
  const schoolId = typeof input?.schoolId === "string" ? input.schoolId.trim() : "";
  const email = typeof input?.email === "string" ? input.email.trim().toLowerCase() : "";
  const tokenHash = typeof input?.tokenHash === "string" ? input.tokenHash.trim().toLowerCase() : "";
  if (!schoolId || schoolId.length > 255 ||
      !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ||
      !/^[a-f0-9]{64}$/.test(tokenHash) ||
      !(input.expiresAt instanceof Date) || !Number.isFinite(input.expiresAt.getTime()) ||
      input.expiresAt <= new Date()) {
    throw new Error("A valid password recovery request is required.");
  }

  const runTransaction = <T>(
    callback: (transaction: Prisma.TransactionClient) => Promise<T>
  ) => prisma.$transaction(callback, TENANT_TRANSACTION_OPTIONS);

  return withTransactionLocalTenantContext<Prisma.TransactionClient, { userId: string } | null>(
    runTransaction,
    schoolId,
    TENANT_CONTEXT_SETTING_NAMES.publicPasswordRecoverySchoolId,
    async schoolTx => withTransactionLocalTenantContext<Prisma.TransactionClient, { userId: string } | null>(
      async callback => callback(schoolTx),
      email,
      TENANT_CONTEXT_SETTING_NAMES.publicPasswordRecoveryEmail,
      async emailTx => {
        const users = await emailTx.$queryRawUnsafe<Array<{ id: string }>>(
          'SELECT "id" FROM "User" WHERE "schoolId" = $1 AND "email" = $2 AND "disabledAt" IS NULL AND ("emailVerifiedAt" IS NOT NULL OR "emailIdentityChangedAt" IS NULL) FOR UPDATE',
          schoolId,
          email
        );
        const user = users[0];
        if (!user) return null;
        return withTransactionLocalTenantContext<Prisma.TransactionClient, { userId: string }>(
          async callback => callback(emailTx),
          user.id,
          TENANT_CONTEXT_SETTING_NAMES.publicPasswordRecoveryUserId,
          async userTx => {
            await userTx.passwordResetToken.deleteMany({ where: { userId: user.id, usedAt: null } });
            await userTx.passwordResetToken.create({
              data: { userId: user.id, tokenHash, expiresAt: input.expiresAt }
            });
            return { userId: user.id };
          }
        );
      }
    )
  );
}

/** Remove a just-issued token if its email could not be delivered. */
export function removePublicPasswordRecoveryToken(input: {
  schoolId: string;
  email: string;
  userId: string;
  tokenHash: string;
}): Promise<number> {
  const tokenHash = typeof input?.tokenHash === "string" ? input.tokenHash.trim().toLowerCase() : "";
  if (!/^[a-f0-9]{64}$/.test(tokenHash)) {
    throw new Error("A valid password recovery token digest is required.");
  }
  return withPublicPasswordRecoveryUserContextTransaction(input, async tx => {
    const result = await tx.passwordResetToken.deleteMany({
      where: { userId: input.userId, tokenHash, usedAt: null }
    });
    return result.count;
  });
}
export type PublicPasswordResetCandidate = {
  id: string;
  userId: string;
  tokenHash: string;
  expiresAt: Date;
  user: {
    id: string;
    schoolId: string;
    role: Role;
    emailIdentityChangedAt: Date | null;
    emailVerifiedAt: Date | null;
    disabledAt: Date | null;
    privacyNoticeAcceptedAt: Date | null;
    termsAcceptedAt: Date | null;
    termsOfServiceVersion: string | null;
  };
};

/**
 * Read-only password-reset bootstrap. First resolves one unexpired token by
 * its SHA-256 digest, then binds the exact User ID before selecting only that
 * account's recovery/activation state. No email or school-wide account scan.
 */
export async function findPublicPasswordResetCandidate(
  tokenHash: string
): Promise<PublicPasswordResetCandidate | null> {
  const normalizedHash = typeof tokenHash === "string" ? tokenHash.trim().toLowerCase() : "";
  if (!/^[a-f0-9]{64}$/.test(normalizedHash)) {
    throw new Error("A valid password reset digest is required.");
  }

  return prisma.$transaction(async transaction => {
    await transaction.$executeRawUnsafe("SET TRANSACTION READ ONLY");
    return withTransactionLocalTenantContext<Prisma.TransactionClient, PublicPasswordResetCandidate | null>(
      async callback => callback(transaction),
      normalizedHash,
      TENANT_CONTEXT_SETTING_NAMES.publicPasswordResetTokenHash,
      async tokenScopedTx => {
        const token = await tokenScopedTx.passwordResetToken.findFirst({
          where: { tokenHash: normalizedHash, usedAt: null, expiresAt: { gt: new Date() } },
          select: { id: true, userId: true, tokenHash: true, expiresAt: true }
        });
        if (!token) return null;

        return withTransactionLocalTenantContext<Prisma.TransactionClient, PublicPasswordResetCandidate | null>(
          async callback => callback(tokenScopedTx),
          token.userId,
          TENANT_CONTEXT_SETTING_NAMES.publicPasswordResetUserId,
          async userScopedTx => {
            const user = await userScopedTx.user.findUnique({
              where: { id: token.userId },
              select: {
                id: true,
                schoolId: true,
                role: true,
                emailIdentityChangedAt: true,
                emailVerifiedAt: true,
                disabledAt: true,
                privacyNoticeAcceptedAt: true,
                termsAcceptedAt: true,
                termsOfServiceVersion: true
              }
            });
            return user ? { ...token, user } : null;
          }
        );
      }
    );
  }, TENANT_TRANSACTION_OPTIONS);
}

/**
 * Writable password-reset transaction derived only from a candidate that the
 * read-only helper just resolved. It binds token hash, user ID and school ID
 * before any User or PasswordResetToken mutation.
 */
export function withPublicPasswordResetContextTransaction<TResult>(
  candidate: PublicPasswordResetCandidate,
  operation: (transaction: Prisma.TransactionClient) => Promise<TResult>
): Promise<TResult> {
  const tokenHash = candidate?.tokenHash?.trim().toLowerCase() ?? "";
  const userId = candidate?.user?.id?.trim() ?? "";
  const schoolId = candidate?.user?.schoolId?.trim() ?? "";
  if (!/^[a-f0-9]{64}$/.test(tokenHash) ||
      !userId || userId !== candidate.userId ||
      !schoolId || !candidate.id) {
    throw new Error("A verified password reset candidate is required.");
  }

  const runTransaction = <T>(
    callback: (transaction: Prisma.TransactionClient) => Promise<T>
  ) => prisma.$transaction(callback, TENANT_TRANSACTION_OPTIONS);

  return withTransactionLocalTenantContext<Prisma.TransactionClient, TResult>(
    runTransaction,
    tokenHash,
    TENANT_CONTEXT_SETTING_NAMES.publicPasswordResetTokenHash,
    async tokenScopedTx => withTransactionLocalTenantContext<Prisma.TransactionClient, TResult>(
      async callback => callback(tokenScopedTx),
      userId,
      TENANT_CONTEXT_SETTING_NAMES.publicPasswordResetUserId,
      async userScopedTx => withTransactionLocalTenantContext<Prisma.TransactionClient, TResult>(
        async callback => callback(userScopedTx),
        schoolId,
        TENANT_CONTEXT_SETTING_NAMES.publicPasswordResetSchoolId,
        operation
      )
    )
  );
}

export type PublicTenantInvitation = {
  id: string;
  tokenHash: string;
  invitedEmail: string;
  role: "TEACHER" | "SCHOOL_ADMIN";
  schoolId: string;
  expiresAt: Date;
  acceptedAt: Date | null;
  school: {
    id: string;
    name: string;
    isActive: boolean;
  };
};

/**
 * Read-only public invitation bootstrap. The raw invitation token is digested
 * by the caller; this helper accepts only the canonical SHA-256 digest and
 * exposes exactly that one invitation plus its minimal school projection.
 */
export async function findPublicTenantInvitation(
  tokenHash: string
): Promise<PublicTenantInvitation | null> {
  const normalizedHash = typeof tokenHash === "string" ? tokenHash.trim().toLowerCase() : "";
  if (!/^[a-f0-9]{64}$/.test(normalizedHash)) {
    throw new Error("A valid tenant invitation digest is required.");
  }

  return prisma.$transaction(async transaction => {
    await transaction.$executeRawUnsafe("SET TRANSACTION READ ONLY");
    return withTransactionLocalTenantContext<Prisma.TransactionClient, PublicTenantInvitation | null>(
      async callback => callback(transaction),
      normalizedHash,
      TENANT_CONTEXT_SETTING_NAMES.publicTenantInvitationHash,
      async contextualTransaction => contextualTransaction.tenantInvitation.findUnique({
        where: { tokenHash: normalizedHash },
        select: {
          id: true,
          tokenHash: true,
          invitedEmail: true,
          role: true,
          schoolId: true,
          expiresAt: true,
          acceptedAt: true,
          school: { select: { id: true, name: true, isActive: true } }
        }
      })
    );
  }, TENANT_TRANSACTION_OPTIONS);
}

/**
 * Opens a writable transaction for a public login candidate already resolved
 * by findPublicLoginCandidate(). The browser school selector is still only a
 * lookup scope, not a verified principal. Use for the tightly bounded OTP
 * completion update and keep all User writes constrained to the candidate ID
 * and school from the prior read-only candidate result.
 */
export function withPublicLoginSchoolContextTransaction<TResult>(
  schoolId: string,
  operation: (transaction: Prisma.TransactionClient) => Promise<TResult>
): Promise<TResult> {
  const normalizedSchoolId = typeof schoolId === "string" ? schoolId.trim() : "";
  if (!normalizedSchoolId || normalizedSchoolId.length > 255) {
    throw new Error("A valid school-scoped login identity is required.");
  }
  const runTransaction = <T>(
    callback: (transaction: Prisma.TransactionClient) => Promise<T>
  ) => prisma.$transaction(callback, TENANT_TRANSACTION_OPTIONS);
  return withTransactionLocalTenantContext(
    runTransaction,
    normalizedSchoolId,
    TENANT_CONTEXT_SETTING_NAMES.publicLoginSchool,
    operation
  );
}

export type PublicQuickCheckStudentScope = {
  schoolId: string;
  studentNumber: string;
  email: string;
};

/**
 * Read-only pre-session capability for public student grade quick-check.
 * All profile and grade queries must use this transaction client. The scope
 * binds the exact selected school, normalized Student ID and email.
 */
export function withPublicQuickCheckStudentContextTransaction<TResult>(
  scope: PublicQuickCheckStudentScope,
  operation: (transaction: Prisma.TransactionClient) => Promise<TResult>
): Promise<TResult> {
  const schoolId = typeof scope?.schoolId === "string" ? scope.schoolId.trim() : "";
  const studentNumber = typeof scope?.studentNumber === "string" ? scope.studentNumber.trim().toUpperCase() : "";
  const email = typeof scope?.email === "string" ? scope.email.trim().toLowerCase() : "";
  if (!schoolId || schoolId.length > 255 ||
      !studentNumber || studentNumber.length > 40 ||
      !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 200) {
    throw new Error("A verified public quick-check student scope is required.");
  }

  const runReadOnlyTransaction = <T>(
    callback: (transaction: Prisma.TransactionClient) => Promise<T>
  ) => prisma.$transaction(async transaction => {
    // This must precede every other statement in the interactive transaction.
    await transaction.$executeRawUnsafe("SET TRANSACTION READ ONLY");
    return callback(transaction);
  }, TENANT_TRANSACTION_OPTIONS);

  return withTransactionLocalTenantContext<Prisma.TransactionClient, TResult>(
    runReadOnlyTransaction,
    schoolId,
    TENANT_CONTEXT_SETTING_NAMES.publicQuickCheckSchoolId,
    async schoolTx => withTransactionLocalTenantContext<Prisma.TransactionClient, TResult>(
      async callback => callback(schoolTx),
      studentNumber,
      TENANT_CONTEXT_SETTING_NAMES.publicQuickCheckStudentNumber,
      async studentTx => withTransactionLocalTenantContext<Prisma.TransactionClient, TResult>(
        async callback => callback(studentTx),
        email,
        TENANT_CONTEXT_SETTING_NAMES.publicQuickCheckEmail,
        operation
      )
    )
  );
}

export type PublicStudentDirectoryRequestScope = {
  schoolId: string;
  studentNumber: string;
  email: string;
};

function normalizePublicStudentDirectoryRequestScope(scope: PublicStudentDirectoryRequestScope) {
  const schoolId = typeof scope?.schoolId === "string" ? scope.schoolId.trim() : "";
  const studentNumber = typeof scope?.studentNumber === "string" ? scope.studentNumber.trim().toUpperCase() : "";
  const email = typeof scope?.email === "string" ? scope.email.trim().toLowerCase() : "";
  if (!schoolId || schoolId.length > 255 ||
      !studentNumber || studentNumber.length > 40 ||
      !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 200) {
    throw new Error("A verified public student-directory request scope is required.");
  }
  return { schoolId, studentNumber, email };
}

/**
 * Read-only pre-session capability for checking whether a school, Student ID
 * and email can submit a directory request. Future RLS policies should expose
 * the selected School and a limited teacher-existence check, existing
 * User/StudentDirectory conflicts matching this Student ID OR this email in
 * that school, and pending requests for this Student ID only.
 */
export function withPublicStudentDirectoryRequestReadContextTransaction<TResult>(
  scope: PublicStudentDirectoryRequestScope,
  operation: (transaction: Prisma.TransactionClient) => Promise<TResult>
): Promise<TResult> {
  const normalized = normalizePublicStudentDirectoryRequestScope(scope);
  const runReadOnlyTransaction = <T>(
    callback: (transaction: Prisma.TransactionClient) => Promise<T>
  ) => prisma.$transaction(async transaction => {
    await transaction.$executeRawUnsafe("SET TRANSACTION READ ONLY");
    return callback(transaction);
  }, TENANT_TRANSACTION_OPTIONS);

  return withTransactionLocalTenantContext<Prisma.TransactionClient, TResult>(
    runReadOnlyTransaction,
    normalized.schoolId,
    TENANT_CONTEXT_SETTING_NAMES.publicStudentDirectoryRequestSchoolId,
    async schoolTx => withTransactionLocalTenantContext<Prisma.TransactionClient, TResult>(
      async callback => callback(schoolTx),
      normalized.studentNumber,
      TENANT_CONTEXT_SETTING_NAMES.publicStudentDirectoryRequestStudentNumber,
      async studentTx => withTransactionLocalTenantContext<Prisma.TransactionClient, TResult>(
        async callback => callback(studentTx),
        normalized.email,
        TENANT_CONTEXT_SETTING_NAMES.publicStudentDirectoryRequestEmail,
        operation
      )
    )
  );
}

/**
 * Adds the same exact public student-directory capability to an existing
 * writable transaction. Use this for final conflict rechecks and request
 * insertion; OTP consumption also keeps its separate exact challenge scope.
 */
export function withPublicStudentDirectoryRequestContextInTransaction<TResult>(
  transaction: Prisma.TransactionClient,
  scope: PublicStudentDirectoryRequestScope,
  operation: (transaction: Prisma.TransactionClient) => Promise<TResult>
): Promise<TResult> {
  const normalized = normalizePublicStudentDirectoryRequestScope(scope);
  return withTransactionLocalTenantContext<Prisma.TransactionClient, TResult>(
    async callback => callback(transaction),
    normalized.schoolId,
    TENANT_CONTEXT_SETTING_NAMES.publicStudentDirectoryRequestSchoolId,
    async schoolTx => withTransactionLocalTenantContext<Prisma.TransactionClient, TResult>(
      async callback => callback(schoolTx),
      normalized.studentNumber,
      TENANT_CONTEXT_SETTING_NAMES.publicStudentDirectoryRequestStudentNumber,
      async studentTx => withTransactionLocalTenantContext<Prisma.TransactionClient, TResult>(
        async callback => callback(studentTx),
        normalized.email,
        TENANT_CONTEXT_SETTING_NAMES.publicStudentDirectoryRequestEmail,
        operation
      )
    )
  );
}

export type PublicAccountRegistrationScope = {
  schoolId: string;
  role: "TEACHER" | "STUDENT";
  email: string;
  studentNumber?: string | null;
  facultyId?: string | null;
  newSchoolName?: string | null;
  newSchoolSlug?: string | null;
};

type NormalizedPublicAccountRegistrationScope = {
  schoolId: string;
  role: "TEACHER" | "STUDENT";
  email: string;
  studentNumber: string;
  facultyId: string;
  schoolName: string;
  schoolSlug: string;
};

function normalizePublicAccountRegistrationScope(
  scope: PublicAccountRegistrationScope
): NormalizedPublicAccountRegistrationScope {
  const schoolId = typeof scope?.schoolId === "string" ? scope.schoolId.trim() : "";
  const role = scope?.role;
  const email = typeof scope?.email === "string" ? scope.email.trim().toLowerCase() : "";
  const normalizedStudentNumber = role === "STUDENT" && typeof scope?.studentNumber === "string"
    ? scope.studentNumber.trim().toUpperCase()
    : "";
  const studentNumber = normalizedStudentNumber || "-";
  const facultyId = role === "TEACHER" && typeof scope?.facultyId === "string"
    ? scope.facultyId.trim().toUpperCase()
    : "-";
  const schoolName = role === "TEACHER" && typeof scope?.newSchoolName === "string"
    ? scope.newSchoolName.trim().toLowerCase().replace(/\s+/g, " ")
    : "-";
  const schoolSlug = role === "TEACHER" && typeof scope?.newSchoolSlug === "string"
    ? scope.newSchoolSlug.trim().toLowerCase()
    : "-";

  if (!schoolId || schoolId.length > 255 ||
      (role !== "TEACHER" && role !== "STUDENT") ||
      !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 200 ||
      (role === "STUDENT" && (!normalizedStudentNumber || normalizedStudentNumber.length > 40 || facultyId !== "-")) ||
      (role === "TEACHER" && (!facultyId || facultyId === "-" || facultyId.length > 40 || studentNumber !== "-")) ||
      ((schoolName === "-") !== (schoolSlug === "-")) ||
      (schoolName !== "-" && (schoolName.length < 2 || schoolName.length > 160 || schoolSlug.length > 80))) {
    throw new Error("A valid public account-registration identity scope is required.");
  }

  return { schoolId, role, email, studentNumber, facultyId, schoolName, schoolSlug };
}

function withPublicAccountRegistrationScope<TResult>(
  transaction: Prisma.TransactionClient,
  scope: NormalizedPublicAccountRegistrationScope,
  operation: (transaction: Prisma.TransactionClient) => Promise<TResult>
): Promise<TResult> {
  return withTransactionLocalTenantContext<Prisma.TransactionClient, TResult>(
    async callback => callback(transaction),
    scope.schoolId,
    TENANT_CONTEXT_SETTING_NAMES.publicAccountRegistrationSchoolId,
    async schoolTx => withTransactionLocalTenantContext<Prisma.TransactionClient, TResult>(
      async callback => callback(schoolTx),
      scope.role,
      TENANT_CONTEXT_SETTING_NAMES.publicAccountRegistrationRole,
      async roleTx => withTransactionLocalTenantContext<Prisma.TransactionClient, TResult>(
        async callback => callback(roleTx),
        scope.email,
        TENANT_CONTEXT_SETTING_NAMES.publicAccountRegistrationEmail,
        async emailTx => withTransactionLocalTenantContext<Prisma.TransactionClient, TResult>(
          async callback => callback(emailTx),
          scope.studentNumber,
          TENANT_CONTEXT_SETTING_NAMES.publicAccountRegistrationStudentNumber,
          async studentTx => withTransactionLocalTenantContext<Prisma.TransactionClient, TResult>(
            async callback => callback(studentTx),
            scope.facultyId,
            TENANT_CONTEXT_SETTING_NAMES.publicAccountRegistrationFacultyId,
            async facultyTx => withTransactionLocalTenantContext<Prisma.TransactionClient, TResult>(
              async callback => callback(facultyTx),
              scope.schoolName,
              TENANT_CONTEXT_SETTING_NAMES.publicAccountRegistrationSchoolName,
              async nameTx => withTransactionLocalTenantContext<Prisma.TransactionClient, TResult>(
                async callback => callback(nameTx),
                scope.schoolSlug,
                TENANT_CONTEXT_SETTING_NAMES.publicAccountRegistrationSchoolSlug,
                operation
              )
            )
          )
        )
      )
    )
  );
}

/** Exact read-only pre-session identity scope for public teacher/student registration prechecks. */
export function withPublicAccountRegistrationReadContextTransaction<TResult>(
  scope: PublicAccountRegistrationScope,
  operation: (transaction: Prisma.TransactionClient) => Promise<TResult>
): Promise<TResult> {
  const normalized = normalizePublicAccountRegistrationScope(scope);
  return prisma.$transaction(async transaction => {
    await transaction.$executeRawUnsafe("SET TRANSACTION READ ONLY");
    return withPublicAccountRegistrationScope(transaction, normalized, operation);
  }, TENANT_TRANSACTION_OPTIONS);
}

/** Installs the same registration capability on the final existing transaction. */
export function withPublicAccountRegistrationContextInTransaction<TResult>(
  transaction: Prisma.TransactionClient,
  scope: PublicAccountRegistrationScope,
  operation: (transaction: Prisma.TransactionClient) => Promise<TResult>
): Promise<TResult> {
  return withPublicAccountRegistrationScope(
    transaction,
    normalizePublicAccountRegistrationScope(scope),
    operation
  );
}

/** Adds the exact tenant-invitation token hash to an existing registration transaction. */
export function withPublicTenantInvitationContextInTransaction<TResult>(
  transaction: Prisma.TransactionClient,
  tokenHash: string,
  operation: (transaction: Prisma.TransactionClient) => Promise<TResult>
): Promise<TResult> {
  const normalizedHash = typeof tokenHash === "string" ? tokenHash.trim().toLowerCase() : "";
  if (!/^[a-f0-9]{64}$/.test(normalizedHash)) {
    throw new Error("A valid tenant invitation digest is required.");
  }
  return withTransactionLocalTenantContext(
    async callback => callback(transaction),
    normalizedHash,
    TENANT_CONTEXT_SETTING_NAMES.publicTenantInvitationHash,
    operation
  );
}

/** Adds the exact newly-created User ID to a registration transaction before child-row linking. */
export function withPublicAccountRegistrationUserContextInTransaction<TResult>(
  transaction: Prisma.TransactionClient,
  userId: string,
  operation: (transaction: Prisma.TransactionClient) => Promise<TResult>
): Promise<TResult> {
  const normalizedUserId = typeof userId === "string" ? userId.trim() : "";
  if (!normalizedUserId || normalizedUserId.length > 255) {
    throw new Error("An exact registration User ID is required.");
  }
  return withTransactionLocalTenantContext(
    async callback => callback(transaction),
    normalizedUserId,
    TENANT_CONTEXT_SETTING_NAMES.publicAccountRegistrationUserId,
    operation
  );
}

export type PublicLoginIdentity = {
  type: "EMAIL" | "STUDENT_ID";
  value: string;
};

export type PublicLoginCandidate = {
  id: string;
  schoolId: string;
  role: Role;
  email: string;
  passwordHash: string;
  sessionVersion: number;
  disabledAt: Date | null;
  emailVerifiedAt: Date | null;
  emailIdentityChangedAt: Date | null;
  tenantManagerEmail: string | null;
  school: {
    isActive: boolean;
    subscriptionStatus: string;
    subscriptionExpiresAt: Date | null;
  };
};

/**
 * Narrow pre-session login lookup. The client-supplied school is only a
 * selector; this helper returns one exact composite-key candidate and the
 * minimum school lifecycle fields needed to complete sign-in checks.
 * It must never enumerate users or schools.
 */
export async function findPublicLoginCandidate(
  schoolId: string,
  identity: PublicLoginIdentity
): Promise<PublicLoginCandidate | null> {
  const normalizedSchoolId = typeof schoolId === "string" ? schoolId.trim() : "";
  const value = typeof identity?.value === "string" ? identity.value.trim() : "";
  if (!normalizedSchoolId || normalizedSchoolId.length > 255 ||
      !value || value.length > 200 ||
      (identity.type !== "EMAIL" && identity.type !== "STUDENT_ID")) {
    throw new Error("A valid school-scoped login identity is required.");
  }

  return prisma.$transaction(async transaction => {
    await transaction.$executeRawUnsafe("SET TRANSACTION READ ONLY");
    return withTransactionLocalTenantContext<Prisma.TransactionClient, PublicLoginCandidate | null>(
      async callback => callback(transaction),
      normalizedSchoolId,
      TENANT_CONTEXT_SETTING_NAMES.publicLoginSchool,
      async contextualTransaction => {
        const select = {
          id: true,
          schoolId: true,
          role: true,
          email: true,
          passwordHash: true,
          sessionVersion: true,
          disabledAt: true,
          emailVerifiedAt: true,
          emailIdentityChangedAt: true,
          tenantManagerEmail: true,
          school: {
            select: {
              isActive: true,
              subscriptionStatus: true,
              subscriptionExpiresAt: true
            }
          }
        } as const;
        if (identity.type === "STUDENT_ID") {
          return contextualTransaction.user.findUnique({
            where: {
              schoolId_studentNumber: {
                schoolId: normalizedSchoolId,
                studentNumber: value
              }
            },
            select
          });
        }
        return contextualTransaction.user.findUnique({
          where: {
            schoolId_email: {
              schoolId: normalizedSchoolId,
              email: value
            }
          },
          select
        });
      }
    );
  }, TENANT_TRANSACTION_OPTIONS);
}

/**
 * Narrow read-only cross-school identity lookup used only by the configured
 * tenant-manager bootstrap path. It exposes a boolean, not the matching User.
 * The caller must already have validated the signed tenant-manager claim.
 */
export async function hasTenantManagerIdentityOwner(email: string): Promise<boolean> {
  const normalizedEmail = typeof email === "string" ? email.trim().toLowerCase() : "";
  if (!normalizedEmail || normalizedEmail.length > 200) {
    throw new Error("A valid configured tenant-manager email is required.");
  }

  return prisma.$transaction(async transaction => {
    // This platform identity exception cannot be used to enumerate schools or
    // Users. Make the first database statement explicitly read-only.
    await transaction.$executeRawUnsafe("SET TRANSACTION READ ONLY");
    return withTransactionLocalTenantContext<Prisma.TransactionClient, boolean>(
      async callback => callback(transaction),
      "tenant-manager-identity-bootstrap-v1",
      TENANT_CONTEXT_SETTING_NAMES.tenantManagerIdentity,
      async contextualTransaction => {
        const owner = await contextualTransaction.user.findUnique({
          where: { tenantManagerEmail: normalizedEmail },
          select: { id: true }
        });
        return owner !== null;
      }
    );
  }, TENANT_TRANSACTION_OPTIONS);
}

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
  /** Expected generation from the signed session; set by session-aware callers. */
  sessionVersion?: number;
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
  operation: (transaction: Prisma.TransactionClient) => Promise<TResult>,
  userLock: "SHARE" | "UPDATE" = "SHARE"
): Promise<TResult> {
  // Lock in a consistent order: User first, then School. Ordinary protected
  // work takes FOR SHARE; account mutations take FOR UPDATE up front. Acquiring
  // SHARE and later upgrading to UPDATE in concurrent password/session changes
  // can deadlock when both requests hold compatible SHARE locks.
  let users: Array<{ id: string }>;
  if (principal.sessionVersion !== undefined) {
    if (!Number.isSafeInteger(principal.sessionVersion) || principal.sessionVersion < 0) {
      throw new SchoolPrincipalContextError();
    }
    // Bind the expected generation into the locked selector. A sessionVersion
    // bump that commits first makes this principal fail; a later bump waits.
    if (userLock === "UPDATE") {
      users = await transaction.$queryRaw<Array<{ id: string }>>`
        SELECT "id"
        FROM "User"
        WHERE "id" = ${principal.id}
          AND "schoolId" = ${principal.schoolId}
          AND "role" = ${principal.role}
          AND "disabledAt" IS NULL
          AND "emailVerifiedAt" IS NOT NULL
          AND "sessionVersion" = ${principal.sessionVersion}
        FOR UPDATE
      `;
    } else {
      users = await transaction.$queryRaw<Array<{ id: string }>>`
        SELECT "id"
        FROM "User"
        WHERE "id" = ${principal.id}
          AND "schoolId" = ${principal.schoolId}
          AND "role" = ${principal.role}
          AND "disabledAt" IS NULL
          AND "emailVerifiedAt" IS NOT NULL
          AND "sessionVersion" = ${principal.sessionVersion}
        FOR SHARE
      `;
    }
  } else {
    // Compatibility for the base transaction-context tranche before the
    // stacked session-generation migration is included.
    if (userLock === "UPDATE") {
      users = await transaction.$queryRaw<Array<{ id: string }>>`
        SELECT "id"
        FROM "User"
        WHERE "id" = ${principal.id}
          AND "schoolId" = ${principal.schoolId}
          AND "role" = ${principal.role}
          AND "disabledAt" IS NULL
          AND "emailVerifiedAt" IS NOT NULL
        FOR UPDATE
      `;
    } else {
      users = await transaction.$queryRaw<Array<{ id: string }>>`
        SELECT "id"
        FROM "User"
        WHERE "id" = ${principal.id}
          AND "schoolId" = ${principal.schoolId}
          AND "role" = ${principal.role}
          AND "disabledAt" IS NULL
          AND "emailVerifiedAt" IS NOT NULL
        FOR SHARE
      `;
    }
  }
  if (users.length !== 1) throw new SchoolPrincipalContextError();

  const schools = await transaction.$queryRaw<Array<{
    isActive: boolean;
    subscriptionStatus: string;
    subscriptionExpiresAt: Date | null;
  }>>`
    SELECT "isActive", "subscriptionStatus", "subscriptionExpiresAt"
    FROM "School"
    WHERE "id" = ${principal.schoolId}
    FOR SHARE
  `;
  const school = schools[0];
  const now = new Date();
  if (!school || !school.isActive || school.subscriptionStatus !== "ACTIVE" ||
      (school.subscriptionExpiresAt && school.subscriptionExpiresAt <= now)) {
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

/** Opens a tenant transaction with an exclusive User-row lock for account mutations. */
export function withSchoolPrincipalForUpdateContextTransaction<TResult>(
  principal: SchoolTransactionPrincipal,
  operation: (transaction: Prisma.TransactionClient) => Promise<TResult>
): Promise<TResult> {
  if (principal.isDemo) throw new SchoolPrincipalContextError();
  return withSchoolContextTransaction(
    principal.schoolId,
    transaction => runWithValidatedSchoolPrincipal(transaction, principal, operation, "UPDATE")
  );
}
