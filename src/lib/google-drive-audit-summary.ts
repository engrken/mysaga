export type GoogleDriveAuditFindingCount = { code: string; count: number };

type RawAuditItem = {
  issues?: string[];
};

type RawAuditFolder = {
  issues?: string[];
};

type RawUnresolvedReference = {
  issue?: string;
};

export type RawGoogleDriveAuditReport = {
  auditVersion: number;
  generatedAt: string;
  schoolId: string;
  readOnly: boolean;
  guarantees: {
    databaseTransaction: string;
    drivePermissionRequests: string;
    oauthRefresh: string;
    noPermissionCreateUpdateOrDelete: boolean;
  };
  limits: {
    maxFiles: number;
    maxFolders: number;
    apiConcurrency: number;
    permissionPageSize: number;
    maxPermissionPagesPerFile: number;
  };
  inventory: Record<string, number | boolean>;
  findings: Record<string, number>;
  items: RawAuditItem[];
  folders: RawAuditFolder[];
  unresolvedReferences: RawUnresolvedReference[];
  coverage: {
    currentOAuthScope: string;
    scopeLimitation: string;
    included: string[];
    notIncluded: string[];
  };
};

export type GoogleDriveAuditSummary = Omit<RawGoogleDriveAuditReport, "items" | "folders" | "unresolvedReferences" | "schoolId"> & {
  school: "Filamer Christian University, Inc.";
  issueCounts: GoogleDriveAuditFindingCount[];
};

/**
 * Converts the detailed internal report into the only representation permitted
 * to leave the server. Never add file names, IDs, emails, provider permission
 * data, owner/recipient records, raw errors, or per-file entries here.
 */
export function summarizeGoogleDriveAudit(
  report: RawGoogleDriveAuditReport
): GoogleDriveAuditSummary {
  const counts = new Map<string, number>();
  for (const item of [...(report.items || []), ...(report.folders || [])]) {
    for (const code of item.issues || []) counts.set(code, (counts.get(code) || 0) + 1);
  }
  for (const reference of report.unresolvedReferences || []) {
    if (reference.issue) {
      counts.set(reference.issue, (counts.get(reference.issue) || 0) + 1);
    }
  }

  return {
    auditVersion: report.auditVersion,
    generatedAt: report.generatedAt,
    readOnly: report.readOnly,
    guarantees: report.guarantees,
    limits: report.limits,
    inventory: report.inventory,
    findings: report.findings,
    coverage: report.coverage,
    school: "Filamer Christian University, Inc.",
    issueCounts: [...counts.entries()]
      .map(([code, count]) => ({ code, count }))
      .sort((left, right) => left.code.localeCompare(right.code))
  };
}
