import { NextResponse } from "next/server";
import { z } from "zod";
import { requireRole } from "@/lib/auth";
import { checkAuthThrottle } from "@/lib/rate-limit";
import { prisma } from "@/lib/prisma";
import { activityEnrollmentIdentity } from "@/lib/class-activities";
import { isLiveQuizRuntimeEnabled } from "@/lib/live-quiz/feature-flags";
import { authorizeLiveQuizStudentSession } from "@/lib/live-quiz/access-control";
import { classifyLiveQuizAnswerReceipt, resolveLiveQuizAnswerTimeline } from "@/lib/live-quiz/session-state";
import { calculateLiveQuizGameScore } from "@/lib/live-quiz/scoring";
import { enqueueLiveQuizWakeup, dispatchPendingLiveQuizOutbox } from "@/lib/live-quiz/outbox";
import {
  gradeLmsQuestion,
  LmsQuizEngineError,
  validateQuizQuestion,
  type LmsQuestionRecord
} from "@/lib/lms-quiz-engine";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const headers = { "Cache-Control": "private, no-store" };
const reply = (body: unknown, status = 200) => NextResponse.json(body, { status, headers });
const error = (message: string, status = 400) => reply({ error: message }, status);

const inputSchema = z.object({
  questionKey: z.string().min(1).max(128),
  idempotencyKey: z.string().min(16).max(96).regex(/^[A-Za-z0-9_-]+$/),
  answer: z.unknown(),
  clientQueuedAt: z.string().datetime().optional()
}).strict();

function jsonValue(value: unknown) {
  return JSON.parse(JSON.stringify(value));
}

function parseQuestions(value: unknown): LmsQuestionRecord[] {
  if (!Array.isArray(value)) throw new Error("The stored Live Quiz question snapshot is invalid.");
  return value as LmsQuestionRecord[];
}

function toRecord(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  return value as Record<string, unknown>;
}

function isUniqueConflict(cause: unknown) {
  return Boolean(cause && typeof cause === "object" &&
    (cause as { code?: unknown }).code === "P2002");
}

function toReceipt(answer: {
  idempotencyKey: string;
  questionKey: string;
  status: "ACCEPTED" | "ACCEPTED_GRACE" | "LATE_REJECTED";
  serverReceivedAt: Date;
  eventSequence: number;
  gamePoints: number;
  speedBonusPoints: number;
}, alreadyReceived: boolean) {
  return {
    idempotencyKey: answer.idempotencyKey,
    questionKey: answer.questionKey,
    status: answer.status,
    receivedAt: answer.serverReceivedAt.toISOString(),
    gamePoints: answer.gamePoints,
    speedBonusPoints: answer.speedBonusPoints,
    eventSequence: answer.eventSequence,
    alreadyReceived
  };
}

