import { GetObjectCommand } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { NextResponse } from "next/server";
import { getSession } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { activityHeaders, activityEnrollmentIdentity } from "@/lib/class-activities";
import { getR2BucketName, getR2Client, sanitizeR2FileName } from "@/lib/r2";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const reply = (message: string, status: number) =>
  NextResponse.json({ error: message }, { status, headers: activityHeaders });

export async function GET(_request: Request, context: { params: Promise<{ id: string }> }) {
  const user = await getSession();
  if (!user || (user.role !== "TEACHER" && user.role !== "STUDENT")) {
    return reply("Sign in to access this lesson attachment.", 401);
  }
  const { id } = await context.params;
  if (!id || id.length > 128) return reply("File not found.", 404);

  const attachment = await prisma.lmsLessonAttachment.findFirst({
    where: {
      id,
      storageProvider: "CLOUDFLARE_R2",
      fileKey: { not: null },
      lesson: {
        activity: {
          isPublished: true,
          type: "LESSON",
          OR: [{ availableAt: null }, { availableAt: { lte: new Date() } }],
          module: {
            isPublished: true,
            subject: {
              schoolId: user.schoolId,
              ...(user.role === "TEACHER" ? { teacherId: user.id } : {
                enrollments: { some: { OR: activityEnrollmentIdentity(user) } }
              })
            }
          }
        }
      }
    },
    select: {
      fileKey: true,
      fileName: true,
      lesson: {
        select: {
          isLocked: true,
          isPreview: true,
          prerequisiteId: true,
          activity: {
            select: {
              module: {
                select: {
                  subject: { select: { id: true, schoolId: true, teacherId: true } }
                }
              }
            }
          }
        }
      }
    }
  });
  if (!attachment?.fileKey || attachment.fileKey.includes("..") || attachment.fileKey.includes("\\")) {
    return reply("File not found.", 404);
  }
  if (user.role === "TEACHER" && attachment.lesson.activity.module.subject.teacherId !== user.id) {
    return reply("File not found.", 404);
  }
  if (user.role === "STUDENT" && attachment.lesson.isLocked && !attachment.lesson.isPreview) {
    const prerequisiteId = attachment.lesson.prerequisiteId;
    if (!prerequisiteId) return reply("This lesson is locked.", 403);
    const progress = await prisma.lmsLessonProgress.findUnique({
      where: { studentId_lessonId: { studentId: user.id, lessonId: prerequisiteId } },
      select: { isCompleted: true }
    });
    if (!progress?.isCompleted) return reply("Complete the prerequisite lesson before downloading this file.", 403);
  }

  try {
    const command = new GetObjectCommand({
      Bucket: getR2BucketName(),
      Key: attachment.fileKey,
      ResponseContentType: "application/octet-stream",
      ResponseContentDisposition: 'attachment; filename="' + sanitizeR2FileName(attachment.fileName) + '"',
      ResponseCacheControl: "private, no-store"
    });
    const signedUrl = await getSignedUrl(getR2Client(), command, { expiresIn: 180 });
    return NextResponse.redirect(signedUrl, {
      status: 302,
      headers: { "Cache-Control": "private, no-store", "Referrer-Policy": "no-referrer" }
    });
  } catch (cause) {
    console.error("Authorized LMS lesson attachment download could not be signed:", cause);
    return reply("The file is temporarily unavailable. Please try again.", 503);
  }
}
