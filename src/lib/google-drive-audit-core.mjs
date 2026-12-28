import { createDecipheriv } from "node:crypto";

const MAX_FILES = 500;
const MAX_FOLDERS = 2;
const MAX_PERMISSION_PAGES = 2;
const PERMISSION_PAGE_SIZE = 100;
const API_CONCURRENCY = 2;

function requiredEnv(name) {
  const value = process.env[name]?.trim();
  if (!value) throw new Error("Missing " + name + " configuration.");
  return value;
}

function tokenEncryptionKey() {
  const raw = requiredEnv("GOOGLE_TOKEN_ENCRYPTION_KEY");
  let key = /^[a-f0-9]{64}$/i.test(raw) ? Buffer.from(raw, "hex") : Buffer.from(raw, "base64");
  if (key.length !== 32 && Buffer.byteLength(raw, "utf8") === 32) {
    key = Buffer.from(raw, "utf8");
  }
  if (key.length !== 32) {
    throw new Error("GOOGLE_TOKEN_ENCRYPTION_KEY must encode exactly 32 random bytes.");
  }
  return key;
}

// Mirrors the AES-256-GCM token format used by src/lib/google-chat.ts.
// Kept local so this standalone Node script does not load application routes or mutate Prisma state.
function decryptGoogleToken(value) {
  const [ivText, tagText, dataText] = String(value || "").split(".");
  if (!ivText || !tagText || !dataText) {
    throw new Error("Stored Google token has an invalid format.");
  }
  const decipher = createDecipheriv(
    "aes-256-gcm",
    tokenEncryptionKey(),
    Buffer.from(ivText, "base64url")
  );
  decipher.setAuthTag(Buffer.from(tagText, "base64url"));
  return Buffer.concat([
    decipher.update(Buffer.from(dataText, "base64url")),
    decipher.final()
  ]).toString("utf8");
}

async function readOnlyAccessTokenForOwner(connection, ownerKey, connectionMaps) {
  let pending = connectionMaps.tokenPromises.get(ownerKey);
  if (!pending) {
    pending = readOnlyAccessToken(connection);
    connectionMaps.tokenPromises.set(ownerKey, pending);
  }
  return pending;
}

async function readOnlyAccessToken(connection) {
  if (connection.accessTokenExpiresAt.getTime() > Date.now() + 60_000) {
    return { accessToken: decryptGoogleToken(connection.encryptedAccessToken), refreshed: false };
  }

  const response = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: requiredEnv("GOOGLE_CLIENT_ID"),
      client_secret: requiredEnv("GOOGLE_CLIENT_SECRET"),
      refresh_token: decryptGoogleToken(connection.encryptedRefreshToken),
      grant_type: "refresh_token"
    }),
    cache: "no-store",
    signal: AbortSignal.timeout(5_000)
  });
  const data = await response.json().catch(() => null);
  if (!response.ok || !data?.access_token) {
    const error = new Error("The stored Google Drive owner connection could not be refreshed.");
    error.status = response.status;
    throw error;
  }

  // Deliberately do not update the stored access token or expiry during an audit.
  return { accessToken: data.access_token, refreshed: true };
}

async function driveGet(accessToken, path) {
  const response = await fetch("https://www.googleapis.com/drive/v3/" + path.replace(/^\/+/, ""), {
    method: "GET",
    headers: { Authorization: "Bearer " + accessToken },
    cache: "no-store",
    signal: AbortSignal.timeout(4_000)
  });
  const payload = await response.json().catch(() => null);
  if (!response.ok) {
    const message = payload && typeof payload === "object" && payload.error?.message
      ? String(payload.error.message)
      : "Google Drive read request failed.";
    const error = new Error(message.slice(0, 400));
    error.status = response.status;
    const providerErrors = Array.isArray(payload?.error?.errors) ? payload.error.errors : [];
    error.providerReason = providerErrors.find((entry) =>
      typeof entry?.reason === "string"
    )?.reason || null;
    throw error;
  }
  return payload;
}

