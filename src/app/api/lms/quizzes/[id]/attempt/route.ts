import { HeadObjectCommand } from "@aws-sdk/client-s3";
import { NextResponse } from "next/server";
import { z } from "zod";
import { requireRole } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { activitiesExplorationOnly, assertActivitiesWritable } from "@/lib/activity-feature-flags";
import { LmsQuizEngineError, buildStudentQuestionPayload, makeAttemptChoiceOrders, makeAttemptQuestionOrder,
  assertQuizAttemptAvailable, canAnswerQuestionAtIndex, createLmsQuizRuntimeSettings, gradeLmsQuestion, isQuizTimeLimitExpired,
  resolveLmsQuizRuntimeSettings, validateQuizQuestion, type LmsQuestionRecord, type LmsQuizRuntimeSettings } from "@/lib/lms-quiz-engine";
import { findPublishedStudentQuiz } from "@/lib/lms-quiz-access";
import { getR2BucketName, getR2Client } from "@/lib/r2";
import { commitR2UploadIntents, scheduleR2UploadIntentDeletion } from "@/lib/r2-upload-intents";

export const dynamic = "force-dynamic";
const headers = { "Cache-Control": "private, no-store" };
const json = (body: unknown, status = 200) => NextResponse.json(body, { status, headers });
const error = (message: string, status = 400) => json({ error: message }, status);
const idSchema = z.string().trim().min(1).max(128);
const postSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("start") }),
  z.object({
    action: z.literal("save-answer"),
    attemptId: idSchema,
    questionId: idSchema,
    answer: z.unknown().refine(value => value !== undefined, "An answer value is required.")
  })
]);

type Snapshot = LmsQuestionRecord[];

function parseSnapshot(value: unknown, fallback: LmsQuestionRecord[]): Snapshot {
  if (!Array.isArray(value)) return fallback;
  return value as Snapshot;
}

function parseQuestionOrder(value: unknown, fallback: LmsQuestionRecord[]) {
  if (Array.isArray(value) && value.every(id => typeof id === "string")) return value as string[];
  return fallback.map(question => question.id);
}

function parseChoiceOrders(value: unknown): Record<string, string[]> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  const result: Record<string, string[]> = {};
  for (const [questionId, order] of Object.entries(value)) {
    if (Array.isArray(order) && order.every(id => typeof id === "string")) result[questionId] = order as string[];
  }
  return result;
}

function jsonValue(value: unknown) {
  return JSON.parse(JSON.stringify(value));
}

function extractQuizResponseFileKeys(value: unknown): string[] {
  if (!value || typeof value !== "object" || Array.isArray(value)) return [];
  const attachments = (value as { attachments?: unknown }).attachments;
  if (!Array.isArray(attachments)) return [];
  return attachments.flatMap(item => {
    if (!item || typeof item !== "object" || Array.isArray(item)) return [];
    const fileKey = (item as { fileKey?: unknown }).fileKey;
    return typeof fileKey === "string" ? [fileKey] : [];
  });
}

function studentAttemptPayload(
  attempt: {
    id: string; attemptNumber: number; startedAt: Date; questionOrder: unknown;
    questionSnapshot: unknown; settingsSnapshot: unknown; choiceOrders: unknown; lastQuestionIndex: number;
    responses: { questionId: string; studentAnswerJson: unknown }[];
  },
  quiz: LmsQuizRuntimeSettings,
  currentQuestions: LmsQuestionRecord[]
) {
  const settings = resolveLmsQuizRuntimeSettings(attempt.settingsSnapshot, quiz);
  const questions = parseSnapshot(attempt.questionSnapshot, currentQuestions);
  const order = parseQuestionOrder(attempt.questionOrder, questions);
  const choices = parseChoiceOrders(attempt.choiceOrders);
  const questionMap = new Map(questions.map(question => [question.id, question]));
  const responseMap = new Map(attempt.responses.map(response => [response.questionId, response.studentAnswerJson]));
  const orderedQuestions = order.map(id => questionMap.get(id)).filter((question): question is LmsQuestionRecord => !!question);
  orderedQuestions.forEach(validateQuizQuestion);
  const deadline = settings.timeLimitMinutes === null
    ? null : attempt.startedAt.getTime() + settings.timeLimitMinutes * 60_000;
  return {
    id: attempt.id,
    attemptNumber: attempt.attemptNumber,
    startedAt: attempt.startedAt,
    lastQuestionIndex: attempt.lastQuestionIndex,
    timeLimitMinutes: settings.timeLimitMinutes,
    remainingSeconds: deadline === null ? null : Math.max(0, Math.ceil((deadline - Date.now()) / 1000)),
    settings: {
      hideTimer: settings.hideTimer,
      displayMode: settings.displayMode,
      preventBacktracking: settings.preventBacktracking,
      feedbackMode: settings.feedbackMode
    },
    responses: Object.fromEntries(responseMap),
    questions: orderedQuestions.map(question =>
      buildStudentQuestionPayload(question, choices[question.id], false))
  };
}

