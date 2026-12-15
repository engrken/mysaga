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
