import type { Prisma } from "@/generated/prisma/client";
import {
  SchoolPrincipalContextError,
  withSchoolPrincipalContextTransaction,
  withTenantManagerSchoolContextTransaction
} from "@/lib/tenant-context";
import { googleDriveAccessToken, googleDriveRequest } from "@/lib/google-drive";
import { googleDriveStudentAccessToken } from "@/lib/google-drive-student";
import {
  verifyGoogleDrivePermissionGrantOwnerScope,
  type GoogleDrivePermissionGrantInput
} from "@/lib/google-drive-permissions";
import {
  claimGoogleDrivePermissionLease,
  GoogleDrivePermissionLeaseBusyError,
  releaseGoogleDrivePermissionLease,
  retainGoogleDrivePermissionLeaseForRecovery,
  type GoogleDrivePermissionLeaseInput
} from "@/lib/google-drive-permission-lease";

type PermissionPurpose = "CLASS_MATERIAL" | "STUDENT_SUBMISSION";

export type GoogleDrivePermissionLifecycleActor =
  | {
      kind: "OWNER";
      id: string;
      schoolId: string;
      role: "TEACHER" | "STUDENT";
      sessionVersion?: number;
    }
  | {
      kind: "SCHOOL_ADMIN";
      id: string;
      schoolId: string;
    }
  | {
      kind: "TENANT_MANAGER";
      id: string;
      schoolId: string;
      tenantManagerEmail: string;
    };

type ReconcileInput = {
  actor: GoogleDrivePermissionLifecycleActor;
  schoolId: string;
  subjectId?: string;
  recipientUserId?: string;
  activityId?: string;
  lmsActivityId?: string;
  submissionId?: string;
  entitlementKey?: string;
  permissionRecordId?: string;
  purpose?: PermissionPurpose;
  fileIds?: string[];
  fileIdsToKeep?: string[];
};

type Summary = { attempted: number; revoked: number; preserved: number; pending: number };

type ActiveDrivePermissionLease = {
  input: GoogleDrivePermissionLeaseInput;
  operationToken: string;
};

const ACTIVE_OR_FAILED: Prisma.GoogleDriveFilePermissionWhereInput["status"] = { in: ["ACTIVE", "FAILED"] };

function isDriveNotFound(cause: unknown) {
  return Boolean(cause && typeof cause === "object" && "status" in cause &&
    (cause as { status?: unknown }).status === 404);
}

function normalizedEmail(value: string) {
  return value.trim().toLowerCase();
}

function assertLifecycleScope(actor: GoogleDrivePermissionLifecycleActor, input: ReconcileInput) {
  if (!actor.id || !actor.schoolId || actor.schoolId !== input.schoolId) {
    throw new Error("Google Drive permission cleanup requires a matching authenticated school authority.");
  }

  if (actor.kind === "OWNER") {
    const expectedPurpose = actor.role === "TEACHER" ? "CLASS_MATERIAL" : "STUDENT_SUBMISSION";
    if (input.purpose && input.purpose !== expectedPurpose) {
      throw new Error("The authenticated owner cannot reconcile a different Google Drive permission purpose.");
    }
    return expectedPurpose;
  }

  // School administrators and the configured tenant manager may only clean
  // class-material entitlements for one identified recipient. They cannot
  // request generic file, owner, or submission-wide cleanup.
  if (!input.recipientUserId || (input.purpose && input.purpose !== "CLASS_MATERIAL")) {
    throw new Error("Administrative Drive cleanup must target one same-school student recipient.");
  }
  return "CLASS_MATERIAL" as const;
}

function actorRecordScope(
  actor: GoogleDrivePermissionLifecycleActor,
  schoolId: string,
  recipientUserId?: string
): Prisma.GoogleDriveFilePermissionWhereInput {
  if (actor.kind === "OWNER" && actor.role === "TEACHER") {
    return {
      subject: { is: { schoolId, teacherId: actor.id } },
      recipient: { is: { schoolId, role: "STUDENT" } }
    };
  }
  if (actor.kind === "OWNER") {
    return {
      owner: { is: { id: actor.id, schoolId, role: "STUDENT" } }
    };
  }
  if (!recipientUserId) {
    throw new Error("Administrative Drive cleanup requires an exact student recipient ID.");
  }
  return {
    recipient: { is: { id: recipientUserId, schoolId, role: "STUDENT" } }
  };
}

