import { DeleteObjectCommand, HeadObjectCommand, PutObjectCommand } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { NextResponse } from "next/server";
import { readJsonBodyLimited, RequestBodyTooLargeError } from "@/lib/request-body";
import { isCrossOriginMutation } from "@/lib/request-origin";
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

const MAX_UPLOAD_URL_REQUEST_BYTES = 4096;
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

async function authorizedClass(classId: string, requireDraft = true) {
  const teacher = await requireRole("TEACHER");
  if (!teacher) return { ok: false as const, error: error("Unauthorized.", 401) } as const;
  if (teacher.isDemo) return { ok: false as const, error: error("Demo teacher accounts cannot upload Content Canvas images.", 423) } as const;
  if (requireDraft && !assertActivitiesWritable("teacher")) {
    return { ok: false as const, error: error("LMS uploads are disabled while Activities are in read-only mode.", 423) } as const;
  }
  const subject = await withSchoolPrincipalContextTransaction({
    id: teacher.id,
    schoolId: teacher.schoolId,
    role: "TEACHER",
    sessionVersion: teacher.sessionVersion,
    isDemo: teacher.isDemo
  }, tx => tx.subject.findFirst({
    where: { id: classId, teacherId: teacher.id, schoolId: teacher.schoolId },
    select: { id: true, gradeStatus: true }
  })).catch(cause => {
    if (cause instanceof SchoolPrincipalContextError) return null;
    throw cause;
  });
  if (!subject) return { ok: false as const, error: error("Class not found.", 404) } as const;
  if (requireDraft && subject.gradeStatus !== "DRAFT") {
    return { ok: false as const, error: error("Recall the class record to Draft before uploading Content Canvas images.", 409) } as const;
  }
  return { ok: true as const, teacher, subject } as const;
}

export async function POST(request: Request, context: { params: Promise<{ classId: string }> }) {
  return withPortalFileUploadUrlTelemetry("lms-content-image-upload-url", async telemetry => {
    if (isCrossOriginMutation(request)) return error("Cross-origin file uploads are not allowed.", 403);
    const { classId } = await context.params;
    const access = await telemetry.measureStage("session", () => authorizedClass(classId));
    if (!access.ok) return access.error;
    telemetry.setRole("TEACHER");

    const prepared = await telemetry.measureStage("lookup", async () => {
      let rawBody: unknown;
      try {
        rawBody = await readJsonBodyLimited(request, MAX_UPLOAD_URL_REQUEST_BYTES);
      } catch (cause) {
        const tooLarge = cause instanceof RequestBodyTooLargeError;
        return { kind: "response" as const, response: error(tooLarge ? "The content image request is too large." : "Choose a PNG, JPEG, WebP, or GIF image up to 5 MB.", tooLarge ? 413 : 400) };
      }
      const parsed = inputSchema.safeParse(rawBody);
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
  if (isCrossOriginMutation(request)) return error("Cross-origin image deletion is not allowed.", 403);
  const { classId } = await context.params;
  const access = await authorizedClass(classId, false);
  if (!access.ok) return access.error;
  let rawBody: unknown;
  try {
    rawBody = await readJsonBodyLimited(request, MAX_UPLOAD_URL_REQUEST_BYTES);
  } catch (cause) {
    const tooLarge = cause instanceof RequestBodyTooLargeError;
    return error(tooLarge ? "The content image deletion request is too large." : "Invalid pending image reference.", tooLarge ? 413 : 400);
  }
  const parsed = z.object({
    id: z.string().uuid(),
    purpose: z.enum(["LMS_LESSON", "CLASS_ACTIVITY"])
  }).safeParse(rawBody);
  if (!parsed.success) return error("Invalid pending image reference.");

  const key = contentImageObjectKey(parsed.data.purpose, classId, access.teacher.id, parsed.data.id);
  try {
    const attached = await withSchoolPrincipalContextTransaction({
      id: access.teacher.id,
      schoolId: access.teacher.schoolId,
      role: "TEACHER",
      sessionVersion: access.teacher.sessionVersion,
      isDemo: access.teacher.isDemo
    }, async tx => {
      const [lessonImage, activityImage] = await Promise.all([
        tx.lmsLessonAttachment.findFirst({ where: { fileKey: key }, select: { id: true } }),
        tx.classActivityAttachment.findFirst({ where: { fileKey: key }, select: { id: true } })
      ]);
      return Boolean(lessonImage || activityImage);
    });
    if (attached) return error("This image is already attached to saved learning content.", 409);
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
