import type { RawGoogleDriveAuditReport } from "./google-drive-audit-summary";

export function runGoogleDrivePermissionAudit(
  prisma: object,
  schoolId: string,
  maxFiles?: number
): Promise<RawGoogleDriveAuditReport>;

export function parseDriveFileReference(value: unknown): { fileId: string; resourceType: "FILE" | "FOLDER" } | null;

export function diagnoseDriveFileReference(value: unknown): {
  category: string;
  protocol: string;
  hostClass: string;
  pathClass: string;
  hasIdQueryParameter: boolean;
};

export type GoogleDriveFailureCategory =
  | "APP_NOT_AUTHORIZED_TO_FILE"
  | "NOT_FOUND_OR_NO_READ_ACCESS"
  | "PERMISSION_DENIED"
  | "OTHER_READ_FAILURE";

export type GoogleDriveAuditScanStatus =
  | "SCANNED"
  | "PARTIAL"
  | "FAILED"
  | "NOT_ATTEMPTED";

export function classifyDriveApiFailure(error: {
  status?: number;
  providerReason?: string | null;
} | null | undefined): GoogleDriveFailureCategory;

export function getGoogleDriveAuditScanStatus(item: {
  scanned?: boolean;
  metadataRead?: boolean;
  permissionsRead?: boolean;
  scanAttempted?: boolean;
} | null | undefined): GoogleDriveAuditScanStatus;
