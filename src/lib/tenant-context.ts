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

/** Installs the fixed cron-only marker for expired verification-challenge cleanup.
 * The cron route must authenticate its request before calling this helper.
 * A future RLS policy should allow this marker to read and delete expired rows only.
 */
export function withEmailChallengeCleanupWorkerContextTransaction<TResult>(
  operation: (transaction: Prisma.TransactionClient) => Promise<TResult>
): Promise<TResult> {
  const runTransaction = <T>(
    callback: (transaction: Prisma.TransactionClient) => Promise<T>
  ) => prisma.$transaction(callback, TENANT_TRANSACTION_OPTIONS);

  return withTransactionLocalTenantContext(
    runTransaction,
    "email-challenge-cleanup-cron-v1",
    TENANT_CONTEXT_SETTING_NAMES.emailChallengeCleanupWorker,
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
  disabledAt: Date | null;
  emailVerifiedAt: Date | null;
  emailIdentityChangedAt: Date | null;
};

export type PublicGoogleClassInvitationInitiationSnapshot = {
  subject: {
    id: string;
    schoolId: string;
    school: {
      isActive: boolean;
      subscriptionStatus: string;
      subscriptionExpiresAt: Date | null;
    };
  } | null;
  removed: { id: string } | null;
  directoryProfile: { email: string } | null;
  existingAccount: {
    role: Role;
    disabledAt: Date | null;
    email: string;
    emailVerifiedAt: Date | null;
  } | null;
};

/**
 * Reads the public Google class-invitation candidate in one read-only
 * transaction bound to the exact invitation digest, school and student number.
 * The initial hash-only lookup is used only to discover the school selector;
 * this transaction revalidates the live invitation before reading any roster
 * or account data. Every protected query uses the transaction client.
 */
export async function readPublicGoogleClassInvitationInitiationSnapshot(
  invitationHash: string,
  schoolId: string,
  studentNumber: string
): Promise<PublicGoogleClassInvitationInitiationSnapshot> {
  const normalizedHash = typeof invitationHash === "string" ? invitationHash.trim().toLowerCase() : "";
  const normalizedSchoolId = typeof schoolId === "string" ? schoolId.trim() : "";
  const normalizedStudentNumber = typeof studentNumber === "string" ? studentNumber.trim().toUpperCase() : "";
  if (!/^[a-f0-9]{64}$/.test(normalizedHash) || !normalizedSchoolId ||
      normalizedSchoolId.length > 255 || !normalizedStudentNumber || normalizedStudentNumber.length > 40) {
    throw new Error("A valid public class-invitation lookup scope is required.");
  }

  return prisma.$transaction(async transaction => {
    await transaction.$executeRawUnsafe("SET TRANSACTION READ ONLY");
    return withTransactionLocalTenantContext<Prisma.TransactionClient, PublicGoogleClassInvitationInitiationSnapshot>(
      async callback => callback(transaction),
      normalizedHash,
      TENANT_CONTEXT_SETTING_NAMES.publicClassInvitationHash,
      async invitationTx => withTransactionLocalTenantContext<Prisma.TransactionClient, PublicGoogleClassInvitationInitiationSnapshot>(
        async callback => callback(invitationTx),
        normalizedSchoolId,
        TENANT_CONTEXT_SETTING_NAMES.publicClassInvitationSchoolId,
        async schoolTx => withTransactionLocalTenantContext<Prisma.TransactionClient, PublicGoogleClassInvitationInitiationSnapshot>(
          async callback => callback(schoolTx),
          normalizedStudentNumber,
          TENANT_CONTEXT_SETTING_NAMES.publicClassInvitationStudentNumber,
          async scopedTx => {
            const now = new Date();
            const subject = await scopedTx.subject.findFirst({
              where: {
                schoolId: normalizedSchoolId,
                joinCodeHash: normalizedHash,
                joinCodeExpiresAt: { gt: now },
                gradeStatus: "DRAFT"
              },
              select: {
                id: true,
                schoolId: true,
                school: {
                  select: {
                    isActive: true,
                    subscriptionStatus: true,
                    subscriptionExpiresAt: true
                  }
                }
              }
            });
            if (!subject) {
              return { subject: null, removed: null, directoryProfile: null, existingAccount: null };
            }
            const [removed, directoryProfile, existingAccount] = await Promise.all([
              scopedTx.studentSchoolRemoval.findFirst({
                where: { schoolId: normalizedSchoolId, studentNumber: normalizedStudentNumber, restoredAt: null },
                select: { id: true }
              }),
              scopedTx.studentDirectory.findUnique({
                where: {
                  schoolId_studentNumber: {
                    schoolId: normalizedSchoolId,
                    studentNumber: normalizedStudentNumber
                  }
                },
                select: { email: true }
              }),
              scopedTx.user.findFirst({
                where: {
                  schoolId: normalizedSchoolId,
                  studentNumber: { equals: normalizedStudentNumber, mode: "insensitive" }
                },
                select: { role: true, disabledAt: true, email: true, emailVerifiedAt: true }
              })
            ]);
            return { subject, removed, directoryProfile, existingAccount };
          }
        )
      )
    );
  }, TENANT_TRANSACTION_OPTIONS);
}

export type PublicGoogleClassInvitationScope = {
  invitationHash: string;
  schoolId: string;
  email: string;
  studentNumber: string;
};

/**
 * Pre-session Google class-invitation capability. The signed OAuth state
 * supplies the opaque invite hash and student number; Google's verified ID
 * token supplies the email. All four selectors are bound in one transaction
 * before the callback can inspect the school, Subject, StudentDirectory or
 * candidate User.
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
      !/^[^\\s@]+@[^\\s@]+\\.[^\\s@]+$/.test(email) ||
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

/** Adds the exact server-generated or already-resolved User ID to an active Google invitation transaction. */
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
            id: true, schoolId: true, role: true, fullName: true,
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
export type PublicQuickCheckIdentitySnapshot = {
  removed: { id: string } | null;
  profile: { studentNumber: string; fullName: string; email: string } | null;
  existingAccount: {
    email: string;
    emailVerifiedAt: Date | null;
    emailIdentityChangedAt: Date | null;
  } | null;
};

/**
 * Public Quick Check bootstrap is read-only and scoped to one school and
 * normalized student number. Removal, directory and account records are
 * resolved on the same transaction client before any grade data is eligible.
 */
export async function readPublicQuickCheckIdentitySnapshot(
  schoolId: string,
  studentNumber: string
): Promise<PublicQuickCheckIdentitySnapshot> {
  const normalizedSchoolId = typeof schoolId === "string" ? schoolId.trim() : "";
  const normalizedStudentNumber = typeof studentNumber === "string" ? studentNumber.trim().toUpperCase() : "";
  if (!normalizedSchoolId || normalizedSchoolId.length > 255 ||
      !normalizedStudentNumber || normalizedStudentNumber.length < 4 || normalizedStudentNumber.length > 40) {
    throw new Error("A valid public Quick Check identity scope is required.");
  }

  return prisma.$transaction(async transaction => {
    await transaction.$executeRawUnsafe("SET TRANSACTION READ ONLY");
    return withTransactionLocalTenantContext<Prisma.TransactionClient, PublicQuickCheckIdentitySnapshot>(
      async callback => callback(transaction),
      normalizedSchoolId,
      TENANT_CONTEXT_SETTING_NAMES.publicQuickCheckSchoolId,
      async schoolTx => withTransactionLocalTenantContext<Prisma.TransactionClient, PublicQuickCheckIdentitySnapshot>(
        async callback => callback(schoolTx),
        normalizedStudentNumber,
        TENANT_CONTEXT_SETTING_NAMES.publicQuickCheckStudentNumber,
        async scopedTx => {
          const removed = await scopedTx.studentSchoolRemoval.findFirst({
            where: { schoolId: normalizedSchoolId, studentNumber: normalizedStudentNumber, restoredAt: null },
            select: { id: true }
          });
          if (removed) return { removed, profile: null, existingAccount: null };

          const profile = await scopedTx.studentDirectory.findUnique({
            where: {
              schoolId_studentNumber: {
                schoolId: normalizedSchoolId,
                studentNumber: normalizedStudentNumber
              }
            },
            select: { studentNumber: true, fullName: true, email: true }
          });
          if (!profile) return { removed: null, profile: null, existingAccount: null };

          const existingAccount = await scopedTx.user.findFirst({
            where: {
              schoolId: normalizedSchoolId,
              role: "STUDENT",
              studentNumber: profile.studentNumber
            },
            select: { email: true, emailVerifiedAt: true, emailIdentityChangedAt: true }
          });
          return { removed: null, profile, existingAccount };
        }
      )
    );
  }, TENANT_TRANSACTION_OPTIONS);
}

/**
 * Installs the exact school, student and email-challenge selectors on the
 * caller's transaction. The callback must re-read current identity data,
 * consume this challenge through the shared challenge service, and only then
 * query grade rows; do not open a nested transaction or use root Prisma.
 */
export function withPublicQuickCheckContextInTransaction<TResult>(
  transaction: Prisma.TransactionClient,
  input: {
    schoolId: string;
    studentNumber: string;
    challengeId: string;
    bindingHash: string;
  },
  operation: (transaction: Prisma.TransactionClient) => Promise<TResult>
): Promise<TResult> {
  const schoolId = typeof input?.schoolId === "string" ? input.schoolId.trim() : "";
  const studentNumber = typeof input?.studentNumber === "string" ? input.studentNumber.trim().toUpperCase() : "";
  const challengeId = typeof input?.challengeId === "string" ? input.challengeId.trim().toLowerCase() : "";
  const bindingHash = typeof input?.bindingHash === "string" ? input.bindingHash.trim().toLowerCase() : "";
  if (!schoolId || schoolId.length > 255 ||
      !studentNumber || studentNumber.length < 4 || studentNumber.length > 40 ||
      !/^[a-f0-9]{48}$/.test(challengeId) || !/^[a-f0-9]{64}$/.test(bindingHash)) {
    throw new Error("A verified public Quick Check challenge scope is required.");
  }

  return withTransactionLocalTenantContext<Prisma.TransactionClient, TResult>(
    async callback => callback(transaction),
    schoolId,
    TENANT_CONTEXT_SETTING_NAMES.publicQuickCheckSchoolId,
    async schoolTx => withTransactionLocalTenantContext<Prisma.TransactionClient, TResult>(
      async callback => callback(schoolTx),
      studentNumber,
      TENANT_CONTEXT_SETTING_NAMES.publicQuickCheckStudentNumber,
      async studentTx => withTransactionLocalTenantContext<Prisma.TransactionClient, TResult>(
        async callback => callback(studentTx),
        challengeId,
        TENANT_CONTEXT_SETTING_NAMES.publicEmailChallengeId,
        async challengeIdTx => withTransactionLocalTenantContext<Prisma.TransactionClient, TResult>(
          async callback => callback(challengeIdTx),
          bindingHash,
          TENANT_CONTEXT_SETTING_NAMES.publicEmailChallengeBindingHash,
          async challengeTx => operation(challengeTx)
        )
      )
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
  disabledAt: Date | null;
  emailVerifiedAt: Date | null;
  emailIdentityChangedAt: Date | null;
  sessionVersion: number;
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
          disabledAt: true,
          emailVerifiedAt: true,
          emailIdentityChangedAt: true,
          sessionVersion: true,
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

export type TenantManagerTransactionPrincipal = {
  id: string;
  email: string;
  schoolId: string;
};

export class TenantManagerContextError extends Error {
  constructor() {
    super("The configured tenant-manager identity is no longer valid.");
    this.name = "TenantManagerContextError";
  }
}

/**
 * Opens a transaction and revalidates the configured platform-manager
 * principal under a row lock before any cross-school operation. The linked
 * identity fallback is evaluated through the narrow manager-identity GUC;
 * this helper is application authorization, not a Production RLS policy.
 */
export function withTenantManagerContextTransaction<TResult>(
  principal: TenantManagerTransactionPrincipal,
  configuredManagerEmail: string,
  operation: (transaction: Prisma.TransactionClient) => Promise<TResult>
): Promise<TResult> {
  const normalizedSessionEmail = principal.email.trim().toLowerCase();
  const normalizedSchoolId = principal.schoolId.trim();
  const normalizedConfiguredEmail = configuredManagerEmail.trim().toLowerCase();
  if (!principal.id || !normalizedSessionEmail || !normalizedSchoolId || !normalizedConfiguredEmail) {
    throw new TenantManagerContextError();
  }

  return prisma.$transaction(async transaction => {
    const actors = await transaction.$queryRaw<Array<{
      id: string;
      email: string;
      tenantManagerEmail: string | null;
    }>>`
      SELECT "id", "email", "tenantManagerEmail"
      FROM "User"
      WHERE "id" = ${principal.id}
        AND lower("email") = ${normalizedSessionEmail}
        AND "schoolId" = ${normalizedSchoolId}
        AND "role" = 'TEACHER'
        AND "disabledAt" IS NULL
        AND "emailVerifiedAt" IS NOT NULL
      FOR SHARE
    `;
    const actor = actors[0];
    if (!actor) throw new TenantManagerContextError();

    let managerIdentityValid =
      actor.tenantManagerEmail?.trim().toLowerCase() === normalizedConfiguredEmail;
    if (!managerIdentityValid &&
        actor.email.trim().toLowerCase() === normalizedConfiguredEmail) {
      const linkedOwnerExists = await withTransactionLocalTenantContext<
        Prisma.TransactionClient,
        boolean
      >(
        async callback => callback(transaction),
        "tenant-manager-identity-bootstrap-v1",
        TENANT_CONTEXT_SETTING_NAMES.tenantManagerIdentity,
        async contextualTransaction => {
          const owners = await contextualTransaction.$queryRaw<Array<{ id: string }>>`
            SELECT "id"
            FROM "User"
            WHERE "tenantManagerEmail" = ${normalizedConfiguredEmail}
            FOR SHARE
          `;
          return owners.length > 0;
        }
      );
      managerIdentityValid = !linkedOwnerExists;
    }

    if (!managerIdentityValid) throw new TenantManagerContextError();
    return operation(transaction);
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
  operation: (transaction: Prisma.TransactionClient) => Promise<TResult>
): Promise<TResult> {
  // Lock in a consistent order: User first, then School. FOR SHARE blocks
  // concurrent role/disable/session-generation changes and school lifecycle
  // changes until the protected callback commits or rolls back. A plain SELECT
  // inside the same transaction is not enough under READ COMMITTED.
  let users: Array<{ id: string }>;
  if (principal.sessionVersion !== undefined) {
    if (!Number.isSafeInteger(principal.sessionVersion) || principal.sessionVersion < 0) {
      throw new SchoolPrincipalContextError();
    }
    // Bind the expected generation into the locked selector. A sessionVersion
    // bump that commits first makes this principal fail; a later bump waits.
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
  } else {
    // Compatibility for the base transaction-context tranche before the
    // stacked session-generation migration is included.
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