export function parseDriveFileReference(value) {
  if (typeof value !== "string" || value.length > 4096) return null;
  let url;
  try {
    url = new URL(value.trim());
  } catch {
    return null;
  }
  const host = url.hostname.toLowerCase();
  if (host !== "drive.google.com" && host !== "docs.google.com" && host !== "drive.usercontent.google.com") {
    return null;
  }

  // My Drive folder URLs use /drive/folders/{id}; account-indexed URLs add /u/{n}.
  // Older hash-style links are accepted only in the exact #folders/{id} form.
  const folderPath = url.pathname.match(/^\/drive\/(?:u\/\d+\/)?folders\/([a-zA-Z0-9_-]{5,256})(?:\/|$)/);
  const legacyFolderHash = url.hash.match(/^#folders\/([a-zA-Z0-9_-]{5,256})(?:\/|$)/);
  const filePath = url.pathname.match(/\/(?:file|document|spreadsheets|presentation|forms)\/d\/([a-zA-Z0-9_-]{5,256})(?:\/|$)/);
  const folderId = folderPath?.[1] || legacyFolderHash?.[1] || null;
  const id = folderId || filePath?.[1] || url.searchParams.get("id");
  if (!id || !/^[a-zA-Z0-9_-]{5,256}$/.test(id)) return null;
  return { fileId: id, resourceType: folderId ? "FOLDER" : "FILE" };
}

export function diagnoseDriveFileReference(value) {
  const empty = {
    category: "EMPTY_OR_NON_TEXT",
    protocol: "NONE",
    hostClass: "NONE",
    pathClass: "NONE",
    hasIdQueryParameter: false
  };
  if (typeof value !== "string" || !value.trim()) return empty;
  if (value.length > 4096) return { ...empty, category: "URL_TOO_LONG" };

  let url;
  try {
    url = new URL(value.trim());
  } catch {
    return { ...empty, category: "INVALID_URL", protocol: "INVALID", hostClass: "UNKNOWN", pathClass: "UNKNOWN" };
  }

  const protocol = url.protocol === "https:" ? "HTTPS" : url.protocol === "http:" ? "HTTP" : "OTHER";
  const supportedHost = [
    "drive.google.com",
    "docs.google.com",
    "drive.usercontent.google.com"
  ].includes(url.hostname.toLowerCase());
  const hostClass = supportedHost ? "GOOGLE_DRIVE" : "OTHER";
  const hasIdQueryParameter = url.searchParams.has("id");
  const folderPathCandidate = url.pathname.match(/^\/drive\/(?:u\/\d+\/)?folders\/([^/]+)/);
  const legacyFolderCandidate = url.hash.match(/^#folders\/([^/]+)/);
  const rawPathMatch = url.pathname.match(/^\/(?:file|document|spreadsheets|presentation|forms)\/d\/([^/]+)/);
  const hasResourcePath =
    /^\/(?:file|document|spreadsheets|presentation|forms)\/d(?:\/|$)/.test(url.pathname) ||
    /^\/drive\/(?:u\/\d+\/)?folders(?:\/|$)/.test(url.pathname) ||
    Boolean(legacyFolderCandidate);
  const pathClass = folderPathCandidate || legacyFolderCandidate
    ? (legacyFolderCandidate ? "FOLDER_HASH" : "FOLDER_PATH")
    : rawPathMatch ? "RESOURCE_D" : "OTHER";
  const queryId = hasIdQueryParameter ? url.searchParams.get("id") : null;
  const candidateId = folderPathCandidate?.[1] || legacyFolderCandidate?.[1] || rawPathMatch?.[1] || queryId;

  let category;
  if (protocol === "OTHER") category = "UNSUPPORTED_SCHEME";
  else if (!supportedHost) category = "UNSUPPORTED_HOST";
  else if (candidateId && !/^[a-zA-Z0-9_-]{5,256}$/.test(candidateId)) category = "INVALID_FILE_ID";
  else if (candidateId) category = pathClass === "FOLDER_PATH" || pathClass === "FOLDER_HASH"
    ? "SUPPORTED_DRIVE_FOLDER_REFERENCE"
    : "SUPPORTED_DRIVE_REFERENCE";
  else if (hasIdQueryParameter || hasResourcePath) category = "MISSING_FILE_ID";
  else category = "UNSUPPORTED_GOOGLE_DRIVE_PATH";

  return { category, protocol, hostClass, pathClass, hasIdQueryParameter };
}

function pushUniqueIssue(item, code) {
  if (!item.issues.includes(code)) item.issues.push(code);
}

export function classifyDriveApiFailure(error) {
  if (error?.providerReason === "appNotAuthorizedToFile") return "APP_NOT_AUTHORIZED_TO_FILE";
  if (Number(error?.status) === 404 || error?.providerReason === "notFound") return "NOT_FOUND_OR_NO_READ_ACCESS";
  if (Number(error?.status) === 403) return "PERMISSION_DENIED";
  return "OTHER_READ_FAILURE";
}

export function getGoogleDriveAuditScanStatus(item) {
  if (
    item?.scanned === true &&
    item?.metadataRead === true &&
    item?.permissionsRead === true
  ) return "SCANNED";
  if (item?.metadataRead === true) return "PARTIAL";
  if (item?.scanAttempted === true) return "FAILED";
  return "NOT_ATTEMPTED";
}

function addReference(fileMap, reference) {
  const parsedUrl = parseDriveFileReference(reference.fileUrl);
  const fileId = reference.fileId || parsedUrl?.fileId;
  if (!fileId) return;
  let item = fileMap.get(fileId);
  if (!item) {
    item = {
      fileId,
      resourceType: reference.resourceType || parsedUrl?.resourceType || "FILE",
      references: [],
      ownerCandidates: [],
      permissionLedger: [],
      issues: [],
      metadata: null,
      permissions: [],
      scanAttempted: false,
      metadataRead: false,
      permissionsRead: false,
      readFailureCategory: null,
      scanned: false
    };
    fileMap.set(fileId, item);
  }
  item.references.push({
    source: reference.source,
    recordId: reference.recordId,
    fileName: reference.fileName || null,
    ownerRole: reference.ownerRole,
    ownerUserId: reference.ownerUserId || null,
    subjectId: reference.subjectId || null,
    activityId: reference.activityId || null,
    lmsActivityId: reference.lmsActivityId || null,
    submissionId: reference.submissionId || null
  });
  if (reference.ownerUserId) {
    const key = reference.ownerRole + ":" + reference.ownerUserId;
    if (!item.ownerCandidates.some((candidate) => candidate.key === key)) {
      item.ownerCandidates.push({
        key,
        role: reference.ownerRole,
        userId: reference.ownerUserId
      });
    }
  } else {
    pushUniqueIssue(item, "MISSING_OWNER_CONTEXT");
  }
  if ((reference.resourceType || parsedUrl?.resourceType) === "FOLDER") {
    pushUniqueIssue(item, "FOLDER_REFERENCE_REQUIRES_SEPARATE_REVIEW");
  }
  if (reference.fileId && parsedUrl && parsedUrl.fileId !== reference.fileId) {
    pushUniqueIssue(item, "DRIVE_FILE_ID_URL_MISMATCH");
  }
  if (!reference.fileId && parsedUrl) {
    pushUniqueIssue(item, "LEGACY_DRIVE_URL_WITHOUT_FILE_ID");
  }
  if (reference.storageProvider && reference.storageProvider !== "GOOGLE_DRIVE") {
    pushUniqueIssue(item, "DRIVE_FILE_ID_WITH_NON_DRIVE_STORAGE_PROVIDER");
  }
}


function addAttachmentReference(fileMap, folderMap, unresolvedReferences, row, reference) {
  const parsedUrl = parseDriveFileReference(row.fileUrl);
  const fileId = row.driveFileId || parsedUrl?.fileId;
  if (!fileId) {
    unresolvedReferences.push({
      source: reference.source,
      recordId: row.id,
      fileName: row.fileName || null,
      issue: "GOOGLE_DRIVE_ATTACHMENT_MISSING_FILE_ID",
      urlDiagnosis: diagnoseDriveFileReference(row.fileUrl)
    });
    return;
  }
  const destination = parsedUrl?.resourceType === "FOLDER" ? folderMap : fileMap;
  addReference(destination, {
    ...reference,
    fileId,
    fileUrl: row.fileUrl,
    storageProvider: row.storageProvider,
    resourceType: parsedUrl?.resourceType
  });
}

export async function readInventoryFromTransaction(tx, schoolId, maxFiles) {
    const take = Math.max(maxFiles, MAX_FOLDERS) + 1;
    const unresolvedReferences = [];
    const [
      classAttachments,
      lmsAttachments,
      submissionAttachments,
      legacyClassLinks,
      legacySubmissionLinks,
      ledgerTableCheck
    ] = await Promise.all([
      tx.classActivityAttachment.findMany({
        where: {
          OR: [
            { driveFileId: { not: null } },
            { storageProvider: "GOOGLE_DRIVE" },
            { fileUrl: { contains: "drive.google.com" } },
            { fileUrl: { contains: "docs.google.com" } },
            { fileUrl: { contains: "drive.usercontent.google.com" } }
          ],
          activity: { subject: { schoolId } }
        },
        take,
        orderBy: { id: "asc" },
        select: {
          id: true,
          driveFileId: true,
          fileUrl: true,
          fileName: true,
          storageProvider: true,
          activity: {
            select: {
              id: true,
              subject: { select: { id: true, teacherId: true } }
            }
          }
        }
      }),
      tx.lmsLessonAttachment.findMany({
        where: {
          OR: [
            { driveFileId: { not: null } },
            { storageProvider: "GOOGLE_DRIVE" },
            { fileUrl: { contains: "drive.google.com" } },
            { fileUrl: { contains: "docs.google.com" } },
            { fileUrl: { contains: "drive.usercontent.google.com" } }
          ],
          lesson: { activity: { module: { subject: { schoolId } } } }
        },
        take,
        orderBy: { id: "asc" },
        select: {
          id: true,
          driveFileId: true,
          fileUrl: true,
          fileName: true,
          storageProvider: true,
          lesson: {
            select: {
              activity: {
                select: {
                  id: true,
                  module: {
                    select: { subject: { select: { id: true, teacherId: true } } }
                  }
                }
              }
            }
          }
        }
      }),
      tx.activitySubmissionFile.findMany({
        where: {
          OR: [
            { driveFileId: { not: null } },
            { storageProvider: "GOOGLE_DRIVE" },
            { fileUrl: { contains: "drive.google.com" } },
            { fileUrl: { contains: "docs.google.com" } },
            { fileUrl: { contains: "drive.usercontent.google.com" } }
          ],
          submission: { activity: { subject: { schoolId } } }
        },
        take,
        orderBy: { id: "asc" },
        select: {
          id: true,
          driveFileId: true,
          fileUrl: true,
          fileName: true,
          storageProvider: true,
          submission: {
            select: {
              id: true,
              activity: {
                select: {
                  id: true,
                  subject: { select: { id: true, teacherId: true } }
                }
              },
              enrollment: { select: { studentUserId: true } }
            }
          }
        }
      }),
      tx.classActivity.findMany({
        where: {
          OR: [
            { materialUrl: { contains: "drive.google.com" } },
            { materialUrl: { contains: "docs.google.com" } },
            { materialUrl: { contains: "drive.usercontent.google.com" } }
          ],
          subject: { schoolId }
        },
        take,
        orderBy: { id: "asc" },
        select: {
          id: true,
          title: true,
          materialUrl: true,
          subject: { select: { id: true, teacherId: true } }
        }
      }),
      tx.activitySubmission.findMany({
        where: {
          OR: [
            { driveUrl: { contains: "drive.google.com" } },
            { driveUrl: { contains: "docs.google.com" } },
            { driveUrl: { contains: "drive.usercontent.google.com" } }
          ],
          activity: { subject: { schoolId } }
        },
        take,
        orderBy: { id: "asc" },
        select: {
          id: true,
          driveUrl: true,
          activity: {
            select: {
              id: true,
              subject: { select: { id: true, teacherId: true } }
            }
          },
          enrollment: { select: { studentUserId: true } }
        }
      }),
      tx.$queryRawUnsafe(
        'SELECT to_regclass(\'public."GoogleDriveFilePermission"\') IS NOT NULL AS "available", EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = \'public\' AND table_name = \'GoogleDriveFilePermission\' AND column_name = \'ownerGoogleSubject\') AS "hasOwnerSubject"'
      )
    ]);

    const ledgerTableAvailable = Boolean(ledgerTableCheck?.[0]?.available);
    const ledgerColumnAvailable = Boolean(ledgerTableCheck?.[0]?.hasOwnerSubject);
    const ledgerAvailable = ledgerTableAvailable && ledgerColumnAvailable;
    // The production schema may predate the optional SAGA ACL ledger. Inspect it only
    // after the table/column probe above, and use raw SQL so this module does not
    // require the not-yet-applied feature migration in the generated Prisma client.
    const ledgerRows = ledgerAvailable
      ? await tx.$queryRaw`
          SELECT
            p."id", p."fileId", p."permissionId", p."googleSubject", p."googleEmail",
            p."ownerUserId", p."ownerGoogleSubject", p."recipientUserId",
            p."entitlementKey", p."subjectId", p."activityId", p."lmsActivityId",
            p."submissionId", p."purpose", p."status", p."managedBySaga",
            ca."subjectId" AS "relationSubjectId",
            lm."classId" AS "relationLmsSubjectId",
            sa."subjectId" AS "relationSubmissionSubjectId"
          FROM "GoogleDriveFilePermission" p
          LEFT JOIN "ClassActivity" ca ON ca."id" = p."activityId"
          LEFT JOIN "LmsActivity" la ON la."id" = p."lmsActivityId"
          LEFT JOIN "LmsModule" lm ON lm."id" = la."moduleId"
          LEFT JOIN "ActivitySubmission" sub ON sub."id" = p."submissionId"
          LEFT JOIN "ClassActivity" sa ON sa."id" = sub."activityId"
          WHERE p."schoolId" = ${schoolId}
          ORDER BY p."createdAt" ASC
          LIMIT ${maxFiles * 20 + 1}
        `
      : [];

    const fileMap = new Map();
    const folderMap = new Map();
    for (const row of classAttachments) {
      addAttachmentReference(fileMap, folderMap, unresolvedReferences, row, {
        source: "CLASS_ACTIVITY_ATTACHMENT",
        fileName: row.fileName,
        ownerRole: "TEACHER",
        ownerUserId: row.activity.subject.teacherId,
        subjectId: row.activity.subject.id,
        activityId: row.activity.id
      });
    }
    for (const row of lmsAttachments) {
      const activity = row.lesson.activity;
      const subject = activity.module.subject;
      addAttachmentReference(fileMap, folderMap, unresolvedReferences, row, {
        source: "LMS_LESSON_ATTACHMENT",
        fileName: row.fileName,
        ownerRole: "TEACHER",
        ownerUserId: subject.teacherId,
        subjectId: subject.id,
        lmsActivityId: activity.id
      });
    }
    for (const row of submissionAttachments) {
      const submission = row.submission;
      addAttachmentReference(fileMap, unresolvedReferences, row, {
        source: "STUDENT_SUBMISSION_ATTACHMENT",
        fileName: row.fileName,
        ownerRole: "STUDENT",
        ownerUserId: submission.enrollment.studentUserId,
        subjectId: submission.activity.subject.id,
        activityId: submission.activity.id,
        submissionId: submission.id
      });
    }
    for (const row of legacyClassLinks) {
      const parsed = parseDriveFileReference(row.materialUrl);
      if (!parsed) {
        unresolvedReferences.push({
          source: "LEGACY_CLASS_ACTIVITY_MATERIAL_URL",
          recordId: row.id,
          fileName: row.title || null,
          issue: "LEGACY_CLASS_MATERIAL_URL_FILE_ID_UNRESOLVED",
          urlDiagnosis: diagnoseDriveFileReference(row.materialUrl)
        });
        continue;
      }
      addReference(parsed.resourceType === "FOLDER" ? folderMap : fileMap, {
        ...parsed,
        source: "LEGACY_CLASS_ACTIVITY_MATERIAL_URL",
        recordId: row.id,
        fileName: row.title,
        ownerRole: "TEACHER",
        ownerUserId: row.subject.teacherId,
        subjectId: row.subject.id,
        activityId: row.id
      });
    }
    for (const row of legacySubmissionLinks) {
      const parsed = parseDriveFileReference(row.driveUrl);
      if (!parsed) {
        unresolvedReferences.push({
          source: "LEGACY_STUDENT_SUBMISSION_DRIVE_URL",
          recordId: row.id,
          issue: "LEGACY_SUBMISSION_DRIVE_URL_FILE_ID_UNRESOLVED",
          urlDiagnosis: diagnoseDriveFileReference(row.driveUrl)
        });
        continue;
      }
      addReference(parsed.resourceType === "FOLDER" ? folderMap : fileMap, {
        ...parsed,
        source: "LEGACY_STUDENT_SUBMISSION_DRIVE_URL",
        recordId: row.id,
        ownerRole: "STUDENT",
        ownerUserId: row.enrollment.studentUserId,
        subjectId: row.activity.subject.id,
        activityId: row.activity.id,
        submissionId: row.id
      });
    }
    for (const row of ledgerRows) {
      addReference(fileMap, {
        fileId: row.fileId,
        source: "SAGA_PERMISSION_LEDGER",
        recordId: row.id,
        ownerRole: row.purpose === "CLASS_MATERIAL" ? "TEACHER" : "STUDENT",
        ownerUserId: row.ownerUserId,
        subjectId: row.subjectId,
        activityId: row.activityId,
        lmsActivityId: row.lmsActivityId,
        submissionId: row.submissionId
      });
      const item = fileMap.get(row.fileId);
      item.permissionLedger.push({
        id: row.id,
        permissionId: row.permissionId,
        googleEmail: row.googleEmail,
        ownerUserId: row.ownerUserId,
        ownerGoogleSubject: row.ownerGoogleSubject,
        recipientUserId: row.recipientUserId,
        entitlementKey: row.entitlementKey,
        subjectId: row.subjectId,
        activityId: row.activityId,
        lmsActivityId: row.lmsActivityId,
        submissionId: row.submissionId,
        purpose: row.purpose,
        status: row.status,
        managedBySaga: row.managedBySaga,
        relationSubjectId: row.relationSubjectId ?? null,
        relationLmsSubjectId: row.relationLmsSubjectId ?? null,
        relationSubmissionSubjectId: row.relationSubmissionSubjectId ?? null
      });
    }

    const teacherIds = [...new Set(
      [...fileMap.values(), ...folderMap.values()].flatMap((item) =>
        item.ownerCandidates.filter((candidate) => candidate.role === "TEACHER").map((candidate) => candidate.userId)
      )
    )];
    const studentIds = [...new Set(
      [...fileMap.values(), ...folderMap.values()].flatMap((item) =>
        item.ownerCandidates.filter((candidate) => candidate.role === "STUDENT").map((candidate) => candidate.userId)
      )
    )];

    const [teacherConnections, studentConnections] = await Promise.all([
      teacherIds.length
        ? tx.googleDriveConnection.findMany({
            where: { schoolId, teacherId: { in: teacherIds } },
            select: {
              teacherId: true,
              googleSubject: true,
              googleEmail: true,
              encryptedAccessToken: true,
              encryptedRefreshToken: true,
              accessTokenExpiresAt: true
            }
          })
        : Promise.resolve([]),
      studentIds.length
        ? tx.googleDriveStudentConnection.findMany({
            where: { schoolId, studentId: { in: studentIds } },
            select: {
              studentId: true,
              schoolId: true,
              googleSubject: true,
              googleEmail: true,
              encryptedAccessToken: true,
              encryptedRefreshToken: true,
              accessTokenExpiresAt: true
            }
          })
        : Promise.resolve([])
    ]);

    return {
      fileMap: [...fileMap.values()],
      folderMap: [...folderMap.values()],
      folderInventoryTruncated: folderMap.size > MAX_FOLDERS,
      unresolvedReferences,
      teacherConnections,
      studentConnections,
      ledgerAvailable,
      ledgerTableAvailable,
      inventoryTruncated:
        classAttachments.length > maxFiles ||
        lmsAttachments.length > maxFiles ||
        submissionAttachments.length > maxFiles ||
        legacyClassLinks.length > maxFiles ||
        legacySubmissionLinks.length > maxFiles ||
        ledgerRows.length > maxFiles * 20
    };

}

async function readInventory(prisma, schoolId, maxFiles) {
  return prisma.$transaction(async (tx) => {
    await tx.$executeRawUnsafe("SET TRANSACTION READ ONLY");
    return readInventoryFromTransaction(tx, schoolId, maxFiles);
  }, { maxWait: 5_000, timeout: 15_000 });
}


async function listAllPermissions(accessToken, fileId) {
  const permissions = [];
  let pageToken = null;
  let pages = 0;
  do {
    const params = new URLSearchParams({
      supportsAllDrives: "true",
      pageSize: String(PERMISSION_PAGE_SIZE),
      fields: "nextPageToken,permissions(id,type,role,emailAddress,domain,allowFileDiscovery,deleted,permissionDetails(inherited,inheritedFrom,permissionType,role))"
    });
    if (pageToken) params.set("pageToken", pageToken);
    const path = "files/" + encodeURIComponent(fileId) + "/permissions?" + params.toString();
    const page = await driveGet(accessToken, path);
    permissions.push(...(Array.isArray(page.permissions) ? page.permissions : []));
    pageToken = page.nextPageToken || null;
    pages += 1;
  } while (pageToken && pages < MAX_PERMISSION_PAGES);

  return { permissions, truncated: Boolean(pageToken), pages };
}

async function auditOneFile(item, connectionMaps) {
  const candidates = item.ownerCandidates;
  if (candidates.length === 0) {
    pushUniqueIssue(item, "MISSING_OWNER_CONTEXT");
    return item;
  }
  if (candidates.length > 1) {
    pushUniqueIssue(item, "AMBIGUOUS_OWNER_CONTEXT");
    return item;
  }

  const owner = candidates[0];
  const connection = owner.role === "TEACHER"
    ? connectionMaps.teachers.get(owner.userId)
    : connectionMaps.students.get(owner.userId);
  if (!connection) {
    pushUniqueIssue(item, "OWNER_DRIVE_CONNECTION_MISSING");
    return item;
  }

  item.owner = {
    role: owner.role,
    userId: owner.userId,
    googleEmail: connection.googleEmail,
  };

  for (const row of item.permissionLedger) {
    if (row.ownerUserId !== owner.userId || row.ownerGoogleSubject !== connection.googleSubject) {
      pushUniqueIssue(item, "LEDGER_OWNER_METADATA_MISMATCH");
    }
    if (row.purpose === "CLASS_MATERIAL" && !row.activityId && !row.lmsActivityId) {
      pushUniqueIssue(item, "LEDGER_MISSING_CLASS_ACTIVITY_RELATIONSHIP");
    }
    if (row.activityId && !row.relationSubjectId) {
      pushUniqueIssue(item, "LEDGER_CLASS_ACTIVITY_RELATIONSHIP_MISSING");
    }
    if (row.lmsActivityId && !row.relationLmsSubjectId) {
      pushUniqueIssue(item, "LEDGER_LMS_ACTIVITY_RELATIONSHIP_MISSING");
    }
    if (row.purpose === "STUDENT_SUBMISSION" && !row.submissionId) {
      pushUniqueIssue(item, "LEDGER_MISSING_SUBMISSION_RELATIONSHIP");
    }
    if (row.submissionId && !row.relationSubmissionSubjectId) {
      pushUniqueIssue(item, "LEDGER_SUBMISSION_RELATIONSHIP_MISSING");
    }
    const relatedSubjectId =
      row.purpose === "STUDENT_SUBMISSION"
        ? row.relationSubmissionSubjectId
        : row.activityId
          ? row.relationSubjectId
          : row.relationLmsSubjectId;
    if (relatedSubjectId && relatedSubjectId !== row.subjectId) {
      pushUniqueIssue(item, "LEDGER_CLASS_RELATIONSHIP_MISMATCH");
    }
    if (["ACTIVE", "FAILED"].includes(row.status) && !row.permissionId) {
      pushUniqueIssue(item, "LEDGER_PERMISSION_ID_MISSING");
    }
  }

  let token;
  try {
    token = await readOnlyAccessTokenForOwner(connection, owner.key, connectionMaps);
    item.tokenRefreshedInMemory = token.refreshed;
  } catch {
    pushUniqueIssue(item, "OWNER_GOOGLE_TOKEN_UNAVAILABLE");
    return item;
  }

  let metadata;
  try {
    const params = new URLSearchParams({
      supportsAllDrives: "true",
      fields: "id,name,mimeType,driveId,shared,size,md5Checksum,sha256Checksum,owners(emailAddress)"
    });
    item.scanAttempted = true;
    metadata = await driveGet(
      token.accessToken,
      "files/" + encodeURIComponent(item.fileId) + "?" + params.toString()
    );
    item.metadata = {
      id: metadata.id,
      name: metadata.name || null,
      mimeType: metadata.mimeType || null,
      driveId: metadata.driveId || null,
      shared: Boolean(metadata.shared),
      size: metadata.size ?? null,
      md5Checksum: metadata.md5Checksum || null,
      sha256Checksum: metadata.sha256Checksum || null,
      ownerEmails: (metadata.owners || []).map((ownerRecord) => ownerRecord.emailAddress).filter(Boolean)
    };
    item.metadataRead = true;
    if (metadata.id !== item.fileId) pushUniqueIssue(item, "DRIVE_FILE_ID_MISMATCH");
    if (metadata.driveId) pushUniqueIssue(item, "SHARED_DRIVE_FILE_REQUIRES_REVIEW");
    const ownerEmails = item.metadata.ownerEmails.map((email) => email.toLowerCase());
    if (ownerEmails.length === 0 && !metadata.driveId) {
      pushUniqueIssue(item, "DRIVE_FILE_OWNER_METADATA_MISSING");
    }
    if (ownerEmails.length && !ownerEmails.includes(connection.googleEmail.toLowerCase())) {
      pushUniqueIssue(item, "DRIVE_FILE_OWNER_EMAIL_MISMATCH");
    }
  } catch (error) {
    pushUniqueIssue(item, "DRIVE_RESOURCE_METADATA_READ_FAILED");
    item.readFailureCategory = classifyDriveApiFailure(error);
    item.error = String(error.message || "Drive resource metadata read failed.").slice(0, 300);
    return item;
  }

  let permissionResult;
  try {
    permissionResult = await listAllPermissions(token.accessToken, item.fileId);
    item.permissions = permissionResult.permissions.map((permission) => ({
      id: permission.id || null,
      type: permission.type || null,
      role: permission.role || null,
      emailAddress: permission.emailAddress || null,
      domain: permission.domain || null,
      allowFileDiscovery: permission.allowFileDiscovery ?? null,
      deleted: Boolean(permission.deleted),
      inherited: (permission.permissionDetails || []).some((detail) =>
        detail.inherited === true || Boolean(detail.inheritedFrom)
      ),
      permissionDetails: (permission.permissionDetails || []).map((detail) => ({
        inherited: detail.inherited ?? null,
        inheritedFrom: detail.inheritedFrom || null,
        permissionType: detail.permissionType || null,
        role: detail.role || null
      }))
    }));
    if (permissionResult.truncated) pushUniqueIssue(item, "PERMISSION_LIST_TRUNCATED");
    if (item.permissions.some((permission) => permission.type === "anyone" && !permission.inherited)) {
      pushUniqueIssue(item, "DIRECT_PUBLIC_PERMISSION");
    }
    if (item.permissions.some((permission) => permission.type === "anyone" && permission.inherited)) {
      pushUniqueIssue(item, "INHERITED_PUBLIC_PERMISSION");
    }
    if (item.permissions.some((permission) => permission.type === "domain")) {
      pushUniqueIssue(item, "DOMAIN_WIDE_PERMISSION");
    }
    if (item.permissions.some((permission) => permission.inherited)) {
      pushUniqueIssue(item, "INHERITED_PERMISSION_PRESENT");
    }

    const permissionsById = new Map(item.permissions.filter((permission) => permission.id).map((permission) => [permission.id, permission]));
    for (const row of item.permissionLedger) {
      if (row.status === "REVOKED" && row.managedBySaga && row.permissionId && permissionsById.has(row.permissionId)) {
        pushUniqueIssue(item, "LEDGER_REVOKED_PERMISSION_STILL_PRESENT");
      }
    }

    const ledgerPermissionIds = new Set(
      item.permissionLedger.filter((row) => row.permissionId).map((row) => row.permissionId)
    );
    for (const row of item.permissionLedger) {
      if (!["ACTIVE", "FAILED"].includes(row.status) || !row.permissionId) continue;
      const providerPermission = item.permissions.find((permission) => permission.id === row.permissionId);
      if (!providerPermission) {
        pushUniqueIssue(item, "LEDGER_PERMISSION_NOT_FOUND_IN_DRIVE");
      } else if (
        providerPermission.type !== "user" ||
        providerPermission.role !== "reader" ||
        (providerPermission.emailAddress || "").trim().toLowerCase() !== row.googleEmail.trim().toLowerCase()
      ) {
        pushUniqueIssue(item, "LEDGER_PERMISSION_METADATA_MISMATCH");
      }
    }
    if (item.permissions.some((permission) =>
      permission.type === "user" &&
      permission.role !== "owner" &&
      !permission.inherited &&
      permission.id &&
      !ledgerPermissionIds.has(permission.id)
    )) {
      pushUniqueIssue(item, "UNTRACKED_DIRECT_USER_PERMISSION");
    }
    item.permissionsRead = permissionResult.truncated !== true;
  } catch (error) {
    pushUniqueIssue(item, "DRIVE_RESOURCE_PERMISSION_LIST_READ_FAILED");
    item.readFailureCategory = classifyDriveApiFailure(error);
    item.error = String(error.message || "Drive resource permission list read failed.").slice(0, 300);
  }

  item.scanned = item.metadataRead === true && item.permissionsRead === true;
  return item;
}

async function mapWithConcurrency(items, concurrency, callback) {
  const output = new Array(items.length);
  let nextIndex = 0;
  const workers = Array.from({ length: Math.min(concurrency, items.length) }, async () => {
    while (true) {
      const index = nextIndex++;
      if (index >= items.length) return;
      try {
        output[index] = await callback(items[index]);
      } catch (error) {
        const item = items[index];
        pushUniqueIssue(item, "AUDIT_ITEM_UNEXPECTED_ERROR");
        if (item.scanAttempted && !item.readFailureCategory) {
          item.readFailureCategory = classifyDriveApiFailure(error);
        }
        item.error = String(error.message || "Unexpected audit failure.").slice(0, 300);
        output[index] = item;
      }
    }
  });
  await Promise.all(workers);
  return output;
}



export async function runGoogleDrivePermissionAuditFromInventory(inventory, schoolId, rawMaxFiles = 6) {
  if (typeof schoolId !== "string" || !schoolId.trim() || schoolId.length > 100) {
    throw new Error("A valid school ID is required.");
  }
  if (!Number.isInteger(rawMaxFiles) || rawMaxFiles < 1 || rawMaxFiles > MAX_FILES) {
    throw new Error("The requested audit limit is invalid.");
  }

  const connectionMaps = {
    teachers: new Map(inventory.teacherConnections.map((connection) => [connection.teacherId, connection])),
    students: new Map(inventory.studentConnections.map((connection) => [connection.studentId, connection])),
    tokenPromises: new Map()
  };
  const allItems = inventory.fileMap.sort((a, b) => a.fileId.localeCompare(b.fileId));
  const allFolders = inventory.folderMap.sort((a, b) => a.fileId.localeCompare(b.fileId));
  const itemsToScan = allItems.slice(0, rawMaxFiles);
  const foldersToScan = allFolders.slice(0, MAX_FOLDERS);
  // Scan files and folders in one queue so their combined Drive concurrency never exceeds two.
  const auditedResources = await mapWithConcurrency(
    [...itemsToScan, ...foldersToScan],
    API_CONCURRENCY,
    (item) => auditOneFile(item, connectionMaps)
  );
  const audited = auditedResources.slice(0, itemsToScan.length);
  const auditedFolders = auditedResources.slice(itemsToScan.length);

  const countIssue = (code) => audited.filter((item) => item.issues.includes(code)).length;
  const countFolderIssue = (code) => auditedFolders.filter((item) => item.issues.includes(code)).length;
  const countStatus = (items, status) => items.filter((item) => getGoogleDriveAuditScanStatus(item) === status).length;
  const countAttempted = (items) => items.filter((item) => item.scanAttempted === true).length;
  const makeSafeReportItems = (items) => items.map((item) => ({
    ...item,
    permissionLedger: item.permissionLedger.map((row) => {
      const safeRow = { ...row };
      delete safeRow.ownerGoogleSubject;
      return safeRow;
    })
  }));
  const reportItems = makeSafeReportItems(audited);
  const reportFolders = makeSafeReportItems(auditedFolders);
    const report = {
      auditVersion: 2,
      generatedAt: new Date().toISOString(),
      schoolId,
      readOnly: true,
      guarantees: {
        databaseTransaction: "READ ONLY",
        drivePermissionRequests: "GET only",
        oauthRefresh: "in-memory only; access token refresh is not persisted",
        noPermissionCreateUpdateOrDelete: true
      },
      limits: {
        maxFiles: rawMaxFiles,
        maxFolders: MAX_FOLDERS,
        apiConcurrency: API_CONCURRENCY,
        permissionPageSize: PERMISSION_PAGE_SIZE,
        maxPermissionPagesPerFile: MAX_PERMISSION_PAGES
      },
      inventory: {
        sourceRecords:
          inventory.fileMap.reduce((sum, item) => sum + item.references.length, 0) +
          inventory.folderMap.reduce((sum, item) => sum + item.references.length, 0) +
          inventory.unresolvedReferences.length,
        unresolvedDriveReferences: inventory.unresolvedReferences.length,
        distinctDriveFileIds: allItems.length,
        attemptedDriveFileIds: countAttempted(audited),
        scannedSuccessfullyDriveFileIds: countStatus(audited, "SCANNED"),
        partiallyScannedDriveFileIds: countStatus(audited, "PARTIAL"),
        failedToScanDriveFileIds: countStatus(audited, "FAILED"),
        notAttemptedDriveFileIds: Math.max(0, allItems.length - countAttempted(audited)),
        distinctDriveFolderIds: allFolders.length,
        attemptedDriveFolderIds: countAttempted(auditedFolders),
        scannedSuccessfullyDriveFolderIds: countStatus(auditedFolders, "SCANNED"),
        partiallyScannedDriveFolderIds: countStatus(auditedFolders, "PARTIAL"),
        failedToScanDriveFolderIds: countStatus(auditedFolders, "FAILED"),
        notAttemptedDriveFolderIds: Math.max(0, allFolders.length - countAttempted(auditedFolders)),
        folderInventoryTruncated: inventory.folderInventoryTruncated,
        truncated: inventory.inventoryTruncated || inventory.folderInventoryTruncated ||
          allItems.length > rawMaxFiles || allFolders.length > MAX_FOLDERS,
        permissionLedgerAvailable: inventory.ledgerAvailable,
        permissionLedgerTablePresent: inventory.ledgerTableAvailable,
        permissionLedgerSchemaIncomplete: inventory.ledgerTableAvailable && !inventory.ledgerAvailable
      },
      findings: {
        directPublicPermissions: countIssue("DIRECT_PUBLIC_PERMISSION"),
        inheritedPublicPermissions: countIssue("INHERITED_PUBLIC_PERMISSION"),
        domainWidePermissions: countIssue("DOMAIN_WIDE_PERMISSION"),
        inheritedPermissions: countIssue("INHERITED_PERMISSION_PRESENT"),
        driveReferencesMissingFileId: inventory.unresolvedReferences.length,
        ownerConnectionMissing: countIssue("OWNER_DRIVE_CONNECTION_MISSING"),
        sharedDriveFiles: countIssue("SHARED_DRIVE_FILE_REQUIRES_REVIEW"),
        ownerTokenUnavailable: countIssue("OWNER_GOOGLE_TOKEN_UNAVAILABLE"),
        ownerMetadataMismatch: countIssue("DRIVE_FILE_OWNER_EMAIL_MISMATCH"),
        ownerMetadataMissing: countIssue("DRIVE_FILE_OWNER_METADATA_MISSING"),
        ambiguousOwnerContext: countIssue("AMBIGUOUS_OWNER_CONTEXT"),
        ledgerMetadataMismatch: countIssue("LEDGER_PERMISSION_METADATA_MISMATCH"),
        ledgerRevokedPermissionStillPresent: countIssue("LEDGER_REVOKED_PERMISSION_STILL_PRESENT"),
        ledgerRelationshipProblems:
          countIssue("LEDGER_MISSING_CLASS_ACTIVITY_RELATIONSHIP") +
          countIssue("LEDGER_MISSING_SUBMISSION_RELATIONSHIP") +
          countIssue("LEDGER_CLASS_ACTIVITY_RELATIONSHIP_MISSING") +
          countIssue("LEDGER_LMS_ACTIVITY_RELATIONSHIP_MISSING") +
          countIssue("LEDGER_SUBMISSION_RELATIONSHIP_MISSING") +
          countIssue("LEDGER_CLASS_RELATIONSHIP_MISMATCH"),
        fileReadFailures:
          countIssue("DRIVE_RESOURCE_METADATA_READ_FAILED") +
          countIssue("DRIVE_RESOURCE_PERMISSION_LIST_READ_FAILED"),
        folderDirectPublicPermissions: countFolderIssue("DIRECT_PUBLIC_PERMISSION"),
        folderInheritedPublicPermissions: countFolderIssue("INHERITED_PUBLIC_PERMISSION"),
        folderDomainWidePermissions: countFolderIssue("DOMAIN_WIDE_PERMISSION"),
        folderInheritedPermissions: countFolderIssue("INHERITED_PERMISSION_PRESENT"),
        folderReadFailures:
          countFolderIssue("DRIVE_RESOURCE_METADATA_READ_FAILED") +
          countFolderIssue("DRIVE_RESOURCE_PERMISSION_LIST_READ_FAILED")
      },
      items: reportItems,
      folders: reportFolders,
      unresolvedReferences: inventory.unresolvedReferences,
      coverage: {
        currentOAuthScope: "Existing drive.file connection only; no new or broader Google OAuth scope is requested by this audit.",
        scopeLimitation: "Google may deny metadata/permission reads for legacy files that were not created or opened through the SAGA Drive integration. Such files remain unreadable findings and require owner-side review or a separately approved consent design.",
        included: [
          "ClassActivityAttachment Drive IDs and Drive URLs",
          "LmsLessonAttachment Drive IDs and Drive URLs",
          "ActivitySubmissionFile Drive IDs and Drive URLs",
          "ClassActivity.materialUrl legacy Drive URLs",
          "ActivitySubmission.driveUrl legacy Drive URLs",
          "Up to two explicitly referenced Google Drive folders, inspected separately from the six-file scan cap",
          "SAGA GoogleDriveFilePermission ledger when the table and ownerGoogleSubject column are present"
        ],
        notIncluded: [
          "Drive URLs embedded inside ActivitySubmission.files JSON",
          "Drive URLs embedded in lesson HTML/body content",
          "Drive files and folders not referenced by the selected school records",
          "Recursive enumeration of folder contents or unrelated folders"
        ]
      }
    };

  return report;
}

export async function runGoogleDrivePermissionAudit(prisma, schoolId, rawMaxFiles = 6) {
  if (typeof schoolId !== "string" || !schoolId.trim() || schoolId.length > 100) {
    throw new Error("A valid school ID is required.");
  }
  if (!Number.isInteger(rawMaxFiles) || rawMaxFiles < 1 || rawMaxFiles > MAX_FILES) {
    throw new Error("The requested audit limit is invalid.");
  }
  const inventory = await readInventory(prisma, schoolId, rawMaxFiles);
  return runGoogleDrivePermissionAuditFromInventory(inventory, schoolId, rawMaxFiles);
}
