import { DeleteObjectCommand } from "@aws-sdk/client-s3";
import { Prisma } from "@/generated/prisma/client";
import { prisma } from "@/lib/prisma";
import { getR2Client, getR2StorageLocation } from "@/lib/r2";

export type R2UploadPurpose =
  | "STUDENT_SUBMISSION"
  | "TEACHER_ACTIVITY_ATTACHMENT"
  | "LMS_LESSON_ATTACHMENT"
  | "QUIZ_RESPONSE_ATTACHMENT"
  | "CLASS_CHAT_ATTACHMENT"
  | "CONTENT_IMAGE";

const CLEANUP_GRACE_MS = 24 * 60 * 60 * 1000;
const RETRY_DELAY_MS = 6 * 60 * 60 * 1000;
const STALE_DELETE_LEASE_MS = 15 * 60 * 1000;

export class R2UploadIntentError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "R2UploadIntentError";
  }
}

type R2UploadIdentity = {
  schoolId: string;
  actorId: string;
  purpose: R2UploadPurpose;
  scopeId: string;
  contextId?: string | null;
};

type R2UploadDescriptor = {
  fileKey: string;
  fileSize: number;
  mimeType: string;
};

export async function createR2UploadIntent(input: R2UploadIdentity & {
  fileKey: string;
  fileName: string;
  mimeType: string;
  fileSize: number;
  expiresInSeconds: number;
}) {
  if (!Number.isSafeInteger(input.fileSize) || input.fileSize <= 0) {
    throw new R2UploadIntentError("The upload byte count is invalid.");
  }
  if (!Number.isInteger(input.expiresInSeconds) || input.expiresInSeconds < 60 || input.expiresInSeconds > 15 * 60) {
    throw new R2UploadIntentError("The signed upload validity is outside the permitted window.");
  }
  const location = getR2StorageLocation();
  const issuedAt = new Date();
  const uploadExpiresAt = new Date(issuedAt.getTime() + input.expiresInSeconds * 1000);
  const cleanupAfter = new Date(uploadExpiresAt.getTime() + CLEANUP_GRACE_MS);
  const fileName = input.fileName.slice(0, 180);
  const expectedBytes = BigInt(input.fileSize);
  const data = {
    schoolId: input.schoolId,
    actorId: input.actorId,
    purpose: input.purpose,
    scopeId: input.scopeId,
    contextId: input.contextId ?? null,
    bucketName: location.bucketName,
    storageEndpoint: location.endpoint,
    fileKey: input.fileKey,
    fileName,
    expectedMimeType: input.mimeType,
    expectedBytes,
    status: "PENDING",
    uploadExpiresAt,
    cleanupAfter
  } as const;

  try {
    return await prisma.r2UploadIntent.create({
      data,
      select: { id: true, fileKey: true, cleanupAfter: true }
    });
  } catch (cause) {
    // Content Canvas keys are deterministic for a client image ID. If a request
    // is safely retried while the original intent is still pending, refresh its
    // expiry only when every owner/context/object attribute is identical.
    const existing = await prisma.r2UploadIntent.findUnique({
      where: { fileKey: input.fileKey }
    });
    if (!existing) throw cause;

    const matchesSameUpload = existing.status === "PENDING" &&
      !existing.isLegacy &&
      existing.schoolId === input.schoolId &&
      existing.actorId === input.actorId &&
      existing.purpose === input.purpose &&
      existing.scopeId === input.scopeId &&
      (existing.contextId ?? null) === (input.contextId ?? null) &&
      existing.bucketName === location.bucketName &&
      existing.storageEndpoint === location.endpoint &&
      existing.fileName === fileName &&
      existing.expectedMimeType === input.mimeType &&
      existing.expectedBytes === expectedBytes;
    if (!matchesSameUpload) {
      throw new R2UploadIntentError("This upload reference is already in use or belongs to another upload.");
    }

    const refreshed = await prisma.r2UploadIntent.updateMany({
      where: {
        id: existing.id,
        status: "PENDING",
        isLegacy: false,
        schoolId: input.schoolId,
        actorId: input.actorId,
        purpose: input.purpose,
        scopeId: input.scopeId,
        contextId: input.contextId ?? null,
        bucketName: location.bucketName,
        storageEndpoint: location.endpoint,
        fileName,
        expectedMimeType: input.mimeType,
        expectedBytes
      },
      data: { uploadExpiresAt, cleanupAfter, lastError: null }
    });
    if (refreshed.count !== 1) {
      throw new R2UploadIntentError("This upload is no longer pending. Request a new upload reference.");
    }
    return prisma.r2UploadIntent.findUniqueOrThrow({
      where: { id: existing.id },
      select: { id: true, fileKey: true, cleanupAfter: true }
    });
  }
}

