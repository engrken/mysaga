import { GetObjectCommand } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { NextResponse } from "next/server";
import { getSession } from "@/lib/auth";
import { activityHeaders } from "@/lib/class-activities";
import { getR2BucketName, getR2Client, sanitizeR2FileName } from "@/lib/r2";
import { canDownloadSubmissionFile } from "@/lib/submission-download-access";
import { createPortalFileDeliveryTelemetry } from "@/lib/portal-performance";
import type { Prisma } from "@/generated/prisma/client";
import {
  SchoolPrincipalContextError,
  withSchoolSessionReadContextTransaction
} from "@/lib/tenant-context";

export const runtime = "nodejs";

const json = (message: string, status: number) =>
  NextResponse.json({ error: message }, { status, headers: activityHeaders });

function safeDisposition(fileName: string) {
  const safeName = sanitizeR2FileName(fileName);
  return 'attachment; filename="' + safeName + '"';
}

export async function GET(request: Request) {
  const telemetry = createPortalFileDeliveryTelemetry("submission-file-download");
  const respond = (message: string, status: number) => {
    telemetry.setResponse(status);
    return json(message, status);
  };

  try {
    const sessionStartedAt = telemetry.startStage();
    const user = await getSession();
    telemetry.recordStage("session", sessionStartedAt);
    if (!user || (user.role !== "TEACHER" && user.role !== "STUDENT")) {
      return respond("Sign in to access this file.", 401);
    }
    telemetry.setRole(user.role);

    const params = new URL(request.url).searchParams;
    const attachmentId = params.get("attachmentId")?.trim();
    const submissionId = params.get("submissionId")?.trim();
    if (!!attachmentId === !!submissionId ||
        (attachmentId && attachmentId.length > 128) ||
        (submissionId && submissionId.length > 128)) {
      return respond("File not found.", 404);
    }

    const lookupStartedAt = telemetry.startStage();
    let target: { fileKey: string; fileName: string | null } | null;
    try {
      target = await withSchoolSessionReadContextTransaction({
        id: user.id,
        schoolId: user.schoolId,
        role: user.role,
        sessionVersion: user.sessionVersion,
        isDemo: user.isDemo
      }, async (tx: Prisma.TransactionClient) => {
        const now = new Date();
        const whereActivity = {
          subject: {
            schoolId: user.schoolId,
            ...(user.role === "TEACHER" ? { teacherId: user.id } : {})
          },
          ...(user.role === "STUDENT" ? { AND: [{ OR: [{ publishAt: null }, { publishAt: { lte: now } }] }] } : {})
        };
        const whereEnrollment = user.role === "STUDENT"
          ? { enrollment: { OR: [
              { studentUserId: user.id },
              ...(user.studentNumber ? [{
                studentUserId: null,
                studentNumber: { equals: user.studentNumber.trim(), mode: "insensitive" as const }
              }] : [])
            ] } }
          : {};

        if (attachmentId) {
          const attachment = await tx.activitySubmissionFile.findFirst({
            where: {
              id: attachmentId,
              storageProvider: "CLOUDFLARE_R2",
              fileKey: { not: null },
              submission: {
                activity: whereActivity,
                ...whereEnrollment
              }
            },
            select: {
              fileKey: true,
              fileName: true,
              submission: {
                select: {
                  enrollment: { select: { studentUserId: true, studentNumber: true } },
                  activity: { select: { subject: { select: { schoolId: true, teacherId: true } } } }
                }
              }
            }
          });
          if (!attachment?.fileKey || !canDownloadSubmissionFile({
            id: user.id, role: user.role, schoolId: user.schoolId, studentNumber: user.studentNumber
          }, {
            schoolId: attachment.submission.activity.subject.schoolId,
            teacherId: attachment.submission.activity.subject.teacherId,
            enrollment: attachment.submission.enrollment
          })) return null;
          return { fileKey: attachment.fileKey, fileName: attachment.fileName };
        }

        if (submissionId) {
          const submission = await tx.activitySubmission.findFirst({
            where: {
              id: submissionId,
              storageProvider: "CLOUDFLARE_R2",
              fileKey: { not: null },
              activity: whereActivity,
              ...whereEnrollment
            },
            select: {
              fileKey: true,
              fileName: true,
              enrollment: { select: { studentUserId: true, studentNumber: true } },
              activity: { select: { subject: { select: { schoolId: true, teacherId: true } } } }
            }
          });
          if (!submission?.fileKey || !canDownloadSubmissionFile({
            id: user.id, role: user.role, schoolId: user.schoolId, studentNumber: user.studentNumber
          }, {
            schoolId: submission.activity.subject.schoolId,
            teacherId: submission.activity.subject.teacherId,
            enrollment: submission.enrollment
          })) return null;
          return { fileKey: submission.fileKey, fileName: submission.fileName };
        }

        return null;
      });
    } catch (cause) {
      telemetry.recordStage("lookup", lookupStartedAt);
      if (cause instanceof SchoolPrincipalContextError) {
        return respond("Your school account is no longer active. Sign in again.", 401);
      }
      throw cause;
    }
    telemetry.recordStage("lookup", lookupStartedAt);
    if (!target) return respond("File not found.", 404);
    const fileKey = target.fileKey;
    const fileName = target.fileName;

    if (!fileKey || !fileName || fileKey.includes("..") || fileKey.includes("\\")) {
      return respond("File not found.", 404);
    }

    const providerStartedAt = telemetry.startStage();
    const command = new GetObjectCommand({
      Bucket: getR2BucketName(),
      Key: fileKey,
      ResponseContentType: "application/octet-stream",
      ResponseContentDisposition: safeDisposition(fileName),
      ResponseCacheControl: "private, no-store"
    });
    const signedUrl = await getSignedUrl(getR2Client(), command, { expiresIn: 180 });
    telemetry.recordStage("provider", providerStartedAt);
    telemetry.setResponse(302);
    return NextResponse.redirect(signedUrl, {
      status: 302,
      headers: {
        "Cache-Control": "private, no-store",
        "Referrer-Policy": "no-referrer"
      }
    });
  } catch (cause) {
    if (cause instanceof SchoolPrincipalContextError) {
      return respond("Your school account is no longer active. Sign in again.", 401);
    }
    // The telemetry event records only a safe failure category and duration;
    // provider errors, object keys, and signed URLs are intentionally omitted.
    return respond("The file is temporarily unavailable. Please try again.", 503);
  } finally {
    telemetry.finish();
  }
}