export async function GET(_request: Request, context: { params: Promise<{ id: string }> }) {
  const student = await requireRole("STUDENT");
  if (!student) return error("Unauthorized.", 401);
  const { id } = await context.params;
  const access = await findPublishedStudentQuiz(id, student);
  if (!access) return error("Quiz not found or not available to this student.", 404);

  try {
    const [attempt, attemptsUsed] = await Promise.all([
      prisma.lmsQuizAttempt.findFirst({
        where: { quizId: access.quiz.id, studentId: student.id, enrollmentId: access.enrollment.id, status: "IN_PROGRESS" },
        include: { responses: { select: { questionId: true, studentAnswerJson: true } } },
        orderBy: { attemptNumber: "desc" }
      }),
      prisma.lmsQuizAttempt.count({ where: { quizId: access.quiz.id, studentId: student.id } })
    ]);
    return json({
      attempt: attempt
        ? studentAttemptPayload(attempt, access.quiz, access.quiz.questions)
        : null,
      attemptsUsed,
      maxAttempts: access.quiz.maxAttempts,
      canStart: !!attempt || attemptsUsed < access.quiz.maxAttempts
    });
  } catch (cause) {
    if (cause instanceof LmsQuizEngineError) return error(cause.message, cause.statusCode);
    return error("Could not load this quiz attempt.", 500);
  }
}

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  const student = await requireRole("STUDENT");
  if (!student) return error("Unauthorized.", 401);
  if (student.isDemo) return error("Demo student accounts cannot create quiz attempts.", 423);
  if (activitiesExplorationOnly || !assertActivitiesWritable("student")) {
    return error("Quiz attempts are disabled while Activities are in exploration mode.", 423);
  }

  const parsed = postSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return error("Check the quiz attempt request and try again.");
  const { id } = await context.params;
  const access = await findPublishedStudentQuiz(id, student);
  if (!access) return error("Quiz not found or not available to this student.", 404);

  const { quiz, activity, subject, enrollment } = access;
  try {
    if (quiz.questions.length === 0) return error("This quiz does not have any questions yet.", 409);
    quiz.questions.forEach(validateQuizQuestion);
    if (parsed.data.action === "start") {
      const started = await prisma.$transaction(async tx => {
        // Lock the class before the quiz so teacher revisions and attempt starts
        // use one consistent lock order and cannot deadlock each other.
        await tx.$queryRawUnsafe<Array<{ id: string }>>(
          'SELECT "id" FROM "Subject" WHERE "id" = $1 AND "schoolId" = $2 FOR UPDATE',
          subject.id, student.schoolId
        );
        await tx.$queryRawUnsafe<Array<{ id: string }>>(
          'SELECT "id" FROM "LmsQuiz" WHERE "id" = $1 FOR UPDATE', quiz.id
        );
        const currentQuiz = await tx.lmsQuiz.findUnique({ where: { id: quiz.id } });
        if (!currentQuiz || currentQuiz.activityId !== activity.id) {
          return { failure: "Quiz is no longer available." as const };
        }
        const runtimeSettings = createLmsQuizRuntimeSettings(currentQuiz);
        const [currentSubject, currentActivity, currentModule] = await Promise.all([
          tx.subject.findFirst({
            where: { id: subject.id, schoolId: student.schoolId },
            select: { gradeStatus: true }
          }),
          tx.lmsActivity.findFirst({
            where: { id: activity.id, type: "QUIZ", isPublished: true },
            select: { id: true, practice: true, moduleId: true }
          }),
          tx.lmsModule.findFirst({
            where: { id: activity.module.id, classId: subject.id, isPublished: true },
            select: { id: true }
          })
        ]);
        if (!currentSubject || !currentActivity || !currentModule || currentActivity.moduleId !== activity.module.id) {
          return { failure: "Quiz is no longer published or available." as const };
        }
        if (!currentActivity.practice && currentSubject.gradeStatus !== "DRAFT") {
          return { failure: "The class grade record has been submitted or verified. New graded quiz attempts are locked." as const };
        }
        const existing = await tx.lmsQuizAttempt.findFirst({
          where: { quizId: quiz.id, studentId: student.id, enrollmentId: enrollment.id, status: "IN_PROGRESS" },
          include: { responses: { select: { questionId: true, studentAnswerJson: true } } },
          orderBy: { attemptNumber: "desc" }
        });
        if (existing) return { attempt: existing, created: false };
        const used = await tx.lmsQuizAttempt.count({ where: { quizId: quiz.id, studentId: student.id } });
        assertQuizAttemptAvailable(used, runtimeSettings.maxAttempts);
        const questions = await tx.lmsQuizQuestion.findMany({
          where: { quizId: quiz.id },
          orderBy: [{ orderIndex: "asc" }, { id: "asc" }]
        });
        if (!questions.length) return { failure: "This quiz does not have any questions yet." as const };
        questions.forEach(validateQuizQuestion);
        const questionOrder = makeAttemptQuestionOrder(questions, {
          randomize: runtimeSettings.randomizeQuestions,
          questionPoolSize: runtimeSettings.questionPoolSize
        });
        const choiceOrders = makeAttemptChoiceOrders(questions, questionOrder, runtimeSettings.shuffleChoices);
        const byId = new Map(questions.map(question => [question.id, question]));
        const snapshot = questionOrder.map(questionId => byId.get(questionId)).filter(Boolean)
          .map(question => ({
            id: question!.id,
            questionType: question!.questionType,
            prompt: question!.prompt,
            points: question!.points,
            orderIndex: question!.orderIndex,
            configJson: question!.configJson
          }));
        const attempt = await tx.lmsQuizAttempt.create({
          data: {
            quizId: quiz.id,
            studentId: student.id,
            enrollmentId: enrollment.id,
            attemptNumber: used + 1,
            questionOrder: jsonValue(questionOrder),
            questionSnapshot: jsonValue(snapshot),
            settingsSnapshot: jsonValue(runtimeSettings),
            choiceOrders: jsonValue(choiceOrders)
          },
          include: { responses: { select: { questionId: true, studentAnswerJson: true } } }
        });
        return { attempt, created: true };
      });
      if ("failure" in started && started.failure) return error(started.failure, 409);
      return json({
        attempt: studentAttemptPayload(started.attempt, quiz, quiz.questions),
        created: started.created
      }, started.created ? 201 : 200);
    }

    if (parsed.data.action === "save-answer") {
      const input = parsed.data;
      const saved = await prisma.$transaction(async tx => {
        await tx.$queryRawUnsafe<Array<{ id: string }>>(
          'SELECT "id" FROM "LmsQuizAttempt" WHERE "id" = $1 AND "quizId" = $2 AND "studentId" = $3 FOR UPDATE',
          input.attemptId, quiz.id, student.id
        );
        const attempt = await tx.lmsQuizAttempt.findFirst({
          where: {
            id: input.attemptId, quizId: quiz.id, studentId: student.id,
            enrollmentId: enrollment.id, status: "IN_PROGRESS"
          }
        });
        if (!attempt) return { failure: "This quiz attempt is no longer active." as const, status: 409 as const };
        await tx.$queryRawUnsafe<Array<{ id: string }>>(
          'SELECT "id" FROM "Subject" WHERE "id" = $1 AND "schoolId" = $2 FOR UPDATE',
          subject.id, student.schoolId
        );
        const [lockedSubject, currentActivity] = await Promise.all([
          tx.subject.findFirst({
            where: { id: subject.id, schoolId: student.schoolId },
            select: { gradeStatus: true }
          }),
          tx.lmsActivity.findFirst({
            where: { id: activity.id, type: "QUIZ", isPublished: true },
            select: { id: true, practice: true, moduleId: true }
          })
        ]);
        const currentModule = currentActivity
          ? await tx.lmsModule.findFirst({
              where: { id: currentActivity.moduleId, classId: subject.id, isPublished: true },
              select: { id: true }
            })
          : null;
        if (!lockedSubject || !currentActivity || !currentModule) {
          return { failure: "Quiz is no longer published or available.", status: 409 as const };
        }
        if (!currentActivity.practice && lockedSubject.gradeStatus !== "DRAFT") {
          return { failure: "The class grade record is closed. Ask the teacher to recall grades before continuing this graded quiz.", status: 409 as const };
        }
        const runtimeSettings = resolveLmsQuizRuntimeSettings(attempt.settingsSnapshot, {
          timeLimitMinutes: quiz.timeLimitMinutes,
          hideTimer: quiz.hideTimer,
          displayMode: quiz.displayMode,
          preventBacktracking: quiz.preventBacktracking,
          randomizeQuestions: quiz.randomizeQuestions,
          shuffleChoices: quiz.shuffleChoices,
          questionPoolSize: quiz.questionPoolSize,
          feedbackMode: quiz.feedbackMode,
          passThresholdPercent: quiz.passThresholdPercent,
          partialCredit: quiz.partialCredit,
          maxAttempts: quiz.maxAttempts,
          negativeMarkingFactor: quiz.negativeMarkingFactor
        });
        if (isQuizTimeLimitExpired(attempt.startedAt, runtimeSettings.timeLimitMinutes)) {
          return { failure: "The quiz time limit has expired. Submit the answers already saved to finish this attempt." as const, status: 409 as const };
        }

        const snapshot = parseSnapshot(attempt.questionSnapshot, quiz.questions);
        const question = snapshot.find(item => item.id === input.questionId);
        const order = parseQuestionOrder(attempt.questionOrder, snapshot);
        const questionIndex = order.indexOf(input.questionId);
        if (!question || questionIndex < 0) return { failure: "That question is not part of this attempt." as const, status: 404 as const };
        if (!canAnswerQuestionAtIndex(questionIndex, attempt.lastQuestionIndex, runtimeSettings.preventBacktracking)) {
          return { failure: "This quiz requires sequential answering and does not allow backtracking.", status: 409 as const };
        }
        const grade = gradeLmsQuestion(question, input.answer, runtimeSettings.negativeMarkingFactor, runtimeSettings.partialCredit);
        const filePrefix = "quiz-responses/" + quiz.id + "/" + attempt.id + "/" + student.id + "/";
        const verifiedQuizUploads: Array<{ fileKey: string; fileSize: number; mimeType: string }> = [];
        if (question.questionType === "ESSAY" && input.answer && typeof input.answer === "object" &&
            !Array.isArray(input.answer)) {
          const payload = input.answer as { attachments?: unknown };
          const attachments = Array.isArray(payload.attachments) ? payload.attachments : [];
          if (attachments.length > 5) return { failure: "An essay response can include up to five files.", status: 422 as const };
          let totalBytes = 0;
          for (const attachment of attachments) {
            if (!attachment || typeof attachment !== "object" || Array.isArray(attachment)) {
              return { failure: "One of the attached files is invalid.", status: 422 as const };
            }
            const file = attachment as { fileKey?: unknown; fileSize?: unknown; mimeType?: unknown };
            if (typeof file.fileKey !== "string" || !file.fileKey.startsWith(filePrefix) ||
                file.fileKey.includes("..") || file.fileKey.includes("\\") ||
                typeof file.fileSize !== "number" || !Number.isSafeInteger(file.fileSize) ||
                file.fileSize < 1 || file.fileSize > 3 * 1024 * 1024 ||
                typeof file.mimeType !== "string") {
              return { failure: "One of the attached files is not valid for this quiz attempt.", status: 422 as const };
            }
            try {
              const stored = await getR2Client().send(new HeadObjectCommand({
                Bucket: getR2BucketName(),
                Key: file.fileKey
              }));
              if (stored.ContentLength !== file.fileSize || stored.ContentType !== file.mimeType) {
                return { failure: "An attached file could not be verified. Upload it again before saving.", status: 422 as const };
              }
              verifiedQuizUploads.push({ fileKey: file.fileKey, fileSize: file.fileSize, mimeType: file.mimeType });
            } catch {
              return { failure: "An attached file is missing from private storage. Upload it again before saving.", status: 422 as const };
            }
            totalBytes += file.fileSize;
          }
          if (totalBytes > 10 * 1024 * 1024) {
            return { failure: "The combined size of essay attachments cannot exceed 10 MB.", status: 422 as const };
          }
        }
        const responseKey = { attemptId_questionId: { attemptId: attempt.id, questionId: question.id } };
        const previousResponse = await tx.lmsQuizResponse.findUnique({
          where: responseKey,
          select: { studentAnswerJson: true }
        });
        const previousFileKeys = extractQuizResponseFileKeys(previousResponse?.studentAnswerJson)
          .filter(key => key.startsWith(filePrefix) && !key.includes("..") && !key.includes("\\"));

        const sourceQuestion = await tx.lmsQuizQuestion.findFirst({
          where: { id: question.id, quizId: quiz.id },
          select: { id: true }
        });
        const config = validateQuizQuestion(question) as { explanation?: string };
        const reveal = runtimeSettings.feedbackMode === "INSTANT";
        await tx.lmsQuizResponse.upsert({
          where: responseKey,
          create: {
            attemptId: attempt.id,
            questionId: question.id,
            sourceQuestionId: sourceQuestion?.id ?? null,
            studentAnswerJson: jsonValue(input.answer),
            isCorrect: reveal ? grade.isCorrect : null,
            pointsEarned: reveal ? grade.pointsEarned : null
          },
          update: {
            studentAnswerJson: jsonValue(input.answer),
            isCorrect: reveal ? grade.isCorrect : null,
            pointsEarned: reveal ? grade.pointsEarned : null,
            answeredAt: new Date()
          }
        });
        await commitR2UploadIntents(tx, {
          schoolId: student.schoolId, actorId: student.id,
          purpose: "QUIZ_RESPONSE_ATTACHMENT", scopeId: attempt.id, contextId: question.id
        }, verifiedQuizUploads);
        await tx.lmsQuizAttempt.update({
          where: { id: attempt.id },
          data: { lastQuestionIndex: Math.max(attempt.lastQuestionIndex, questionIndex) }
        });
        const persistedResponses = await tx.lmsQuizResponse.findMany({
          where: { attemptId: attempt.id },
          select: { studentAnswerJson: true }
        });
        const retainedFileKeys = new Set(persistedResponses.flatMap(response =>
          extractQuizResponseFileKeys(response.studentAnswerJson)
        ));
        const cleanupKeys = [...new Set(previousFileKeys)]
          .filter(key => !retainedFileKeys.has(key));
        return {
          ok: true,
          cleanupKeys,
          instantFeedback: reveal ? {
            correct: grade.isCorrect,
            pointsEarned: grade.pointsEarned,
            needsManualGrading: grade.needsManualGrading,
            explanation: config.explanation ?? ""
          } : undefined
        };
      });
      if ("failure" in saved && saved.failure) return error(saved.failure, saved.status ?? 409);
      const { cleanupKeys = [], ...response } = saved;
      if (cleanupKeys.length) {
        try {
          await scheduleR2UploadIntentDeletion(cleanupKeys);
        } catch {
          console.error("Superseded quiz response attachment cleanup could not be queued.");
        }
      }
      return json(response);
    }

    return error("Unsupported quiz attempt action.");
  } catch (cause) {
    if (cause instanceof LmsQuizEngineError) return error(cause.message, cause.statusCode);
    return error("Could not start or update this quiz attempt.", 500);
  }
}
