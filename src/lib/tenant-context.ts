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

/** HMAC-bound, pre-session account registration capability. */
function normalizePublicRegistrationBindingHash(bindingHash: string): string {
  const normalized = typeof bindingHash === "string" ? bindingHash.trim().toLowerCase() : "";
  if (!/^[a-f0-9]{64}$/.test(normalized)) {
    throw new Error("A verified public registration scope is required.");
  }
  return normalized;
}

export function withPublicRegistrationContextInTransaction<TResult>(
  transaction: Prisma.TransactionClient,
  bindingHash: string,
  operation: (transaction: Prisma.TransactionClient) => Promise<TResult>
): Promise<TResult> {
  const normalizedHash = normalizePublicRegistrationBindingHash(bindingHash);
  return withTransactionLocalTenantContext<Prisma.TransactionClient, TResult>(
    async callback => callback(transaction),
    normalizedHash,
    TENANT_CONTEXT_SETTING_NAMES.publicRegistrationBindingHash,
    operation
  );
}

export function withPublicRegistrationContextTransaction<TResult>(
  bindingHash: string,
  operation: (transaction: Prisma.TransactionClient) => Promise<TResult>
): Promise<TResult> {
  const normalizedHash = normalizePublicRegistrationBindingHash(bindingHash);
  return prisma.$transaction(
    transaction => withPublicRegistrationContextInTransaction(transaction, normalizedHash, operation),
    TENANT_TRANSACTION_OPTIONS
  );
}

