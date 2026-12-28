import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import { NextResponse } from "next/server";
import bcrypt from "bcryptjs";
import { z } from "zod";
import {
  InvalidRequestBodyError,
  RequestBodyTooLargeError,
  readJsonBodyLimited
} from "@/lib/request-body";
import type { Prisma } from "@/generated/prisma/client";
import { configuredTenantManagerEmail, requireSchoolAdmin } from "@/lib/auth";
import { checkAuthThrottle } from "@/lib/rate-limit";
import {
  SchoolPrincipalContextError,
  TenantManagerContextError,
  withSchoolPrincipalContextTransaction,
  withTenantManagerContextTransaction
} from "@/lib/tenant-context";
import { googleDriveAccessTokenInMemory, googleDriveRequest } from "@/lib/google-drive";
import {
  InvalidRequestBodyError,
  RequestBodyTooLargeError,
  readJsonBodyLimited
} from "@/lib/request-body";
import {
  ensureGoogleDriveDirectReaderPermission,
  findPreviouslyManagedDrivePermissionIds,
  recordGoogleDrivePermissionFailure,
  recordGoogleDrivePermissionGrant
} from "@/lib/google-drive-permissions";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 30;

const SCHOOL_ID = "school_fcu";
const MAX_PILOT_FILES = 6;
const SELECTOR_TTL_MS = 30 * 60 * 1000;
const PILOT_GRANT_BODY_LIMIT = 8_192;

const pilotSchema = z.object({
  attachmentId: z.string().trim().min(5).max(128),
  selectionTokens: z.array(z.string().min(20).max(2048)).length(2)
    .refine((items) => new Set(items).size === 2, "Choose two different students."),
  currentPassword: z.string().min(1).max(100),
  confirmed: z.literal(true)
}).strict();

function response(body: unknown, status = 200) {
  return NextResponse.json(body, {
    status,
    headers: {
      "Cache-Control": "private, no-store, max-age=0",
      Pragma: "no-cache",
      "X-Content-Type-Options": "nosniff"
    }
  });
}

function jsonError(message: string, status: number) {
  return response({ error: message }, status);
}

function authSecret() {
  const value = process.env.AUTH_SECRET?.trim();
  if (!value || value.length < 32) throw new Error("Authentication signing key is unavailable.");
  return value;
}

function selectorKey() {
  return createHash("sha256").update(authSecret()).digest();
}

function createSelectionToken(administratorId: string, subjectId: string, enrollmentId: string) {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", selectorKey(), iv);
  const payload = Buffer.from(JSON.stringify({
    schoolId: SCHOOL_ID,
    administratorId,
    subjectId,
    enrollmentId,
    expiresAt: Date.now() + SELECTOR_TTL_MS
  }));
  const ciphertext = Buffer.concat([cipher.update(payload), cipher.final()]);
  return [
    iv.toString("base64url"),
    ciphertext.toString("base64url"),
    cipher.getAuthTag().toString("base64url")
  ].join(".");
}

function readSelectionToken(token: string, expectedAdministratorId: string, expectedSubjectId: string) {
  const [ivPart, ciphertextPart, tagPart, extra] = token.split(".");
  if (!ivPart || !ciphertextPart || !tagPart || extra) return null;
  try {
    const iv = Buffer.from(ivPart, "base64url");
    const ciphertext = Buffer.from(ciphertextPart, "base64url");
    const tag = Buffer.from(tagPart, "base64url");
    if (iv.length !== 12 || !ciphertext.length || tag.length !== 16) return null;
    const decipher = createDecipheriv("aes-256-gcm", selectorKey(), iv);
    decipher.setAuthTag(tag);
    const plaintext = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
    const parsed = JSON.parse(plaintext.toString("utf8")) as {
      schoolId?: string;
      administratorId?: string;
      subjectId?: string;
      enrollmentId?: string;
      expiresAt?: number;
    };
    if (
      parsed.schoolId !== SCHOOL_ID ||
      parsed.administratorId !== expectedAdministratorId ||
      parsed.subjectId !== expectedSubjectId ||
      typeof parsed.enrollmentId !== "string" ||
      parsed.enrollmentId.length < 5 ||
      typeof parsed.expiresAt !== "number" ||
      parsed.expiresAt < Date.now()
    ) return null;
    return parsed.enrollmentId;
  } catch {
    return null;
  }
}

function normalizeEmail(value: string) {
  return value.trim().toLowerCase();
}

