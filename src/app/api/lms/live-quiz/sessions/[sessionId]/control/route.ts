import { NextResponse } from "next/server";
import type { Prisma } from "@/generated/prisma/client";
import { z } from "zod";
import { requireRole } from "@/lib/auth";
import { SchoolPrincipalContextError, withSchoolPrincipalContextTransaction } from "@/lib/tenant-context";
import { checkAuthThrottle } from "@/lib/rate-limit";
import { isLiveQuizRuntimeEnabled } from "@/lib/live-quiz/feature-flags";
import { canTeacherHostLiveQuizSession } from "@/lib/live-quiz/access-control";
import { canTransitionLiveQuizSession } from "@/lib/live-quiz/session-state";
import { enqueueLiveQuizWakeup, dispatchPendingLiveQuizOutboxForSchool } from "@/lib/live-quiz/outbox";
import { readJsonBodyLimited, RequestBodyTooLargeError } from "@/lib/request-body";
import {
  buildStudentQuestionPayload,
  validateQuizQuestion,
  type LmsQuestionRecord
} from "@/lib/lms-quiz-engine";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const headers = { "Cache-Control": "private, no-store" };
const reply = (body: unknown, status = 200) => NextResponse.json(body, { status, headers });
const error = (message: string, status = 400) => reply({ error: message }, status);

const inputSchema = z.object({
  action: z.enum(["start", "pause", "resume", "advance", "close", "cancel"])
}).strict();

function toRecord(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  return value as Record<string, unknown>;
}

function parseQuestions(value: unknown): LmsQuestionRecord[] {
  if (!Array.isArray(value) || value.length === 0) {
    throw new Error("The stored Live Quiz question snapshot is invalid.");
  }
  const questions = value as LmsQuestionRecord[];
  questions.forEach(validateQuizQuestion);
  return questions;
}

function jsonValue(value: unknown) {
  return JSON.parse(JSON.stringify(value));
}

