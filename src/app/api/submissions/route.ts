import { DeleteObjectCommand, HeadObjectCommand } from "@aws-sdk/client-s3";
import { NextResponse } from "next/server";
import { z } from "zod";
import { requireRole } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import type { Prisma } from "@/generated/prisma/client";
import { SchoolPrincipalContextError, withSchoolPrincipalContextInTransaction, withSchoolPrincipalContextTransaction } from "@/lib/tenant-context";
import { activitiesExplorationOnly, assertActivitiesWritable } from "@/lib/activity-feature-flags";
import { activityEnrollmentIdentity, activityHeaders, isPublicationDue, isAssignmentAcceptingSubmissions, sanitizeLessonHtml } from "@/lib/class-activities";
import { validDriveLink, validExternalStorageLink } from "@/lib/drive-link";
import { getGoogleDriveStudentFile, googleDriveStudentAccessToken } from "@/lib/google-drive-student";
import { readJsonBodyLimited, RequestBodyTooLargeError } from "@/lib/request-body";
import { isCrossOriginMutation } from "@/lib/request-origin";
import { grantStudentSubmissionFilesToTeacher } from "@/lib/google-drive-permissions";
import { reconcileGoogleDrivePermissionEntitlements } from "@/lib/google-drive-permission-lifecycle";
import { getR2BucketName, getR2Client } from "@/lib/r2";

export const runtime = "nodejs";

const MAX_R2_FILE_SIZE = 3 * 1024 * 1024;
const MAX_SUBMISSION_REQUEST_BYTES = 1024 * 1024;
const DRIVE_FILE_SIZE_MIN = MAX_R2_FILE_SIZE + 1;
const mimeTypePattern = /^[a-z0-9][a-z0-9!#$&^_.+-]*\/[a-z0-9][a-z0-9!#$&^_.+-]*$/i;
const fileBaseSchema = {
  fileName: z.string().trim().min(1).max(180),
  fileSize: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
  mimeType: z.string().trim().min(1).max(255).regex(mimeTypePattern)
};
const attachmentSchema = z.discriminatedUnion("storageProvider", [
  z.object({
    storageProvider: z.literal("CLOUDFLARE_R2"),
    fileKey: z.string().trim().min(1).max(1024),
    driveFileId: z.null().optional(),
    ...fileBaseSchema,
    fileSize: z.number().int().positive().max(MAX_R2_FILE_SIZE)
  }),
  z.object({
    storageProvider: z.literal("GOOGLE_DRIVE"),
    fileUrl: z.string().trim().url().max(2048),
    driveFileId: z.string().trim().min(5).max(256),
    ...fileBaseSchema,
    fileSize: z.number().int().min(DRIVE_FILE_SIZE_MIN)
  }),
  z.object({
    storageProvider: z.literal("EXTERNAL_LINK"),
    fileUrl: z.string().trim().url().max(2048),
    driveFileId: z.null().optional(),
    ...fileBaseSchema,
    fileSize: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER)
  })
]);
const inputSchema = z.object({
  assignmentId: z.string().trim().min(1).max(128),
  text: z.string().trim().max(50000).optional(),
  attachments: z.array(attachmentSchema).max(40).optional(),
  preserveExistingAttachments: z.boolean().optional().default(false)
}).superRefine((value, context) => {
  if (!value.text && !value.attachments?.length && !value.preserveExistingAttachments) {
    context.addIssue({ code: "custom", message: "Add a text response or at least one attachment." });
  }
});
const reply = (body: unknown, status = 200) =>
  NextResponse.json(body, { status, headers: activityHeaders });
const error = (message: string, status = 400) => reply({ error: message }, status);

