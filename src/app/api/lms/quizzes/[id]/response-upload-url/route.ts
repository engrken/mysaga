import { randomUUID } from "node:crypto";
import { PutObjectCommand } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { NextResponse } from "next/server";
import { z } from "zod";
import { requireRole } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { activitiesExplorationOnly, assertActivitiesWritable } from "@/lib/activity-feature-flags";
import { findPublishedStudentQuiz } from "@/lib/lms-quiz-access";
import { isQuizTimeLimitExpired, resolveLmsQuizRuntimeSettings, type LmsQuestionRecord } from "@/lib/lms-quiz-engine";
import { getR2BucketName, getR2Client, sanitizeR2FileName } from "@/lib/r2";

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
  const student = await requireRole("STUDENT");
  if (!student || student.isDemo) return error("A regular student account is required.", 401);
  if (activitiesExplorationOnly || !assertActivitiesWritable("student")) {
    return error("Quiz file uploads are disabled while Activities are read-only or in exploration mode.", 423);
  }

  const parsed = inputSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return error("Choose a valid file up to 3 MB.");
  const input = parsed.data;
  const { id: quizId } = await context.params;
  const access = await findPublishedStudentQuiz(quizId, student);
  if (!access) return error("Quiz not found or not available to this student.", 404);

  const attempt = await prisma.lmsQuizAttempt.findFirst({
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
  if (!attempt) return error("This quiz attempt is no longer active.", 409);

  const questions = snapshotQuestions(attempt.questionSnapshot);
  const question = questions.find(item => item.id === input.questionId);
  if (!question || question.questionType !== "ESSAY") {
    return error("File attachments are available only for essay questions.", 422);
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
    return error("The quiz time limit has expired. Previously saved answers can still be submitted.", 409);
  }
  if (!access.activity.practice) {
    const subject = await prisma.subject.findFirst({
      where: { id: access.subject.id, schoolId: student.schoolId },
      select: { gradeStatus: true }
    });
    if (!subject || subject.gradeStatus !== "DRAFT") {
      return error("The class grade record is closed. Ask the teacher to recall grades before uploading.", 409);
    }
  }

  const currentResponse = attempt.responses[0]?.studentAnswerJson;
  const currentAttachments = currentResponse && typeof currentResponse === "object" && !Array.isArray(currentResponse)
    ? (currentResponse as { attachments?: unknown }).attachments
    : [];
  if (Array.isArray(currentAttachments)) {
    if (currentAttachments.length >= 5) return error("An essay response can include up to five files.", 409);
    const storedBytes = currentAttachments.reduce((total, item) => {
      if (!item || typeof item !== "object" || Array.isArray(item)) return total;
      const size = (item as { fileSize?: unknown }).fileSize;
      return total + (typeof size === "number" && Number.isSafeInteger(size) && size > 0 ? size : 0);
    }, 0);
    if (storedBytes + input.fileSize > 10 * 1024 * 1024) {
      return error("The combined size of essay attachments cannot exceed 10 MB.", 409);
    }
  }

  try {
    const safeName = sanitizeR2FileName(input.fileName);
    const fileKey = "quiz-responses/" + access.quiz.id + "/" + attempt.id + "/" + student.id + "/" +
      randomUUID() + "-" + safeName;
    const uploadHeaders = {
      "Content-Type": input.fileType,
      "Content-Disposition": 'attachment; filename="' + safeName + '"'
    };
    const command = new PutObjectCommand({
      Bucket: getR2BucketName(),
      Key: fileKey,
      ContentType: input.fileType,
      ContentDisposition: uploadHeaders["Content-Disposition"]
    });
    const uploadUrl = await getSignedUrl(getR2Client(), command, {
      expiresIn: 15 * 60,
      signableHeaders: new Set(["content-type", "content-disposition"])
    });
    return reply({
      uploadUrl,
      uploadHeaders,
      attachment: {
        fileKey,
        fileName: safeName,
        fileSize: input.fileSize,
        mimeType: input.fileType
      }
    }, 201);
  } catch (cause) {
    console.error("LMS quiz response upload URL could not be generated:", cause);
    return error("Private file storage is temporarily unavailable. Please try again.", 503);
  }
}
