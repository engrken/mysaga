import { randomUUID } from "node:crypto";
import { PutObjectCommand } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { NextResponse } from "next/server";
import { z } from "zod";
import { findClassChatAccess } from "@/lib/class-chat-access";
import { checkAuthThrottle } from "@/lib/rate-limit";
import { resolveClassChatMimeType } from "@/lib/class-chat-files";
import { getR2BucketName, getR2Client, sanitizeR2FileName } from "@/lib/r2";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const headers = { "Cache-Control": "private, no-store" };
const schema = z.object({
  fileName: z.string().trim().min(1).max(180),
  fileType: z.string().trim().max(255).default("application/octet-stream"),
  fileSize: z.number().int().min(1).max(5 * 1024 * 1024)
});
const reply = (body: unknown, status = 200) => NextResponse.json(body, { status, headers });

export async function POST(request: Request, context: { params: Promise<{ subjectId: string }> }) {
  const { subjectId } = await context.params;
  const access = await findClassChatAccess(subjectId);
  if (!access) return reply({ error: "This class conversation is not available to your account." }, 404);

  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return reply({ error: "Choose a file smaller than 5 MB." }, 400);
  const file = parsed.data;
  const mimeType = resolveClassChatMimeType(file.fileName, file.fileType);
  if (!mimeType) return reply({ error: "This file type is not supported. Use PDF, Office documents, images, TXT, RTF, or CSV files." }, 400);
  const throttle = await checkAuthThrottle(request, `class-chat-upload:${access.user.id}`, 10, 60_000, "identity");
  if (!throttle.allowed) return reply({ error: "Too many attachment uploads. Please wait before trying again." }, 429);
  try {
    const safeName = sanitizeR2FileName(file.fileName);
    const fileKey = `class-chat-messages/${subjectId}/${access.user.id}/${randomUUID()}-${safeName}`;
    const contentType = mimeType;
    const contentDisposition = 'attachment; filename="' + safeName + '"';
    const command = new PutObjectCommand({
      Bucket: getR2BucketName(),
      Key: fileKey,
      ContentType: contentType,
      ContentDisposition: contentDisposition
    });
    const uploadUrl = await getSignedUrl(getR2Client(), command, {
      expiresIn: 15 * 60,
      signableHeaders: new Set(["content-type", "content-disposition"])
    });
    return reply({
      uploadUrl,
      uploadHeaders: { "Content-Type": contentType, "Content-Disposition": contentDisposition },
      attachment: { fileKey, fileName: safeName, fileSize: file.fileSize, mimeType: contentType }
    }, 201);
  } catch (cause) {
    console.error("Class chat attachment upload URL could not be generated:", cause);
    return reply({ error: "Private file storage is temporarily unavailable. Please try again." }, 503);
  }
}
