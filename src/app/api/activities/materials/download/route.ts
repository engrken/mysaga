import { GetObjectCommand } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { NextResponse } from "next/server";
import { getSession } from "@/lib/auth";
import { SchoolPrincipalContextError, withSchoolPrincipalContextTransaction } from "@/lib/tenant-context";
import { activityEnrollmentIdentity, activityHeaders, isPublicationDue } from "@/lib/class-activities";
import { getR2BucketName, getR2Client, sanitizeR2FileName } from "@/lib/r2";
import { withPortalFileDeliveryTelemetry } from "@/lib/portal-performance";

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

  const loaded = await telemetry.measureStage("lookup", () =>
    withSchoolPrincipalContextTransaction({
      id: user.id,
      schoolId: user.schoolId,
      role: user.role
    }, async tx => {
      const attachment = await tx.classActivityAttachment.findFirst({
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
        return { kind: "not-found" as const };
      }

      if (user.role === "TEACHER") {
        if (attachment.activity.subject.teacherId !== user.id) return { kind: "not-found" as const };
      } else {
        const now = new Date();
        if (!isPublicationDue(attachment.activity.publishAt, now) ||
            (attachment.activity.availableAt && attachment.activity.availableAt > now)) {
          return { kind: "not-found" as const };
        }
        const enrollment = await tx.enrollment.findFirst({
          where: {
            subjectId: attachment.activity.subjectId,
            OR: activityEnrollmentIdentity(user)
          },
          select: { id: true }
        });
        if (!enrollment) return { kind: "not-found" as const };
      }
      return { kind: "file" as const, fileKey: loaded.fileKey, fileName: attachment.fileName };
    }).catch(cause => {
      if (cause instanceof SchoolPrincipalContextError) return { kind: "unauthorized" as const };
      throw cause;
    })
  );
  if (loaded.kind === "unauthorized") return json("Sign in to access this class material.", 401);
  if (loaded.kind === "not-found") return json("File not found.", 404);
  const attachment = loaded.attachment;

  try {
    if (inline) {
      const contentType = previewContentType(loaded.fileName);
      if (!contentType) return json("Inline preview is supported for PDF and DOCX files only.", 415);
      const requestedRange = contentType === "application/pdf" ? request.headers.get("range") ?? undefined : undefined;
      const object = await telemetry.measureStage("provider", () => getR2Client().send(new GetObjectCommand({
        Bucket: getR2BucketName(),
        Key: attachment.fileKey!,
        ...(requestedRange ? { Range: requestedRange } : {})
      })));
      if (!object.Body) return json("The document is temporarily unavailable.", 503);
      const bytes = await telemetry.measureStage("provider", () => object.Body!.transformToByteArray());
      const responseBody = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
      const headers = new Headers({
        "Content-Type": contentType,
        "Content-Disposition": inlineDisposition(loaded.fileName),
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
      Key: loaded.fileKey,
      ResponseContentType: "application/octet-stream",
      ResponseContentDisposition: safeDisposition(loaded.fileName),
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
