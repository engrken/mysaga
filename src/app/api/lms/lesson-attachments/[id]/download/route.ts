import { GetObjectCommand } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { NextResponse } from "next/server";
import { getSession } from "@/lib/auth";
import { activityHeaders, activityEnrollmentIdentity } from "@/lib/class-activities";
import { getR2BucketName, getR2Client, sanitizeR2FileName } from "@/lib/r2";
import { withPortalFileDeliveryTelemetry } from "@/lib/portal-performance";
import {
  SchoolPrincipalContextError,
  withSchoolSessionReadContextTransaction
} from "@/lib/tenant-context";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const reply = (message: string, status: number) =>
  NextResponse.json({ error: message }, { status, headers: activityHeaders });

function previewContentType(fileName: string) {
  const extension = fileName.split(".").pop()?.toLowerCase();
  if (extension === "pdf") return "application/pdf";
  if (extension === "docx") return "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
  return "";
}

function inlineDisposition(fileName: string) {
  const safeName = sanitizeR2FileName(fileName);
  return "inline; filename=\"" + safeName + "\"; filename*=UTF-8''" + encodeURIComponent(fileName);
}

export async function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  return withPortalFileDeliveryTelemetry("lms-lesson-attachment-download", async telemetry => {
  const user = await telemetry.measureStage("session", () => getSession());
  if (!user || (user.role !== "TEACHER" && user.role !== "STUDENT")) {
    return reply("Sign in to access this lesson attachment.", 401);
  }
  telemetry.setRole(user.role);
  const { id } = await context.params;
  if (!id || id.length > 128) return reply("File not found.", 404);
  const inline = new URL(request.url).searchParams.get("inline") === "1";

  const lookupResult = await telemetry.measureStage("lookup", () =>
    withSchoolSessionReadContextTransaction({
      id: user.id,
      schoolId: user.schoolId,
      role: user.role,
      sessionVersion: user.sessionVersion,
      isDemo: user.isDemo
    }, async tx => {
      const attachment = await tx.lmsLessonAttachment.findFirst({
        where: {
          id,
          storageProvider: "CLOUDFLARE_R2",
          fileKey: { not: null },
          lesson: {
            activity: {
              type: "LESSON",
              ...(user.role === "STUDENT" ? {
                isPublished: true,
                OR: [{ availableAt: null }, { availableAt: { lte: new Date() } }],
                module: {
                  isPublished: true,
                  subject: {
                    schoolId: user.schoolId,
                    enrollments: { some: { OR: activityEnrollmentIdentity(user) } }
                  }
                }
              } : {
                module: { subject: { schoolId: user.schoolId, teacherId: user.id } }
              })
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
      if (!attachment) return { kind: "missing" } as const;
      if (user.role === "STUDENT" && attachment.lesson.isLocked && !attachment.lesson.isPreview) {
        const prerequisiteId = attachment.lesson.prerequisiteId;
        if (!prerequisiteId) return { kind: "locked" } as const;
        const progress = await tx.lmsLessonProgress.findUnique({
          where: { studentId_lessonId: { studentId: user.id, lessonId: prerequisiteId } },
          select: { isCompleted: true }
        });
        if (!progress?.isCompleted) return { kind: "locked" } as const;
      }
      return { kind: "found", attachment } as const;
    })
  ).catch(cause => {
    if (cause instanceof SchoolPrincipalContextError) {
      return { kind: "session-invalid" } as const;
    }
    throw cause;
  });
  if (lookupResult.kind === "session-invalid") {
    return reply("Your school account is no longer active. Sign in again.", 401);
  }
  if (lookupResult.kind === "missing") return reply("File not found.", 404);
  if (lookupResult.kind === "locked") return reply("Complete the prerequisite lesson before viewing or downloading this file.", 403);
  const attachment = lookupResult.attachment;
  if (!attachment.fileKey || attachment.fileKey.includes("..") || attachment.fileKey.includes("\\")) {
    return reply("File not found.", 404);
  }
  if (user.role === "TEACHER" && attachment.lesson.activity.module.subject.teacherId !== user.id) {
    return reply("File not found.", 404);
  }

  try {
    if (inline) {
      const contentType = previewContentType(attachment.fileName);
      if (!contentType) return reply("Inline preview is supported for PDF and DOCX files only.", 415);
      const requestedRange = contentType === "application/pdf" ? request.headers.get("range") ?? undefined : undefined;
      const object = await telemetry.measureStage("provider", () => getR2Client().send(new GetObjectCommand({
        Bucket: getR2BucketName(),
        Key: attachment.fileKey!,
        ...(requestedRange ? { Range: requestedRange } : {})
      })));
      if (!object.Body) return reply("The document is temporarily unavailable.", 503);
      // Inline previews are buffered into memory for the response. Refuse unknown or
      // oversized provider lengths before consuming the stream; normal downloads
      // remain short-lived presigned redirects and are not buffered here.
      if (object.ContentLength === undefined || object.ContentLength < 0 || object.ContentLength > 3 * 1024 * 1024) {
        object.Body.destroy?.();
        return reply("The document is too large to preview safely. Download the file instead.", 413);
      }
      const bytes = await telemetry.measureStage("provider", () => object.Body!.transformToByteArray());
      if (bytes.byteLength !== object.ContentLength || bytes.byteLength > 3 * 1024 * 1024) {
        return reply("The document is too large to preview safely. Download the file instead.", 413);
      }
      const responseBody = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
      const headers = new Headers({
        "Content-Type": contentType,
        "Content-Disposition": inlineDisposition(attachment.fileName),
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
        "Referrer-Policy": "no-referrer",
        "Cross-Origin-Resource-Policy": "same-origin",
        "Content-Security-Policy": "frame-ancestors 'self'"
      });
      if (contentType === "application/pdf") headers.set("Accept-Ranges", "bytes");
      if (object.ContentRange) headers.set("Content-Range", object.ContentRange);
      if (object.ContentLength !== undefined) headers.set("Content-Length", String(object.ContentLength));
      return new Response(responseBody, {
        status: object.ContentRange ? 206 : 200,
        headers
      });
    }
    const command = new GetObjectCommand({
      Bucket: getR2BucketName(),
      Key: attachment.fileKey,
      ResponseContentType: "application/octet-stream",
      ResponseContentDisposition: 'attachment; filename="' + sanitizeR2FileName(attachment.fileName) + '"',
      ResponseCacheControl: "private, no-store"
    });
    const signedUrl = await telemetry.measureStage("provider", () => getSignedUrl(getR2Client(), command, { expiresIn: 180 }));
    return NextResponse.redirect(signedUrl, {
      status: 302,
      headers: { "Cache-Control": "private, no-store", "Referrer-Policy": "no-referrer" }
    });
  } catch {
    return reply("The file is temporarily unavailable. Please try again.", 503);
  }
  });
}
