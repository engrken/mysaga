import type { RawGoogleDriveAuditReport } from "./google-drive-audit-summary";

export type GoogleDriveAuditInventory = {
  fileMap: unknown[];
  folderMap: unknown[];
  unresolvedReferences: unknown[];
  teacherConnections: unknown[];
  studentConnections: unknown[];
  ledgerAvailable: boolean;
  ledgerTableAvailable: boolean;
  folderInventoryTruncated: boolean;
  inventoryTruncated: boolean;
};

/**
 * Reads the fixed-school Drive inventory through a caller-owned, already
 * authorized Prisma transaction. The transaction and authorization lifetime
 * remain the caller's responsibility.
 */
export function readInventoryFromTransaction(
  transaction: object,
  schoolId: string,
  maxFiles: number
): Promise<GoogleDriveAuditInventory>;

/**
 * Performs the bounded, read-only Drive API inspection using a transaction-
 * derived inventory. No Prisma transaction or persistence is opened here.
 */
export function runGoogleDrivePermissionAuditFromInventory(
  inventory: GoogleDriveAuditInventory,
  schoolId: string,
  rawMaxFiles?: number
): Promise<RawGoogleDriveAuditReport>;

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