export async function POST(
  request: Request,
  context: { params: Promise<{ sessionId: string }> }
) {
  const student = await requireRole("STUDENT");
  if (!student) return error("Unauthorized.", 401);
  if (student.isDemo) return error("Demo student accounts cannot submit live quiz answers.", 423);
  if (!isLiveQuizRuntimeEnabled()) return error("SAGA Live Quiz sessions are not enabled in this environment.", 423);

  const { sessionId } = await context.params;
  if (!sessionId || sessionId.length > 128) return error("Choose a valid Live Quiz session.", 400);

  const bodyText = await request.text().catch(() => "");
  if (!bodyText || Buffer.byteLength(bodyText, "utf8") > 16_384) {
    return error("The answer payload is empty or too large.", 413);
  }

  let body: unknown;
  try {
    body = JSON.parse(bodyText);
  } catch {
    return error("The answer payload is not valid JSON.", 400);
  }
  const parsed = inputSchema.safeParse(body);
  if (!parsed.success || !body || typeof body !== "object" ||
      !Object.prototype.hasOwnProperty.call(body, "answer")) {
    return error("Check the answer and try submitting again.", 400);
  }

  const throttle = await checkAuthThrottle(
    request,
    "live-quiz-answer:" + student.id + ":" + sessionId,
    240,
    undefined,
    "identity"
  );
  if (!throttle.allowed) return error("Too many answer retries. Your saved answer remains on this device; try again shortly.", 429);

  // Capture receipt time before waiting for the session row lock. ClientQueuedAt is audit-only.
  const serverReceivedAt = new Date();
  const clientQueuedAt = parsed.data.clientQueuedAt ? new Date(parsed.data.clientQueuedAt) : null;

  try {
    const result = await prisma.$transaction(async tx => {
      await tx.$queryRawUnsafe<Array<{ id: string }>>(
        'SELECT "id" FROM "LmsLiveQuizSession" WHERE "id" = $1 AND "schoolId" = $2 FOR UPDATE',
        sessionId,
        student.schoolId
      );

      const session = await tx.lmsLiveQuizSession.findFirst({
        where: { id: sessionId, schoolId: student.schoolId },
        include: {
          quiz: {
            include: {
              activity: {
                include: {
                  module: {
                    include: {
                      subject: { select: { id: true, schoolId: true } }
                    }
                  }
                }
              }
            }
          }
        }
      });
      if (!session) return { failure: "Live Quiz session not found.", status: 404 as const };

      const subject = session.quiz.activity.module.subject;
      const enrollments = await tx.enrollment.findMany({
        where: {
          subjectId: subject.id,
          OR: activityEnrollmentIdentity(student)
        },
        orderBy: { id: "asc" },
        select: { id: true, studentUserId: true }
      });
      const enrollment = enrollments.find(row => row.studentUserId === student.id) ?? enrollments[0] ?? null;

      const participant = await tx.lmsLiveQuizParticipant.findUnique({
        where: { sessionId_studentId: { sessionId, studentId: student.id } },
        select: { id: true, status: true }
      });
      if (!participant) {
        return { failure: "Join this Live Quiz session before submitting an answer.", status: 403 as const };
      }
      const terminalRecovery = session.status === "COMPLETED" || session.status === "CANCELLED";
      const access = authorizeLiveQuizStudentSession({
        student,
        sessionSchoolId: session.schoolId,
        subjectSchoolId: subject.schoolId,
        enrolled: Boolean(enrollment),
        participantStatus: participant.status,
        // A finished session may be re-opened only by its existing participant.
        // Current enrollment and LEFT presence are not prerequisites for reconciling
        // an already-issued answer queue after the class/session has ended.
        requireEnrollment: !terminalRecovery,
        participantAccess: terminalRecovery ? "existing" : "active"
      });
      if (!access.allowed) {
        if (access.reason === "TENANT_MISMATCH") {
          return { failure: "Live Quiz session not found.", status: 404 as const };
        }
        if (access.reason === "NOT_ENROLLED") {
          return { failure: "You are no longer enrolled in this class.", status: 403 as const };
        }
        return { failure: "Join this Live Quiz session before submitting an answer.", status: 403 as const };
      }

      const existingByKey = await tx.lmsLiveQuizAnswer.findUnique({
        where: { idempotencyKey: parsed.data.idempotencyKey }
      });
      if (existingByKey) {
        if (existingByKey.sessionId !== session.id ||
            existingByKey.participantId !== participant.id ||
            existingByKey.questionKey !== parsed.data.questionKey) {
          return { failure: "This answer key was already used for a different submission.", status: 409 as const };
        }
        return {
          receipt: toReceipt(existingByKey, true)
        };
      }

      // A different tab/device can retry the same participant/question with a
      // different idempotency key. Return the one durable receipt rather than
      // a generic conflict so the other local retry copy can be reconciled.
      const existingForQuestion = await tx.lmsLiveQuizAnswer.findUnique({
        where: {
          participantId_questionKey: {
            participantId: participant.id,
            questionKey: parsed.data.questionKey
          }
        }
      });
      if (existingForQuestion) {
        return {
          receipt: toReceipt(existingForQuestion, true)
        };
      }

      // Idempotent receipt replay remains available after a participant leaves
      // or loses enrollment. A genuinely new request sent after the terminal
      // timestamp is rejected and is never recorded as a new answer.
      if (terminalRecovery && (
        !session.completedAt ||
        serverReceivedAt.getTime() >= session.completedAt.getTime()
      )) {
        return {
          failure: "This Live Quiz session has ended. The saved answer was not received before it ended.",
          status: 409 as const
        };
      }

      if (session.status === "WAITING" || session.currentQuestionIndex < 0) {
        return { failure: "The Live Quiz is not accepting answers right now.", status: 409 as const };
      }

      const questions = parseQuestions(session.questionSnapshot);
      const questionIndex = questions.findIndex(item => item.id === parsed.data.questionKey);
      if (questionIndex < 0 || questionIndex > session.currentQuestionIndex) {
        return { failure: "This question is not part of the active Live Quiz session.", status: 409 as const };
      }
      const question = questions[questionIndex];
      validateQuizQuestion(question);

      // The host may advance while this request waits for the session lock.
      // Reconstruct whether the answer arrived before the actual close time.
      const timelineEvents = await tx.lmsLiveQuizEvent.findMany({
        where: {
          sessionId: session.id,
          eventType: {
            in: ["QUESTION_OPENED", "SESSION_PAUSED", "SESSION_RESUMED", "QUESTION_CLOSED", "SESSION_COMPLETED", "SESSION_CANCELLED"]
          }
        },
        orderBy: { sequence: "asc" },
        select: { eventType: true, sequence: true, payload: true }
      });
      const timeline = resolveLiveQuizAnswerTimeline({
        questionKey: question.id,
        serverReceivedAt,
        events: timelineEvents
      });
      if (!timeline.deadlineAt) {
        return { failure: "The question timing history is unavailable. Ask the host to resynchronize the session.", status: 409 as const };
      }

      const classifiedStatus = timeline.isOpenAtReceipt
        ? classifyLiveQuizAnswerReceipt({
            // Timeline replay decides whether the question was open at receipt time,
            // independent of the session's state when this transaction acquired its lock.
            sessionStatus: "IN_PROGRESS",
            serverReceivedAt,
            deadlineAt: timeline.deadlineAt,
            gracePeriodSeconds: session.gracePeriodSeconds
          })
        : "LATE_REJECTED";
      const answerStatus = classifiedStatus === "SESSION_NOT_ACTIVE"
        ? "LATE_REJECTED"
        : classifiedStatus;

      // Validate the submitted answer shape even when it is late; late payloads
      // are still stored as audit receipts and must not become an arbitrary JSON sink.
      const grade = gradeLmsQuestion(question, parsed.data.answer, 0, false);
      if (grade.needsManualGrading || grade.isCorrect === null) {
        return { failure: "This question type is not supported in Live Quiz yet. Use the regular LMS Quiz for manual-response questions.", status: 409 as const };
      }

      let isCorrect: boolean | null = null;
      let gamePoints = 0;
      let speedBonusPoints = 0;
      if (answerStatus !== "LATE_REJECTED") {
        isCorrect = grade.isCorrect;
        const settings = toRecord(session.settingsSnapshot);
        const effectiveOpenedAt = new Date(serverReceivedAt.getTime() - timeline.activeElapsedMs);
        const score = calculateLiveQuizGameScore({
          isCorrect,
          basePoints: Math.max(1, Math.min(10_000, Math.round(question.points))),
          answerStatus,
          serverReceivedAt,
          questionOpenedAt: effectiveOpenedAt,
          questionDeadlineAt: timeline.deadlineAt,
          speedBonusEnabled: settings.speedBonusEnabled === true,
          maxSpeedBonusPoints: Number.isSafeInteger(settings.maxSpeedBonusPoints)
            ? Number(settings.maxSpeedBonusPoints)
            : 0
        });
        gamePoints = score.gamePoints;
        speedBonusPoints = score.speedBonusPoints;
      }

      const answerReceiptSequence = session.eventSequence + 1;
      const answer = await tx.lmsLiveQuizAnswer.create({
        data: {
          sessionId: session.id,
          participantId: participant.id,
          questionKey: question.id,
          idempotencyKey: parsed.data.idempotencyKey,
          answerJson: jsonValue(parsed.data.answer),
          status: answerStatus,
          clientQueuedAt,
          serverReceivedAt,
          eventSequence: answerReceiptSequence,
          isCorrect,
          gamePoints,
          speedBonusPoints
        },
        select: {
          idempotencyKey: true,
          questionKey: true,
          status: true,
          serverReceivedAt: true,
          eventSequence: true,
          gamePoints: true,
          speedBonusPoints: true
        }
      });

      const accepted = answerStatus !== "LATE_REJECTED";
      await tx.lmsLiveQuizParticipant.update({
        where: { id: participant.id },
        data: {
          ...(terminalRecovery ? {} : { lastSeenAt: serverReceivedAt }),
          answerCount: { increment: accepted ? 1 : 0 },
          correctCount: { increment: isCorrect === true ? 1 : 0 },
          gamePoints: { increment: gamePoints }
        }
      });

      const acceptedCount = await tx.lmsLiveQuizAnswer.count({
        where: {
          sessionId: session.id,
          questionKey: question.id,
          status: { in: ["ACCEPTED", "ACCEPTED_GRACE"] }
        }
      });

      const leaderboardEventSequence = answerReceiptSequence + 1;
      await tx.lmsLiveQuizSession.update({
        where: { id: session.id },
        data: { eventSequence: leaderboardEventSequence }
      });
      await tx.lmsLiveQuizEvent.create({
        data: {
          sessionId: session.id,
          sequence: answerReceiptSequence,
          eventType: "ANSWER_COUNT",
          payload: jsonValue({
            questionIndex,
            acceptedCount
          })
        }
      });
      await tx.lmsLiveQuizEvent.create({
        data: {
          sessionId: session.id,
          sequence: leaderboardEventSequence,
          eventType: "LEADERBOARD_UPDATED",
          payload: jsonValue({ questionIndex: session.currentQuestionIndex })
        }
      });
      await enqueueLiveQuizWakeup(tx, session.id, leaderboardEventSequence);

      return {
        receipt: toReceipt(answer, false),
        wakeupSequence: leaderboardEventSequence
      };
    });

    if ("failure" in result && typeof result.failure === "string") return error(result.failure, result.status);
    await dispatchPendingLiveQuizOutbox().catch(() => undefined);
    return reply({ receipt: result.receipt });
  } catch (cause) {
    if (cause instanceof LmsQuizEngineError) return error(cause.message, cause.statusCode);
    if (isUniqueConflict(cause)) {
      return error("This answer has already been submitted. Re-sync the original receipt; a second answer was not created.", 409);
    }
    return error("Could not save your Live Quiz answer. It remains queued on this device until SAGA confirms receipt.", 503);
  }
}