function withLifecycleTransaction<TResult>(
  actor: GoogleDrivePermissionLifecycleActor,
  schoolId: string,
  operation: (tx: Prisma.TransactionClient) => Promise<TResult>
): Promise<TResult> {
  if (actor.schoolId !== schoolId) {
    throw new Error("The permission-cleanup authority does not belong to the requested school.");
  }

  if (actor.kind === "TENANT_MANAGER") {
    return withTenantManagerSchoolContextTransaction({
      id: actor.id,
      tenantManagerEmail: actor.tenantManagerEmail,
      schoolId
    }, operation);
  }

  const principal = {
    id: actor.id,
    schoolId,
    role: "TEACHER" as const,
    ...(actor.kind === "OWNER" && actor.role === "STUDENT" ? { role: "STUDENT" as const } : {}),
    ...(actor.kind === "OWNER" && actor.sessionVersion !== undefined
      ? { sessionVersion: actor.sessionVersion }
      : {})
  };

  return withSchoolPrincipalContextTransaction(principal, async tx => {
    if (actor.kind === "SCHOOL_ADMIN") {
      const schoolAdmin = await tx.user.findFirst({
        where: {
          id: actor.id,
          schoolId,
          role: "TEACHER",
          isSchoolAdmin: true,
          emailVerifiedAt: { not: null },
          disabledAt: null
        },
        select: { id: true }
      });
      if (!schoolAdmin) throw new SchoolPrincipalContextError();
    }
    return operation(tx);
  });
}

async function markRevoked(
  actor: GoogleDrivePermissionLifecycleActor,
  schoolId: string,
  id: string,
  note: string | null = null,
  lease?: ActiveDrivePermissionLease
) {
  const now = new Date();
  return withLifecycleTransaction(actor, schoolId, async tx => {
    const updated = await tx.googleDriveFilePermission.updateMany({
      where: { id, schoolId, status: ACTIVE_OR_FAILED },
      data: {
        status: "REVOKED",
        revokedAt: now,
        lastVerifiedAt: now,
        lastError: note
      }
    });
    if (lease) {
      await releaseGoogleDrivePermissionLease(tx, lease.input, lease.operationToken);
    }
    return updated;
  });
}

async function markFailed(
  actor: GoogleDrivePermissionLifecycleActor,
  schoolId: string,
  id: string,
  cause: unknown,
  lease?: ActiveDrivePermissionLease
) {
  const message = cause instanceof Error
    ? cause.message
    : "Drive permission cleanup requires manual review.";
  return withLifecycleTransaction(actor, schoolId, async tx => {
    const updated = await tx.googleDriveFilePermission.updateMany({
      where: { id, schoolId, status: ACTIVE_OR_FAILED },
      data: {
        status: "FAILED",
        lastVerifiedAt: new Date(),
        lastError: message.slice(0, 1000)
      }
    });
    if (lease) {
      // A provider read/delete may have completed despite an ambiguous network
      // or database failure. Keep the durable claim until explicit recovery.
      await retainGoogleDrivePermissionLeaseForRecovery(tx, lease.input, lease.operationToken, cause);
    }
    return updated;
  });
}