function maskEmail(value: string | null | undefined) {
  if (!value || !value.includes("@")) return null;
  const [local, domain] = value.split("@");
  return (local.slice(0, 1) || "*") + "***@" + domain;
}

function isVerifiedFcuIdentity(
  student: {
    schoolId: string;
    role: string;
    disabledAt: Date | null;
    googleIdentity: {
      schoolId: string;
      googleSubject: string;
      googleEmail: string;
      emailVerifiedAt: Date;
    } | null;
  } | null
) {
  const identity = student?.googleIdentity;
  return Boolean(
    student &&
    student.schoolId === SCHOOL_ID &&
    student.role === "STUDENT" &&
    !student.disabledAt &&
    identity &&
    identity.schoolId === SCHOOL_ID &&
    identity.googleSubject.trim() &&
    identity.googleEmail.trim() &&
    identity.emailVerifiedAt
  );
}

function activityIsAvailable(now: Date) {
  return {
    status: "OPEN" as const,
    AND: [
      { OR: [{ publishAt: null }, { publishAt: { lte: now } }] },
      { OR: [{ availableAt: null }, { availableAt: { lte: now } }] }
    ],
    subject: {
      schoolId: SCHOOL_ID,
      teacher: { is: { schoolId: SCHOOL_ID, role: "TEACHER" as const, disabledAt: null } }
    }
  };
}

type SchoolAdminSession = NonNullable<Awaited<ReturnType<typeof requireSchoolAdmin>>>;

async function lockLegacyPilotSchool(transaction: Prisma.TransactionClient): Promise<void> {
  const schools = await transaction.$queryRaw<Array<{ id: string }>>`
    SELECT "id"
    FROM "School"
    WHERE "id" = ${SCHOOL_ID}
    FOR SHARE
  `;
  if (schools.length !== 1) throw new Error("SCHOOL_NOT_FOUND");
}

async function readLegacyPilotSnapshot(transaction: Prisma.TransactionClient) {
  const now = new Date();
  const attachments = await transaction.classActivityAttachment.findMany({
    where: {
      storageProvider: "GOOGLE_DRIVE",
      driveFileId: { not: null },
      mimeType: "application/pdf",
      activity: activityIsAvailable(now)
    },
    select: {
      id: true,
      driveFileId: true,
      fileName: true,
      fileSize: true,
      mimeType: true,
      activity: {
        select: {
          id: true,
          title: true,
          subjectId: true,
          subject: {
            select: {
              id: true,
              code: true,
              title: true,
              teacher: {
                select: {
                  googleDriveConnections: {
                    where: { schoolId: SCHOOL_ID },
                    select: { googleEmail: true },
                    take: 1
                  }
                }
              }
            }
          }
        }
      }
    },
    orderBy: { createdAt: "asc" },
    take: 100
  });

  const seenFileIds = new Set<string>();
  const selected = [];
  for (const row of attachments) {
    const fileId = row.driveFileId;
    if (!fileId) continue;
    if (!seenFileIds.has(fileId)) {
      if (seenFileIds.size >= MAX_PILOT_FILES) continue;
      seenFileIds.add(fileId);
    }
    // Keep every class/activity entitlement for each of the six audited files.
    selected.push(row);
  }

  const subjectIds = [...new Set(selected.map(row => row.activity.subjectId))];
  const enrollments = subjectIds.length
    ? await transaction.enrollment.findMany({
        where: {
          subjectId: { in: subjectIds },
          subject: {
            schoolId: SCHOOL_ID,
            teacher: { is: { schoolId: SCHOOL_ID, role: "TEACHER", disabledAt: null } }
          }
        },
        select: {
          id: true,
          subjectId: true,
          studentName: true,
          studentNumber: true,
          studentUserId: true,
          student: {
            select: {
              schoolId: true,
              role: true,
              disabledAt: true,
              googleIdentity: {
                select: {
                  schoolId: true,
                  googleSubject: true,
                  googleEmail: true,
                  emailVerifiedAt: true
                }
              }
            }
          }
        },
        orderBy: [{ subjectId: "asc" }, { studentName: "asc" }],
        take: 1000
      })
    : [];

  return { attachments: selected, enrollments };
}

