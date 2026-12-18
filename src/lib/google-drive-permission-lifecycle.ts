import type { Prisma } from "@/generated/prisma/client";
import { prisma } from "@/lib/prisma";
import { googleDriveAccessToken, googleDriveRequest } from "@/lib/google-drive";
import { googleDriveStudentAccessToken } from "@/lib/google-drive-student";

type PermissionPurpose = "CLASS_MATERIAL" | "STUDENT_SUBMISSION";

type ReconcileInput = {
  schoolId: string;
  subjectId?: string;
  recipientUserId?: string;
  activityId?: string;
  lmsActivityId?: string;
  submissionId?: string;
  entitlementKey?: string;
  permissionRecordId?: string;
  permissionRecordIds?: string[];
  purpose?: PermissionPurpose;
  fileIds?: string[];
  fileIdsToKeep?: string[];
};

type Summary = { attempted: number; revoked: number; preserved: number; pending: number };

function isDriveNotFound(cause: unknown) {
  return Boolean(cause && typeof cause === "object" && "status" in cause &&
    (cause as { status?: unknown }).status === 404);
}

function normalizedEmail(value: string) {
  return value.trim().toLowerCase();
}

async function markRevoked(id: string, note: string | null = null) {
  const now = new Date();
  await prisma.googleDriveFilePermission.update({
    where: { id },
    data: {
      status: "REVOKED",
      revokedAt: now,
      lastVerifiedAt: now,
      lastError: note
    }
  });
}

async function markFailed(id: string, cause: unknown) {
  const message = cause instanceof Error ? cause.message : "Drive permission cleanup requires manual review.";
  await prisma.googleDriveFilePermission.update({
    where: { id },
    data: {
      status: "FAILED",
      lastVerifiedAt: new Date(),
      lastError: message.slice(0, 1000)
    }
  });
}

