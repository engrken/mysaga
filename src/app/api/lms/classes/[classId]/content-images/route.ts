import { DeleteObjectCommand, HeadObjectCommand, PutObjectCommand } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { NextResponse } from "next/server";
import { z } from "zod";
import { requireRole } from "@/lib/auth";
import { SchoolPrincipalContextError, withSchoolPrincipalContextTransaction } from "@/lib/tenant-context";
import { assertActivitiesWritable } from "@/lib/activity-feature-flags";
import { activityHeaders } from "@/lib/class-activities";
import {
  CONTENT_IMAGE_MIME_TYPES,
  contentImageObjectKey,
  type ContentImagePurpose,
  isContentImageMimeType
} from "@/lib/content-images";
import { getR2BucketName, getR2Client, sanitizeR2FileName } from "@/lib/r2";
import { withPortalFileUploadUrlTelemetry } from "@/lib/portal-performance";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MAX_CONTENT_IMAGE_SIZE = 5 * 1024 * 1024;
const inputSchema = z.object({
  id: z.string().uuid(),
  purpose: z.enum(["LMS_LESSON", "CLASS_ACTIVITY"]),
  fileName: z.string().trim().min(1).max(180),
  fileType: z.string().trim().max(80).refine(isContentImageMimeType),
  fileSize: z.number().int().positive().max(MAX_CONTENT_IMAGE_SIZE)
});
const reply = (body: unknown, status = 200) =>
  NextResponse.json(body, { status, headers: activityHeaders });
const error = (message: string, status = 400) => reply({ error: message }, status);

async function authorizedTeacher(requireWritable = true) {
  const teacher = await requireRole("TEACHER");
  if (!teacher) return { ok: false as const, error: error("Unauthorized.", 401) } as const;
  if (teacher.isDemo) return { ok: false as const, error: error("Demo teacher accounts cannot upload Content Canvas images.", 423) } as const;
  if (requireWritable && !assertActivitiesWritable("teacher")) {
    return { ok: false as const, error: error("LMS uploads are disabled while Activities are in read-only mode.", 423) } as const;
  }
  return { ok: true as const, teacher } as const;
}

async function authorizedClass(classId: string, requireDraft = true) {
  const access = await authorizedTeacher(requireDraft);
  if (!access.ok) return access;
  const subjectResult = await withSchoolPrincipalContextTransaction({
    id: access.teacher.id,
    schoolId: access.teacher.schoolId,
    role: "TEACHER"
  }, tx => tx.subject.findFirst({
    where: { id: classId, teacherId: access.teacher.id, schoolId: access.teacher.schoolId },
    select: { id: true, gradeStatus: true }
  })).then(subject => ({ kind: "data" as const, subject })).catch(cause => {
    if (cause instanceof SchoolPrincipalContextError) return { kind: "unauthorized" as const };
    throw cause;
  });
  if (subjectResult.kind === "unauthorized") {
    return { ok: false as const, error: error("Unauthorized.", 401) } as const;
  }
  const subject = subjectResult.subject;
  if (!subject) return { ok: false as const, error: error("Class not found.", 404) } as const;
  if (requireDraft && subject.gradeStatus !== "DRAFT") {
    return { ok: false as const, error: error("Recall the class record to Draft before uploading Content Canvas images.", 409) } as const;
  }
  return { ok: true as const, teacher: access.teacher, subject } as const;
}