async function withLegacyPilotReadTransaction<TResult>(
  user: SchoolAdminSession,
  operation: (transaction: Prisma.TransactionClient) => Promise<TResult>
): Promise<TResult> {
  if (user.isTenantManager) {
    return withTenantManagerContextTransaction(
      { id: user.id, email: user.email, schoolId: user.schoolId },
      configuredTenantManagerEmail(),
      async transaction => {
        await lockLegacyPilotSchool(transaction);
        return operation(transaction);
      }
    );
  }

  return withSchoolPrincipalContextTransaction(
    { id: user.id, schoolId: SCHOOL_ID, role: "TEACHER", isDemo: user.isDemo },
    async transaction => {
      const actor = await transaction.user.findFirst({
        where: {
          id: user.id,
          schoolId: SCHOOL_ID,
          email: user.email,
          role: "TEACHER",
          isSchoolAdmin: true,
          disabledAt: null,
          emailVerifiedAt: { not: null }
        },
        select: { id: true }
      });
      if (!actor) throw new Error("SCHOOL_ADMIN_ACCESS_REVOKED");
      return operation(transaction);
    }
  );
}

type PilotGrantInput = z.infer<typeof pilotSchema>;

type PilotGrantConnection = {
  id: string;
  googleSubject: string;
  googleEmail: string;
  encryptedAccessToken: string;
  encryptedRefreshToken: string;
  accessTokenExpiresAt: Date;
};

type PilotGrantSubject = {
  id: string;
  schoolId: string;
  teacherId: string;
  teacher: {
    id: string;
    schoolId: string;
    role: string;
    disabledAt: Date | null;
  };
};

type PilotGrantAttachment = {
  id: string;
  driveFileId: string;
  fileName: string;
  mimeType: string;
  activity: {
    id: string;
    title: string;
    subjectId: string;
    subject: PilotGrantSubject;
  };
};

type PilotGrantStudent = {
  id: string;
  studentName: string;
  studentUserId: string | null;
  student: {
    id: string;
    schoolId: string;
    role: string;
    disabledAt: Date | null;
    googleIdentity: {
      schoolId: string;
      googleSubject: string;
      googleEmail: string;
      emailVerifiedAt: Date;
    } | null;
  } | null;
};

type PilotGrantSnapshot = {
  attachment: PilotGrantAttachment;
  subject: PilotGrantSubject;
  connection: PilotGrantConnection;
  enrollmentRows: PilotGrantStudent[];
};

async function withLegacyPilotGrantTransaction<TResult>(
  user: SchoolAdminSession,
  currentPassword: string,
  operation: (transaction: Prisma.TransactionClient) => Promise<TResult>
): Promise<TResult> {
  if (user.isTenantManager) {
    return withTenantManagerContextTransaction(
      { id: user.id, email: user.email, schoolId: user.schoolId },
      configuredTenantManagerEmail(),
      async transaction => {
        await lockLegacyPilotSchool(transaction);
        const actor = await transaction.user.findFirst({
          where: {
            id: user.id,
            schoolId: user.schoolId,
            email: user.email,
            role: "TEACHER",
            disabledAt: null,
            emailVerifiedAt: { not: null }
          },
          select: { passwordHash: true }
        });
        if (!actor || !(await bcrypt.compare(currentPassword, actor.passwordHash))) {
          throw new Error("INVALID_CURRENT_PASSWORD");
        }
        return operation(transaction);
      }
    );
  }

  return withSchoolPrincipalContextTransaction(
    { id: user.id, schoolId: SCHOOL_ID, role: "TEACHER", isDemo: user.isDemo },
    async transaction => {
      const actor = await transaction.user.findFirst({
        where: {
          id: user.id,
          schoolId: SCHOOL_ID,
          email: user.email,
          role: "TEACHER",
          isSchoolAdmin: true,
          disabledAt: null,
          emailVerifiedAt: { not: null }
        },
        select: { passwordHash: true }
      });
      if (!actor || !(await bcrypt.compare(currentPassword, actor.passwordHash))) {
        throw new Error("INVALID_CURRENT_PASSWORD");
      }
      return operation(transaction);
    }
  );
}