export function withPublicRegistrationReadOnlyContextTransaction<TResult>(
  bindingHash: string,
  operation: (transaction: Prisma.TransactionClient) => Promise<TResult>
): Promise<TResult> {
  const normalizedHash = normalizePublicRegistrationBindingHash(bindingHash);
  return prisma.$transaction(async transaction => {
    // Read-only mode must be the first SQL statement in this bootstrap transaction.
    await transaction.$executeRawUnsafe("SET TRANSACTION READ ONLY");
    return withPublicRegistrationContextInTransaction(transaction, normalizedHash, operation);
  }, TENANT_TRANSACTION_OPTIONS);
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

export type PublicClassInvitationScope = {
  invitationHash: string;
  schoolId: string;
  email: string;
  userId: string;
};

export type PublicClassInvitationRegistrationScope = {
  invitationHash: string;
  schoolId: string;
  email: string;
  studentNumber: string;
};

export type PublicClassInvitationRegistrationCandidate = {
  removed: boolean;
  directoryProfile: { email: string } | null;
  existingAccount: {
    role: Role;
    disabledAt: Date | null;
    email: string;
    emailVerifiedAt: Date | null;
  } | null;
};

function normalizePublicClassInvitationRegistrationScope(
  scope: PublicClassInvitationRegistrationScope
) {
  const invitationHash = typeof scope?.invitationHash === "string" ? scope.invitationHash.trim().toLowerCase() : "";
  const schoolId = typeof scope?.schoolId === "string" ? scope.schoolId.trim() : "";
  const email = typeof scope?.email === "string" ? scope.email.trim().toLowerCase() : "";
  const studentNumber = typeof scope?.studentNumber === "string" ? scope.studentNumber.trim().toUpperCase() : "";
  if (!/^[a-f0-9]{64}$/.test(invitationHash) || !schoolId || schoolId.length > 255 ||
      !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ||
      !studentNumber || studentNumber.length > 40) {
    throw new Error("A verified public class invitation registration scope is required.");
  }
  return { invitationHash, schoolId, email, studentNumber };
}

/** Installs the exact invitation, school, email and Student ID capabilities on an existing transaction. */
export function withPublicClassInvitationRegistrationContextInTransaction<TResult>(
  transaction: Prisma.TransactionClient,
  scope: PublicClassInvitationRegistrationScope,
  operation: (transaction: Prisma.TransactionClient) => Promise<TResult>
): Promise<TResult> {
  const normalized = normalizePublicClassInvitationRegistrationScope(scope);
  return withTransactionLocalTenantContext<Prisma.TransactionClient, TResult>(
    async callback => callback(transaction),
    normalized.invitationHash,
    TENANT_CONTEXT_SETTING_NAMES.publicClassInvitationHash,
    async invitationTx => withTransactionLocalTenantContext<Prisma.TransactionClient, TResult>(
      async callback => callback(invitationTx),
      normalized.schoolId,
      TENANT_CONTEXT_SETTING_NAMES.publicClassInvitationSchoolId,
      async schoolTx => withTransactionLocalTenantContext<Prisma.TransactionClient, TResult>(
        async callback => callback(schoolTx),
        normalized.email,
        TENANT_CONTEXT_SETTING_NAMES.publicClassInvitationEmail,
        async emailTx => withTransactionLocalTenantContext<Prisma.TransactionClient, TResult>(
          async callback => callback(emailTx),
          normalized.studentNumber,
          TENANT_CONTEXT_SETTING_NAMES.publicClassInvitationStudentNumber,
          operation
        )
      )
    )
  );
}

/** Starts a read/write public registration transaction before a User exists. */
export function withPublicClassInvitationRegistrationContextTransaction<TResult>(
  scope: PublicClassInvitationRegistrationScope,
  operation: (transaction: Prisma.TransactionClient) => Promise<TResult>
): Promise<TResult> {
  return prisma.$transaction(
    transaction => withPublicClassInvitationRegistrationContextInTransaction(transaction, scope, operation),
    TENANT_TRANSACTION_OPTIONS
  );
}

/** Adds an exact created/existing User capability to an active invitation transaction. */
export function withPublicClassInvitationUserContextInTransaction<TResult>(
  transaction: Prisma.TransactionClient,
  scope: PublicClassInvitationScope & { studentNumber?: string },
  operation: (transaction: Prisma.TransactionClient) => Promise<TResult>
): Promise<TResult> {
  const invitationHash = typeof scope?.invitationHash === "string" ? scope.invitationHash.trim().toLowerCase() : "";
  const schoolId = typeof scope?.schoolId === "string" ? scope.schoolId.trim() : "";
  const email = typeof scope?.email === "string" ? scope.email.trim().toLowerCase() : "";
  const userId = typeof scope?.userId === "string" ? scope.userId.trim() : "";
  const studentNumber = typeof scope?.studentNumber === "string" ? scope.studentNumber.trim().toUpperCase() : "";
  if (!/^[a-f0-9]{64}$/.test(invitationHash) || !schoolId || schoolId.length > 255 ||
      !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || !userId || userId.length > 255 ||
      (scope.studentNumber !== undefined && (!studentNumber || studentNumber.length > 40))) {
    throw new Error("A verified class invitation user scope is required.");
  }

  const withStudent = (current: Prisma.TransactionClient) =>
    scope.studentNumber === undefined
      ? withTransactionLocalTenantContext<Prisma.TransactionClient, TResult>(
          async callback => callback(current),
          userId,
          TENANT_CONTEXT_SETTING_NAMES.publicClassInvitationUserId,
          operation
        )
      : withTransactionLocalTenantContext<Prisma.TransactionClient, TResult>(
          async callback => callback(current),
          studentNumber,
          TENANT_CONTEXT_SETTING_NAMES.publicClassInvitationStudentNumber,
          studentTx => withTransactionLocalTenantContext<Prisma.TransactionClient, TResult>(
            async callback => callback(studentTx),
            userId,
            TENANT_CONTEXT_SETTING_NAMES.publicClassInvitationUserId,
            operation
          )
        );

  return withTransactionLocalTenantContext<Prisma.TransactionClient, TResult>(
    async callback => callback(transaction),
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
        withStudent
      )
    )
  );
}

