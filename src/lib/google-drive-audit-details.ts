import type { RawGoogleDriveAuditReport } from "./google-drive-audit-summary";

type RawPermission = {
  type?: string | null;
  role?: string | null;
  emailAddress?: string | null;
  domain?: string | null;
  allowFileDiscovery?: boolean | null;
  deleted?: boolean;
  inherited?: boolean;
  permissionDetails?: Array<{
    inherited?: boolean | null;
    inheritedFrom?: string | null;
    permissionType?: string | null;
    role?: string | null;
  }>;
};

type RawReference = {
  source?: string;
  fileName?: string | null;
  ownerRole?: string;
};

type RawFileItem = {
  issues?: string[];
  fileId?: string;
  scanned?: boolean;
  references?: RawReference[];
  owner?: { role?: string; googleEmail?: string | null };
  metadata?: {
    name?: string | null;
    mimeType?: string | null;
    driveId?: string | null;
    shared?: boolean;
    ownerEmails?: string[];
  } | null;
  permissions?: RawPermission[];
};

type RawUnresolved = {
  source?: string;
  fileName?: string | null;
  issue?: string;
};

/**
 * Restricted, administrator-only detail view. This is a strict presentation
 * allowlist: provider IDs, SAGA IDs, raw URLs, tokens, raw errors and inherited
 * folder IDs never leave the server.
 */
export function serializeGoogleDriveAuditDetails(report: RawGoogleDriveAuditReport) {
  const files = ((report.items || []) as RawFileItem[]).map((item) => {
    const metadata = item.metadata || null;
    const references = item.references || [];
    const permissions = item.permissions || [];
    const firstReferenceName = references.find((reference) => reference.fileName)?.fileName;

    return {
      name: metadata?.name || firstReferenceName || "Unnamed Drive file",
      mimeType: metadata?.mimeType || null,
      storageLocation: metadata ? (metadata.driveId ? "Shared drive" : "Owner's Drive") : "Unavailable",
      shared: Boolean(metadata?.shared),
      scanStatus: item.scanned ? "SCANNED" : "NOT_SCANNED",
      owner: {
        role: item.owner?.role || references.find((reference) => reference.ownerRole)?.ownerRole || "UNKNOWN",
        connectedGoogleAccount: item.owner?.googleEmail || null,
        driveOwnerAccounts: metadata?.ownerEmails || []
      },
      sourceReferences: references.map((reference) => ({
        source: reference.source || "UNKNOWN",
        label: reference.fileName || null
      })),
      permissions: permissions.map((permission) => ({
        type: permission.type || "unknown",
        role: permission.role || "unknown",
        emailAddress: permission.emailAddress || null,
        domain: permission.domain || null,
        publicLinkDiscoverable: permission.type === "anyone"
          ? Boolean(permission.allowFileDiscovery)
          : null,
        inherited: Boolean(permission.inherited),
        inheritanceSourcePresent: (permission.permissionDetails || []).some((detail) =>
          detail.inherited === true || Boolean(detail.inheritedFrom)
        ),
        deleted: Boolean(permission.deleted)
      })),
      issues: [...new Set(item.issues || [])]
    };
  });

  const unresolvedReferences = ((report.unresolvedReferences || []) as RawUnresolved[]).map((reference) => ({
    source: reference.source || "UNKNOWN",
    label: reference.fileName || null,
    issue: reference.issue || "UNRESOLVED_REFERENCE"
  }));

  return {
    files,
    unresolvedReferences,
    disclosure: {
      containsProviderPermissionIds: false,
      containsDriveFileIds: false,
      containsSagaUserIds: false,
      containsRawUrls: false,
      containsOAuthTokens: false,
      containsRawProviderErrors: false,
      persisted: false
    }
  };
}