async function readPilotGrantSnapshot(
  transaction: Prisma.TransactionClient,
  user: SchoolAdminSession,
  input: PilotGrantInput,
  stagePending: boolean
): Promise<PilotGrantSnapshot> {
  const lockedAttachments = await transaction.$queryRaw<Array<{ id: string }>>`
    SELECT caa."id"
    FROM "ClassActivityAttachment" caa
    INNER JOIN "ClassActivity" ca ON ca."id" = caa."activityId"
    INNER JOIN "Subject" s ON s."id" = ca."subjectId"
    INNER JOIN "User" teacher ON teacher."id" = s."teacherId" AND teacher."schoolId" = s."schoolId"
    WHERE caa."id" = ${input.attachmentId}
      AND caa."storageProvider" = 'GOOGLE_DRIVE'
      AND caa."driveFileId" IS NOT NULL
      AND caa."mimeType" = 'application/pdf'
      AND ca."status" = 'OPEN'
      AND (ca."publishAt" IS NULL OR ca."publishAt" <= NOW())
      AND (ca."availableAt" IS NULL OR ca."availableAt" <= NOW())
      AND s."schoolId" = ${SCHOOL_ID}
      AND teacher."role" = 'TEACHER'
      AND teacher."disabledAt" IS NULL
    FOR SHARE OF caa, ca, s, teacher
  `;
  if (lockedAttachments.length !== 1) throw new Error("PILOT_ATTACHMENT_NOT_AVAILABLE");

  const attachments = await transaction.classActivityAttachment.findMany({
    where: {
      id: input.attachmentId,
      storageProvider: "GOOGLE_DRIVE",
      driveFileId: { not: null },
      mimeType: "application/pdf",
      activity: activityIsAvailable(new Date())
    },
    select: {
      id: true,
      driveFileId: true,
      fileName: true,
      mimeType: true,
      activity: {
        select: {
          id: true,
          title: true,
          subjectId: true,
          subject: {
            select: {
              id: true,
              schoolId: true,
              teacherId: true,
              teacher: {
                select: {
                  id: true,
                  schoolId: true,
                  role: true,
                  disabledAt: true
                }
              }
            }
          }
        }
      }
    },
    take: 1
  });
  const attachment = attachments[0];
  const driveFileId = attachment?.driveFileId;
  if (!attachment || !driveFileId) throw new Error("PILOT_ATTACHMENT_NOT_AVAILABLE");

  const subject = attachment.activity.subject;
  const owner = subject.teacher;
  if (
    subject.schoolId !== SCHOOL_ID ||
    subject.teacherId !== owner.id ||
    owner.schoolId !== SCHOOL_ID ||
    owner.role !== "TEACHER" ||
    owner.disabledAt
  ) throw new Error("PILOT_OWNER_CONNECTION_UNAVAILABLE");

  // Read and lock the exact owner connection in one statement so token and
  // identity fields are from the row protected by FOR SHARE.
  const connectionRows = await transaction.$queryRaw<PilotGrantConnection[]>`
    SELECT "id", "googleSubject", "googleEmail", "encryptedAccessToken",
           "encryptedRefreshToken", "accessTokenExpiresAt"
    FROM "GoogleDriveConnection"
    WHERE "schoolId" = ${SCHOOL_ID}
      AND "teacherId" = ${owner.id}
      AND "googleSubject" IS NOT NULL
      AND "googleEmail" IS NOT NULL
    LIMIT 1
    FOR SHARE
  `;
  const connection = connectionRows[0];
  if (!connection) throw new Error("PILOT_OWNER_CONNECTION_UNAVAILABLE");
  const snapshotAttachment: PilotGrantAttachment = { ...attachment, driveFileId };

  const enrollmentIds = input.selectionTokens
    .map(token => readSelectionToken(token, user.id, subject.id))
    .filter((id): id is string => Boolean(id));
  if (enrollmentIds.length !== 2 || new Set(enrollmentIds).size !== 2) {
    throw new Error("PILOT_STUDENT_SELECTION_INVALID");
  }

  const lockedEnrollments = await transaction.$queryRaw<Array<{ id: string }>>`
    SELECT e."id"
    FROM "Enrollment" e
    INNER JOIN "User" student ON student."id" = e."studentUserId"
    INNER JOIN "GoogleIdentity" identity ON identity."userId" = student."id"
    WHERE (e."id" = ${enrollmentIds[0]} OR e."id" = ${enrollmentIds[1]})
      AND e."subjectId" = ${subject.id}
      AND e."studentUserId" IS NOT NULL
      AND student."schoolId" = ${SCHOOL_ID}
      AND student."role" = 'STUDENT'
      AND student."disabledAt" IS NULL
      AND identity."schoolId" = ${SCHOOL_ID}
      AND identity."emailVerifiedAt" IS NOT NULL
    ORDER BY e."id"
    FOR SHARE OF e, student, identity
  `;
  if (lockedEnrollments.length !== 2) throw new Error("PILOT_STUDENT_SELECTION_INVALID");

  const enrollmentRows = await transaction.enrollment.findMany({
    where: {
      id: { in: enrollmentIds },
      subjectId: subject.id,
      studentUserId: { not: null },
      student: {
        is: {
          schoolId: SCHOOL_ID,
          role: "STUDENT",
          disabledAt: null,
          googleIdentity: {
            is: { schoolId: SCHOOL_ID, emailVerifiedAt: { not: null } }
          }
        }
      }
    },
    select: {
      id: true,
      studentName: true,
      studentUserId: true,
      student: {
        select: {
          id: true,
          schoolId: true,
          role: true,
          disabledAt: true,
          googleIdentity: {
            select: {
              schoolId: true,
              googleSubject: true,
              googleEmail: true,
              emailVerifiedAt: true
            }
          }
        }
      }
    }
  });
  if (
    enrollmentRows.length !== 2 ||
    enrollmentRows.some(row => !row.studentUserId || !isVerifiedFcuIdentity(row.student))
  ) throw new Error("PILOT_STUDENT_IDENTITIES_NOT_READY");

  const identities = enrollmentRows.map(row => row.student!.googleIdentity!);
  if (
    new Set(identities.map(identity => identity.googleSubject)).size !== 2 ||
    new Set(identities.map(identity => normalizeEmail(identity.googleEmail))).size !== 2
  ) throw new Error("PILOT_STUDENT_IDENTITIES_NOT_DISTINCT");

  if (stagePending) {
    const entitlementKey = "class-activity:" + attachment.activity.id;
    for (const row of enrollmentRows) {
      const identity = row.student!.googleIdentity!;
      const unique = {
        schoolId_fileId_googleSubject_entitlementKey: {
          schoolId: SCHOOL_ID,
          fileId: driveFileId,
          googleSubject: identity.googleSubject,
          entitlementKey
        }
      };
      await transaction.googleDriveFilePermission.upsert({
        where: unique,
        create: {
          schoolId: SCHOOL_ID,
          fileId: driveFileId,
          googleSubject: identity.googleSubject,
          googleEmail: normalizeEmail(identity.googleEmail),
          entitlementKey,
          ownerUserId: subject.teacherId,
          ownerGoogleSubject: connection.googleSubject,
          recipientUserId: row.studentUserId!,
          subjectId: subject.id,
          activityId: attachment.activity.id,
          purpose: "CLASS_MATERIAL",
          status: "PENDING",
          managedBySaga: false
        },
        update: {
          googleEmail: normalizeEmail(identity.googleEmail),
          ownerUserId: subject.teacherId,
          ownerGoogleSubject: connection.googleSubject,
          recipientUserId: row.studentUserId!,
          subjectId: subject.id,
          activityId: attachment.activity.id,
          purpose: "CLASS_MATERIAL",
          status: "PENDING",
          lastError: null
        }
      });
    }
  }

  return {
    attachment: snapshotAttachment,
    subject,
    connection,
    enrollmentRows
  };
}

