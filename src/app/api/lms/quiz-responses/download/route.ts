import { GetObjectCommand } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { NextResponse } from "next/server";
import { getSession } from "@/lib/auth";
import { SchoolPrincipalContextError, withSchoolPrincipalContextTransaction } from "@/lib/tenant-context";
import { activityHeaders } from "@/lib/class-activities";
import { getR2BucketName, getR2Client, sanitizeR2FileName } from "@/lib/r2";
import { withPortalFileDeliveryTelemetry } from "@/lib/portal-performance";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const reply = (message: string, status: number) =>
  NextResponse.json({ error: message }, { status, headers: activityHeaders });

export async function GET(request: Request) {
  return withPortalFileDeliveryTelemetry("lms-quiz-response-download", async telemetry => {
  const user = await telemetry.measureStage("session", () => getSession());
  if (!user || (user.role !== "TEACHER" && user.role !== "STUDENT")) {
    return reply("Sign in to access this quiz response file.", 401);
  }
  telemetry.setRole(user.role);

  const params = new URL(request.url).searchParams;
  const attemptId = params.get("attemptId")?.trim() || "";
  const questionId = params.get("questionId")?.trim() || "";
  const fileKey = params.get("fileKey")?.trim() || "";
  if (!attemptId || attemptId.length > 128 || !questionId || questionId.length > 128 ||
      !fileKey || fileKey.length > 1024 || fileKey.includes("..") || fileKey.includes("\\")) {
    return reply("File not found.", 404);
  }

  const prepared = await telemetry.measureStage("lookup", () =>
    withSchoolPrincipalContextTransaction({
    id: user.id,
    schoolId: user.schoolId,
    role: user.role,
    isDemo: user.isDemo
  }, async tx => {
      const attempt = await tx.lmsQuizAttempt.findFirst({
        where: {
          id: attemptId,
          ...(user.role === "STUDENT" ? { studentId: user.id } : {}),
          quiz: {
            activity: {
              module: {
                subject: {
                  schoolId: user.schoolId,
                  ...(user.role === "TEACHER" ? { teacherId: user.id } : {})
                }
              }
            }
          }
        },
        select: {
          id: true,
          quizId: true,
          studentId: true,
          responses: {
            where: { questionId },
            select: { studentAnswerJson: true }
          }
        }

      });
      return attempt;
  }).then(attempt => ({ kind: "data" as const, attempt })).catch(cause => {
    if (cause instanceof SchoolPrincipalContextError) {
      return { kind: "response" as const, response: reply("Sign in to access this quiz response file.", 401) };
    }
    throw cause;
    })
  );
  if (prepared.kind === "response") return prepared.response;
  const attempt = prepared.attempt;
  if (!attempt) return reply("File not found.", 404);

  const expectedPrefix = "quiz-responses/" + attempt.quizId + "/" + attempt.id + "/" + attempt.studentId + "/";
  if (!fileKey.startsWith(expectedPrefix)) return reply("File not found.", 404);

  const responseValue = attempt.responses[0]?.studentAnswerJson;
  const attachments = responseValue && typeof responseValue === "object" && !Array.isArray(responseValue)
    ? (responseValue as { attachments?: unknown }).attachments
    : null;
  if (!Array.isArray(attachments)) return reply("File not found.", 404);
  const attachment = attachments.find(item =>
    !!item && typeof item === "object" && !Array.isArray(item) &&
    (item as { fileKey?: unknown }).fileKey === fileKey
  ) as { fileName?: unknown } | undefined;
  if (!attachment || typeof attachment.fileName !== "string") return reply("File not found.", 404);

  try {
    const command = new GetObjectCommand({
      Bucket: getR2BucketName(),
      Key: fileKey,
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
