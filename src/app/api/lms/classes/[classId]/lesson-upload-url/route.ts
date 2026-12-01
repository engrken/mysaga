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

const MAX_FILE_SIZE = 3 * 1024 * 1024;
const mimePattern = /^[a-z0-9][a-z0-9!#$&^_.+-]*\/[a-z0-9][a-z0-9!#$&^_.+-]*$/i;
const inputSchema = z.object({
  fileName: z.string().trim().min(1).max(180),
  fileType: z.string().trim().max(120).regex(mimePattern),
  fileSize: z.number().int().positive().max(MAX_FILE_SIZE)
});
const reply = (body: unknown, status = 200) =>
  NextResponse.json(body, { status, headers: activityHeaders });
const error = (message: string, status = 400) => reply({ error: message }, status);

export async function POST(request: Request, context: { params: Promise<{ classId: string }> }) {
  const teacher = await requireRole("TEACHER");
  if (!teacher) return error("Unauthorized.", 401);
  if (teacher.isDemo) return error("Demo teacher accounts cannot upload lesson files.", 423);
  if (!assertActivitiesWritable("teacher")) {
    return error("LMS lesson uploads are disabled while Activities are in read-only mode.", 423);
  }
  const parsed = inputSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return error("Cloudflare R2 is limited to files up to 3 MB. Connect Google Drive to upload larger files.");
  const { classId } = await context.params;
  const subject = await prisma.subject.findFirst({
    where: { id: classId, teacherId: teacher.id, schoolId: teacher.schoolId },
    select: { id: true, gradeStatus: true }
  });
  if (!subject) return error("Class not found.", 404);
  if (subject.gradeStatus !== "DRAFT") return error("Recall the class record to Draft before uploading lesson files.", 409);

  try {
    const safeName = sanitizeR2FileName(parsed.data.fileName);
    const fileKey = "lms-lessons/" + classId + "/" + teacher.id + "-" +
      Date.now() + "-" + randomUUID() + "-" + safeName;
    const contentDisposition = 'attachment; filename="' + safeName + '"';
    const command = new PutObjectCommand({
      Bucket: getR2BucketName(),
      Key: fileKey,
      ContentType: parsed.data.fileType,
      ContentDisposition: contentDisposition
    });
    const uploadHeaders = {
      "Content-Type": parsed.data.fileType,
      "Content-Disposition": contentDisposition
    };
    const uploadUrl = await getSignedUrl(getR2Client(), command, {
      expiresIn: 15 * 60,
      signableHeaders: new Set(["content-type", "content-disposition"])
    });
    return reply({
      uploadUrl,
      uploadHeaders,
      fileKey,
      fileName: safeName,
      fileSize: parsed.data.fileSize,
      mimeType: parsed.data.fileType
    }, 201);
  } catch (cause) {
    const message = cause instanceof Error ? cause.message : "R2 is not configured.";
    console.error("LMS lesson upload URL could not be generated:", message);
    return error("Lesson file storage is not configured. Contact the portal administrator.", 503);
  }
}
