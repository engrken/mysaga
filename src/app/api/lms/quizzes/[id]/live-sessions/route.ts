import { NextResponse } from "next/server";
import { z } from "zod";
import { requireRole } from "@/lib/auth";
import { checkAuthThrottle } from "@/lib/rate-limit";
import { prisma } from "@/lib/prisma";
import { isLiveQuizRuntimeEnabled } from "@/lib/live-quiz/feature-flags";
import { canTeacherHostLiveQuizSession } from "@/lib/live-quiz/access-control";
import { enqueueLiveQuizWakeup, dispatchPendingLiveQuizOutbox } from "@/lib/live-quiz/outbox";
import { isLiveQuizSupportedQuestionType } from "@/lib/live-quiz/contracts";
import { readBoundedLiveQuizJsonBody } from "@/lib/live-quiz/request-body";
import { digestLiveQuizJoinCode, generateLiveQuizJoinCode } from "@/lib/live-quiz/join-code";
import {
  buildStudentQuestionPayload,
  makeAttemptChoiceOrders,
  makeAttemptQuestionOrder,
  shuffleSecure,
  validateQuizQuestion,
  LmsQuizEngineError,
  type LmsQuestionRecord
} from "@/lib/lms-quiz-engine";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const headers = { "Cache-Control": "private, no-store" };
const reply = (body: unknown, status = 200) => NextResponse.json(body, { status, headers });
const error = (message: string, status = 400) => reply({ error: message }, status);

const inputSchema = z.object({
  mode: z.enum(["STANDARD", "RESILIENT"]).default("RESILIENT"),
  questionSeconds: z.number().int().min(5).max(300).default(20),
  gracePeriodSeconds: z.number().int().min(0).max(90).default(15),
  speedBonusEnabled: z.boolean().default(false),
  maxSpeedBonusPoints: z.number().int().min(0).max(1000).default(50)
}).strict();

function jsonValue(value: unknown) {
  return JSON.parse(JSON.stringify(value));
}

function isJoinCodeCollision(cause: unknown) {
  if (!cause || typeof cause !== "object") return false;
  const error = cause as { code?: unknown; meta?: { target?: unknown } };
  if (error.code !== "P2002") return false;
  const target = error.meta?.target;
  if (Array.isArray(target)) return target.some(value => String(value).includes("joinCodeHash"));
  return typeof target === "string" && target.includes("joinCodeHash");
}