export async function reconcileGoogleDrivePermissionEntitlements(input: ReconcileInput): Promise<Summary> {
  if (input.permissionRecordIds?.length === 0) {
    return { attempted: 0, revoked: 0, preserved: 0, pending: 0 };
  }
  if (input.permissionRecordIds && input.permissionRecordIds.length > 100) {
    throw new Error("Drive permission reconciliation accepts at most 100 exact ledger IDs per batch.");
  }
  const exactRecordIds = [
    ...(input.permissionRecordIds ?? []),
    ...(input.permissionRecordId ? [input.permissionRecordId] : [])
  ];
  const scopedBy = [
    input.subjectId,
    input.recipientUserId,
    input.activityId,
    input.lmsActivityId,
    input.submissionId,
    input.entitlementKey,
    ...exactRecordIds
  ].filter(value => typeof value === "string" && value.length > 0);
  if (!input.schoolId || scopedBy.length === 0) {
    throw new Error("Drive permission reconciliation requires a school and an exact entitlement scope.");
  }
  if (input.fileIds && input.fileIds.length === 0) {
    return { attempted: 0, revoked: 0, preserved: 0, pending: 0 };
  }

  const where: Prisma.GoogleDriveFilePermissionWhereInput = {
    schoolId: input.schoolId,
    status: { in: input.permissionRecordIds ? ["PENDING", "ACTIVE", "FAILED"] : ["ACTIVE", "FAILED"] },
    ...(input.subjectId ? { subjectId: input.subjectId } : {}),
    ...(input.recipientUserId ? { recipientUserId: input.recipientUserId } : {}),
    ...(input.activityId ? { activityId: input.activityId } : {}),
    ...(input.lmsActivityId ? { lmsActivityId: input.lmsActivityId } : {}),
    ...(input.submissionId ? { submissionId: input.submissionId } : {}),
    ...(input.entitlementKey ? { entitlementKey: input.entitlementKey } : {}),
    ...(exactRecordIds.length ? { id: { in: [...new Set(exactRecordIds)] } } : {}),
    ...(input.purpose ? { purpose: input.purpose } : {}),
    ...(input.fileIds ? { fileId: { in: [...new Set(input.fileIds)] } } : {}),
    ...(input.fileIdsToKeep?.length ? { NOT: { fileId: { in: [...new Set(input.fileIdsToKeep)] } } } : {})
  };

  const rows = await prisma.googleDriveFilePermission.findMany({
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
  });

  const summary: Summary = { attempted: 0, revoked: 0, preserved: 0, pending: 0 };
  for (const row of rows) {
    summary.attempted += 1;
    try {
      // A single direct Drive permission may serve several class/submission
      // entitlements. Retire only this entitlement until it is the last one.
      const remainingEntitlements = await prisma.googleDriveFilePermission.count({
        where: {
          schoolId: row.schoolId,
          fileId: row.fileId,
          googleSubject: row.googleSubject,
          id: { not: row.id },
          status: { in: ["PENDING", "ACTIVE", "FAILED"] }
        }
      });
      if (remainingEntitlements > 0) {
        await markRevoked(row.id);
        summary.preserved += 1;
        continue;
      }

      // Existing permissions not created by SAGA are never changed by cleanup.
      if (!row.managedBySaga) {
        await markRevoked(row.id, "SAGA entitlement ended; provider permission was left unchanged because SAGA did not create it.");
        summary.preserved += 1;
        continue;
      }
      if (!row.permissionId) {
        throw new Error("The SAGA-managed Drive permission has no provider permission ID; manual review is required.");
      }

      let accessToken: string;
      if (row.purpose === "CLASS_MATERIAL") {
        const connection = await prisma.googleDriveConnection.findUnique({
          where: { schoolId_teacherId: { schoolId: row.schoolId, teacherId: row.ownerUserId } },
          select: {
            id: true,
            googleSubject: true,
            encryptedAccessToken: true,
            encryptedRefreshToken: true,
            accessTokenExpiresAt: true
          }
        });
        if (!connection || connection.googleSubject !== row.ownerGoogleSubject) {
          throw new Error("Reconnect the original teacher Google Drive account before SAGA can safely remove this permission.");
        }
        accessToken = await googleDriveAccessToken(connection);
      } else {
        const connection = await prisma.googleDriveStudentConnection.findUnique({
          where: { schoolId_studentId: { schoolId: row.schoolId, studentId: row.ownerUserId } },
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
        if (!connection || connection.googleSubject !== row.ownerGoogleSubject) {
          throw new Error("Reconnect the original student Google Drive account before SAGA can safely remove this permission.");
        }
        accessToken = await googleDriveStudentAccessToken(connection);
      }

      const permissionPath = "files/" + encodeURIComponent(row.fileId) +
        "/permissions/" + encodeURIComponent(row.permissionId) +
        "?supportsAllDrives=true&fields=id,type,role,emailAddress,permissionDetails(inherited,inheritedFrom,permissionType,role)";
      let providerPermission: { id?: string; type?: string; role?: string; emailAddress?: string; permissionDetails?: Array<{ inherited?: boolean; inheritedFrom?: string; permissionType?: string }> } | null = null;
      try {
        providerPermission = await googleDriveRequest<{ id?: string; type?: string; role?: string; emailAddress?: string; permissionDetails?: Array<{ inherited?: boolean; inheritedFrom?: string; permissionType?: string }> }>(accessToken, permissionPath);
      } catch (cause) {
        if (isDriveNotFound(cause)) {
          await markRevoked(row.id);
          summary.revoked += 1;
          continue;
        }
        throw cause;
      }

      if (
        providerPermission?.id !== row.permissionId ||
        providerPermission.type !== "user" ||
        providerPermission.role !== "reader" ||
        providerPermission.permissionDetails?.some(detail => detail.inherited === true || Boolean(detail.inheritedFrom)) ||
        normalizedEmail(providerPermission.emailAddress || "") !== normalizedEmail(row.googleEmail)
      ) {
        throw new Error("The Drive permission is no longer the exact direct SAGA-managed reader grant (or is inherited). It was not changed and requires manual review.");
      }

      try {
        await googleDriveRequest(
          accessToken,
          "files/" + encodeURIComponent(row.fileId) + "/permissions/" +
            encodeURIComponent(row.permissionId) + "?supportsAllDrives=true",
          { method: "DELETE" }
        );
      } catch (cause) {
        if (!isDriveNotFound(cause)) throw cause;
      }
      await markRevoked(row.id);
      summary.revoked += 1;
    } catch (cause) {
      await markFailed(row.id, cause);
      summary.pending += 1;
    }
  }
  return summary;
}

/**
 * Retry only failed revocations that SAGA previously created. The helper still
 * verifies the original Drive owner subject, the recipient email, permission
 * type, and reader role before deleting anything.
 */
export async function retryGoogleDrivePermissionRevocationsForOwner(input: {
  schoolId: string;
  ownerUserId: string;
  purpose: PermissionPurpose;
}) {
  const rows = await prisma.googleDriveFilePermission.findMany({
    where: {
      schoolId: input.schoolId,
      ownerUserId: input.ownerUserId,
      purpose: input.purpose,
      managedBySaga: true,
      status: "FAILED",
      permissionId: { not: null }
    },
    select: { id: true }
  });
  const total: Summary = { attempted: 0, revoked: 0, preserved: 0, pending: 0 };
  for (const row of rows) {
    const result = await reconcileGoogleDrivePermissionEntitlements({
      schoolId: input.schoolId,
      permissionRecordId: row.id
    });
    total.attempted += result.attempted;
    total.revoked += result.revoked;
    total.preserved += result.preserved;
    total.pending += result.pending;
  }
  return total;
}