async function withStudentSchoolContext<TResult>(
  student: { id: string; schoolId: string; sessionVersion: number },
  operation: (transaction: Prisma.TransactionClient) => Promise<TResult>
): Promise<{ ok: true; value: TResult } | { ok: false }> {
  try {
    return {
      ok: true,
      value: await withSchoolPrincipalContextTransaction({
        id: student.id,
        schoolId: student.schoolId,
        role: "STUDENT",
        sessionVersion: student.sessionVersion
      }, operation)
    };
  } catch (cause) {
    if (cause instanceof SchoolPrincipalContextError) return { ok: false };
    throw cause;
  }
}


export async function POST(request: Request) {
  if (isCrossOriginMutation(request)) return error("Cross-origin assignment submissions are not allowed.", 403);
  const student = await requireRole("STUDENT");
  if (!student) return error("Unauthorized.", 401);
  if (student.isDemo) return error("Demo student accounts cannot submit assignments.", 423);
  if (activitiesExplorationOnly || !assertActivitiesWritable("student")) {
    return error("Student assignment submissions are disabled during Activities exploration mode.", 423);
  }

  let rawBody: unknown;
  try {
    rawBody = await readJsonBodyLimited(request, MAX_SUBMISSION_REQUEST_BYTES);
  } catch (cause) {
    const tooLarge = cause instanceof RequestBodyTooLargeError;
    return error(tooLarge ? "The assignment submission request is too large." : "Check your submission details. R2 files must be 3 MB or smaller; larger files must be uploaded through your linked Google Drive.", tooLarge ? 413 : 400);
  }
  const parsed = inputSchema.safeParse(rawBody);
  if (!parsed.success) return error("Check your submission details. R2 files must be 3 MB or smaller; larger files must be uploaded through your linked Google Drive.");
  const input = parsed.data;
  const attachments = input.attachments ?? [];

  // Verify each uploaded object and each managed Drive file before saving any submission metadata.
  const verifiedAttachments: Array<{
    storageProvider: "CLOUDFLARE_R2" | "GOOGLE_DRIVE" | "EXTERNAL_LINK";
    fileKey: string | null;
    fileUrl: string | null;
    driveFileId: string | null;
    fileName: string;
    fileSize: number;
    mimeType: string;
  }> = [];
  const driveFiles = attachments.filter(file => file.storageProvider === "GOOGLE_DRIVE");
  const driveConnectionAccess = driveFiles.length
    ? await withStudentSchoolContext(student, tx =>
        tx.googleDriveStudentConnection.findUnique({
          where: { schoolId_studentId: { schoolId: student.schoolId, studentId: student.id } }
        })
      )
    : { ok: true as const, value: null };
  if (!driveConnectionAccess.ok) return error("Unauthorized.", 401);
  const studentDriveConnection = driveConnectionAccess.value;

  for (const attachment of attachments) {
    if (attachment.storageProvider === "EXTERNAL_LINK") {
      if (!validExternalStorageLink(attachment.fileUrl)) {
        return error("Use an HTTPS download or share link from a supported file-storage provider.");
      }
      verifiedAttachments.push({
        storageProvider: "EXTERNAL_LINK",
        fileKey: null,
        fileUrl: attachment.fileUrl,
        driveFileId: null,
        fileName: attachment.fileName,
        fileSize: attachment.fileSize,
        mimeType: attachment.mimeType
      });
      continue;
    }

    if (attachment.storageProvider === "GOOGLE_DRIVE") {
      if (!studentDriveConnection || !validDriveLink(attachment.fileUrl)) {
        return error("Connect your Google Drive account and upload the large file again.");
      }
      let verifiedDriveFile: Awaited<ReturnType<typeof getGoogleDriveStudentFile>> | null = null;
      try {
        const file = await getGoogleDriveStudentFile(studentDriveConnection, attachment.driveFileId);
        const properties = file.appProperties ?? {};
        if (
          file.id !== attachment.driveFileId ||
          properties.sagaSchoolId !== student.schoolId ||
          properties.sagaStudentId !== student.id ||
          properties.sagaAssignmentId !== input.assignmentId ||
          properties.sagaPurpose !== "student-assignment-submission" ||
          file.mimeType !== attachment.mimeType ||
          Number(file.size) !== attachment.fileSize
        ) {
          return error("One of the Google Drive files could not be verified as your upload for this assignment.", 403);
        }
        verifiedDriveFile = file;
      } catch (cause) {
        console.error("Student Drive submission file verification failed:", cause);
        return error("One of the Google Drive files could not be verified or shared. Reconnect Drive and upload it again.", 422);
      }
      if (!verifiedDriveFile) return error("One of the Google Drive files could not be verified. Upload it again.", 422);
      verifiedAttachments.push({
        storageProvider: "GOOGLE_DRIVE",
        fileKey: null,
        fileUrl: verifiedDriveFile.webViewLink || "https://drive.google.com/file/d/" + encodeURIComponent(verifiedDriveFile.id) + "/view",
        driveFileId: verifiedDriveFile.id,
        fileName: verifiedDriveFile.name,
        fileSize: Number(verifiedDriveFile.size),
        mimeType: verifiedDriveFile.mimeType
      });
      continue;
    }

    if (attachment.fileKey.includes("..") || attachment.fileKey.includes("\\") ||
        !attachment.fileKey.startsWith("assignments/" + input.assignmentId + "/" + student.id + "-")) {
      return error("One of the uploaded files does not belong to your assignment submission.", 403);
    }
    try {
      const object = await getR2Client().send(new HeadObjectCommand({
        Bucket: getR2BucketName(), Key: attachment.fileKey
      }));
      if (object.ContentLength !== attachment.fileSize || object.ContentType !== attachment.mimeType) {
        return error("One of the uploaded files could not be verified. Please upload it again.", 422);
      }
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : "";
      console.error("R2 uploaded object verification failed:", message);
      return error("One of the uploaded files could not be verified. Please upload it again.", 422);
    }
    verifiedAttachments.push({
      storageProvider: "CLOUDFLARE_R2",
      fileKey: attachment.fileKey,
      fileUrl: null,
      driveFileId: null,
      fileName: attachment.fileName,
      fileSize: attachment.fileSize,
      mimeType: attachment.mimeType
    });
  }

  const now = new Date();
  const preflight = await withStudentSchoolContext(student, async tx => {
    const activity = await tx.classActivity.findFirst({
      where: {
        id: input.assignmentId,
        kind: "ASSIGNMENT",
        status: "OPEN",
        AND: [{ OR: [{ publishAt: null }, { publishAt: { lte: now } }] }],
        subject: {
          schoolId: student.schoolId,
          enrollments: { some: { OR: activityEnrollmentIdentity(student) } }
        }
      },
      select: {
        id: true, subjectId: true, assessmentId: true, publishAt: true, dueAt: true, availableAt: true, practice: true
      }
    });
    if (!activity || !isPublicationDue(activity.publishAt, now)) {
      return { activity: null, enrollment: null, notAvailable: false };
    }
    if (activity.availableAt && activity.availableAt > now) {
      return { activity, enrollment: null, notAvailable: true };
    }
    const enrollmentRows = await tx.enrollment.findMany({
      where: { subjectId: activity.subjectId, OR: activityEnrollmentIdentity(student) },
      orderBy: { id: "asc" },
      select: { id: true, studentUserId: true }
    });
    const enrollment = enrollmentRows.find(row => row.studentUserId === student.id) ?? enrollmentRows[0] ?? null;
    return { activity, enrollment, notAvailable: false };
  });
  if (!preflight.ok) return error("Unauthorized.", 401);
  const { activity, enrollment, notAvailable } = preflight.value;
  if (!activity) return error("Assignment not found or not yet published.", 404);
  if (notAvailable) return error("This assignment is not open for submissions yet.", 409);
  if (!enrollment) return error("Class enrollment not found.", 404);

  let saved;
  try {
    saved = await prisma.$transaction(async tx => withSchoolPrincipalContextInTransaction(tx, {
      id: student.id, schoolId: student.schoolId, role: "STUDENT", sessionVersion: student.sessionVersion
    }, async tx => {
    // Serialize the final submission write against teacher close/unpublish/finalize actions.
    // Teacher activity mutations use the same Subject row lock before changing activity state.
    const locked = await tx.$queryRaw<Array<{ gradeStatus: string }>>`
      SELECT "gradeStatus" FROM "Subject"
      WHERE id = ${activity.subjectId} AND "schoolId" = ${student.schoolId}
      FOR UPDATE`;
    if (!locked.length) return null;

    const transactionNow = new Date();
    const currentActivity = await tx.classActivity.findFirst({
      where: { id: activity.id, subjectId: activity.subjectId, kind: "ASSIGNMENT" },
      select: {
        id: true, subjectId: true, status: true, publishAt: true, availableAt: true,
        practice: true, assessmentId: true
      }
    });
    if (!currentActivity ||
        !isAssignmentAcceptingSubmissions(currentActivity, transactionNow) ||
        (!currentActivity.practice && locked[0].gradeStatus !== "DRAFT")) return null;

    // Revalidate enrollment in the same transaction; the pre-upload lookup is only a fast preflight.
    const currentEnrollment = await tx.enrollment.findFirst({
      where: {
        id: enrollment.id,
        subjectId: currentActivity.subjectId,
        OR: activityEnrollmentIdentity(student)
      },
      select: { id: true }
    });
    if (!currentEnrollment) return null;

    const key = {
      activityId_enrollmentId: {
        activityId: currentActivity.id,
        enrollmentId: currentEnrollment.id
      }
    };
    const existing = await tx.activitySubmission.findUnique({
      where: key,
      select: {
        id: true, text: true, fileKey: true, fileUrl: true, fileName: true, driveUrl: true, files: true, offline: true,
        attachments: { select: { id: true, storageProvider: true, fileKey: true, driveFileId: true } }
      }
    });
    if (existing?.offline) return null;
    const preserveFiles = input.preserveExistingAttachments && !!existing;
    const hasExistingStoredFiles = !!(existing?.fileKey || existing?.fileUrl || existing?.fileName || existing?.driveUrl) ||
      (Array.isArray(existing?.files) && existing.files.length > 0) || (existing?.attachments.length ?? 0) > 0;
    if (!input.text && !verifiedAttachments.length && !(preserveFiles && hasExistingStoredFiles)) return null;

    const row = await tx.activitySubmission.upsert({
      where: key,
      create: {
        activityId: currentActivity.id,
        enrollmentId: currentEnrollment.id,
        text: input.text ? sanitizeLessonHtml(input.text) : null,
        driveUrl: null,
        files: [],
        storageProvider: null,
        fileKey: null,
        fileUrl: null,
        fileName: null,
        fileSize: null,
        mimeType: null,
        offline: false,
        points: null,
        feedback: null,
        gradedAt: null,
        submittedAt: transactionNow
      },
      update: {
        submissionCount: { increment: 1 },
        text: input.text === undefined && preserveFiles ? undefined : input.text ? sanitizeLessonHtml(input.text) : null,
        ...(preserveFiles ? {} : {
          driveUrl: null,
          files: [],
          storageProvider: null,
          fileKey: null,
          fileUrl: null,
          fileName: null,
          fileSize: null,
          mimeType: null
        }),
        offline: false,
        points: null,
        feedback: null,
        gradedAt: null,
        submittedAt: transactionNow
      },
      select: { id: true }
    });

    if (existing && currentActivity.assessmentId) {
      await tx.score.deleteMany({
        where: { enrollmentId: currentEnrollment.id, assessmentId: currentActivity.assessmentId }
      });
    }

    const previousDriveFileIds = preserveFiles ? [] : (existing?.attachments ?? [])
      .filter(file => file.storageProvider === "GOOGLE_DRIVE" && file.driveFileId)
      .map(file => file.driveFileId as string);
    const previousFileKeys = preserveFiles ? [] : [
      existing?.fileKey ?? null,
      ...(existing?.attachments ?? [])
        .filter(file => file.storageProvider === "CLOUDFLARE_R2" && file.fileKey)
        .map(file => file.fileKey)
    ].filter((value): value is string => !!value);

    if (!preserveFiles) {
      await tx.activitySubmissionFile.deleteMany({ where: { submissionId: row.id } });
    }
    if (verifiedAttachments.length) {
      await tx.activitySubmissionFile.createMany({
        data: verifiedAttachments.map(file => ({ submissionId: row.id, ...file, fileSize: BigInt(file.fileSize) }))
      });
    }
    return { submissionId: row.id, previousFileKeys, previousDriveFileIds };
    }));
  } catch (cause) {
    if (cause instanceof SchoolPrincipalContextError) return error("Unauthorized.", 401);
    throw cause;
  }

  if (!saved) return error("This assignment is closed or unavailable, the class record is locked, your enrollment changed, or this work was recorded offline by the teacher.", 409);
  const retainedKeys = new Set(verifiedAttachments
    .filter(file => file.storageProvider === "CLOUDFLARE_R2" && file.fileKey)
    .map(file => file.fileKey as string));
  for (const previousFileKey of new Set(saved.previousFileKeys)) {
    if (retainedKeys.has(previousFileKey)) continue;
    try {
      await getR2Client().send(new DeleteObjectCommand({
        Bucket: getR2BucketName(), Key: previousFileKey
      }));
    } catch (cause) {
      console.error("A previous R2 submission file could not be removed:", cause);
    }
  }
  const driveFileIds = verifiedAttachments
    .filter(file => file.storageProvider === "GOOGLE_DRIVE" && file.driveFileId)
    .map(file => file.driveFileId as string);
  let fileAccessPending = false;
  let fileAccessMessage: string | null = null;
  if (driveFileIds.length) {
    try {
      if (!studentDriveConnection) throw new Error("Reconnect your Google Drive account and submit the files again.");
      const accessToken = await googleDriveStudentAccessToken(studentDriveConnection);
      await grantStudentSubmissionFilesToTeacher({
        accessToken,
        studentId: student.id,
        schoolId: student.schoolId,
        subjectId: activity.subjectId,
        activityId: activity.id,
        submissionId: saved.submissionId,
        fileIds: driveFileIds,
        ownerGoogleSubject: studentDriveConnection.googleSubject
      });
    } catch (cause) {
      fileAccessPending = true;
      fileAccessMessage = cause instanceof Error
        ? cause.message.slice(0, 300)
        : "Your submission is saved, but private Drive access for your teacher is not yet confirmed. Please try submitting again.";
      console.error("Private Google Drive teacher access provisioning failed:", cause);
    }
  }
  const retainedDriveFileIds = new Set(driveFileIds);
  const driveFileIdsToRevoke = [...new Set(saved.previousDriveFileIds.filter(fileId => !retainedDriveFileIds.has(fileId)))];
  if (driveFileIdsToRevoke.length) {
    try {
      const cleanup = await reconcileGoogleDrivePermissionEntitlements({
        schoolId: student.schoolId,
        subjectId: activity.subjectId,
        submissionId: saved.submissionId,
        purpose: "STUDENT_SUBMISSION",
        fileIds: driveFileIdsToRevoke
      });
      if (cleanup.pending) {
        fileAccessPending = true;
        fileAccessMessage = fileAccessMessage ?? "Your submission is saved, but access cleanup for replaced Drive files is pending. Reconnect the original Google Drive account and retry.";
      }
    } catch (cause) {
      fileAccessPending = true;
      fileAccessMessage = fileAccessMessage ?? "Your submission is saved, but access cleanup for replaced Drive files is pending. Reconnect the original Google Drive account and retry.";
      console.error("Replaced student submission Drive permission cleanup deferred:", cause);
    }
  }
  return reply({
    ok: true,
    submissionId: saved.submissionId,
    fileAccessPending,
    fileAccessMessage
  }, 200);
}