export async function reconcileGoogleDrivePermissionEntitlements(input: ReconcileInput): Promise<Summary> {
  const purpose = assertLifecycleScope(input.actor, input);
  const scopedBy = [
    input.subjectId,
    input.recipientUserId,
    input.activityId,
    input.lmsActivityId,
    input.submissionId,
    input.entitlementKey,
    input.permissionRecordId
  ].filter(value => typeof value === "string" && value.length > 0);

  if (!input.schoolId || scopedBy.length === 0) {
    throw new Error("Drive permission reconciliation requires a school and an exact entitlement scope.");
  }
  if (input.fileIds && input.fileIds.length === 0) {
    return { attempted: 0, revoked: 0, preserved: 0, pending: 0 };
  }

  const where: Prisma.GoogleDriveFilePermissionWhereInput = {
    schoolId: input.schoolId,
    status: ACTIVE_OR_FAILED,
    purpose,
    ...(input.actor.kind === "OWNER"
      ? { ownerUserId: input.actor.id }
      : { recipientUserId: input.recipientUserId }),
    ...actorRecordScope(input.actor, input.schoolId, input.recipientUserId),
    ...(input.subjectId ? { subjectId: input.subjectId } : {}),
    ...(input.recipientUserId ? { recipientUserId: input.recipientUserId } : {}),
    ...(input.activityId ? { activityId: input.activityId } : {}),
    ...(input.lmsActivityId ? { lmsActivityId: input.lmsActivityId } : {}),
    ...(input.submissionId ? { submissionId: input.submissionId } : {}),
    ...(input.entitlementKey ? { entitlementKey: input.entitlementKey } : {}),
    ...(input.permissionRecordId ? { id: input.permissionRecordId } : {}),
    ...(input.fileIds ? { fileId: { in: [...new Set(input.fileIds)] } } : {}),
    ...(input.fileIdsToKeep?.length
      ? { NOT: { fileId: { in: [...new Set(input.fileIdsToKeep)] } } }
      : {})
  };

  const rows = await withLifecycleTransaction(input.actor, input.schoolId, tx =>
    tx.googleDriveFilePermission.findMany({
      where,
      select: {
        id: true,
        schoolId: true,
        fileId: true,
        permissionId: true,
        googleSubject: true,
        googleEmail: true,
        ownerUserId: true,
        ownerGoogleSubject: true,
        recipientUserId: true,
        entitlementKey: true,
        purpose: true,
        managedBySaga: true
      },
      orderBy: { createdAt: "asc" }
    })
  );

  const summary: Summary = { attempted: 0, revoked: 0, preserved: 0, pending: 0 };

  for (const row of rows) {
    summary.attempted += 1;
    let activeLease: ActiveDrivePermissionLease | undefined;
    try {
      const preflight = await withLifecycleTransaction(input.actor, input.schoolId, async tx => {
        const current = await tx.googleDriveFilePermission.findFirst({
          where: {
            id: row.id,
            schoolId: input.schoolId,
            purpose,
            status: ACTIVE_OR_FAILED,
            ...(input.actor.kind === "OWNER" ? { ownerUserId: input.actor.id } : { recipientUserId: input.recipientUserId }),
            ...actorRecordScope(input.actor, input.schoolId, input.recipientUserId)
          },
          select: {
            id: true,
            schoolId: true,
            fileId: true,
            permissionId: true,
            googleSubject: true,
            googleEmail: true,
            ownerUserId: true,
            ownerGoogleSubject: true,
            recipientUserId: true,
            entitlementKey: true,
            subjectId: true,
            activityId: true,
            lmsActivityId: true,
            submissionId: true,
            purpose: true,
            managedBySaga: true
          }
        });
        if (!current) return { kind: "gone" as const };

        const leaseInput: GoogleDrivePermissionLeaseInput = {
          schoolId: current.schoolId,
          fileId: current.fileId,
          googleSubject: current.googleSubject,
          action: "REVOKE",
          ownerUserId: current.ownerUserId,
          recipientUserId: current.recipientUserId,
          recipientGoogleEmail: current.googleEmail,
          managedBySaga: current.managedBySaga,
          ownerGoogleSubject: current.ownerGoogleSubject,
          subjectId: current.subjectId,
          activityId: current.activityId,
          lmsActivityId: current.lmsActivityId,
          submissionId: current.submissionId,
          purpose: current.purpose,
          entitlementKey: current.entitlementKey,
          permissionRecordId: current.id,
          permissionId: current.permissionId
        };
        const operationToken = await claimGoogleDrivePermissionLease(tx, leaseInput);

        const remainingEntitlements = await tx.googleDriveFilePermission.count({
          where: {
            schoolId: current.schoolId,
            fileId: current.fileId,
            googleSubject: current.googleSubject,
            id: { not: current.id },
            status: ACTIVE_OR_FAILED
          }
        });

        if (remainingEntitlements > 0) {
          await tx.googleDriveFilePermission.updateMany({
            where: { id: current.id, schoolId: current.schoolId, status: ACTIVE_OR_FAILED },
            data: {
              status: "REVOKED",
              revokedAt: new Date(),
              lastVerifiedAt: new Date(),
              lastError: "SAGA entitlement ended; the shared provider permission was preserved because another active entitlement remains."
            }
          });
          await releaseGoogleDrivePermissionLease(tx, leaseInput, operationToken);
          return { kind: "preserved" as const };
        }

        if (!current.managedBySaga) {
          await tx.googleDriveFilePermission.updateMany({
            where: { id: current.id, schoolId: current.schoolId, status: ACTIVE_OR_FAILED },
            data: {
              status: "REVOKED",
              revokedAt: new Date(),
              lastVerifiedAt: new Date(),
              lastError: "SAGA entitlement ended; provider permission was left unchanged because SAGA did not create it."
            }
          });
          await releaseGoogleDrivePermissionLease(tx, leaseInput, operationToken);
          return { kind: "preserved" as const };
        }

        if (!current.permissionId) {
          throw new Error("The SAGA-managed Drive permission has no provider permission ID; manual review is required.");
        }

        if (current.purpose === "CLASS_MATERIAL") {
          const connection = await tx.googleDriveConnection.findUnique({
            where: { schoolId_teacherId: { schoolId: current.schoolId, teacherId: current.ownerUserId } },
            select: {
              id: true,
              schoolId: true,
              teacherId: true,
              googleSubject: true,
              encryptedAccessToken: true,
              encryptedRefreshToken: true,
              accessTokenExpiresAt: true
            }
          });
          if (!connection || connection.googleSubject !== current.ownerGoogleSubject) {
            throw new Error("Reconnect the original teacher Google Drive account before SAGA can safely remove this permission.");
          }
          return {
            kind: "ready" as const,
            row: current,
            ownerConnection: { kind: "TEACHER" as const, value: connection },
            leaseInput,
            operationToken
          };
        }

        const connection = await tx.googleDriveStudentConnection.findUnique({
          where: { schoolId_studentId: { schoolId: current.schoolId, studentId: current.ownerUserId } },
          select: {
            id: true,
            schoolId: true,
            studentId: true,
            googleSubject: true,
            googleEmail: true,
            encryptedAccessToken: true,
            encryptedRefreshToken: true,
            accessTokenExpiresAt: true
          }
        });
        if (!connection || connection.googleSubject !== current.ownerGoogleSubject) {
          throw new Error("Reconnect the original student Google Drive account before SAGA can safely remove this permission.");
        }
        return {
          kind: "ready" as const,
          row: current,
          ownerConnection: { kind: "STUDENT" as const, value: connection },
          leaseInput,
          operationToken
        };
      });

      if (preflight.kind === "gone") continue;
      if (preflight.kind === "preserved") {
        summary.preserved += 1;
        continue;
      }

      activeLease = { input: preflight.leaseInput, operationToken: preflight.operationToken };
      const accessToken = preflight.ownerConnection.kind === "TEACHER"
        ? await googleDriveAccessToken(preflight.ownerConnection.value)
        : await googleDriveStudentAccessToken(preflight.ownerConnection.value);

      const permissionPath = "files/" + encodeURIComponent(preflight.row.fileId) +
        "/permissions/" + encodeURIComponent(preflight.row.permissionId!) +
        "?supportsAllDrives=true&fields=id,type,role,emailAddress,permissionDetails(inherited,inheritedFrom,permissionType,role)";

      let providerPermission: {
        id?: string;
        type?: string;
        role?: string;
        emailAddress?: string;
        permissionDetails?: Array<{ inherited?: boolean; inheritedFrom?: string; permissionType?: string }>;
      } | null = null;

      try {
        providerPermission = await googleDriveRequest<{
          id?: string;
          type?: string;
          role?: string;
          emailAddress?: string;
          permissionDetails?: Array<{ inherited?: boolean; inheritedFrom?: string; permissionType?: string }>;
        }>(accessToken, permissionPath);
      } catch (cause) {
        if (!isDriveNotFound(cause)) throw cause;
        await markRevoked(input.actor, input.schoolId, preflight.row.id, null, activeLease);
        activeLease = undefined;
        summary.revoked += 1;
        continue;
      }

      if (
        providerPermission?.id !== preflight.row.permissionId ||
        providerPermission.type !== "user" ||
        providerPermission.role !== "reader" ||
        providerPermission.permissionDetails?.some(detail => detail.inherited === true || Boolean(detail.inheritedFrom)) ||
        normalizedEmail(providerPermission.emailAddress || "") !== normalizedEmail(preflight.row.googleEmail)
      ) {
        throw new Error("The Drive permission is no longer the exact direct SAGA-managed reader grant (or is inherited). It was not changed and requires manual review.");
      }

      // The durable lease blocks every grant writer for this file/recipient.
      // Recheck the exact claim and final entitlement before provider deletion.
      const stillLast = await withLifecycleTransaction(input.actor, input.schoolId, async tx => {
        const held = await tx.googleDrivePermissionLease.findFirst({
          where: {
            schoolId: activeLease!.input.schoolId,
            fileId: activeLease!.input.fileId,
            googleSubject: activeLease!.input.googleSubject,
            operationToken: activeLease!.operationToken,
            action: "REVOKE",
            status: "ACTIVE"
          },
          select: { operationToken: true }
        });
        if (!held) return false;
        const current = await tx.googleDriveFilePermission.findFirst({
          where: {
            id: preflight.row.id,
            schoolId: input.schoolId,
            ownerUserId: preflight.row.ownerUserId,
            purpose,
            status: ACTIVE_OR_FAILED,
            managedBySaga: true,
            permissionId: preflight.row.permissionId,
            ...actorRecordScope(input.actor, input.schoolId, input.recipientUserId)
          },
          select: { id: true }
        });
        if (!current) return false;
        const otherEntitlements = await tx.googleDriveFilePermission.count({
          where: {
            schoolId: input.schoolId,
            fileId: preflight.row.fileId,
            googleSubject: preflight.row.googleSubject,
            id: { not: preflight.row.id },
            status: ACTIVE_OR_FAILED
          }
        });
        return otherEntitlements === 0;
      });

      if (!stillLast) {
        await markRevoked(
          input.actor,
          input.schoolId,
          preflight.row.id,
          "SAGA entitlement ended; provider permission was preserved because another entitlement was still active or the lease changed.",
          activeLease
        );
        activeLease = undefined;
        summary.preserved += 1;
        continue;
      }

      // Provider calls stay outside the transaction; the durable lease remains
      // held until this result and the ledger mutation are both committed.
      try {
        await googleDriveRequest(
          accessToken,
          "files/" + encodeURIComponent(preflight.row.fileId) + "/permissions/" +
            encodeURIComponent(preflight.row.permissionId!) + "?supportsAllDrives=true",
          { method: "DELETE" }
        );
      } catch (cause) {
        if (!isDriveNotFound(cause)) throw cause;
      }

      await markRevoked(input.actor, input.schoolId, preflight.row.id, null, activeLease);
      activeLease = undefined;
      summary.revoked += 1;
    } catch (cause) {
      if (cause instanceof GoogleDrivePermissionLeaseBusyError) {
        // Another grant/revoke operation or unresolved provider result owns the
        // slot. Do not alter the existing entitlement or the competing lease.
        summary.pending += 1;
        continue;
      }
      await markFailed(input.actor, input.schoolId, row.id, cause, activeLease);
      summary.pending += 1;
    }
  }

  return summary;
}

