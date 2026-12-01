import { randomUUID } from "node:crypto";
import { PutObjectCommand } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { NextResponse } from "next/server";
import { z } from "zod";
import { requireRole } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { assertActivitiesWritable } from "@/lib/activity-feature-flags";
import { activityHeaders } from "@/lib/class-activities";
import { getR2BucketName, getR2Client, sanitizeR2FileName } from "@/lib/r2";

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
  const teacher = await requireRole("TEACHER");
  if (!teacher) return error("Unauthorized.", 401);
  if (teacher.isDemo) return error("Demo teacher accounts cannot upload class materials.", 423);
  if (!assertActivitiesWritable("teacher")) return error("Class Activities is in read-only mode.", 423);
  const parsed = inputSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return error("Cloudflare R2 stores class materials up to 3 MB. Connect Google Drive for larger files.");
  const subject = await prisma.subject.findFirst({
    where: { id: parsed.data.subjectId, teacherId: teacher.id, schoolId: teacher.schoolId },
    select: { id: true, gradeStatus: true }
  });
  if (!subject) return error("Class not found.", 404);
  if (subject.gradeStatus !== "DRAFT") return error("Recall the class record to Draft before uploading class materials.", 409);

  try {
    const safeName = sanitizeR2FileName(parsed.data.fileName);
    const fileKey = "activity-materials/" + subject.id + "/" + teacher.id + "-" +
      Date.now() + "-" + randomUUID() + "-" + safeName;
    const contentDisposition = 'attachment; filename="' + safeName + '"';
    const command = new PutObjectCommand({
      Bucket: getR2BucketName(),
      Key: fileKey,
      ContentType: parsed.data.fileType,
      ContentDisposition: contentDisposition
    });
    const uploadHeaders = { "Content-Type": parsed.data.fileType, "Content-Disposition": contentDisposition };
    const uploadUrl = await getSignedUrl(getR2Client(), command, {
      expiresIn: 15 * 60,
      signableHeaders: new Set(["content-type", "content-disposition"])
    });
    return reply({ uploadUrl, uploadHeaders, fileKey, fileName: safeName, fileSize: parsed.data.fileSize, mimeType: parsed.data.fileType }, 201);
  } catch (cause) {
    console.error("Class activity R2 upload URL generation failed:", cause);
    return error("File storage is not configured. Contact the portal administrator.", 503);
  }
}