export async function POST(
  request: Request,
  context: { params: Promise<{ sessionId: string }> }
) {
  const teacher = await requireRole("TEACHER");
  if (!teacher) return error("Unauthorized.", 401);
  if (teacher.isDemo) return error("Demo teacher accounts cannot control live quiz sessions.", 423);
  if (!isLiveQuizRuntimeEnabled()) return error("SAGA Live Quiz sessions are not enabled in this environment.", 423);

  const { sessionId } = await context.params;
  if (!sessionId || sessionId.length > 128) return error("Choose a valid Live Quiz session.", 400);

  const throttle = await checkAuthThrottle(request, "live-quiz-control:" + teacher.id, 60);
  if (!throttle.allowed) return error("Too many session-control requests. Try again shortly.", 429);

  let body: unknown;
  try {
    body = await readJsonBodyLimited(request, 8 * 1024);
  } catch (cause) {
    const tooLarge = cause instanceof RequestBodyTooLargeError;
    return error(
      tooLarge ? "The session action payload is too large." : "Choose a valid Live Quiz session action.",
      tooLarge ? 413 : 400
    );
  }
  const parsed = inputSchema.safeParse(body);
  if (!parsed.success) return error("Choose a valid Live Quiz session action.", 400);

  try {
    const result = await withSchoolPrincipalContextTransaction({ id: teacher.id, schoolId: teacher.schoolId, role: "TEACHER", sessionVersion: teacher.sessionVersion, isDemo: teacher.isDemo }, async tx => {
      await tx.$queryRawUnsafe<Array<{ id: string }>>(
        'SELECT "id" FROM "LmsLiveQuizSession" WHERE "id" = $1 AND "schoolId" = $2 FOR UPDATE',
        sessionId,
        teacher.schoolId
      );

      const session = await tx.lmsLiveQuizSession.findFirst({
        where: {
          id: sessionId,
          schoolId: teacher.schoolId,
          hostTeacherId: teacher.id
        }
      });
      if (!session || !canTeacherHostLiveQuizSession(teacher, session)) {
        return { failure: "Live Quiz session not found." as const, status: 404 as const };
      }

      const questions = parseQuestions(session.questionSnapshot);
      const settings = toRecord(session.settingsSnapshot);
      const questionSecondsValue = Number(settings.questionSeconds ?? 20);
      const questionSeconds = Number.isInteger(questionSecondsValue)
        ? Math.max(5, Math.min(300, questionSecondsValue))
        : 20;
      const now = new Date();
      let sequence = session.eventSequence;
      const appendEvent = async (eventType: string, payload: Record<string, unknown>) => {
        sequence += 1;
        await tx.lmsLiveQuizEvent.create({
          data: {
            sessionId: session.id,
            sequence,
            eventType,
            payload: jsonValue(payload)
          }
        });
      };

      let updateData: Prisma.LmsLiveQuizSessionUpdateInput = { eventSequence: sequence };
      let currentQuestion: ReturnType<typeof buildStudentQuestionPayload> | null = null;
      let status = session.status;
      let currentQuestionIndex = session.currentQuestionIndex;
      let currentQuestionEndsAt = session.currentQuestionEndsAt;

      if (parsed.data.action === "start") {
        if (session.status !== "WAITING" || !canTransitionLiveQuizSession(session.status, "IN_PROGRESS")) {
          return { failure: "This session can no longer be started.", status: 409 as const };
        }
        currentQuestionIndex = 0;
        const question = questions[0];
        const deadline = new Date(now.getTime() + questionSeconds * 1000);
        status = "IN_PROGRESS";
        currentQuestionEndsAt = deadline;
        const nextSettings = { ...settings, activeElapsedMs: 0 };
        updateData = {
          status,
          currentQuestionIndex,
          currentQuestionStartedAt: now,
          currentQuestionEndsAt: deadline,
          openedAt: now,
          completedAt: null,
          settingsSnapshot: jsonValue(nextSettings)
        };
        await appendEvent("SESSION_STARTED", {
          questionCount: questions.length,
          startedAt: now.toISOString()
        });
        await appendEvent("QUESTION_OPENED", {
          questionIndex: currentQuestionIndex,
          questionKey: question.id,
          openedAt: now.toISOString(),
          deadlineAt: deadline.toISOString(),
          question: buildStudentQuestionPayload(question, undefined, false)
        });
        currentQuestion = buildStudentQuestionPayload(question, undefined, false);
      } else if (parsed.data.action === "pause") {
        if (session.status !== "IN_PROGRESS" || !session.currentQuestionStartedAt) {
          return { failure: "Only an active question can be paused.", status: 409 as const };
        }
        const previousElapsed = Number(settings.activeElapsedMs ?? 0);
        const elapsedThisRun = Math.max(0, now.getTime() - session.currentQuestionStartedAt.getTime());
        const activeElapsedMs = Math.max(0, previousElapsed) + elapsedThisRun;
        const pausedRemainingMs = session.currentQuestionEndsAt
          ? Math.max(0, session.currentQuestionEndsAt.getTime() - now.getTime())
          : 0;
        const nextSettings = { ...settings, activeElapsedMs, pausedRemainingMs };
        status = "PAUSED";
        currentQuestionEndsAt = null;
        updateData = {
          status,
          currentQuestionEndsAt: null,
          settingsSnapshot: jsonValue(nextSettings)
        };
        const pausedQuestion = questions[session.currentQuestionIndex];
        if (!pausedQuestion) return { failure: "The current question no longer exists.", status: 409 as const };
        await appendEvent("SESSION_PAUSED", {
          questionIndex: session.currentQuestionIndex,
          questionKey: pausedQuestion.id,
          pausedAt: now.toISOString(),
          remainingMs: pausedRemainingMs
        });
      } else if (parsed.data.action === "resume") {
        if (session.status !== "PAUSED" || session.currentQuestionIndex < 0) {
          return { failure: "This session is not paused.", status: 409 as const };
        }
        const remaining = Number(settings.pausedRemainingMs ?? 0);
        const activeElapsedMs = Number(settings.activeElapsedMs ?? 0);
        if (!Number.isFinite(remaining) || !Number.isFinite(activeElapsedMs)) {
          return { failure: "The paused question timing data is invalid.", status: 409 as const };
        }
        const boundedRemaining = Math.max(0, Math.min(questionSeconds * 1000, remaining));
        const deadline = new Date(now.getTime() + boundedRemaining);
        const resumedAt = now;
        const nextSettings = { ...settings };
        delete nextSettings.pausedRemainingMs;
        status = "IN_PROGRESS";
        currentQuestionEndsAt = deadline;
        updateData = {
          status,
          currentQuestionStartedAt: resumedAt,
          currentQuestionEndsAt: deadline,
          settingsSnapshot: jsonValue(nextSettings)
        };
        const question = questions[session.currentQuestionIndex];
        if (!question) return { failure: "The current question no longer exists.", status: 409 as const };
        await appendEvent("SESSION_RESUMED", {
          questionIndex: session.currentQuestionIndex,
          questionKey: question.id,
          resumedAt: now.toISOString(),
          deadlineAt: deadline.toISOString(),
          remainingMs: boundedRemaining,
          question: buildStudentQuestionPayload(question, undefined, false)
        });
        currentQuestion = buildStudentQuestionPayload(question, undefined, false);
      } else if (parsed.data.action === "advance") {
        if (!["IN_PROGRESS", "PAUSED"].includes(session.status)) {
          return { failure: "Only an active or paused session can advance.", status: 409 as const };
        }
        const previousQuestion = questions[session.currentQuestionIndex];
        if (!previousQuestion) return { failure: "There is no open question to advance.", status: 409 as const };
        await appendEvent("QUESTION_CLOSED", {
          questionIndex: session.currentQuestionIndex,
          questionKey: previousQuestion.id,
          closedAt: now.toISOString(),
          reason: "HOST_ADVANCE"
        });

        const nextIndex = session.currentQuestionIndex + 1;
        if (nextIndex >= questions.length) {
          status = "COMPLETED";
          currentQuestionEndsAt = null;
          updateData = {
            status,
            currentQuestionEndsAt: null,
            completedAt: now,
            eventSequence: sequence
          };
          await appendEvent("SESSION_COMPLETED", {
            questionIndex: session.currentQuestionIndex,
            questionKey: previousQuestion.id,
            completedAt: now.toISOString(),
            questionCount: questions.length
          });
        } else {
          const question = questions[nextIndex];
          const deadline = new Date(now.getTime() + questionSeconds * 1000);
          const nextSettings: Record<string, unknown> = { ...settings, activeElapsedMs: 0 };
          delete nextSettings.pausedRemainingMs;
          status = "IN_PROGRESS";
          currentQuestionIndex = nextIndex;
          currentQuestionEndsAt = deadline;
          updateData = {
            status,
            currentQuestionIndex,
            currentQuestionStartedAt: now,
            currentQuestionEndsAt: deadline,
            settingsSnapshot: jsonValue(nextSettings),
            eventSequence: sequence
          };
          await appendEvent("QUESTION_OPENED", {
            questionIndex: nextIndex,
            questionKey: question.id,
            openedAt: now.toISOString(),
            deadlineAt: deadline.toISOString(),
            question: buildStudentQuestionPayload(question, undefined, false)
          });
          currentQuestion = buildStudentQuestionPayload(question, undefined, false);
        }
      } else if (parsed.data.action === "close") {
        if (!canTransitionLiveQuizSession(session.status, "COMPLETED")) {
          return { failure: "This session cannot be completed from its current state.", status: 409 as const };
        }
        status = "COMPLETED";
        currentQuestionEndsAt = null;
        updateData = {
          status,
          currentQuestionEndsAt: null,
          completedAt: now,
          eventSequence: sequence
        };
        const completedQuestion = session.currentQuestionIndex >= 0
          ? questions[session.currentQuestionIndex]
          : null;
        await appendEvent("SESSION_COMPLETED", {
          questionIndex: session.currentQuestionIndex,
          questionKey: completedQuestion?.id ?? null,
          completedAt: now.toISOString(),
          closedEarly: session.currentQuestionIndex < questions.length - 1
        });
      } else {
        if (!canTransitionLiveQuizSession(session.status, "CANCELLED")) {
          return { failure: "This session can no longer be cancelled.", status: 409 as const };
        }
        status = "CANCELLED";
        currentQuestionEndsAt = null;
        updateData = {
          status,
          currentQuestionEndsAt: null,
          completedAt: now,
          eventSequence: sequence
        };
        const cancelledQuestion = questions[session.currentQuestionIndex];
        await appendEvent("SESSION_CANCELLED", {
          questionIndex: session.currentQuestionIndex,
          questionKey: cancelledQuestion?.id ?? null,
          cancelledAt: now.toISOString()
        });
      }

      await tx.lmsLiveQuizSession.update({
        where: { id: session.id },
        data: { ...updateData, eventSequence: sequence }
      });
      if (sequence > session.eventSequence) {
        await enqueueLiveQuizWakeup(tx, session.id, sequence);
      }

      if (currentQuestionIndex >= 0 && !currentQuestion &&
          (status === "IN_PROGRESS" || status === "PAUSED")) {
        const question = questions[currentQuestionIndex];
        if (question) currentQuestion = buildStudentQuestionPayload(question, undefined, false);
      }

      return {
        session: {
          id: session.id,
          status,
          currentQuestionIndex,
          currentQuestionEndsAt,
          eventSequence: sequence,
          serverNow: now.toISOString(),
          currentQuestion
        }
      };
    });

    if ("failure" in result && typeof result.failure === "string") return error(result.failure, result.status);
    await dispatchPendingLiveQuizOutboxForSchool({ id: teacher.id, schoolId: teacher.schoolId, role: "TEACHER", sessionVersion: teacher.sessionVersion, isDemo: teacher.isDemo }).catch(() => undefined);
    return reply(result);
  } catch (cause) {
    if (cause instanceof SchoolPrincipalContextError) return error("Unauthorized.", 401);
    return error("Could not apply this Live Quiz session action. Refresh the session and try again.", 500);
  }
}
