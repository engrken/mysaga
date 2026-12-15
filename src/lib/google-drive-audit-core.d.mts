import type { RawGoogleDriveAuditReport } from "./google-drive-audit-summary";

export function runGoogleDrivePermissionAudit(
  prisma: object,
  schoolId: string,
  maxFiles?: number
): Promise<RawGoogleDriveAuditReport>;
