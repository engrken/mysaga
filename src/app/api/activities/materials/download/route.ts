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

function previewContentType(fileName: string) {
  const extension = fileName.split(".").pop()?.toLowerCase();
  if (extension === "pdf") return "application/pdf";
  if (extension === "docx") return "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
  if (extension === "ppt") return "application/vnd.ms-powerpoint";
  if (extension === "pptx") return "application/vnd.openxmlformats-officedocument.presentationml.presentation";
  return "";
}

function inlineDisposition(fileName: string) {
  const safeName = sanitizeR2FileName(fileName);
  return "inline; filename=\"" + safeName + "\"; filename*=UTF-8''" + encodeURIComponent(fileName);
}

export async function GET(request: Request) {
  const user = await getSession();
  if (!user || (user.role !== "TEACHER" && user.role !== "STUDENT")) {
    return json("Sign in to access this class material.", 401);
  }
  const params = new URL(request.url).searchParams;
  const attachmentId = params.get("attachmentId")?.trim();
  const inline = params.get("inline") === "1";
  if (!attachmentId || attachmentId.length > 128) return json("File not found.", 404);

  const attachment = await prisma.classActivityAttachment.findFirst({
    where: {
      id: attachmentId,
      storageProvider: "CLOUDFLARE_R2",
      fileKey: { not: null },
      activity: {
        ...(user.role === "STUDENT" ? { status: { in: ["OPEN", "CLOSED"] } } : {}),
        subject: {
          schoolId: user.schoolId,
          ...(user.role === "TEACHER" ? { teacherId: user.id } : {})
        }
      }
    },
    select: {
      fileKey: true,
      fileName: true,
      activity: {
        select: {
          publishAt: true,
          availableAt: true,
          subjectId: true,
          subject: { select: { teacherId: true } }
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
    if (inline) {
      const contentType = previewContentType(attachment.fileName);
      if (!contentType) return json("Inline preview is supported for PDF, DOCX, PPT, and PPTX files only.", 415);
      const object = await getR2Client().send(new GetObjectCommand({
        Bucket: getR2BucketName(),
        Key: attachment.fileKey
      }));
      if (!object.Body) return json("The document is temporarily unavailable.", 503);
      const bytes = await object.Body.transformToByteArray();
      const responseBody = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
      return new Response(responseBody, {
        status: 200,
        headers: {
          "Content-Type": contentType,
          "Content-Disposition": inlineDisposition(attachment.fileName),
          "Cache-Control": "private, no-store",
          "X-Content-Type-Options": "nosniff",
          "Referrer-Policy": "no-referrer",
          "Cross-Origin-Resource-Policy": "same-origin",
          "Content-Security-Policy": "frame-ancestors 'self'"
        }
      });
    }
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
    console.error("Authorized class material retrieval could not be completed:", cause);
    return json("The file is temporarily unavailable. Please try again.", 503);
  }
}
