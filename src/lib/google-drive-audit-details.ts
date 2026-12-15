import type { RawGoogleDriveAuditReport } from "./google-drive-audit-summary";
import { getGoogleDriveAuditScanStatus } from "./google-drive-audit-core.mjs";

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
  resourceType?: "FILE" | "FOLDER";
  issues?: string[];
  fileId?: string;
  scanned?: boolean;
  scanAttempted?: boolean;
  metadataRead?: boolean;
  permissionsRead?: boolean;
  readFailureCategory?: string | null;
  references?: RawReference[];
  owner?: { role?: string; googleEmail?: string | null };
  metadata?: {
    name?: string | null;
    mimeType?: string | null;
    driveId?: string | null;
    shared?: boolean;
    size?: string | null;
    md5Checksum?: string | null;
    sha256Checksum?: string | null;
    ownerEmails?: string[];
  } | null;
  permissions?: RawPermission[];
};

type SafeUrlDiagnosis = {
  category?: string;
  protocol?: string;
  hostClass?: string;
  pathClass?: string;
  hasIdQueryParameter?: boolean;
};

type RawUnresolved = {
  source?: string;
  fileName?: string | null;
  issue?: string;
  urlDiagnosis?: SafeUrlDiagnosis;
};

function contentFingerprint(item: RawFileItem) {
  const metadata = item.metadata;
  const rawSize = metadata?.size;
  const size = typeof rawSize === "string" && /^\d+$/.test(rawSize) ? Number(rawSize) : null;
  const sha256 = typeof metadata?.sha256Checksum === "string" && /^[a-f0-9]{64}$/i.test(metadata.sha256Checksum)
    ? metadata.sha256Checksum.toLowerCase()
    : null;
  const md5 = typeof metadata?.md5Checksum === "string" && /^[a-f0-9]{32}$/i.test(metadata.md5Checksum)
    ? metadata.md5Checksum.toLowerCase()
    : null;
  const checksum = sha256 || md5;
  const basis = sha256
    ? "DRIVE_SHA256_AND_SIZE"
    : md5
      ? "DRIVE_MD5_AND_SIZE"
      : null;
  if (size === null || !Number.isSafeInteger(size) || !checksum || !basis) return null;
  return { key: `${size}:${basis}:${checksum}`, basis };
}

/**
 * Restricted, administrator-only detail view. This is a strict presentation
 * allowlist: provider IDs, SAGA IDs, raw URLs, tokens, checksums, raw errors
 * and inherited folder IDs never leave the server.
 */
export function serializeGoogleDriveAuditDetails(report: RawGoogleDriveAuditReport) {
  const rawItems = (report.items || []) as RawFileItem[];
  const rawFolders = (report.folders || []) as RawFileItem[];
  const fingerprintByItem = new Map<RawFileItem, { key: string; basis: string }>();
  const fingerprintCounts = new Map<string, number>();

  for (const item of rawItems) {
    const fingerprint = contentFingerprint(item);
    if (!fingerprint) continue;
    fingerprintByItem.set(item, fingerprint);
    fingerprintCounts.set(fingerprint.key, (fingerprintCounts.get(fingerprint.key) || 0) + 1);
  }

  const serializeResource = (item: RawFileItem) => {
    const metadata = item.metadata || null;
    const references = item.references || [];
    const permissions = item.permissions || [];
    const firstReferenceName = references.find((reference) => reference.fileName)?.fileName;
    const rawSize = metadata?.size;
    const parsedSize = typeof rawSize === "string" && /^\d+$/.test(rawSize) ? Number(rawSize) : null;
    const fileSizeBytes = parsedSize !== null && Number.isSafeInteger(parsedSize) ? parsedSize : null;
    const fingerprint = fingerprintByItem.get(item) || null;
    const matchingFileCount = fingerprint ? fingerprintCounts.get(fingerprint.key) || 1 : null;

    return {
      resourceType: item.resourceType === "FOLDER" ? "FOLDER" as const : "FILE" as const,
      name: metadata?.name || firstReferenceName || (item.resourceType === "FOLDER" ? "Unnamed Drive folder" : "Unnamed Drive file"),
      mimeType: metadata?.mimeType || null,
      fileSizeBytes,
      contentComparison: {
        status: fingerprint
          ? (matchingFileCount && matchingFileCount > 1 ? "MATCHED_IN_SCANNED_SET" : "NO_MATCH_IN_SCANNED_SET")
          : "UNAVAILABLE",
        matchingFileCount,
        basis: fingerprint?.basis || "UNAVAILABLE"
      },
      storageLocation: metadata ? (metadata.driveId ? "Shared drive" : "Owner's Drive") : "Unavailable",
      shared: Boolean(metadata?.shared),
      scanStatus: getGoogleDriveAuditScanStatus(item),
      readFailureCategory: new Set([
        "APP_NOT_AUTHORIZED_TO_FILE",
        "NOT_FOUND_OR_NO_READ_ACCESS",
        "PERMISSION_DENIED",
        "OTHER_READ_FAILURE"
      ]).has(item.readFailureCategory || "")
        ? item.readFailureCategory
        : null,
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
        permissionDetails: (permission.permissionDetails || []).map((detail) => ({
          permissionType: detail.permissionType || null,
          role: detail.role || null,
          inherited: detail.inherited === true,
          inheritanceSourcePresent: Boolean(detail.inheritedFrom)
        })),
        deleted: Boolean(permission.deleted)
      })),
      issues: [...new Set(item.issues || [])]
    };
  };
  const files = rawItems.map(serializeResource);
  const folders = rawFolders.map(serializeResource);

  const unresolvedReferences = ((report.unresolvedReferences || []) as RawUnresolved[]).map((reference) => ({
    source: reference.source || "UNKNOWN",
    label: reference.fileName || null,
    issue: reference.issue || "UNRESOLVED_REFERENCE",
    urlDiagnosis: reference.urlDiagnosis ? {
      category: reference.urlDiagnosis.category || "NOT_AVAILABLE",
      protocol: reference.urlDiagnosis.protocol || "UNKNOWN",
      hostClass: reference.urlDiagnosis.hostClass || "UNKNOWN",
      pathClass: reference.urlDiagnosis.pathClass || "UNKNOWN",
      hasIdQueryParameter: Boolean(reference.urlDiagnosis.hasIdQueryParameter)
    } : null
  }));

  return {
    files,
    folders,
    unresolvedReferences,
    disclosure: {
      containsProviderPermissionIds: false,
      containsDriveFileIds: false,
      containsSagaUserIds: false,
      containsRawUrls: false,
      containsRawChecksums: false,
      containsOAuthTokens: false,
      containsRawProviderErrors: false,
      persisted: false
    }
  };
}