/** Revalidates the invitation, roster removal, directory row and existing account before starting Google OAuth. */
export async function findPublicClassInvitationRegistrationCandidate(
  scope: Omit<PublicClassInvitationRegistrationScope, "invitationHash">
): Promise<PublicClassInvitationRegistrationCandidate> {
  const schoolId = typeof scope?.schoolId === "string" ? scope.schoolId.trim() : "";
  const email = typeof scope?.email === "string" ? scope.email.trim().toLowerCase() : "";
  const studentNumber = typeof scope?.studentNumber === "string" ? scope.studentNumber.trim().toUpperCase() : "";
  if (!schoolId || schoolId.length > 255 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ||
      !studentNumber || studentNumber.length > 40) {
    throw new Error("A valid public class invitation student lookup is required.");
  }

  return prisma.$transaction(async transaction => {
    await transaction.$executeRawUnsafe("SET TRANSACTION READ ONLY");
    return withTransactionLocalTenantContext<Prisma.TransactionClient, PublicClassInvitationRegistrationCandidate>(
      async callback => callback(transaction),
      schoolId,
      TENANT_CONTEXT_SETTING_NAMES.publicClassInvitationSchoolId,
      async schoolTx => withTransactionLocalTenantContext<Prisma.TransactionClient, PublicClassInvitationRegistrationCandidate>(
        async callback => callback(schoolTx),
        email,
        TENANT_CONTEXT_SETTING_NAMES.publicClassInvitationEmail,
        async emailTx => withTransactionLocalTenantContext<Prisma.TransactionClient, PublicClassInvitationRegistrationCandidate>(
          async callback => callback(emailTx),
          studentNumber,
          TENANT_CONTEXT_SETTING_NAMES.publicClassInvitationStudentNumber,
          async scopedTx => {
            const [removed, directoryProfile, existingAccount] = await Promise.all([
              scopedTx.studentSchoolRemoval.findFirst({
                where: { schoolId, studentNumber, restoredAt: null },
                select: { id: true }
              }),
              scopedTx.studentDirectory.findUnique({
                where: { schoolId_studentNumber: { schoolId, studentNumber } },
                select: { email: true }
              }),
              scopedTx.user.findUnique({
                where: { schoolId_studentNumber: { schoolId, studentNumber } },
                select: { role: true, disabledAt: true, email: true, emailVerifiedAt: true }
              })
            ]);
            return { removed: Boolean(removed), directoryProfile, existingAccount };
          }
        )
      )
    );
  }, TENANT_TRANSACTION_OPTIONS);
}