export async function GET(request: Request) {
  const origin = request.headers.get("origin");
  if (origin && origin !== new URL(request.url).origin) {
    return jsonError("This request must come from the SAGA Portal origin.", 403);
  }

  const user = await requireSchoolAdmin(SCHOOL_ID);
  if (!user) return jsonError("FCU school administrator access is required.", 403);

  const throttle = await checkAuthThrottle(
    request,
    "google-drive-legacy-pilot-candidates:" + user.id,
    6,
    15 * 60 * 1000,
    "identity"
  );
  if (!throttle.allowed) {
    return jsonError("The pilot candidate lookup limit has been reached. Try again in 15 minutes.", 429);
  }

  try {
    const snapshot = await withLegacyPilotReadTransaction(
      user,
      transaction => readLegacyPilotSnapshot(transaction)
    );
    const rowsBySubject = new Map<string, typeof snapshot.enrollments>();
    for (const row of snapshot.enrollments) {
      const list = rowsBySubject.get(row.subjectId) ?? [];
      list.push(row);
      rowsBySubject.set(row.subjectId, list);
    }

    const candidates = snapshot.attachments.map(row => {
      const ownerEmail = row.activity.subject.teacher.googleDriveConnections[0]?.googleEmail ?? null;
      const students = (rowsBySubject.get(row.activity.subjectId) ?? []).map(enrollment => {
        const eligible = Boolean(enrollment.studentUserId && isVerifiedFcuIdentity(enrollment.student));
        const status = !enrollment.studentUserId
          ? "NO_SAGA_ACCOUNT"
          : !enrollment.student || enrollment.student.schoolId !== SCHOOL_ID || enrollment.student.role !== "STUDENT" || enrollment.student.disabledAt
            ? "ACCOUNT_UNAVAILABLE"
            : !enrollment.student.googleIdentity
              ? "GOOGLE_IDENTITY_NOT_LINKED"
              : !isVerifiedFcuIdentity(enrollment.student)
                ? "GOOGLE_IDENTITY_NOT_VERIFIED_FOR_FCU"
                : "READY";
        return {
          selectionToken: eligible ? createSelectionToken(user.id, row.activity.subjectId, enrollment.id) : null,
          displayName: enrollment.studentName,
          studentNumber: enrollment.studentNumber,
          maskedGoogleEmail: eligible ? maskEmail(enrollment.student?.googleIdentity?.googleEmail) : null,
          status,
          eligible
        };
      });

      const subjectLabel = [row.activity.subject.code, row.activity.subject.title].filter(Boolean).join(" — ");
      return {
        attachmentId: row.id,
        fileName: row.fileName,
        mimeType: row.mimeType,
        sizeBytes: Number(row.fileSize),
        activityTitle: row.activity.title,
        classLabel: subjectLabel || "FCU class",
        ownerDriveConnected: Boolean(ownerEmail),
        maskedOwnerGoogleEmail: maskEmail(ownerEmail),
        eligibleStudentCount: students.filter(student => student.eligible).length,
        students
      };
    });

    return response({
      generatedAt: new Date().toISOString(),
      databaseTransaction: "VALIDATED TENANT TRANSACTION — READ-ONLY DATA QUERIES",
      driveApiRequests: 0,
      noPermissionChanges: true,
      maximumDistinctFiles: MAX_PILOT_FILES,
      candidates
    });
  } catch (error) {
    if (error instanceof TenantManagerContextError ||
        error instanceof SchoolPrincipalContextError ||
        (error instanceof Error && error.message === "SCHOOL_ADMIN_ACCESS_REVOKED")) {
      return jsonError("FCU school administrator access is no longer valid. Refresh the page and sign in again.", 403);
    }
    if (error instanceof Error && error.message === "SCHOOL_NOT_FOUND") {
      return jsonError("FCU school workspace not found.", 404);
    }
    console.error("FCU Google Drive legacy pilot candidate lookup failed", {
      errorName: error instanceof Error ? error.name : "UnknownError"
    });
    return jsonError("The pilot candidate list could not be loaded. No Drive permissions were changed.", 500);
  }
}