/** Atomically bind verified upload objects to the database save transaction. */
export async function commitR2UploadIntents(
  tx: Prisma.TransactionClient,
  identity: R2UploadIdentity,
  uploads: R2UploadDescriptor[]
) {
  const unique = new Map(uploads.map(upload => [upload.fileKey, upload]));
  const keys = [...unique.keys()];
  if (!keys.length) return;
  const location = getR2StorageLocation();
  const now = new Date();

  await tx.$queryRaw(Prisma.sql`
    SELECT "id" FROM "R2UploadIntent"
    WHERE "fileKey" IN (${Prisma.join(keys)})
    ORDER BY "id" FOR UPDATE
  `);

  const intents = await tx.r2UploadIntent.findMany({ where: { fileKey: { in: keys } } });
  if (intents.length !== keys.length) {
    throw new R2UploadIntentError("An upload is not registered. Upload the file again before saving.");
  }

  for (const upload of unique.values()) {
    const intent = intents.find(item => item.fileKey === upload.fileKey);
    if (!intent || (intent.status !== "PENDING" && intent.status !== "COMMITTED")) {
      throw new R2UploadIntentError("This upload is no longer available. Upload the file again.");
    }
    if (intent.status === "PENDING" && intent.cleanupAfter && intent.cleanupAfter <= now) {
      throw new R2UploadIntentError("This upload has expired. Upload the file again.");
    }
    if ((intent.schoolId && intent.schoolId !== identity.schoolId) ||
        (intent.actorId && intent.actorId !== identity.actorId) ||
        intent.purpose !== identity.purpose ||
        (intent.scopeId && intent.scopeId !== identity.scopeId) ||
        (!intent.isLegacy && (intent.contextId ?? null) !== (identity.contextId ?? null))) {
      throw new R2UploadIntentError("This upload does not belong to the current account and class.");
    }
    if (intent.expectedBytes > 0n && intent.expectedBytes !== BigInt(upload.fileSize)) {
      throw new R2UploadIntentError("The uploaded file size does not match its upload authorization.");
    }
    if (intent.expectedMimeType && intent.expectedMimeType !== upload.mimeType) {
      throw new R2UploadIntentError("The uploaded file type does not match its upload authorization.");
    }
    if (!intent.isLegacy && (intent.bucketName !== location.bucketName || intent.storageEndpoint !== location.endpoint)) {
      throw new R2UploadIntentError("The storage destination changed. Upload the file again.");
    }
  }

  for (const intent of intents) {
    if (intent.status === "PENDING") {
      await tx.r2UploadIntent.update({
        where: { id: intent.id },
        data: { status: "COMMITTED", committedAt: now, lastError: null }
      });
    } else if (intent.isLegacy && (!intent.schoolId || !intent.actorId || !intent.scopeId)) {
      await tx.r2UploadIntent.update({
        where: { id: intent.id },
        data: {
          schoolId: intent.schoolId ?? identity.schoolId,
          actorId: intent.actorId ?? identity.actorId,
          scopeId: intent.scopeId ?? identity.scopeId,
          committedAt: intent.committedAt ?? now
        }
      });
    }
  }
}

export async function scheduleR2UploadIntentDeletion(fileKeys: Iterable<string>) {
  const keys = [...new Set([...fileKeys].filter(key => typeof key === "string" && key.length > 0))];
  if (!keys.length) return 0;
  const now = new Date();
  const minimumCleanupAfter = new Date(now.getTime() + CLEANUP_GRACE_MS);
  return prisma.$executeRaw(Prisma.sql`
    UPDATE "R2UploadIntent"
    SET
      "status" = 'DELETE_PENDING',
      "cleanupAfter" = GREATEST(
        COALESCE("cleanupAfter", ${minimumCleanupAfter}),
        COALESCE("uploadExpiresAt" + INTERVAL '24 hours', ${minimumCleanupAfter})
      ),
      "lastError" = NULL,
      "updatedAt" = ${now}
    WHERE "fileKey" IN (${Prisma.join(keys)})
      AND "status" IN ('PENDING', 'COMMITTED', 'DELETE_PENDING')
  `);
}