/** Narrow Student-ID candidate lookup used before starting Google-first class invitation OAuth. */
export async function findPublicClassInvitationStudentNumberCandidate(
  schoolId: string,
  studentNumber: string
): Promise<PublicClassInvitationRegistrationCandidate> {
  const normalizedSchoolId = typeof schoolId === "string" ? schoolId.trim() : "";
  const normalizedStudentNumber = typeof studentNumber === "string" ? studentNumber.trim().toUpperCase() : "";
  if (!normalizedSchoolId || normalizedSchoolId.length > 255 ||
      !normalizedStudentNumber || normalizedStudentNumber.length > 40) {
    throw new Error("A valid school-scoped Student ID is required.");
  }

  return prisma.$transaction(async transaction => {
    await transaction.$executeRawUnsafe("SET TRANSACTION READ ONLY");
    return withTransactionLocalTenantContext<Prisma.TransactionClient, PublicClassInvitationRegistrationCandidate>(
      async callback => callback(transaction),
      normalizedSchoolId,
      TENANT_CONTEXT_SETTING_NAMES.publicClassInvitationSchoolId,
      async schoolTx => withTransactionLocalTenantContext<Prisma.TransactionClient, PublicClassInvitationRegistrationCandidate>(
        async callback => callback(schoolTx),
        normalizedStudentNumber,
        TENANT_CONTEXT_SETTING_NAMES.publicClassInvitationStudentNumber,
        async scopedTx => {
          const [removed, directoryProfile, existingAccount] = await Promise.all([
            scopedTx.studentSchoolRemoval.findFirst({
              where: { schoolId: normalizedSchoolId, studentNumber: normalizedStudentNumber, restoredAt: null },
              select: { id: true }
            }),
            scopedTx.studentDirectory.findUnique({
              where: { schoolId_studentNumber: { schoolId: normalizedSchoolId, studentNumber: normalizedStudentNumber } },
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
          return { removed: Boolean(removed), directoryProfile, existingAccount };
        }
      )
    );
  }, TENANT_TRANSACTION_OPTIONS);
}

/** Read-only exact Google subject/email lookup after signed OAuth state and token verification. */
export type PublicGoogleLoginCandidate = {
  id: string;
  role: Role;
  schoolId: string;
  email: string;
  emailVerifiedAt: Date | null;
  emailIdentityChangedAt: Date | null;
  disabledAt: Date | null;
  tenantManagerEmail: string | null;
  school: {
    slug: string;
    isActive: boolean;
    subscriptionStatus: string;
    subscriptionExpiresAt: Date | null;
  };
};

export async function findPublicGoogleLoginCandidate(
  schoolId: string,
  googleSubject: string,
  email: string,
  bindingHash: string
): Promise<PublicGoogleLoginCandidate | null> {
  const normalizedSchoolId = typeof schoolId === "string" ? schoolId.trim() : "";
  const normalizedSubject = typeof googleSubject === "string" ? googleSubject.trim() : "";
  const normalizedEmail = typeof email === "string" ? email.trim().toLowerCase() : "";
  const normalizedBindingHash = typeof bindingHash === "string" ? bindingHash.trim().toLowerCase() : "";
  if (!normalizedSchoolId || normalizedSchoolId.length > 255 ||
      !normalizedSubject || normalizedSubject.length > 255 ||
      !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalizedEmail) ||
      !/^[a-f0-9]{64}$/.test(normalizedBindingHash)) {
    throw new Error("A verified public Google sign-in candidate scope is required.");
  }

  return prisma.$transaction(async transaction => {
    await transaction.$executeRawUnsafe("SET TRANSACTION READ ONLY");
    return withTransactionLocalTenantContext<Prisma.TransactionClient, PublicGoogleLoginCandidate | null>(
      async callback => callback(transaction),
      normalizedBindingHash,
      TENANT_CONTEXT_SETTING_NAMES.publicGoogleLoginBindingHash,
      async scopedTransaction => {
        const linked = await scopedTransaction.googleIdentity.findUnique({
          where: {
            schoolId_googleSubject: {
              schoolId: normalizedSchoolId,
              googleSubject: normalizedSubject
            }
          },
          select: { userId: true }
        });
        return scopedTransaction.user.findFirst({
          where: linked
            ? { id: linked.userId, schoolId: normalizedSchoolId }
            : { schoolId: normalizedSchoolId, email: { equals: normalizedEmail, mode: "insensitive" } },
          select: {
            id: true, role: true, schoolId: true, email: true, emailVerifiedAt: true,
            emailIdentityChangedAt: true, disabledAt: true, tenantManagerEmail: true,
            school: {
              select: {
                slug: true, isActive: true, subscriptionStatus: true,
                subscriptionExpiresAt: true
              }
            }
          }
        });
      }
    );
  }, TENANT_TRANSACTION_OPTIONS);
}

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
  const { invitationHash, schoolId, email, userId } = scope;
  const runTransaction = <T>(
    callback: (transaction: Prisma.TransactionClient) => Promise<T>
  ) => prisma.$transaction(callback, TENANT_TRANSACTION_OPTIONS);
  return runTransaction(transaction =>
    withPublicClassInvitationUserContextInTransaction(transaction, { invitationHash, schoolId, email, userId }, operation)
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

/** Opens a short transaction for exactly one email challenge ID and binding. */
export function withPublicEmailChallengeContextTransaction<TResult>(
  input: { id: string; bindingHash: string },
  operation: (transaction: Prisma.TransactionClient) => Promise<TResult>
): Promise<TResult> {
  return prisma.$transaction(
    transaction => withPublicEmailChallengeContextInTransaction(transaction, input, operation),
    TENANT_TRANSACTION_OPTIONS
  );
}


export type PublicStudentIdentityPurpose = "directory-request" | "quick-check" | "registration-name";
export type PublicStudentIdentityScope = {
  schoolId: string;
  studentNumber: string;
  email: string;
  purpose: PublicStudentIdentityPurpose;
};

function normalizePublicStudentIdentityScope(scope: PublicStudentIdentityScope) {
  const schoolId = typeof scope?.schoolId === "string" ? scope.schoolId.trim() : "";
  const studentNumber = typeof scope?.studentNumber === "string" ? scope.studentNumber.trim().toUpperCase() : "";
  const email = typeof scope?.email === "string" ? scope.email.trim().toLowerCase() : "";
  const purpose = scope?.purpose;
  if (!schoolId || schoolId.length > 255 || !studentNumber || studentNumber.length > 40 ||
      !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ||
      (purpose !== "directory-request" && purpose !== "quick-check" && purpose !== "registration-name")) {
    throw new Error("A verified public student identity scope is required.");
  }
  return { schoolId, studentNumber, email, purpose };
}

/** Installs purpose + exact school, Student ID and email selectors on an existing transaction. */
export function withPublicStudentIdentityContextInTransaction<TResult>(
  transaction: Prisma.TransactionClient,
  scope: PublicStudentIdentityScope,
  operation: (transaction: Prisma.TransactionClient) => Promise<TResult>
): Promise<TResult> {
  const normalized = normalizePublicStudentIdentityScope(scope);
  return withTransactionLocalTenantContext<Prisma.TransactionClient, TResult>(
    async callback => callback(transaction),
    normalized.purpose,
    TENANT_CONTEXT_SETTING_NAMES.publicStudentIdentityPurpose,
    async purposeTx => withTransactionLocalTenantContext<Prisma.TransactionClient, TResult>(
      async callback => callback(purposeTx),
      normalized.schoolId,
      TENANT_CONTEXT_SETTING_NAMES.publicStudentIdentitySchoolId,
      async schoolTx => withTransactionLocalTenantContext<Prisma.TransactionClient, TResult>(
        async callback => callback(schoolTx),
        normalized.studentNumber,
        TENANT_CONTEXT_SETTING_NAMES.publicStudentIdentityStudentNumber,
        async studentTx => withTransactionLocalTenantContext<Prisma.TransactionClient, TResult>(
          async callback => callback(studentTx),
          normalized.email,
          TENANT_CONTEXT_SETTING_NAMES.publicStudentIdentityEmail,
          operation
        )
      )
    )
  );
}

/** Writable public student-identity transaction used only for exact requests or quick-check reads. */
export function withPublicStudentIdentityContextTransaction<TResult>(
  scope: PublicStudentIdentityScope,
  operation: (transaction: Prisma.TransactionClient) => Promise<TResult>
): Promise<TResult> {
  return prisma.$transaction(
    transaction => withPublicStudentIdentityContextInTransaction(transaction, scope, operation),
    TENANT_TRANSACTION_OPTIONS
  );
}

/** Read-only exact student identity candidate lookup; SET TRANSACTION is the first SQL statement. */
export function withPublicStudentIdentityReadOnlyContextTransaction<TResult>(
  scope: PublicStudentIdentityScope,
  operation: (transaction: Prisma.TransactionClient) => Promise<TResult>
): Promise<TResult> {
  return prisma.$transaction(async transaction => {
    await transaction.$executeRawUnsafe("SET TRANSACTION READ ONLY");
    return withPublicStudentIdentityContextInTransaction(transaction, scope, operation);
  }, TENANT_TRANSACTION_OPTIONS);
}

/** Read-only exact student-name disclosure used only by the registration form. */
export async function findPublicStudentRegistrationNameCandidate(scope: {
  schoolId: string;
  studentNumber: string;
  email: string;
}): Promise<{ fullName: string } | null> {
  const normalized = normalizePublicStudentIdentityScope({ ...scope, purpose: "registration-name" });
  return withPublicStudentIdentityReadOnlyContextTransaction(normalized, async tx => {
    const profile = await tx.studentDirectory.findUnique({
      where: {
        schoolId_studentNumber: {
          schoolId: normalized.schoolId,
          studentNumber: normalized.studentNumber
        }
      },
      select: { fullName: true, email: true }
    });
    if (!profile || profile.email.trim().toLowerCase() !== normalized.email || !profile.fullName.trim()) {
      return null;
    }
    return { fullName: profile.fullName };
  });
}

export type PublicStudentDirectoryRequestCandidate = {
  schoolReady: boolean;
  directoryConflict: boolean;
  accountConflict: boolean;
  pendingRequest: boolean;
};

export async function findPublicStudentDirectoryRequestCandidate(
  scope: Omit<PublicStudentIdentityScope, "purpose">
): Promise<PublicStudentDirectoryRequestCandidate> {
  const normalized = normalizePublicStudentIdentityScope({ ...scope, purpose: "directory-request" });
  return withPublicStudentIdentityReadOnlyContextTransaction(normalized, async tx => {
    const [school, directoryConflict, accountConflict, pendingRequest] = await Promise.all([
      tx.school.findFirst({
        where: { id: normalized.schoolId, isActive: true, users: { some: { role: "TEACHER" } } },
        select: { id: true }
      }),
      tx.studentDirectory.findFirst({
        where: { schoolId: normalized.schoolId, OR: [
          { studentNumber: { equals: normalized.studentNumber, mode: "insensitive" } },
          { email: { equals: normalized.email, mode: "insensitive" } }
        ] },
        select: { studentNumber: true }
      }),
      tx.user.findFirst({
        where: { schoolId: normalized.schoolId, role: "STUDENT", OR: [
          { studentNumber: { equals: normalized.studentNumber, mode: "insensitive" } },
          { email: { equals: normalized.email, mode: "insensitive" } }
        ] },
        select: { id: true }
      }),
      tx.studentDirectoryRequest.findFirst({
        where: { schoolId: normalized.schoolId, studentNumber: { equals: normalized.studentNumber, mode: "insensitive" }, status: "PENDING" },
        select: { id: true }
      })
    ]);
    return {
      schoolReady: Boolean(school),
      directoryConflict: Boolean(directoryConflict),
      accountConflict: Boolean(accountConflict),
      pendingRequest: Boolean(pendingRequest)
    };
  });
}

export type PublicQuickCheckCandidate = {
  removed: boolean;
  profile: { schoolId: string; studentNumber: string; fullName: string; email: string } | null;
  existingAccount: { email: string; emailVerifiedAt: Date | null; emailIdentityChangedAt: Date | null } | null;
};

export async function findPublicQuickCheckCandidate(
  scope: Omit<PublicStudentIdentityScope, "purpose">
): Promise<PublicQuickCheckCandidate> {
  const normalized = normalizePublicStudentIdentityScope({ ...scope, purpose: "quick-check" });
  return withPublicStudentIdentityReadOnlyContextTransaction(normalized, async tx => {
    const removed = await tx.studentSchoolRemoval.findFirst({
      where: { schoolId: normalized.schoolId, studentNumber: normalized.studentNumber, restoredAt: null },
      select: { id: true }
    });
    const profile = removed ? null : await tx.studentDirectory.findUnique({
      where: { schoolId_studentNumber: { schoolId: normalized.schoolId, studentNumber: normalized.studentNumber } },
      select: { schoolId: true, studentNumber: true, fullName: true, email: true }
    });
    const existingAccount = profile ? await tx.user.findFirst({
      where: { schoolId: normalized.schoolId, role: "STUDENT", studentNumber: profile.studentNumber },
      select: { email: true, emailVerifiedAt: true, emailIdentityChangedAt: true }
    }) : null;
    return { removed: Boolean(removed), profile, existingAccount };
  });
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
export function withPublicTenantInvitationContextInTransaction<TResult>(
  transaction: Prisma.TransactionClient,
  tokenHash: string,
  operation: (transaction: Prisma.TransactionClient) => Promise<TResult>
): Promise<TResult> {
  const normalizedHash = typeof tokenHash === "string" ? tokenHash.trim().toLowerCase() : "";
  if (!/^[a-f0-9]{64}$/.test(normalizedHash)) {
    throw new Error("A valid tenant invitation digest is required.");
  }
  return withTransactionLocalTenantContext<Prisma.TransactionClient, TResult>(
    async callback => callback(transaction),
    normalizedHash,
    TENANT_CONTEXT_SETTING_NAMES.publicTenantInvitationHash,
    operation
  );
}

export async function findPublicTenantInvitation(
  tokenHash: string
): Promise<PublicTenantInvitation | null> {
  const normalizedHash = typeof tokenHash === "string" ? tokenHash.trim().toLowerCase() : "";
  if (!/^[a-f0-9]{64}$/.test(normalizedHash)) {
    throw new Error("A valid tenant invitation digest is required.");
  }

  return prisma.$transaction(async transaction => {
    await transaction.$executeRawUnsafe("SET TRANSACTION READ ONLY");
    return withPublicTenantInvitationContextInTransaction(
      transaction,
      normalizedHash,
      contextualTransaction => contextualTransaction.tenantInvitation.findUnique({
        where: { tokenHash: normalizedHash },
        select: {
          id: true, tokenHash: true, invitedEmail: true, role: true,
          schoolId: true, expiresAt: true, acceptedAt: true,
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