async function createSessionWithUniqueCode(input: {
  quizId: string;
  schoolId: string;
  teacherId: string;
  mode: "STANDARD" | "RESILIENT";
  questionSeconds: number;
  gracePeriodSeconds: number;
  speedBonusEnabled: boolean;
  maxSpeedBonusPoints: number;
  settingsSnapshot: Record<string, unknown>;
  questionSnapshot: unknown[];
  questionCount: number;
  secret: string;
}) {
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const joinCode = generateLiveQuizJoinCode();
    const joinCodeHash = digestLiveQuizJoinCode(joinCode, input.secret);

    try {
      const session = await prisma.$transaction(async tx => {
        // Serialize session creation for this teacher so concurrent requests
        // cannot bypass the active-session cap.
        await tx.$queryRawUnsafe<Array<{ id: string }>>(
          'SELECT "id" FROM "User" WHERE "id" = $1 AND "schoolId" = $2 FOR UPDATE',
          input.teacherId,
          input.schoolId
        );

        const activeForQuiz = await tx.lmsLiveQuizSession.findFirst({
          where: {
            quizId: input.quizId,
            hostTeacherId: input.teacherId,
            schoolId: input.schoolId,
            status: { in: ["WAITING", "IN_PROGRESS", "PAUSED"] }
          },
          select: { id: true }
        });
        if (activeForQuiz) return { failure: "A live session for this quiz is already active. Restore its host panel instead of creating a duplicate." as const };

        const activeSessions = await tx.lmsLiveQuizSession.count({
          where: {
            hostTeacherId: input.teacherId,
            schoolId: input.schoolId,
            status: { in: ["WAITING", "IN_PROGRESS", "PAUSED"] }
          }
        });
        if (activeSessions >= 3) return { failure: "Finish or cancel an existing live session before creating another." as const };

        const created = await tx.lmsLiveQuizSession.create({
          data: {
            quizId: input.quizId,
            schoolId: input.schoolId,
            hostTeacherId: input.teacherId,
            joinCodeHash,
            mode: input.mode,
            gracePeriodSeconds: input.gracePeriodSeconds,
            settingsSnapshot: jsonValue({
              ...input.settingsSnapshot,
              mode: input.mode,
              questionSeconds: input.questionSeconds,
              speedBonusEnabled: input.speedBonusEnabled,
              maxSpeedBonusPoints: input.speedBonusEnabled ? input.maxSpeedBonusPoints : 0
            }),
            questionSnapshot: jsonValue(input.questionSnapshot),
            currentQuestionIndex: -1,
            eventSequence: 1
          },
          select: {
            id: true,
            status: true,
            mode: true,
            gracePeriodSeconds: true,
            createdAt: true
          }
        });

        await tx.lmsLiveQuizEvent.create({
          data: {
            sessionId: created.id,
            sequence: 1,
            eventType: "SESSION_CREATED",
            payload: jsonValue({
              status: "WAITING",
              questionCount: input.questionCount,
              mode: input.mode
            })
          }
        });
        await enqueueLiveQuizWakeup(tx, created.id, 1);

        return { session: created };
      });

      if ("failure" in session) return { failure: session.failure } as const;
      return { session: session.session, joinCode } as const;
    } catch (cause) {
      if (isJoinCodeCollision(cause)) continue;
      throw cause;
    }
  }

  return { failure: "SAGA could not reserve a unique join PIN. Please try again." } as const;
}

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  const teacher = await requireRole("TEACHER");
  if (!teacher) return error("Unauthorized.", 401);
  if (teacher.isDemo) return error("Demo teacher accounts cannot host live quiz sessions.", 423);
  if (!isLiveQuizRuntimeEnabled()) return error("SAGA Live Quiz sessions are not enabled in this environment.", 423);

  const throttle = await checkAuthThrottle(request, "live-quiz-create:" + teacher.id, 8);
  if (!throttle.allowed) return error("Too many live-session requests. Try again in 15 minutes.", 429);

  const body = await readBoundedLiveQuizJsonBody(request, 4_096);
  if (!body.ok) {
    return body.reason === "TOO_LARGE"
      ? error("The live-session settings request is too large.", 413)
      : error("Check the live quiz session settings and try again.", 400);
  }
  const parsed = inputSchema.safeParse(body.value);
  if (!parsed.success) return error("Check the live quiz session settings and try again.", 400);

  const { id: quizId } = await context.params;
  if (!quizId || quizId.length > 128) return error("Choose a valid LMS quiz.", 400);

  const configuredSecret = process.env.SAGA_LIVE_QUIZ_JOIN_CODE_SECRET;
  if (typeof configuredSecret !== "string" || Buffer.byteLength(configuredSecret, "utf8") < 32) {
    return error("Live Quiz PIN security is not configured for this environment.", 503);
  }
  const joinCodeSecret = configuredSecret;

  try {
    const quiz = await prisma.lmsQuiz.findUnique({
      where: { id: quizId },
      include: {
        activity: {
          include: {
            module: {
              include: {
                subject: {
                  select: {
                    id: true,
                    schoolId: true,
                    teacherId: true,
                    gradeStatus: true
                  }
                }
              }
            }
          }
        },
        questions: { orderBy: [{ orderIndex: "asc" }, { id: "asc" }] }
      }
    });

    if (!quiz) return error("Quiz not found.", 404);
    const activity = quiz.activity;
    const courseModule = activity.module;
    const subject = courseModule.subject;
    if (!canTeacherHostLiveQuizSession(teacher, { schoolId: subject.schoolId, hostTeacherId: subject.teacherId })) {
      return error("Quiz not found.", 404);
    }

    const now = new Date();
    if (activity.type !== "QUIZ" || !activity.isPublished || !courseModule.isPublished ||
        (activity.availableAt && activity.availableAt > now) ||
        (activity.dueAt && activity.dueAt <= now)) {
      return error("Publish and open this Learning Management quiz before hosting a live session.", 409);
    }
    if (!activity.practice && subject.gradeStatus !== "DRAFT") {
      return error("This class grade record is submitted or verified. New graded quiz sessions are locked.", 409);
    }
    if (!quiz.questions.length) return error("Add at least one question before hosting a live quiz.", 409);

    const questionRecords: LmsQuestionRecord[] = quiz.questions.map(question => ({
      id: question.id,
      questionType: question.questionType,
      prompt: question.prompt,
      points: question.points,
      orderIndex: question.orderIndex,
      configJson: question.configJson
    }));
    questionRecords.forEach(validateQuizQuestion);
    const unsupportedTypes = [...new Set(questionRecords.filter(question => !isLiveQuizSupportedQuestionType(question.questionType)).map(question => question.questionType))];
    if (unsupportedTypes.length) {
      return error("Live Quiz supports auto-graded Single Choice, Multiple Choice, True/False, Fill in the Blanks, Matching, Ordering, Image Choice, Image Marking, and Range Slider questions. Short Answer and Essay remain in the regular LMS Quiz.", 409);
    }

    const questionOrder = makeAttemptQuestionOrder(questionRecords, {
      randomize: quiz.randomizeQuestions,
      questionPoolSize: quiz.questionPoolSize
    });
    const choiceOrders = makeAttemptChoiceOrders(questionRecords, questionOrder, quiz.shuffleChoices);
    const byId = new Map(questionRecords.map(question => [question.id, question]));
    const questionSnapshot = questionOrder.map((questionId, index) => {
      const question = byId.get(questionId);
      if (!question) throw new Error("The live quiz question order is inconsistent.");
      const config = jsonValue(question.configJson) as Record<string, unknown>;
      // Randomize prompts and matches without changing their private grading keys.
      if (question.questionType === "ORDERING" && Array.isArray(config.items)) {
        config.items = shuffleSecure(config.items);
      }
      if (question.questionType === "MATCHING" && Array.isArray(config.rightItems)) {
        config.rightItems = shuffleSecure(config.rightItems);
      }
      const order = choiceOrders[questionId];
      if (Array.isArray(config.options) && order?.length) {
        const options = config.options as Array<{ id?: unknown }>;
        const optionById = new Map(options.map(option => [String(option.id ?? ""), option]));
        config.options = order.map(id => optionById.get(id)).filter(Boolean);
      }
      return { ...question, orderIndex: index, configJson: config };
    });

    const created = await createSessionWithUniqueCode({
      quizId: quiz.id,
      schoolId: subject.schoolId,
      teacherId: teacher.id,
      mode: parsed.data.mode,
      questionSeconds: parsed.data.questionSeconds,
      gracePeriodSeconds: parsed.data.gracePeriodSeconds,
      speedBonusEnabled: parsed.data.speedBonusEnabled,
      maxSpeedBonusPoints: parsed.data.maxSpeedBonusPoints,
      settingsSnapshot: {
        quizFeedbackMode: quiz.feedbackMode,
        partialCredit: quiz.partialCredit,
        negativeMarkingFactor: quiz.negativeMarkingFactor,
        gradingMethod: quiz.gradingMethod,
        randomizeQuestions: quiz.randomizeQuestions,
        shuffleChoices: quiz.shuffleChoices,
        questionPoolSize: quiz.questionPoolSize
      },
      questionSnapshot,
      questionCount: questionSnapshot.length,
      secret: joinCodeSecret
    });

    if (!("session" in created) || !created.session) {
      const failure = "failure" in created && typeof created.failure === "string"
        ? created.failure
        : "Could not reserve a live quiz session. Please try again.";
      return error(failure, 409);
    }
    await dispatchPendingLiveQuizOutbox().catch(() => undefined);
    return reply({
      session: {
        id: created.session.id,
        status: created.session.status,
        mode: created.session.mode,
        gracePeriodSeconds: created.session.gracePeriodSeconds,
        questionCount: questionSnapshot.length,
        createdAt: created.session.createdAt
      },
      // Returned once to the authenticated host. The database stores only the HMAC digest.
      joinCode: created.joinCode
    }, 201);
  } catch (cause) {
    if (cause instanceof LmsQuizEngineError) return error(cause.message, 422);
    return error("Could not create a live quiz session. Please try again.", 500);
  }
}

