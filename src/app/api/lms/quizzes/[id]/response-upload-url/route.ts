import { randomUUID } from "node:crypto";
import { PutObjectCommand } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { NextResponse } from "next/server";
import { readJsonBodyLimited, RequestBodyTooLargeError } from "@/lib/request-body";
import { isCrossOriginMutation } from "@/lib/request-origin";
import { z } from "zod";
import { requireRole } from "@/lib/auth";
import { SchoolPrincipalContextError, withSchoolPrincipalContextTransaction } from "@/lib/tenant-context";
import { activitiesExplorationOnly, assertActivitiesWritable } from "@/lib/activity-feature-flags";
import { findPublishedStudentQuiz } from "@/lib/lms-quiz-access";
import { isQuizTimeLimitExpired, resolveLmsQuizRuntimeSettings, type LmsQuestionRecord } from "@/lib/lms-quiz-engine";
import { getR2BucketName, getR2Client, sanitizeR2FileName } from "@/lib/r2";
import { withPortalFileUploadUrlTelemetry } from "@/lib/portal-performance";

const MAX_UPLOAD_URL_REQUEST_BYTES = 4096;
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MAX_FILE_SIZE = 3 * 1024 * 1024;
const inputSchema = z.object({
  attemptId: z.string().trim().min(1).max(128),
  questionId: z.string().trim().min(1).max(128),
  fileName: z.string().trim().min(1).max(180),
  fileType: z.string().trim().max(255)
    .regex(/^[a-z0-9][a-z0-9!#$&^_.+-]*\/[a-z0-9][a-z0-9!#$&^_.+-]*$/i),
  fileSize: z.number().int().min(1).max(MAX_FILE_SIZE)
});
const headers = { "Cache-Control": "private, no-store" };
const reply = (body: unknown, status = 200) => NextResponse.json(body, { status, headers });
const error = (message: string, status = 400) => reply({ error: message }, status);

function snapshotQuestions(value: unknown): LmsQuestionRecord[] {
  return Array.isArray(value) ? value as LmsQuestionRecord[] : [];
}

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  return withPortalFileUploadUrlTelemetry("lms-quiz-response-upload-url", async telemetry => {
    if (isCrossOriginMutation(request)) return error("Cross-origin file uploads are not allowed.", 403);
    const student = await telemetry.measureStage("session", () => requireRole("STUDENT"));
    if (!student || student.isDemo) return error("A regular student account is required.", 401);
    telemetry.setRole("STUDENT");

    const { id: quizId } = await context.params;
    const prepared = await telemetry.measureStage("lookup", async () => {
      if (activitiesExplorationOnly || !assertActivitiesWritable("student")) {
        return { kind: "response" as const, response: error("Quiz file uploads are disabled while Activities are read-only or in exploration mode.", 423) };
      }

      let rawBody: unknown;
      try {
        rawBody = await readJsonBodyLimited(request, MAX_UPLOAD_URL_REQUEST_BYTES);
      } catch (cause) {
        const tooLarge = cause instanceof RequestBodyTooLargeError;
        return { kind: "response" as const, response: error(tooLarge ? "The quiz attachment request is too large." : "Choose a valid file up to 3 MB.", tooLarge ? 413 : 400) };
      }
      const parsed = inputSchema.safeParse(rawBody);
      if (!parsed.success) return { kind: "response" as const, response: error("Choose a valid file up to 3 MB.") };
      const input = parsed.data;
      const access = await findPublishedStudentQuiz(quizId, student);
      if (!access) return { kind: "response" as const, response: error("Quiz not found or not available to this student.", 404) };

      const scoped = await withSchoolPrincipalContextTransaction({
        id: student.id,
        schoolId: student.schoolId,
        role: "STUDENT",
        sessionVersion: student.sessionVersion,
        isDemo: student.isDemo
      }, async tx => {
        const attempt = await tx.lmsQuizAttempt.findFirst({
          where: {
            id: input.attemptId,
            quizId: access.quiz.id,
            studentId: student.id,
            enrollmentId: access.enrollment.id,
            status: "IN_PROGRESS"
          },
          include: {
            responses: {
              where: { questionId: input.questionId },
              select: { studentAnswerJson: true }
            }
          }
        });
        if (!attempt) return { kind: "missing" as const };
        let gradeStatus: string | null = null;
        if (!access.activity.practice) {
          const subject = await tx.subject.findFirst({
            where: { id: access.subject.id, schoolId: student.schoolId },
            select: { gradeStatus: true }
          });
          gradeStatus = subject?.gradeStatus ?? null;
        }
        return { kind: "data" as const, attempt, gradeStatus };
      }).catch(cause => {
        if (cause instanceof SchoolPrincipalContextError) return { kind: "missing" as const };
        throw cause;
      });
      if (scoped.kind === "missing") return { kind: "response" as const, response: error("This quiz attempt is no longer active.", 409) };
      const { attempt } = scoped;
      if (!attempt) return { kind: "response" as const, response: error("This quiz attempt is no longer active.", 409) };

      const questions = snapshotQuestions(attempt.questionSnapshot);
      const question = questions.find(item => item.id === input.questionId);
      if (!question || question.questionType !== "ESSAY") {
        return { kind: "response" as const, response: error("File attachments are available only for essay questions.", 422) };
      }
      const settings = resolveLmsQuizRuntimeSettings(attempt.settingsSnapshot, {
        timeLimitMinutes: access.quiz.timeLimitMinutes,
        hideTimer: access.quiz.hideTimer,
        displayMode: access.quiz.displayMode,
        preventBacktracking: access.quiz.preventBacktracking,
        randomizeQuestions: access.quiz.randomizeQuestions,
        shuffleChoices: access.quiz.shuffleChoices,
        questionPoolSize: access.quiz.questionPoolSize,
        feedbackMode: access.quiz.feedbackMode,
        passThresholdPercent: access.quiz.passThresholdPercent,
        partialCredit: access.quiz.partialCredit,
        maxAttempts: access.quiz.maxAttempts,
        negativeMarkingFactor: access.quiz.negativeMarkingFactor
      });
      if (isQuizTimeLimitExpired(attempt.startedAt, settings.timeLimitMinutes)) {
        return { kind: "response" as const, response: error("The quiz time limit has expired. Previously saved answers can still be submitted.", 409) };
      }
      if (!access.activity.practice && scoped.gradeStatus !== "DRAFT") {
        return { kind: "response" as const, response: error("The class grade record is closed. Ask the teacher to recall grades before uploading.", 409) };
      }

      const currentResponse = attempt.responses[0]?.studentAnswerJson;
      const currentAttachments = currentResponse && typeof currentResponse === "object" && !Array.isArray(currentResponse)
        ? (currentResponse as { attachments?: unknown }).attachments
        : [];
      if (Array.isArray(currentAttachments)) {
        if (currentAttachments.length >= 5) {
          return { kind: "response" as const, response: error("An essay response can include up to five files.", 409) };
        }
        const storedBytes = currentAttachments.reduce((total, item) => {
          if (!item || typeof item !== "object" || Array.isArray(item)) return total;
          const size = (item as { fileSize?: unknown }).fileSize;
          return total + (typeof size === "number" && Number.isSafeInteger(size) && size > 0 ? size : 0);
        }, 0);
        if (storedBytes + input.fileSize > 10 * 1024 * 1024) {
          return { kind: "response" as const, response: error("The combined size of essay attachments cannot exceed 10 MB.", 409) };
        }
      }

      return {
        data: {
          quizId: access.quiz.id,
          attemptId: attempt.id,
          studentId: student.id,
          fileName: input.fileName,
          fileSize: input.fileSize,
          mimeType: input.fileType
        }
      };
    });
    if (prepared.kind === "response") return prepared.response;

    try {
      const upload = await telemetry.measureStage("provider", async () => {
        const safeName = sanitizeR2FileName(prepared.data.fileName);
        const fileKey = "quiz-responses/" + prepared.data.quizId + "/" + prepared.data.attemptId + "/" + prepared.data.studentId + "/" +
          randomUUID() + "-" + safeName;
        const uploadHeaders = {
          "Content-Type": prepared.data.mimeType,
          "Content-Disposition": 'attachment; filename="' + safeName + '"'
        };
        const command = new PutObjectCommand({
          Bucket: getR2BucketName(),
          Key: fileKey,
          ContentLength: prepared.data.fileSize,
          ContentType: prepared.data.mimeType,
          ContentDisposition: uploadHeaders["Content-Disposition"]
        });
        const uploadUrl = await getSignedUrl(getR2Client(), command, {
          expiresIn: 15 * 60,
          signableHeaders: new Set(["content-type", "content-disposition", "content-length"])
        });
        return { uploadUrl, uploadHeaders, fileKey, safeName };
      });
      return reply({
        uploadUrl: upload.uploadUrl,
        uploadHeaders: upload.uploadHeaders,
        attachment: {
          fileKey: upload.fileKey,
          fileName: upload.safeName,
          fileSize: prepared.data.fileSize,
          mimeType: prepared.data.mimeType
        }
      }, 201);
    } catch {
      return error("Private file storage is temporarily unavailable. Please try again.", 503);
    }
  });
}