/**
 * Resolve only durable uncertain operations for the exact owner who has
 * reconnected the original Google account. This never takes over another
 * actor's lease and never treats an unknown provider permission as SAGA-owned.
 */
export async function recoverGoogleDrivePermissionLeasesForOwner(input: {
  actor: Extract<GoogleDrivePermissionLifecycleActor, { kind: "OWNER" }>;
  schoolId: string;
  ownerUserId: string;
  purpose: PermissionPurpose;
}): Promise<Summary> {
  const expectedRole = input.purpose === "CLASS_MATERIAL" ? "TEACHER" : "STUDENT";
  if (
    input.actor.schoolId !== input.schoolId ||
    input.actor.id !== input.ownerUserId ||
    input.actor.role !== expectedRole
  ) {
    throw new Error("Drive lease recovery must be requested by the exact original permission owner.");
  }

  // ACTIVE claims are never reclaimed by a background timer. Only this
  // explicit reconnect path may inspect a claim that has been idle for 10 minutes.
  const staleClaimBefore = new Date(Date.now() - 10 * 60_000);
  const recoverableLeaseStates = {
    OR: [
      { status: "RECOVERY_REQUIRED" as const },
      { status: "ACTIVE" as const, updatedAt: { lt: staleClaimBefore } }
    ]
  };

  const leases = await withLifecycleTransaction(input.actor, input.schoolId, tx =>
    tx.googleDrivePermissionLease.findMany({
      where: {
        schoolId: input.schoolId,
        ownerUserId: input.ownerUserId,
        purpose: input.purpose,
        ...recoverableLeaseStates
      },
      orderBy: { updatedAt: "asc" },
      select: {
        schoolId: true,
        fileId: true,
        googleSubject: true,
        action: true,
        status: true,
        operationToken: true,
        ownerUserId: true,
        recipientUserId: true,
        recipientGoogleEmail: true,
        managedBySaga: true,
        ownerGoogleSubject: true,
        subjectId: true,
        activityId: true,
        lmsActivityId: true,
        submissionId: true,
        purpose: true,
        entitlementKey: true,
        permissionRecordId: true,
        permissionId: true
      }
    })
  );

  const summary: Summary = { attempted: 0, revoked: 0, preserved: 0, pending: 0 };
  for (const lease of leases) {
    summary.attempted += 1;
    try {
      const grantInput: GoogleDrivePermissionGrantInput = {
        schoolId: lease.schoolId,
        fileId: lease.fileId,
        ownerUserId: lease.ownerUserId,
        ownerGoogleSubject: lease.ownerGoogleSubject,
        recipientUserId: lease.recipientUserId,
        recipientGoogleSubject: lease.googleSubject,
        recipientGoogleEmail: lease.recipientGoogleEmail,
        subjectId: lease.subjectId,
        activityId: lease.activityId,
        lmsActivityId: lease.lmsActivityId,
        submissionId: lease.submissionId,
        purpose: lease.purpose
      };

      const preflight = await withLifecycleTransaction(input.actor, input.schoolId, async tx => {
        const held = await tx.googleDrivePermissionLease.findFirst({
          where: {
            schoolId: lease.schoolId,
            fileId: lease.fileId,
            googleSubject: lease.googleSubject,
            operationToken: lease.operationToken,
            ...recoverableLeaseStates
          },
          select: { operationToken: true }
        });
        if (!held) return null;

        const ownerConnection = lease.purpose === "CLASS_MATERIAL"
          ? await tx.googleDriveConnection.findUnique({
              where: {
                schoolId_teacherId: {
                  schoolId: lease.schoolId,
                  teacherId: lease.ownerUserId
                }
              },
              select: {
                id: true,
                schoolId: true,
                teacherId: true,
                googleSubject: true,
                encryptedAccessToken: true,
                encryptedRefreshToken: true,
                accessTokenExpiresAt: true
              }
            })
          : await tx.googleDriveStudentConnection.findUnique({
              where: {
                schoolId_studentId: {
                  schoolId: lease.schoolId,
                  studentId: lease.ownerUserId
                }
              },
              select: {
                id: true,
                schoolId: true,
                studentId: true,
                googleSubject: true,
                googleEmail: true,
                encryptedAccessToken: true,
                encryptedRefreshToken: true,
                accessTokenExpiresAt: true
              }
            });
        if (!ownerConnection || ownerConnection.googleSubject !== lease.ownerGoogleSubject) {
          throw new Error("Reconnect the original Google Drive account before recovering this operation.");
        }

        if (lease.action === "GRANT") {
          await verifyGoogleDrivePermissionGrantOwnerScope(tx, grantInput);
        } else {
          const recipientRole = lease.purpose === "CLASS_MATERIAL" ? "STUDENT" : "TEACHER";
          const recipient = await tx.user.findFirst({
            where: {
              id: lease.recipientUserId,
              schoolId: lease.schoolId,
              role: recipientRole
            },
            select: { id: true }
          });
          if (!recipient) throw new Error("The original same-school Drive recipient is no longer available.");
        }

        const previouslyManagedPermissions = await tx.googleDriveFilePermission.findMany({
          where: {
            schoolId: lease.schoolId,
            fileId: lease.fileId,
            googleSubject: lease.googleSubject,
            ownerGoogleSubject: lease.ownerGoogleSubject,
            managedBySaga: true,
            permissionId: { not: null }
          },
          select: { permissionId: true }
        });

        const otherEntitlements = lease.action === "REVOKE"
          ? await tx.googleDriveFilePermission.count({
              where: {
                schoolId: lease.schoolId,
                fileId: lease.fileId,
                googleSubject: lease.googleSubject,
                ...(lease.permissionRecordId ? { id: { not: lease.permissionRecordId } } : {}),
                status: ACTIVE_OR_FAILED
              }
            })
          : 0;

        return { ownerConnection, previouslyManagedPermissions, otherEntitlements };
      });
      if (!preflight) continue;

      const accessToken = lease.purpose === "CLASS_MATERIAL"
        ? await googleDriveAccessToken(preflight.ownerConnection as Parameters<typeof googleDriveAccessToken>[0])
        : await googleDriveStudentAccessToken(preflight.ownerConnection as Parameters<typeof googleDriveStudentAccessToken>[0]);

      type ProviderPermission = {
        id?: string;
        type?: string;
        role?: string;
        emailAddress?: string;
        permissionDetails?: Array<{ inherited?: boolean; inheritedFrom?: string; permissionType?: string }>;
      };

      let providerPermission: ProviderPermission | null = null;
      let providerMissing = false;
      if (lease.action === "REVOKE" && !lease.permissionId) {
        throw new Error("The SAGA revocation lease has no exact provider permission ID; manual review is required.");
      }

      if (lease.permissionId) {
        try {
          providerPermission = await googleDriveRequest<ProviderPermission>(
            accessToken,
            "files/" + encodeURIComponent(lease.fileId) + "/permissions/" +
              encodeURIComponent(lease.permissionId) +
              "?supportsAllDrives=true&fields=id,type,role,emailAddress,permissionDetails(inherited,inheritedFrom,permissionType,role)"
          );
        } catch (cause) {
          if (!isDriveNotFound(cause)) throw cause;
          providerMissing = true;
        }
      }

      // A timed-out GRANT may have created a permission before the response was
      // lost. Search by exact recipient email, but never claim an unknown ID as
      // SAGA-managed: pre-existing owner-managed access remains owner-managed.
      if (lease.action === "GRANT" && (!providerPermission || !lease.permissionId)) {
        let pageToken: string | undefined;
        do {
          const query = new URLSearchParams({
            pageSize: "100",
            supportsAllDrives: "true",
            fields: "nextPageToken,permissions(id,type,role,emailAddress,permissionDetails(inherited,inheritedFrom,permissionType,role))"
          });
          if (pageToken) query.set("pageToken", pageToken);
          const page = await googleDriveRequest<{
            permissions?: ProviderPermission[];
            nextPageToken?: string;
          }>(
            accessToken,
            "files/" + encodeURIComponent(lease.fileId) + "/permissions?" + query.toString()
          );
          providerPermission = page.permissions?.find(permission =>
            permission.type === "user" &&
            normalizedEmail(permission.emailAddress || "") === normalizedEmail(lease.recipientGoogleEmail)
          ) ?? null;
          pageToken = providerPermission ? undefined : page.nextPageToken;
        } while (pageToken);
      }

      const recipientMatches = Boolean(
        providerPermission?.id &&
        providerPermission.type === "user" &&
        normalizedEmail(providerPermission.emailAddress || "") === normalizedEmail(lease.recipientGoogleEmail)
      );
      const directManagedReader = Boolean(
        recipientMatches &&
        providerPermission?.role === "reader" &&
        !providerPermission.permissionDetails?.some(detail =>
          detail.inherited === true || Boolean(detail.inheritedFrom)
        )
      );

      if (lease.action === "REVOKE" && providerPermission && (!directManagedReader || !lease.managedBySaga)) {
        throw new Error("The unresolved revocation no longer points to the exact direct SAGA-managed reader permission. The lease remains locked for manual review.");
      }
      if (lease.action === "GRANT" && providerPermission && !recipientMatches) {
        throw new Error("The unresolved grant now points to a different Google Drive recipient. The lease remains locked for manual review.");
      }
      if (lease.action === "GRANT" && lease.managedBySaga && lease.permissionId && providerPermission &&
          providerPermission.id === lease.permissionId && !directManagedReader) {
        throw new Error("The known SAGA-created permission is no longer a direct reader grant. The lease remains locked for manual review.");
      }

      if (lease.action === "REVOKE" && preflight.otherEntitlements === 0 && providerPermission) {
        try {
          await googleDriveRequest(
            accessToken,
            "files/" + encodeURIComponent(lease.fileId) + "/permissions/" +
              encodeURIComponent(lease.permissionId!) + "?supportsAllDrives=true",
            { method: "DELETE" }
          );
        } catch (cause) {
          if (!isDriveNotFound(cause)) throw cause;
        }
      }

      const managedBySaga = lease.action === "GRANT" && Boolean(
        providerPermission &&
        directManagedReader &&
        (
          (lease.managedBySaga && lease.permissionId === providerPermission.id) ||
          preflight.previouslyManagedPermissions.some(record => record.permissionId === providerPermission!.id)
        )
      );

      await withLifecycleTransaction(input.actor, input.schoolId, async tx => {
        const stillHeld = await tx.googleDrivePermissionLease.findFirst({
          where: {
            schoolId: lease.schoolId,
            fileId: lease.fileId,
            googleSubject: lease.googleSubject,
            operationToken: lease.operationToken,
            ...recoverableLeaseStates
          },
          select: { operationToken: true }
        });
        if (!stillHeld) throw new Error("The Google Drive recovery lease changed before final reconciliation.");

        if (lease.action === "GRANT") {
          await verifyGoogleDrivePermissionGrantOwnerScope(tx, grantInput);
          const hasProviderPermission = Boolean(providerPermission && recipientMatches);
          const errorNote = hasProviderPermission
            ? null
            : "Lease recovery verified that no matching provider permission exists; a later owner-authorized sync may retry the grant.";
          await tx.googleDriveFilePermission.upsert({
            where: {
              schoolId_fileId_googleSubject_entitlementKey: {
                schoolId: lease.schoolId,
                fileId: lease.fileId,
                googleSubject: lease.googleSubject,
                entitlementKey: lease.entitlementKey ?? ""
              }
            },
            create: {
              schoolId: lease.schoolId,
              fileId: lease.fileId,
              permissionId: hasProviderPermission ? providerPermission!.id! : null,
              googleSubject: lease.googleSubject,
              googleEmail: normalizedEmail(lease.recipientGoogleEmail),
              entitlementKey: lease.entitlementKey ?? "",
              ownerUserId: lease.ownerUserId,
              ownerGoogleSubject: lease.ownerGoogleSubject,
              recipientUserId: lease.recipientUserId,
              subjectId: lease.subjectId,
              activityId: lease.activityId,
              lmsActivityId: lease.lmsActivityId,
              submissionId: lease.submissionId,
              purpose: lease.purpose,
              status: hasProviderPermission ? "ACTIVE" : "FAILED",
              managedBySaga: hasProviderPermission ? managedBySaga : false,
              grantedAt: hasProviderPermission ? new Date() : null,
              revokedAt: null,
              lastVerifiedAt: new Date(),
              lastError: errorNote
            },
            update: {
              permissionId: hasProviderPermission ? providerPermission!.id! : null,
              googleEmail: normalizedEmail(lease.recipientGoogleEmail),
              ownerUserId: lease.ownerUserId,
              ownerGoogleSubject: lease.ownerGoogleSubject,
              recipientUserId: lease.recipientUserId,
              subjectId: lease.subjectId,
              activityId: lease.activityId,
              lmsActivityId: lease.lmsActivityId,
              submissionId: lease.submissionId,
              purpose: lease.purpose,
              status: hasProviderPermission ? "ACTIVE" : "FAILED",
              managedBySaga: hasProviderPermission ? managedBySaga : false,
              grantedAt: hasProviderPermission ? new Date() : null,
              revokedAt: null,
              lastVerifiedAt: new Date(),
              lastError: errorNote
            }
          });
        } else {
          const recordWhere = lease.permissionRecordId
            ? { id: lease.permissionRecordId, schoolId: lease.schoolId }
            : {
                schoolId: lease.schoolId,
                fileId: lease.fileId,
                googleSubject: lease.googleSubject,
                entitlementKey: lease.entitlementKey ?? ""
              };
          const noProviderPermission = !providerPermission || providerMissing;
          await tx.googleDriveFilePermission.updateMany({
            where: { ...recordWhere, status: ACTIVE_OR_FAILED },
            data: noProviderPermission || preflight.otherEntitlements > 0
              ? {
                  status: "REVOKED",
                  revokedAt: new Date(),
                  lastVerifiedAt: new Date(),
                  lastError: preflight.otherEntitlements > 0
                    ? "Lease recovery preserved the provider permission because another SAGA entitlement remains active."
                    : null
                }
              : {
                  status: "REVOKED",
                  revokedAt: new Date(),
                  lastVerifiedAt: new Date(),
                  lastError: null
                }
          });
        }

        await releaseGoogleDrivePermissionLease(
          tx,
          {
            schoolId: lease.schoolId,
            fileId: lease.fileId,
            googleSubject: lease.googleSubject,
            action: lease.action,
            ownerUserId: lease.ownerUserId,
            recipientUserId: lease.recipientUserId,
            recipientGoogleEmail: lease.recipientGoogleEmail,
            managedBySaga: lease.managedBySaga,
            ownerGoogleSubject: lease.ownerGoogleSubject,
            subjectId: lease.subjectId,
            activityId: lease.activityId,
            lmsActivityId: lease.lmsActivityId,
            submissionId: lease.submissionId,
            purpose: lease.purpose,
            entitlementKey: lease.entitlementKey,
            permissionRecordId: lease.permissionRecordId,
            permissionId: lease.permissionId
          },
          lease.operationToken
        );
      });

      if (lease.action === "REVOKE") {
        if (preflight.otherEntitlements > 0) summary.preserved += 1;
        else if (providerPermission) summary.revoked += 1;
        else summary.revoked += 1;
      } else if (providerPermission) {
        summary.preserved += 1;
      } else {
        summary.pending += 1;
      }
    } catch (cause) {
      // Leave the exact claim in RECOVERY_REQUIRED. A later reconnect by the
      // same owner can retry inspection; no lease is silently expired.
      summary.pending += 1;
      const message = cause instanceof Error ? cause.message : "Drive lease recovery needs manual review.";
      await withLifecycleTransaction(input.actor, input.schoolId, tx =>
        tx.googleDrivePermissionLease.updateMany({
          where: {
            schoolId: lease.schoolId,
            fileId: lease.fileId,
            googleSubject: lease.googleSubject,
            operationToken: lease.operationToken,
            ...recoverableLeaseStates
          },
          data: { status: "RECOVERY_REQUIRED", lastError: message.slice(0, 1000) }
        })
      ).catch(() => undefined);
    }
  }
  return summary;
}

