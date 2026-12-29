import { GetObjectCommand } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { NextResponse } from "next/server";
import { getSession } from "@/lib/auth";
import { activityHeaders, isPublicationDue } from "@/lib/class-activities";
import { getR2BucketName, getR2Client, sanitizeR2FileName } from "@/lib/r2";
import { withPortalFileDeliveryTelemetry } from "@/lib/portal-performance";
import {
  SchoolPrincipalContextError,
  withSchoolSessionReadContextTransaction
} from "@/lib/tenant-context";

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
  return "";
}

function inlineDisposition(fileName: string) {
  const safeName = sanitizeR2FileName(fileName);
  return "inline; filename=\"" + safeName + "\"; filename*=UTF-8''" + encodeURIComponent(fileName);
}

export async function GET(request: Request) {
  return withPortalFileDeliveryTelemetry("activity-material-download", async telemetry => {
  const user = await telemetry.measureStage("session", () => getSession());
  if (!user || (user.role !== "TEACHER" && user.role !== "STUDENT")) {
    return json("Sign in to access this class material.", 401);
  }
  telemetry.setRole(user.role);
  const params = new URL(request.url).searchParams;
  const attachmentId = params.get("attachmentId")?.trim();
  const inline = params.get("inline") === "1";
  if (!attachmentId || attachmentId.length > 128) return json("File not found.", 404);

  const attachmentLookup = await telemetry.measureStage("lookup", () =>
    withSchoolSessionReadContextTransaction({
      id: user.id,
      schoolId: user.schoolId,
      role: user.role,
      sessionVersion: user.sessionVersion,
      isDemo: user.isDemo
    }, async tx => {
      const candidate = await tx.classActivityAttachment.findFirst({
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
      if (!candidate?.fileKey || candidate.fileKey.includes("..") || candidate.fileKey.includes("\\")) {
        return null;
      }
      if (user.role === "TEACHER") {
        return candidate.activity.subject.teacherId === user.id ? candidate : null;
      }
      const now = new Date();
      if (!isPublicationDue(candidate.activity.publishAt, now) ||
          (candidate.activity.availableAt && candidate.activity.availableAt > now)) {
        return null;
      }
      const enrollment = await tx.enrollment.findFirst({
        where: {
          subjectId: candidate.activity.subjectId,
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
      return enrollment ? candidate : null;
    })
  ).then(attachment => ({ kind: "result" as const, attachment }))
    .catch(cause => {
      if (cause instanceof SchoolPrincipalContextError) {
        return { kind: "session-invalid" } as const;
      }
      throw cause;
    });
  if (attachmentLookup.kind === "session-invalid") {
    return json("Your school account is no longer active. Sign in again.", 401);
  }
  const attachment = attachmentLookup.attachment;
  if (!attachment) return json("File not found.", 404);

  try {
    if (inline) {
      const contentType = previewContentType(attachment.fileName);
      if (!contentType) return json("Inline preview is supported for PDF and DOCX files only.", 415);
      const requestedRange = contentType === "application/pdf" ? request.headers.get("range") ?? undefined : undefined;
      const object = await telemetry.measureStage("provider", () => getR2Client().send(new GetObjectCommand({
        Bucket: getR2BucketName(),
        Key: attachment.fileKey!,
        ...(requestedRange ? { Range: requestedRange } : {})
      })));
      if (!object.Body) return json("The document is temporarily unavailable.", 503);
      // Inline previews are buffered into memory for the response. Refuse unknown or
      // oversized provider lengths before consuming the stream; normal downloads
      // remain short-lived presigned redirects and are not buffered here.
      if (object.ContentLength === undefined || object.ContentLength < 0 || object.ContentLength > 3 * 1024 * 1024) {
        object.Body.destroy?.();
        return json("The document is too large to preview safely. Download the file instead.", 413);
      }
      const bytes = await telemetry.measureStage("provider", () => object.Body!.transformToByteArray());
      if (bytes.byteLength !== object.ContentLength || bytes.byteLength > 3 * 1024 * 1024) {
        return json("The document is too large to preview safely. Download the file instead.", 413);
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
      ResponseContentDisposition: safeDisposition(attachment.fileName),
      ResponseCacheControl: "private, no-store"
    });
    const signedUrl = await telemetry.measureStage("provider", () => getSignedUrl(getR2Client(), command, { expiresIn: 180 }));
    return NextResponse.redirect(signedUrl, {
      status: 302,
      headers: { "Cache-Control": "private, no-store", "Referrer-Policy": "no-referrer" }
    });
  } catch {
    return json("The file is temporarily unavailable. Please try again.", 503);
  }
  });
}
