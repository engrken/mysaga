import { GetObjectCommand } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { NextResponse } from "next/server";
import { getSession } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { activityHeaders, isPublicationDue } from "@/lib/class-activities";
import { getR2BucketName, getR2Client, sanitizeR2FileName } from "@/lib/r2";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const json = (message: string, status: number) =>
  NextResponse.json({ error: message }, { status, headers: activityHeaders });

function safeDisposition(fileName: string) {
  return 'attachment; filename="' + sanitizeR2FileName(fileName) + '"';
}

export async function GET(request: Request) {
  const user = await getSession();
  if (!user || (user.role !== "TEACHER" && user.role !== "STUDENT")) {
    return json("Sign in to access this class material.", 401);
  }
  const attachmentId = new URL(request.url).searchParams.get("attachmentId")?.trim();
  if (!attachmentId || attachmentId.length > 128) return json("File not found.", 404);

  const attachment = await prisma.classActivityAttachment.findFirst({
    where: {
      id: attachmentId,
      storageProvider: "CLOUDFLARE_R2",
      fileKey: { not: null },
      activity: {
        status: { in: ["OPEN", "CLOSED"] },
        subject: { schoolId: user.schoolId }
      }
    },
    select: {
      fileKey: true,
      fileName: true,
      activity: {
        select: {
          status: true,
          publishAt: true,
          availableAt: true,
          subjectId: true,
          subject: { select: { teacherId: true, schoolId: true } }
        }
      }
    }
  });
  if (!attachment?.fileKey || attachment.fileKey.includes("..") || attachment.fileKey.includes("\\")) {
    return json("File not found.", 404);
  }

  if (user.role === "TEACHER") {
    if (attachment.activity.subject.teacherId !== user.id) return json("File not found.", 404);
  } else {
    const now = new Date();
    if (!isPublicationDue(attachment.activity.publishAt, now) ||
        (attachment.activity.availableAt && attachment.activity.availableAt > now)) {
      return json("File not found.", 404);
    }
    const enrollment = await prisma.enrollment.findFirst({
      where: {
        subjectId: attachment.activity.subjectId,
        OR: [
          { studentUserId: user.id },
          ...(user.studentNumber ? [{
            studentUserId: null,
            studentNumber: { equals: user.studentNumber.trim(), mode: "insensitive" as const }
          }] : [])
        ]
      },
      select: { id: true }
    });
    if (!enrollment) return json("File not found.", 404);
  }

  try {
    const command = new GetObjectCommand({
      Bucket: getR2BucketName(),
      Key: attachment.fileKey,
      ResponseContentType: "application/octet-stream",
      ResponseContentDisposition: safeDisposition(attachment.fileName),
      ResponseCacheControl: "private, no-store"
    });
    const signedUrl = await getSignedUrl(getR2Client(), command, { expiresIn: 180 });
    return NextResponse.redirect(signedUrl, {
      status: 302,
      headers: { "Cache-Control": "private, no-store", "Referrer-Policy": "no-referrer" }
    });
  } catch (cause) {
    console.error("Authorized class material download could not be signed:", cause);
    return json("The file is temporarily unavailable. Please try again.", 503);
  }
}
