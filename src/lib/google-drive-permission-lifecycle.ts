import type { Prisma } from "@/generated/prisma/client";
import { prisma } from "@/lib/prisma";

type PermissionPurpose = "CLASS_MATERIAL" | "STUDENT_SUBMISSION";

type PreserveInput = {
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

export type GoogleDrivePermissionPreservationSummary = {
  attempted: number;
  revoked: 0;
  preserved: number;
  pending: 0;
};

/**
 * Retire SAGA's database entitlement without changing the Google Drive ACL.
 *
 * This helper is intentionally non-destructive. Class withdrawal, student
 * removal, content replacement, draft transitions, and class deletion do not
 * authorize provider-permission changes. A Drive grant remains in place until
 * the original file owner explicitly changes it in Drive or completes a
 * separately authorized owner-facing revocation workflow.
 */
export async function preserveGoogleDrivePermissionEntitlements(
  input: PreserveInput
): Promise<GoogleDrivePermissionPreservationSummary> {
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
    throw new Error("Drive permission preservation requires a school and an exact entitlement scope.");
  }
  if (input.fileIds && input.fileIds.length === 0) {
    return { attempted: 0, revoked: 0, preserved: 0, pending: 0 };
  }

  const where: Prisma.GoogleDriveFilePermissionWhereInput = {
    schoolId: input.schoolId,
    status: { in: ["ACTIVE", "FAILED"] },
    ...(input.subjectId ? { subjectId: input.subjectId } : {}),
    ...(input.recipientUserId ? { recipientUserId: input.recipientUserId } : {}),
    ...(input.activityId ? { activityId: input.activityId } : {}),
    ...(input.lmsActivityId ? { lmsActivityId: input.lmsActivityId } : {}),
    ...(input.submissionId ? { submissionId: input.submissionId } : {}),
    ...(input.entitlementKey ? { entitlementKey: input.entitlementKey } : {}),
    ...(input.permissionRecordId ? { id: input.permissionRecordId } : {}),
    ...(input.purpose ? { purpose: input.purpose } : {}),
    ...(input.fileIds ? { fileId: { in: [...new Set(input.fileIds)] } } : {}),
    ...(input.fileIdsToKeep?.length ? { NOT: { fileId: { in: [...new Set(input.fileIdsToKeep)] } } } : {})
  };

  const rows = await prisma.googleDriveFilePermission.findMany({
    where,
    select: { id: true },
    orderBy: { createdAt: "asc" }
  });

  const summary: GoogleDrivePermissionPreservationSummary = {
    attempted: rows.length,
    revoked: 0,
    preserved: 0,
    pending: 0
  };

  for (const row of rows) {
    const changed = await prisma.googleDriveFilePermission.updateMany({
      where: { id: row.id, status: { in: ["ACTIVE", "FAILED"] } },
      data: {
        status: "PRESERVED",
        revokedAt: null,
        lastError: "SAGA entitlement ended; the existing Google Drive permission was intentionally left unchanged pending an explicit file-owner action."
      }
    });
    summary.preserved += changed.count;
  }

  return summary;
}