export async function POST(request: Request, context: { params: Promise<{ classId: string }> }) {
  return withPortalFileUploadUrlTelemetry("lms-content-image-upload-url", async telemetry => {
    const { classId } = await context.params;
    const access = await telemetry.measureStage("session", () => authorizedClass(classId));
    if (!access.ok) return access.error;
    telemetry.setRole("TEACHER");

    const prepared = await telemetry.measureStage("lookup", async () => {
      const parsed = inputSchema.safeParse(await request.json().catch(() => null));
      if (!parsed.success) {
        return { kind: "response" as const, response: error("Choose a PNG, JPEG, WebP, or GIF image up to 5 MB.") };
      }

      const { id, purpose, fileName, fileType, fileSize } = parsed.data;
      const key = contentImageObjectKey(purpose as ContentImagePurpose, classId, access.teacher.id, id);
      return {
        data: {
          id,
          key,
          fileName,
          fileType,
          fileSize
        }
      };
    });
    if (prepared.kind === "response") return prepared.response;

    try {
      const upload = await telemetry.measureStage("provider", async () => {
        try {
          await getR2Client().send(new HeadObjectCommand({ Bucket: getR2BucketName(), Key: prepared.data.key }));
          return { kind: "response" as const, response: error("This image reference has already been used. Paste or select the image again.", 409) };
        } catch (cause) {
          const status = (cause as { $metadata?: { httpStatusCode?: number }; name?: string }).$metadata?.httpStatusCode;
          const name = (cause as { name?: string }).name;
          if (status !== 404 && name !== "NotFound" && name !== "NoSuchKey") throw cause;
        }

        const safeName = sanitizeR2FileName(prepared.data.fileName);
        const contentDisposition = 'inline; filename="' + safeName + '"';
        const command = new PutObjectCommand({
          Bucket: getR2BucketName(),
          Key: prepared.data.key,
          ContentLength: prepared.data.fileSize,
          ContentType: prepared.data.fileType,
          ContentDisposition: contentDisposition
        });
        const uploadHeaders = {
          "Content-Type": prepared.data.fileType,
          "Content-Disposition": contentDisposition
        };
        const uploadUrl = await getSignedUrl(getR2Client(), command, {
          expiresIn: 10 * 60,
          signableHeaders: new Set(["content-type", "content-disposition", "content-length"])
        });
        return { kind: "data" as const, uploadUrl, uploadHeaders, safeName };
      });
      if (upload.kind === "response") return upload.response;
      return reply({
        id: prepared.data.id,
        uploadUrl: upload.uploadUrl,
        uploadHeaders: upload.uploadHeaders,
        fileKey: prepared.data.key,
        fileName: upload.safeName,
        fileType: prepared.data.fileType,
        fileSize: prepared.data.fileSize
      }, 201);
    } catch {
      return error("Private image storage is temporarily unavailable. Please try again.", 503);
    }
  });
}

export async function DELETE(request: Request, context: { params: Promise<{ classId: string }> }) {
  const { classId } = await context.params;
  const access = await authorizedTeacher(false);
  if (!access.ok) return access.error;
  const parsed = z.object({
    id: z.string().uuid(),
    purpose: z.enum(["LMS_LESSON", "CLASS_ACTIVITY"])
  }).safeParse(await request.json().catch(() => null));
  if (!parsed.success) return error("Invalid pending image reference.");

  const key = contentImageObjectKey(parsed.data.purpose, classId, access.teacher.id, parsed.data.id);
  const cleanupCheck = await withSchoolPrincipalContextTransaction({
    id: access.teacher.id,
    schoolId: access.teacher.schoolId,
    role: "TEACHER"
  }, async tx => {
    const subject = await tx.subject.findFirst({
      where: { id: classId, teacherId: access.teacher.id, schoolId: access.teacher.schoolId },
      select: { id: true }
    });
    if (!subject) return { kind: "class-not-found" as const };
    const [lessonImage, activityImage] = await Promise.all([
      tx.lmsLessonAttachment.findFirst({ where: { fileKey: key }, select: { id: true } }),
      tx.classActivityAttachment.findFirst({ where: { fileKey: key }, select: { id: true } })
    ]);
    if (lessonImage || activityImage) return { kind: "attached" as const };
    return { kind: "delete" as const };
  }).catch(cause => {
    if (cause instanceof SchoolPrincipalContextError) return { kind: "unauthorized" as const };
    throw cause;
  });
  if (cleanupCheck.kind === "unauthorized") return error("Unauthorized.", 401);
  if (cleanupCheck.kind === "class-not-found") return error("Class not found.", 404);
  if (cleanupCheck.kind === "attached") {
    return error("This image is already attached to saved learning content.", 409);
  }

  try {
    await getR2Client().send(new DeleteObjectCommand({ Bucket: getR2BucketName(), Key: key }));
    return reply({ deleted: true });
  } catch (cause) {
    console.error("Unused Content Canvas image cleanup failed:", cause);
    return error("The unused image could not be removed from private storage.", 503);
  }
}

export const contentImageUploadLimits = {
  maximumBytes: MAX_CONTENT_IMAGE_SIZE,
  supportedTypes: CONTENT_IMAGE_MIME_TYPES
};