export async function POST(request: Request) {
  const origin = request.headers.get("origin");
  if (!origin || origin !== new URL(request.url).origin) {
    return jsonError("This request must come from the SAGA Portal origin.", 403);
  }
  if (!request.headers.get("content-type")?.toLowerCase().includes("application/json")) {
    return jsonError("A JSON request is required.", 415);
  }

  const user = await requireSchoolAdmin(SCHOOL_ID);
  if (!user) return jsonError("FCU school administrator access is required.", 403);

  const throttle = await checkAuthThrottle(
    request,
    "google-drive-legacy-pilot-grant:" + user.id,
    2,
    15 * 60 * 1000,
    "identity"
  );
  if (!throttle.allowed) {
    return jsonError("The grant-only pilot limit has been reached. Try again in 15 minutes.", 429);
  }

  let body: unknown;
  try {
    body = await readJsonBodyLimited(request, PILOT_GRANT_BODY_LIMIT);
  } catch (error) {
    if (error instanceof RequestBodyTooLargeError) {
      return jsonError("Request body exceeds the 8 KiB limit.", 413);
    }
    if (error instanceof InvalidRequestBodyError) {
      return jsonError("A valid JSON request is required.", 400);
    }
    throw error;
  }
  const parsed = pilotSchema.safeParse(body);
  if (!parsed.success) {
    return jsonError("Select one class-activity attachment, exactly two different eligible students, enter your current SAGA password, and confirm the grant-only action.", 400);
  }

  const currentPassword = parsed.data.currentPassword;
  try {
    const firstSnapshot = await withLegacyPilotGrantTransaction(
      user,
      currentPassword,
      transaction => readPilotGrantSnapshot(transaction, user, parsed.data, false)
    );

    const accessToken = await googleDriveAccessTokenInMemory(firstSnapshot.connection);
    const fileId = firstSnapshot.attachment.driveFileId;
    const metadata = await googleDriveRequest<{
      id?: string;
      mimeType?: string;
      owners?: Array<{ emailAddress?: string }>;
      appProperties?: Record<string, string>;
    }>(
      accessToken,
      "files/" + encodeURIComponent(fileId) + "?fields=id,mimeType,owners(emailAddress),appProperties"
    );

    const ownerEmails = (metadata.owners ?? []).map(ownerRecord => normalizeEmail(ownerRecord.emailAddress ?? ""));
    if (
      metadata.id !== fileId ||
      metadata.mimeType !== "application/pdf" ||
      !ownerEmails.includes(normalizeEmail(firstSnapshot.connection.googleEmail))
    ) {
      return jsonError("The connected teacher Google account could not be verified as the PDF owner. No permission was granted.", 409);
    }

    const properties = metadata.appProperties ?? {};
    const hasSagaOwnershipMarker = Boolean(properties.sagaSchoolId || properties.sagaClassId || properties.sagaTeacherId || properties.sagaPurpose);
    if (
      hasSagaOwnershipMarker &&
      (
        (properties.sagaSchoolId && properties.sagaSchoolId !== SCHOOL_ID) ||
        (properties.sagaClassId && properties.sagaClassId !== firstSnapshot.subject.id) ||
        (properties.sagaTeacherId && properties.sagaTeacherId !== firstSnapshot.subject.teacherId) ||
        (properties.sagaPurpose && properties.sagaPurpose !== "class-activity-material")
      )
    ) {
      return jsonError("The PDF contains SAGA ownership metadata that conflicts with this class. No permission was granted.", 409);
    }

    // Revalidate the acting administrator, owner connection, attachment and both
    // student identities immediately before staging the two explicit grant intents.
    const grantSnapshot = await withLegacyPilotGrantTransaction(
      user,
      currentPassword,
      transaction => readPilotGrantSnapshot(transaction, user, parsed.data, true)
    );
    const sameStudents = firstSnapshot.enrollmentRows.every(first => {
      const current = grantSnapshot.enrollmentRows.find(row => row.id === first.id);
      return current?.studentUserId === first.studentUserId &&
        current?.student?.googleIdentity?.googleSubject === first.student?.googleIdentity?.googleSubject &&
        normalizeEmail(current?.student?.googleIdentity?.googleEmail ?? "") === normalizeEmail(first.student?.googleIdentity?.googleEmail ?? "");
    });
    if (
      grantSnapshot.attachment.driveFileId !== fileId ||
      grantSnapshot.subject.id !== firstSnapshot.subject.id ||
      grantSnapshot.connection.id !== firstSnapshot.connection.id ||
      grantSnapshot.connection.googleSubject !== firstSnapshot.connection.googleSubject ||
      normalizeEmail(grantSnapshot.connection.googleEmail) !== normalizeEmail(firstSnapshot.connection.googleEmail) ||
      !sameStudents
    ) {
      return jsonError("The FCU class, owner connection, or selected student identities changed. Reload the candidate list before retrying.", 409);
    }

    const grantAccessToken = await googleDriveAccessTokenInMemory(grantSnapshot.connection);
    const results: Array<{
      displayName: string;
      status: "SAGA_MANAGED_ACCESS" | "EXTERNAL_DIRECT_ACCESS" | "FAILED";
    }> = [];

    for (const row of grantSnapshot.enrollmentRows) {
      const identity = row.student!.googleIdentity!;
      const ledgerInput = {
        schoolId: SCHOOL_ID,
        fileId,
        ownerUserId: grantSnapshot.subject.teacherId,
        ownerGoogleSubject: grantSnapshot.connection.googleSubject,
        recipientUserId: row.studentUserId!,
        recipientGoogleSubject: identity.googleSubject,
        recipientGoogleEmail: identity.googleEmail,
        subjectId: grantSnapshot.subject.id,
        activityId: grantSnapshot.attachment.activity.id,
        purpose: "CLASS_MATERIAL" as const
      };
      try {
        // Google Drive is touched only after the administrator, attachment,
        // owner connection and student identities have been revalidated.
        const permission = await ensureGoogleDriveDirectReaderPermission(
          grantAccessToken,
          fileId,
          identity.googleEmail
        );
        const ledgerRecord = await withLegacyPilotGrantTransaction(
          user,
          currentPassword,
          async transaction => {
            const previousManagedIds = await findPreviouslyManagedDrivePermissionIds(
              transaction,
              ledgerInput
            );
            return recordGoogleDrivePermissionGrant(
              transaction,
              ledgerInput,
              permission,
              previousManagedIds
            );
          }
        );
        results.push({
          displayName: row.studentName,
          status: ledgerRecord.managedBySaga ? "SAGA_MANAGED_ACCESS" : "EXTERNAL_DIRECT_ACCESS"
        });
      } catch (error) {
        try {
          await withLegacyPilotGrantTransaction(user, currentPassword, transaction =>
            recordGoogleDrivePermissionFailure(
              transaction,
              ledgerInput,
              "Google Drive reader permission could not be provisioned."
            )
          );
        } catch {
          // A failed ledger update leaves the pre-created PENDING intent visible.
        }
        results.push({ displayName: row.studentName, status: "FAILED" });
      }
    }

    const sagaManagedAccess = results.filter(item => item.status === "SAGA_MANAGED_ACCESS").length;
    const externalDirectAccess = results.filter(item => item.status === "EXTERNAL_DIRECT_ACCESS").length;
    const failed = results.filter(item => item.status === "FAILED").length;
    let auditRecorded = true;
    try {
      await withLegacyPilotGrantTransaction(user, currentPassword, transaction =>
        transaction.auditEvent.create({
          data: {
            actorId: user.id,
            entity: "google_drive_legacy_pilot",
            entityId: grantSnapshot.attachment.activity.id,
            action: "FCU class-material grant-only pilot: " + sagaManagedAccess + " SAGA-managed, " + externalDirectAccess + " external direct, " + failed + " failed"
          }
        })
      );
    } catch (error) {
      auditRecorded = false;
      console.error("FCU Google Drive legacy pilot audit event could not be saved", {
        errorName: error instanceof Error ? error.name : "UnknownError"
      });
    }

    return response({
      completedAt: new Date().toISOString(),
      activityTitle: grantSnapshot.attachment.activity.title,
      fileName: grantSnapshot.attachment.fileName,
      results,
      counts: { sagaManagedAccess, externalDirectAccess, failed },
      auditRecorded,
      publicPermissionRemovalAllowed: false,
      permissionRevocations: 0
    });
  } catch (error) {
    if (error instanceof TenantManagerContextError ||
        error instanceof SchoolPrincipalContextError ||
        (error instanceof Error && (
          error.message === "SCHOOL_ADMIN_ACCESS_REVOKED" ||
          error.message === "INVALID_CURRENT_PASSWORD"
        ))) {
      return jsonError(
        error instanceof Error && error.message === "INVALID_CURRENT_PASSWORD"
          ? "Your current SAGA password is incorrect."
          : "FCU school administrator access is no longer valid. Refresh the page and sign in again.",
        error instanceof Error && error.message === "INVALID_CURRENT_PASSWORD" ? 401 : 403
      );
    }
    if (error instanceof Error && error.message === "SCHOOL_NOT_FOUND") {
      return jsonError("FCU school workspace not found.", 404);
    }
    if (error instanceof Error && error.message === "PILOT_ATTACHMENT_NOT_AVAILABLE") {
      return jsonError("This attachment is no longer an available FCU class-activity Drive file. Refresh the candidate list.", 404);
    }
    if (error instanceof Error && error.message === "PILOT_OWNER_CONNECTION_UNAVAILABLE") {
      return jsonError("The original FCU teacher Drive connection is unavailable. No permission was granted.", 409);
    }
    if (error instanceof Error && error.message === "PILOT_STUDENT_SELECTION_INVALID") {
      return jsonError("The student selection has expired or does not belong to this class. Reload the pilot candidates.", 409);
    }
    if (error instanceof Error && error.message === "PILOT_STUDENT_IDENTITIES_NOT_READY") {
      return jsonError("Both selected roster entries must still be active FCU student accounts with verified FCU Google identities. No Drive permission was granted.", 409);
    }
    if (error instanceof Error && error.message === "PILOT_STUDENT_IDENTITIES_NOT_DISTINCT") {
      return jsonError("The two selected roster entries must have distinct verified Google accounts. No Drive permission was granted.", 409);
    }
    console.error("FCU Google Drive legacy grant-only pilot failed", {
      errorName: error instanceof Error ? error.name : "UnknownError"
    });
    return jsonError("The grant-only pilot could not be completed. Check its pending permission-ledger entries before retrying; no existing permissions were revoked.", 500);
  }
}