/**
 * Retry only failed SAGA-managed permissions for the exact owner who just
 * reconnected Google Drive. Tenant managers and school administrators cannot
 * use this owner-retry entry point.
 */
export async function retryGoogleDrivePermissionRevocationsForOwner(input: {
  actor: Extract<GoogleDrivePermissionLifecycleActor, { kind: "OWNER" }>;
  schoolId: string;
  ownerUserId: string;
  purpose: PermissionPurpose;
}) {
  const expectedRole = input.purpose === "CLASS_MATERIAL" ? "TEACHER" : "STUDENT";
  if (
    input.actor.schoolId !== input.schoolId ||
    input.actor.id !== input.ownerUserId ||
    input.actor.role !== expectedRole
  ) {
    throw new Error("Google Drive revocation retry must be requested by the exact original permission owner.");
  }

  // Resolve any previous provider timeout/partial write before retrying
  // ordinary FAILED revocations. Recovery remains scoped to this owner and
  // the exact Google identity just reconnected.
  await recoverGoogleDrivePermissionLeasesForOwner(input);

  const rows = await withLifecycleTransaction(input.actor, input.schoolId, tx =>
    tx.googleDriveFilePermission.findMany({
      where: {
        schoolId: input.schoolId,
        ownerUserId: input.ownerUserId,
        purpose: input.purpose,
        managedBySaga: true,
        status: "FAILED",
        permissionId: { not: null }
      },
      select: { id: true }
    })
  );

  const total: Summary = { attempted: 0, revoked: 0, preserved: 0, pending: 0 };
  for (const row of rows) {
    const result = await reconcileGoogleDrivePermissionEntitlements({
      actor: input.actor,
      schoolId: input.schoolId,
      permissionRecordId: row.id,
      purpose: input.purpose
    });
    total.attempted += result.attempted;
    total.revoked += result.revoked;
    total.preserved += result.preserved;
    total.pending += result.pending;
  }
  return total;
}