export async function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  const teacher = await requireRole("TEACHER");
  if (!teacher) return error("Unauthorized.", 401);
  if (teacher.isDemo) return error("Demo teacher accounts cannot manage live quiz sessions.", 423);
  if (!isLiveQuizRuntimeEnabled()) return error("SAGA Live Quiz sessions are not enabled in this environment.", 423);

  const throttle = await checkAuthThrottle(request, "live-quiz-restore:" + teacher.id, 120, 15 * 60_000, "identity");
  if (!throttle.allowed) return error("Too many session recovery requests. Try again shortly.", 429);

  const { id: quizId } = await context.params;
  if (!quizId || quizId.length > 128) return error("Choose a valid LMS quiz.", 400);

  try {
    const quiz = await prisma.lmsQuiz.findFirst({
      where: {
        id: quizId,
        activity: {
          module: {
            subject: {
              schoolId: teacher.schoolId,
              teacherId: teacher.id
            }
          }
        }
      },
      select: { id: true }
    });
    if (!quiz) return error("Quiz not found.", 404);

    const session = await prisma.lmsLiveQuizSession.findFirst({
      where: {
        quizId,
        schoolId: teacher.schoolId,
        hostTeacherId: teacher.id,
        status: { in: ["WAITING", "IN_PROGRESS", "PAUSED"] }
      },
      orderBy: { createdAt: "desc" }
    });
    if (!session) return reply({ session: null });

    const questions = Array.isArray(session.questionSnapshot)
      ? session.questionSnapshot as LmsQuestionRecord[]
      : [];
    const current = session.currentQuestionIndex >= 0
      ? questions[session.currentQuestionIndex]
      : null;
    const currentQuestion = current
      ? buildStudentQuestionPayload(current, undefined, false)
      : null;
    const settings = session.settingsSnapshot && typeof session.settingsSnapshot === "object" &&
      !Array.isArray(session.settingsSnapshot)
      ? session.settingsSnapshot as Record<string, unknown>
      : {};

    return reply({
      session: {
        id: session.id,
        status: session.status,
        mode: session.mode,
        gracePeriodSeconds: session.gracePeriodSeconds,
        questionCount: questions.length,
        createdAt: session.createdAt,
        currentQuestionIndex: session.currentQuestionIndex,
        currentQuestionEndsAt: session.currentQuestionEndsAt,
        currentQuestion,
        eventSequence: session.eventSequence,
        serverNow: new Date().toISOString(),
        questionSeconds: Number.isInteger(settings.questionSeconds) ? settings.questionSeconds : 20
      }
    });
  } catch {
    return error("Could not restore the active Live Quiz session.", 503);
  }
}

