import { randomUUID } from "node:crypto";
import { PutObjectCommand } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { NextResponse } from "next/server";
import { z } from "zod";
import { withClassChatAccessTransaction } from "@/lib/class-chat-access";
import { readJsonBodyLimited, RequestBodyTooLargeError } from "@/lib/request-body";
import { isCrossOriginMutation } from "@/lib/request-origin";
import { checkAuthThrottle } from "@/lib/rate-limit";
import { resolveClassChatMimeType } from "@/lib/class-chat-files";
import { getR2BucketName, getR2Client, sanitizeR2FileName } from "@/lib/r2";
import { withPortalFileUploadUrlTelemetry } from "@/lib/portal-performance";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const headers = { "Cache-Control": "private, no-store" };
const schema = z.object({
  fileName: z.string().trim().min(1).max(180),
  fileType: z.string().trim().max(255).default("application/octet-stream"),
  fileSize: z.number().int().min(1).max(5 * 1024 * 1024)
});
const MAX_UPLOAD_URL_REQUEST_BYTES = 4096;
const reply = (body: unknown, status = 200) => NextResponse.json(body, { status, headers });

export async function POST(request: Request, context: { params: Promise<{ subjectId: string }> }) {
  return withPortalFileUploadUrlTelemetry("class-chat-attachment-upload-url", async telemetry => {
    if (isCrossOriginMutation(request)) return reply({ error: "Cross-origin attachment uploads are not allowed." }, 403);
    const { subjectId } = await context.params;
    const access = await telemetry.measureStage("session", () =>
      withClassChatAccessTransaction(subjectId, async (_tx, user) => ({ user }))
    );
    if (!access) return reply({ error: "This class conversation is not available to your account." }, 404);
    if (access.user.role === "TEACHER" || access.user.role === "STUDENT") telemetry.setRole(access.user.role);

    const prepared = await telemetry.measureStage("lookup", async () => {
      let rawBody: unknown;
      try {
        rawBody = await readJsonBodyLimited(request, MAX_UPLOAD_URL_REQUEST_BYTES);
      } catch (cause) {
        const tooLarge = cause instanceof RequestBodyTooLargeError;
        return { kind: "response" as const, response: reply({ error: tooLarge ? "The attachment request is too large." : "Choose a file smaller than 5 MB." }, tooLarge ? 413 : 400) };
      }
      const parsed = schema.safeParse(rawBody);
      if (!parsed.success) return { kind: "response" as const, response: reply({ error: "Choose a file smaller than 5 MB." }, 400) };
      const file = parsed.data;
      const mimeType = resolveClassChatMimeType(file.fileName, file.fileType);
      if (!mimeType) {
        return { kind: "response" as const, response: reply({ error: "This file type is not supported. Use PDF, Office documents, images, TXT, RTF, or CSV files." }, 400) };
      }
      const throttle = await checkAuthThrottle(request, `class-chat-upload:${access.user.id}`, 10, 60_000, "identity");
      if (!throttle.allowed) {
        return { kind: "response" as const, response: reply({ error: "Too many attachment uploads. Please wait before trying again." }, 429) };
      }
      return {
        data: {
          fileName: file.fileName,
          mimeType,
          fileSize: file.fileSize
        }
      };
    });
    if (prepared.kind === "response") return prepared.response;

    try {
      const upload = await telemetry.measureStage("provider", async () => {
        const safeName = sanitizeR2FileName(prepared.data.fileName);
        const contentDisposition = 'attachment; filename="' + safeName + '"';
        const fileKey = `class-chat-messages/${subjectId}/${access.user.id}/${randomUUID()}-${safeName}`;
        const command = new PutObjectCommand({
          Bucket: getR2BucketName(),
          Key: fileKey,
          ContentType: prepared.data.mimeType,
          ContentLength: prepared.data.fileSize,
          ContentDisposition: contentDisposition
        });
        const uploadUrl = await getSignedUrl(getR2Client(), command, {
          expiresIn: 5 * 60,
          signableHeaders: new Set(["content-type", "content-disposition", "content-length"])
        });
        return { fileKey, uploadUrl, safeName, contentDisposition };
      });
      return reply({
        uploadUrl: upload.uploadUrl,
        uploadHeaders: { "Content-Type": prepared.data.mimeType, "Content-Disposition": upload.contentDisposition },
        attachment: {
          fileKey: upload.fileKey,
          fileName: upload.safeName,
          fileSize: prepared.data.fileSize,
          mimeType: prepared.data.mimeType
        }
      }, 201);
    } catch {
      return reply({ error: "Private file storage is temporarily unavailable. Please try again." }, 503);
    }
  });
}
