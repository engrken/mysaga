import { randomUUID } from "node:crypto";
import { PutObjectCommand } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { NextResponse } from "next/server";
import { z } from "zod";
import { requireRole } from "@/lib/auth";
import { SchoolPrincipalContextError, withSchoolPrincipalContextTransaction } from "@/lib/tenant-context";
import { InvalidRequestBodyError, RequestBodyTooLargeError, readJsonBodyLimited } from "@/lib/request-body";
import { assertActivitiesWritable } from "@/lib/activity-feature-flags";
import { activityHeaders } from "@/lib/class-activities";
import { getR2BucketName, getR2Client, sanitizeR2FileName } from "@/lib/r2";
import { withPortalFileUploadUrlTelemetry } from "@/lib/portal-performance";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MAX_R2_FILE_SIZE = 3 * 1024 * 1024;
const MAX_REQUEST_BODY_BYTES = 16 * 1024;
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
    telemetry.setRole("TEACHER");

    const prepared = await telemetry.measureStage("lookup", async () => {
      if (teacher.isDemo) {
        return { kind: "response" as const, response: error("Demo teacher accounts cannot upload class materials.", 423) };
      }
      if (!assertActivitiesWritable("teacher")) {
        return { kind: "response" as const, response: error("Class Activities is in read-only mode.", 423) };
      }
      let requestBody: unknown;
      try {
        requestBody = await readJsonBodyLimited(request, MAX_REQUEST_BODY_BYTES);
      } catch (cause) {
        if (cause instanceof RequestBodyTooLargeError) {
          return { kind: "response" as const, response: error("Upload request is too large.", 413) };
        }
        if (cause instanceof InvalidRequestBodyError) {
          return { kind: "response" as const, response: error("Enter valid upload details.", 400) };
        }
        return { kind: "response" as const, response: error("Enter valid upload details.", 400) };
      }
      const parsed = inputSchema.safeParse(requestBody);
      if (!parsed.success) {
        return { kind: "response" as const, response: error("Cloudflare R2 stores class materials up to 3 MB. Connect Google Drive for larger files.") };
      }
      const sessionVersion = "sessionVersion" in teacher && typeof teacher.sessionVersion === "number"
        ? teacher.sessionVersion : undefined;
      let subject: { id: string; gradeStatus: string } | null;
      try {
        subject = await withSchoolPrincipalContextTransaction({
          id: teacher.id,
          schoolId: teacher.schoolId,
          role: "TEACHER",
          ...(sessionVersion !== undefined ? { sessionVersion } : {}),
          isDemo: teacher.isDemo
        }, tx => tx.subject.findFirst({
          where: { id: parsed.data.subjectId, teacherId: teacher.id, schoolId: teacher.schoolId },
          select: { id: true, gradeStatus: true }
        }));
      } catch (cause) {
        if (cause instanceof SchoolPrincipalContextError) {
          return { kind: "response" as const, response: error("Your teacher session or school membership is no longer active.", 401) };
        }
        throw cause;
      }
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
