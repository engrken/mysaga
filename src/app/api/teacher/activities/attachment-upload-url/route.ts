import { randomUUID } from "node:crypto";
import { PutObjectCommand } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { NextResponse } from "next/server";
import { z } from "zod";
import { requireRole } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { assertActivitiesWritable } from "@/lib/activity-feature-flags";
import { activityHeaders } from "@/lib/class-activities";
import { checkAuthThrottle } from "@/lib/rate-limit";
import { createR2UploadIntent } from "@/lib/r2-upload-intents";
import { getR2BucketName, getR2Client, sanitizeR2FileName } from "@/lib/r2";
import { withPortalFileUploadUrlTelemetry } from "@/lib/portal-performance";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MAX_R2_FILE_SIZE = 3 * 1024 * 1024;
const inputSchema = z.object({
  subjectId: z.string().trim().min(1).max(128),
  fileName: z.string().trim().min(1).max(180),
  fileType: z.string().trim().max(255).regex(/^[a-z0-9][a-z0-9!#$&^_.+-]*\/[a-z0-9][a-z0-9!#$&^_.+-]*$/i),
  fileSize: z.number().int().positive().max(MAX_R2_FILE_SIZE)
});
const reply = (body: unknown, status = 200) => NextResponse.json(body, { status, headers: activityHeaders });
const error = (message: string, status = 400) => reply({ error: message }, status);

export async function POST(request: Request) {
  return withPortalFileUploadUrlTelemetry("activity-attachment-upload-url", async telemetry => {
    const teacher = await telemetry.measureStage("session", () => requireRole("TEACHER"));
    if (!teacher) return error("Unauthorized.", 401);
    const uploadThrottle = await checkAuthThrottle(request, "r2-upload:" + teacher.id, 10, 60_000, "identity");
    if (!uploadThrottle.allowed) return error("Too many file uploads. Please wait before trying again.", 429);
    telemetry.setRole("TEACHER");

    const prepared = await telemetry.measureStage("lookup", async () => {
      if (teacher.isDemo) {
        return { kind: "response" as const, response: error("Demo teacher accounts cannot upload class materials.", 423) };
      }
      if (!assertActivitiesWritable("teacher")) {
        return { kind: "response" as const, response: error("Class Activities is in read-only mode.", 423) };
      }
      const parsed = inputSchema.safeParse(await request.json().catch(() => null));
      if (!parsed.success) {
        return { kind: "response" as const, response: error("Cloudflare R2 stores class materials up to 3 MB. Connect Google Drive for larger files.") };
      }
      const subject = await prisma.subject.findFirst({
        where: { id: parsed.data.subjectId, teacherId: teacher.id, schoolId: teacher.schoolId },
        select: { id: true, gradeStatus: true }
      });
      if (!subject) return { kind: "response" as const, response: error("Class not found.", 404) };
      if (subject.gradeStatus !== "DRAFT") {
        return { kind: "response" as const, response: error("Recall the class record to Draft before uploading class materials.", 409) };
      }

      return {
        data: {
          subjectId: subject.id,
          teacherId: teacher.id,
          fileName: parsed.data.fileName,
          contentType: parsed.data.fileType,
          fileSize: parsed.data.fileSize
        }
      };
    });
    if (prepared.kind === "response") return prepared.response;

    try {
      const upload = await telemetry.measureStage("provider", async () => {
        const safeName = sanitizeR2FileName(prepared.data.fileName);
        const fileKey = "activity-materials/" + prepared.data.subjectId + "/" + prepared.data.teacherId + "-" +
          Date.now() + "-" + randomUUID() + "-" + safeName;
        const contentDisposition = 'attachment; filename="' + safeName + '"';
        const command = new PutObjectCommand({
          Bucket: getR2BucketName(),
          Key: fileKey,
          ContentLength: prepared.data.fileSize,
          ContentType: prepared.data.contentType,
          ContentDisposition: contentDisposition
        });
        const uploadHeaders = {
          "Content-Type": prepared.data.contentType,
          "Content-Disposition": contentDisposition
        };
        const uploadUrl = await getSignedUrl(getR2Client(), command, {
          expiresIn: 15 * 60,
          signableHeaders: new Set(["content-type", "content-disposition", "content-length"])
        });
        await createR2UploadIntent({
          schoolId: teacher.schoolId, actorId: teacher.id, purpose: "TEACHER_ACTIVITY_ATTACHMENT",
          scopeId: prepared.data.subjectId, fileKey, fileName: safeName,
          mimeType: prepared.data.contentType, fileSize: prepared.data.fileSize, expiresInSeconds: 15 * 60
        });
        return { uploadUrl, uploadHeaders, fileKey, fileName: safeName };
      });
      return reply({
        uploadUrl: upload.uploadUrl,
        uploadHeaders: upload.uploadHeaders,
        fileKey: upload.fileKey,
        fileName: upload.fileName,
        fileSize: prepared.data.fileSize,
        mimeType: prepared.data.contentType
      }, 201);
    } catch {
      return error("File storage is not configured. Contact the portal administrator.", 503);
    }
  });
}
