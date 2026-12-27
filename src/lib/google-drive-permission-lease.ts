import "server-only";

import { randomUUID } from "node:crypto";
import type { Prisma } from "@/generated/prisma/client";

export type GoogleDrivePermissionLeaseAction = "GRANT" | "REVOKE";

export type GoogleDrivePermissionLeaseInput = {
  schoolId: string;
  fileId: string;
  googleSubject: string;
  action: GoogleDrivePermissionLeaseAction;
  ownerUserId: string;
  recipientUserId: string;
  recipientGoogleEmail: string;
  managedBySaga?: boolean;
  ownerGoogleSubject: string;
  subjectId: string;
  activityId?: string | null;
  lmsActivityId?: string | null;
  submissionId?: string | null;
  purpose: "CLASS_MATERIAL" | "STUDENT_SUBMISSION";
  entitlementKey?: string | null;
  permissionRecordId?: string | null;
  permissionId?: string | null;
};

export class GoogleDrivePermissionLeaseBusyError extends Error {
  constructor() {
    super("A Google Drive permission operation for this file and recipient is already active or requires explicit recovery.");
    this.name = "GoogleDrivePermissionLeaseBusyError";
  }
}

/**
 * Claims the single durable operation slot shared by every SAGA entitlement
 * for this school/file/Google recipient pair. A conflicting claim is never
 * overwritten, even when old: ambiguous provider outcomes require inspection.
 */
export async function claimGoogleDrivePermissionLease(
  tx: Prisma.TransactionClient,
  input: GoogleDrivePermissionLeaseInput
): Promise<string> {
  const operationToken = randomUUID();
  const rows = await tx.$queryRaw<Array<{ operationToken: string }>>`
    INSERT INTO "GoogleDrivePermissionLease" (
      "schoolId", "fileId", "googleSubject", "action", "status",
      "operationToken", "ownerUserId", "recipientUserId",
      "recipientGoogleEmail", "managedBySaga", "ownerGoogleSubject", "subjectId", "activityId",
      "lmsActivityId", "submissionId", "purpose", "entitlementKey",
      "permissionRecordId", "permissionId", "createdAt", "updatedAt"
    )
    VALUES (
      ${input.schoolId}, ${input.fileId}, ${input.googleSubject},
      ${input.action}::"GoogleDrivePermissionLeaseAction",
      'ACTIVE'::"GoogleDrivePermissionLeaseStatus",
      ${operationToken}, ${input.ownerUserId}, ${input.recipientUserId},
      ${input.recipientGoogleEmail.trim().toLowerCase()}, ${input.managedBySaga ?? false}, ${input.ownerGoogleSubject},
      ${input.subjectId}, ${input.activityId ?? null}, ${input.lmsActivityId ?? null},
      ${input.submissionId ?? null}, ${input.purpose}::"GoogleDrivePermissionPurpose",
      ${input.entitlementKey ?? null}, ${input.permissionRecordId ?? null},
      ${input.permissionId ?? null}, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
    )
    ON CONFLICT ("schoolId", "fileId", "googleSubject") DO NOTHING
    RETURNING "operationToken"
  `;
  if (rows.length !== 1 || rows[0]?.operationToken !== operationToken) {
    throw new GoogleDrivePermissionLeaseBusyError();
  }
  return operationToken;
}

export async function updateGoogleDrivePermissionLease(
  tx: Prisma.TransactionClient,
  input: GoogleDrivePermissionLeaseInput,
  operationToken: string,
  data: {
    status?: "ACTIVE" | "RECOVERY_REQUIRED";
    permissionRecordId?: string | null;
    permissionId?: string | null;
    managedBySaga?: boolean;
    lastError?: string | null;
  }
) {
  const updated = await tx.googleDrivePermissionLease.updateMany({
    where: {
      schoolId: input.schoolId,
      fileId: input.fileId,
      googleSubject: input.googleSubject,
      operationToken,
      action: input.action
    },
    data: {
      ...(data.status ? { status: data.status } : {}),
      ...(data.permissionRecordId !== undefined ? { permissionRecordId: data.permissionRecordId } : {}),
      ...(data.permissionId !== undefined ? { permissionId: data.permissionId } : {}),
      ...(data.managedBySaga !== undefined ? { managedBySaga: data.managedBySaga } : {}),
      ...(data.lastError !== undefined ? { lastError: data.lastError?.slice(0, 1000) ?? null } : {})
    }
  });
  if (updated.count !== 1) {
    throw new Error("The Google Drive permission lease was lost before the operation could be recorded.");
  }
}

export async function retainGoogleDrivePermissionLeaseForRecovery(
  tx: Prisma.TransactionClient,
  input: GoogleDrivePermissionLeaseInput,
  operationToken: string,
  cause: unknown
) {
  const message = cause instanceof Error
    ? cause.message
    : "Google Drive permission operation has an uncertain provider outcome.";
  await updateGoogleDrivePermissionLease(tx, input, operationToken, {
    status: "RECOVERY_REQUIRED",
    lastError: message
  });
}

/** Releases the durable claim only after the caller's ledger write is complete. */
export async function releaseGoogleDrivePermissionLease(
  tx: Prisma.TransactionClient,
  input: GoogleDrivePermissionLeaseInput,
  operationToken: string
) {
  const deleted = await tx.googleDrivePermissionLease.deleteMany({
    where: {
      schoolId: input.schoolId,
      fileId: input.fileId,
      googleSubject: input.googleSubject,
      operationToken,
      action: input.action
    }
  });
  if (deleted.count !== 1) {
    throw new Error("The Google Drive permission lease could not be safely released.");
  }
}