async function isR2ObjectReferenced(tx: Prisma.TransactionClient, fileKey: string) {
  const [
    legacySubmission, submissionAttachment, classActivityAttachment,
    lessonAttachment, classChatMessage, quizResponseJson, legacySubmissionJson
  ] = await Promise.all([
    tx.activitySubmission.findFirst({ where: { fileKey }, select: { id: true } }),
    tx.activitySubmissionFile.findFirst({ where: { fileKey }, select: { id: true } }),
    tx.classActivityAttachment.findFirst({ where: { fileKey }, select: { id: true } }),
    tx.lmsLessonAttachment.findFirst({ where: { fileKey }, select: { id: true } }),
    tx.classChatMessage.findFirst({ where: { fileKey }, select: { id: true } }),
    tx.$queryRaw<Array<{ found: boolean }>>(Prisma.sql`
      SELECT EXISTS (
        SELECT 1 FROM "LmsQuizResponse"
        WHERE "studentAnswerJson" @> jsonb_build_object(
          'attachments', jsonb_build_array(jsonb_build_object('fileKey', ${fileKey}))
        )
      ) AS found
    `),
    tx.$queryRaw<Array<{ found: boolean }>>(Prisma.sql`
      SELECT EXISTS (
        SELECT 1 FROM "ActivitySubmission"
        WHERE "files" @> jsonb_build_array(jsonb_build_object('fileKey', ${fileKey}))
      ) AS found
    `)
  ]);
  return Boolean(
    legacySubmission || submissionAttachment || classActivityAttachment ||
    lessonAttachment || classChatMessage || quizResponseJson[0]?.found ||
    legacySubmissionJson[0]?.found
  );
}

type ClaimedIntent =
  | { kind: "delete"; id: string; fileKey: string; bucketName: string }
  | { kind: "referenced" | "not_ready" | "manual_review" | "missing" };

async function claimR2IntentForDeletion(id: string, now: Date): Promise<ClaimedIntent> {
  return prisma.$transaction(async tx => {
    await tx.$queryRaw(Prisma.sql`SELECT "id" FROM "R2UploadIntent" WHERE "id" = ${id} FOR UPDATE`);
    const intent = await tx.r2UploadIntent.findUnique({ where: { id } });
    if (!intent) return { kind: "missing" } as const;

    const eligibleStatus = intent.status === "PENDING" || intent.status === "DELETE_PENDING" ||
      (intent.status === "DELETING" && intent.deletingAt !== null &&
        intent.deletingAt.getTime() <= now.getTime() - STALE_DELETE_LEASE_MS);
    if (!eligibleStatus) return { kind: "not_ready" } as const;
    if (intent.status !== "DELETING" && (!intent.cleanupAfter || intent.cleanupAfter > now)) {
      return { kind: "not_ready" } as const;
    }

    if (await isR2ObjectReferenced(tx, intent.fileKey)) {
      await tx.r2UploadIntent.update({
        where: { id: intent.id },
        data: {
          status: "COMMITTED", committedAt: intent.committedAt ?? now,
          cleanupAfter: null, lastCheckedAt: now, lastError: null
        }
      });
      return { kind: "referenced" } as const;
    }

    if (!intent.bucketName || !intent.storageEndpoint || intent.isLegacy) {
      await tx.r2UploadIntent.update({
        where: { id: intent.id },
        data: {
          status: "MANUAL_REVIEW",
          lastCheckedAt: now,
          lastError: "Legacy storage destination is not pinned; automatic deletion is disabled."
        }
      });
      return { kind: "manual_review" } as const;
    }

    const location = getR2StorageLocation();
    if (intent.bucketName !== location.bucketName || intent.storageEndpoint !== location.endpoint) {
      await tx.r2UploadIntent.update({
        where: { id: intent.id },
        data: {
          status: "MANUAL_REVIEW",
          lastCheckedAt: now,
          lastError: "The active R2 endpoint or bucket differs from the upload destination; automatic deletion is disabled."
        }
      });
      return { kind: "manual_review" } as const;
    }

    await tx.r2UploadIntent.update({
      where: { id: intent.id },
      data: {
        status: "DELETING", deletingAt: now, lastCheckedAt: now,
        deleteAttempts: { increment: 1 }, lastError: null
      }
    });
    return { kind: "delete", id: intent.id, fileKey: intent.fileKey, bucketName: intent.bucketName } as const;
  });
}

