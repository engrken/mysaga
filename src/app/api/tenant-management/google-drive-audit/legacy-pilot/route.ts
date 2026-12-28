import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import { NextResponse } from "next/server";
import bcrypt from "bcryptjs";
import { z } from "zod";
import type { Prisma } from "@/generated/prisma/client";
import { configuredTenantManagerEmail, getSession, requireSchoolAdmin } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { checkAuthThrottle } from "@/lib/rate-limit";
import {
  SchoolPrincipalContextError,
  TenantManagerContextError,
  withSchoolPrincipalContextTransaction,
  withTenantManagerContextTransaction
} from "@/lib/tenant-context";
import { googleDriveAccessToken, googleDriveRequest } from "@/lib/google-drive";
import { grantGoogleDriveFileReaderAccess } from "@/lib/google-drive-permissions";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 30;

const SCHOOL_ID = "school_fcu";
const MAX_PILOT_FILES = 6;
const SELECTOR_TTL_MS = 30 * 60 * 1000;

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

function isAllowedAdministrator(user: Awaited<ReturnType<typeof getSession>>) {
  return Boolean(
    user &&
    user.role === "TEACHER" &&
    (user.isTenantManager || (user.isSchoolAdmin && user.schoolId === SCHOOL_ID))
  );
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

  const user = await getSession();
  if (!user || !isAllowedAdministrator(user)) {
    return jsonError("FCU school administrator access is required.", 403);
  }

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

  const parsed = pilotSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return jsonError("Select one class-activity attachment, exactly two different eligible students, enter your current SAGA password, and confirm the grant-only action.", 400);
  }

  const credentials = await prisma.user.findFirst({
    where: { id: user.id, schoolId: user.schoolId, role: "TEACHER", disabledAt: null },
    select: { passwordHash: true }
  });
  if (!credentials || !(await bcrypt.compare(parsed.data.currentPassword, credentials.passwordHash))) {
    return jsonError("Your current SAGA password is incorrect.", 401);
  }

  try {
    const now = new Date();
    const attachment = await prisma.classActivityAttachment.findFirst({
      where: {
        id: parsed.data.attachmentId,
        storageProvider: "GOOGLE_DRIVE",
        driveFileId: { not: null },
        activity: activityIsAvailable(now)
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
                    googleDriveConnections: {
                      where: { schoolId: SCHOOL_ID },
                      select: {
                        id: true,
                        googleSubject: true,
                        googleEmail: true,
                        encryptedAccessToken: true,
                        encryptedRefreshToken: true,
                        accessTokenExpiresAt: true
                      },
                      take: 1
                    }
                  }
                }
              }
            }
          }
        }
      }
    });

    if (!attachment || !attachment.driveFileId) {
      return jsonError("This attachment is no longer an available FCU class-activity Drive file. Refresh the candidate list.", 404);
    }

    const subject = attachment.activity.subject;
    const owner = subject.teacher;
    const connection = owner.googleDriveConnections[0];
    if (
      subject.schoolId !== SCHOOL_ID ||
      subject.teacherId !== owner.id ||
      !connection ||
      !connection.googleSubject ||
      !connection.googleEmail
    ) {
      return jsonError("The original FCU teacher Drive connection is unavailable. No permission was granted.", 409);
    }
    if (attachment.mimeType !== "application/pdf") {
      return jsonError("The pilot is limited to the existing PDF class materials identified in the FCU audit.", 422);
    }

    const enrollmentIds = parsed.data.selectionTokens
      .map((token) => readSelectionToken(token, user.id, subject.id))
      .filter((id): id is string => Boolean(id));
    if (enrollmentIds.length !== 2 || new Set(enrollmentIds).size !== 2) {
      return jsonError("The student selection has expired or does not belong to this class. Reload the pilot candidates.", 409);
    }

    const enrollmentRows = await prisma.enrollment.findMany({
      where: {
        id: { in: enrollmentIds },
        subjectId: subject.id,
        studentUserId: { not: null }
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

    if (enrollmentRows.length !== 2 || enrollmentRows.some((row) => !row.studentUserId || !isVerifiedFcuIdentity(row.student))) {
      return jsonError("Both selected roster entries must still be active FCU student accounts with verified FCU Google identities. No Drive permission was granted.", 409);
    }

    const identities = enrollmentRows.map((row) => row.student!.googleIdentity!);
    if (
      new Set(identities.map((identity) => identity.googleSubject)).size !== 2 ||
      new Set(identities.map((identity) => normalizeEmail(identity.googleEmail))).size !== 2
    ) {
      return jsonError("The two selected roster entries must have distinct verified Google accounts. No Drive permission was granted.", 409);
    }

    const fileId = attachment.driveFileId;
    const accessToken = await googleDriveAccessToken(connection);
    const metadata = await googleDriveRequest<{
      id?: string;
      mimeType?: string;
      owners?: Array<{ emailAddress?: string }>;
      appProperties?: Record<string, string>;
    }>(
      accessToken,
      "files/" + encodeURIComponent(fileId) + "?fields=id,mimeType,owners(emailAddress),appProperties"
    );

    const ownerEmails = (metadata.owners ?? []).map((ownerRecord) => normalizeEmail(ownerRecord.emailAddress ?? ""));
    if (
      metadata.id !== fileId ||
      metadata.mimeType !== "application/pdf" ||
      !ownerEmails.includes(normalizeEmail(connection.googleEmail))
    ) {
      return jsonError("The connected teacher Google account could not be verified as the PDF owner. No Drive permission was granted.", 409);
    }

    const properties = metadata.appProperties ?? {};
    const hasSagaOwnershipMarker = Boolean(properties.sagaSchoolId || properties.sagaClassId || properties.sagaTeacherId || properties.sagaPurpose);
    if (
      hasSagaOwnershipMarker &&
      (
        (properties.sagaSchoolId && properties.sagaSchoolId !== SCHOOL_ID) ||
        (properties.sagaClassId && properties.sagaClassId !== subject.id) ||
        (properties.sagaTeacherId && properties.sagaTeacherId !== subject.teacherId) ||
        (properties.sagaPurpose && properties.sagaPurpose !== "class-activity-material")
      )
    ) {
      return jsonError("The PDF contains SAGA ownership metadata that conflicts with this class. No Drive permission was granted.", 409);
    }

    const results: Array<{
      displayName: string;
      status: "SAGA_MANAGED_ACCESS" | "EXTERNAL_DIRECT_ACCESS" | "FAILED";
    }> = [];

    for (const row of enrollmentRows) {
      const identity = row.student!.googleIdentity!;
      try {
        const ledgerRecord = await grantGoogleDriveFileReaderAccess({
          accessToken,
          schoolId: SCHOOL_ID,
          fileId,
          ownerUserId: subject.teacherId,
          ownerGoogleSubject: connection.googleSubject,
          recipientUserId: row.studentUserId!,
          recipientGoogleSubject: identity.googleSubject,
          recipientGoogleEmail: identity.googleEmail,
          subjectId: subject.id,
          activityId: attachment.activity.id,
          purpose: "CLASS_MATERIAL"
        });
        results.push({
          displayName: row.studentName,
          status: ledgerRecord.managedBySaga ? "SAGA_MANAGED_ACCESS" : "EXTERNAL_DIRECT_ACCESS"
        });
      } catch {
        results.push({ displayName: row.studentName, status: "FAILED" });
      }
    }

    const sagaManagedAccess = results.filter((item) => item.status === "SAGA_MANAGED_ACCESS").length;
    const externalDirectAccess = results.filter((item) => item.status === "EXTERNAL_DIRECT_ACCESS").length;
    const failed = results.filter((item) => item.status === "FAILED").length;
    let auditRecorded = true;
    try {
      await prisma.auditEvent.create({
        data: {
          actorId: user.id,
          entity: "google_drive_legacy_pilot",
          entityId: attachment.activity.id,
          action: "FCU class-material grant-only pilot: " + sagaManagedAccess + " SAGA-managed, " + externalDirectAccess + " external direct, " + failed + " failed"
        }
      });
    } catch (error) {
      auditRecorded = false;
      console.error("FCU Google Drive legacy pilot audit event could not be saved", {
        errorName: error instanceof Error ? error.name : "UnknownError"
      });
    }

    return response({
      completedAt: new Date().toISOString(),
      activityTitle: attachment.activity.title,
      fileName: attachment.fileName,
      results,
      counts: { sagaManagedAccess, externalDirectAccess, failed },
      auditRecorded,
      publicPermissionRemovalAllowed: false,
      permissionRevocations: 0
    });
  } catch (error) {
    console.error("FCU Google Drive legacy grant-only pilot failed", {
      errorName: error instanceof Error ? error.name : "UnknownError"
    });
    return jsonError("The grant-only pilot could not be completed. Any completed reader grants remain recorded; no existing permissions were revoked.", 500);
  }
}