async function executeClaimedR2Delete(intent: Extract<ClaimedIntent, { kind: "delete" }>) {
  try {
    await getR2Client().send(new DeleteObjectCommand({ Bucket: intent.bucketName, Key: intent.fileKey }));
    await prisma.r2UploadIntent.update({
      where: { id: intent.id },
      data: { status: "DELETED", deletedAt: new Date(), deletingAt: null, cleanupAfter: null, lastError: null }
    });
    return true;
  } catch (cause) {
    const message = cause instanceof Error ? cause.message.slice(0, 450) : "R2 object deletion failed.";
    await prisma.r2UploadIntent.update({
      where: { id: intent.id },
      data: {
        status: "DELETE_PENDING", deletingAt: null,
        cleanupAfter: new Date(Date.now() + RETRY_DELAY_MS), lastError: message
      }
    });
    return false;
  }
}

/** Queue explicit discards only after the full presigned PUT expiry + grace window. */
export async function discardR2UploadIntent(input: {
  fileKey: string; actorId: string; schoolId: string;
  purpose: R2UploadPurpose; scopeId: string; contextId?: string | null;
}) {
  const intent = await prisma.r2UploadIntent.findUnique({
    where: { fileKey },
    select: { id: true, actorId: true, schoolId: true, purpose: true, scopeId: true, contextId: true }
  });
  if (!intent || intent.actorId !== input.actorId || intent.schoolId !== input.schoolId ||
      intent.purpose !== input.purpose || intent.scopeId !== input.scopeId ||
      (intent.contextId ?? null) !== (input.contextId ?? null)) {
    return { status: "not-found" as const };
  }
  const scheduled = await scheduleR2UploadIntentDeletion([fileKey]);
  return scheduled ? { status: "scheduled" as const } : { status: "not-pending" as const };
}

export async function reconcileR2UploadIntents(options: { apply?: boolean; limit?: number } = {}) {
  const apply = options.apply === true;
  const limit = Math.max(1, Math.min(5, Math.floor(options.limit ?? 5)));
  const now = new Date();
  const candidates = await prisma.r2UploadIntent.findMany({
    where: {
      OR: [
        { status: { in: ["PENDING", "DELETE_PENDING"] }, cleanupAfter: { lte: now } },
        { status: "DELETING", deletingAt: { lte: new Date(now.getTime() - STALE_DELETE_LEASE_MS) } }
      ]
    },
    orderBy: [{ cleanupAfter: "asc" }, { createdAt: "asc" }],
    take: limit,
    select: { id: true, fileKey: true, bucketName: true, storageEndpoint: true }
  });

  const summary = { dryRun: !apply, examined: candidates.length, referenced: 0, eligible: 0, deleted: 0, deferred: 0, manualReview: 0 };
  for (const candidate of candidates) {
    if (!apply) {
      const [referenced] = await prisma.$transaction(tx => isR2ObjectReferenced(tx, candidate.fileKey));
      if (referenced) summary.referenced++;
      else if (!candidate.bucketName || !candidate.storageEndpoint) summary.manualReview++;
      else {
        const location = getR2StorageLocation();
        if (candidate.bucketName !== location.bucketName || candidate.storageEndpoint !== location.endpoint) summary.manualReview++;
        else summary.eligible++;
      }
      continue;
    }

    const claimed = await claimR2IntentForDeletion(candidate.id, now);
    if (claimed.kind === "referenced") { summary.referenced++; continue; }
    if (claimed.kind === "manual_review") { summary.manualReview++; continue; }
    if (claimed.kind !== "delete") { summary.deferred++; continue; }
    if (await executeClaimedR2Delete(claimed)) summary.deleted++;
    else summary.deferred++;
  }
  return summary;
}
