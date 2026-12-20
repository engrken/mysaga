import { NextResponse } from "next/server";
import { requireRole } from "@/lib/auth";
import { checkAuthThrottle } from "@/lib/rate-limit";
import { prisma } from "@/lib/prisma";
import { activityEnrollmentIdentity } from "@/lib/class-activities";
import { isLiveQuizRuntimeEnabled } from "@/lib/live-quiz/feature-flags";
import { authorizeLiveQuizStudentSession, canTeacherHostLiveQuizSession } from "@/lib/live-quiz/access-control";
import { createLiveQuizEventStreamResponse } from "@/lib/live-quiz/event-stream";
import { createUpstashLiveQuizTransport } from "@/lib/live-quiz/upstash-redis-transport";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const headers = { "Cache-Control": "private, no-store" };
const reply = (body: unknown, status = 200) => NextResponse.json(body, { status, headers });
const error = (message: string, status = 400) => reply({ error: message }, status);
export const maxDuration = 30;

type RawLiveQuizEvent = {
  id: string;
  sequence: number;
  eventType: string;
  payload: unknown;
  createdAt: Date;
};

const PUBLIC_EVENT_FIELDS: Record<string, readonly string[]> = {
  SESSION_CREATED: ["questionCount", "createdAt"],
  SESSION_STARTED: ["questionCount", "startedAt"],
  QUESTION_OPENED: ["questionIndex", "questionKey", "openedAt", "deadlineAt", "question"],
  SESSION_PAUSED: ["questionIndex", "questionKey", "pausedAt", "remainingMs"],
  SESSION_RESUMED: ["questionIndex", "questionKey", "resumedAt", "deadlineAt", "remainingMs", "question"],
  QUESTION_CLOSED: ["questionIndex", "questionKey", "closedAt", "reason"],
  SESSION_COMPLETED: ["questionIndex", "questionKey", "completedAt", "questionCount"],
  SESSION_CANCELLED: ["questionIndex", "questionKey", "cancelledAt", "questionCount"],
  ANSWER_COUNT: ["questionIndex", "acceptedCount"],
  LEADERBOARD_UPDATED: ["questionIndex"],
  PARTICIPANT_JOINED: ["participantCount", "connectedParticipantCount"],
  PARTICIPANT_RECONNECTED: ["participantCount", "connectedParticipantCount"],
  PARTICIPANT_LEFT: ["participantCount", "connectedParticipantCount"]
};

function projectStudentQuestion(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const question = value as Record<string, unknown>;
  if (typeof question.id !== "string" || question.id.length > 128 ||
      typeof question.questionType !== "string" || question.questionType.length > 80 ||
      typeof question.prompt !== "string" || question.prompt.length > 8_000 ||
      typeof question.points !== "number" || !Number.isFinite(question.points)) return null;

  const rawConfig = question.config;
  const config = rawConfig && typeof rawConfig === "object" && !Array.isArray(rawConfig)
    ? rawConfig as Record<string, unknown>
    : {};
  const projectLabeledItems = (value: unknown) => Array.isArray(value)
    ? value.flatMap(item => {
        if (!item || typeof item !== "object" || Array.isArray(item)) return [];
        const row = item as Record<string, unknown>;
        if (typeof row.id !== "string" || typeof row.label !== "string") return [];
        return [{ id: row.id.slice(0, 128), label: row.label.slice(0, 800) }];
      }).slice(0, 100)
    : undefined;
  const options = Array.isArray(config.options)
    ? config.options.flatMap(option => {
        if (!option || typeof option !== "object" || Array.isArray(option)) return [];
        const row = option as Record<string, unknown>;
        if (typeof row.id !== "string" || typeof row.label !== "string") return [];
        return [{
          id: row.id.slice(0, 128),
          label: row.label.slice(0, 800),
          ...(typeof row.imageUrl === "string" && row.imageUrl.length <= 2_048
            ? { imageUrl: row.imageUrl }
            : {})
        }];
      }).slice(0, 100)
    : undefined;
  const items = projectLabeledItems(config.items);
  const leftItems = projectLabeledItems(config.leftItems);
  const rightItems = projectLabeledItems(config.rightItems);
  const imageUrl = typeof config.imageUrl === "string" && config.imageUrl.length <= 2_048 &&
    /^https?:\/\//i.test(config.imageUrl) ? config.imageUrl : undefined;
  const numericRange = [config.min, config.max, config.step].every(value =>
    typeof value === "number" && Number.isFinite(value)
  ) && Number(config.max) > Number(config.min) && Number(config.step) > 0
    ? { min: Number(config.min), max: Number(config.max), step: Number(config.step) }
    : undefined;

  let media: Record<string, unknown> | undefined;
  if (config.media && typeof config.media === "object" && !Array.isArray(config.media)) {
    const rawMedia = config.media as Record<string, unknown>;
    if (["IMAGE", "AUDIO", "VIDEO"].includes(String(rawMedia.kind)) &&
        typeof rawMedia.url === "string" && rawMedia.url.length <= 2_048) {
      media = {
        kind: rawMedia.kind,
        url: rawMedia.url,
        ...(typeof rawMedia.alt === "string" ? { alt: rawMedia.alt.slice(0, 500) } : {})
      };
    }
  }

  return {
    id: question.id,
    questionType: question.questionType,
    prompt: question.prompt,
    points: question.points,
    config: {
      ...(options ? { options } : {}),
      ...(items ? { items } : {}),
      ...(leftItems ? { leftItems } : {}),
      ...(rightItems ? { rightItems } : {}),
      ...(imageUrl ? { imageUrl } : {}),
      ...(numericRange ? numericRange : {}),
      ...(typeof config.caseSensitive === "boolean" ? { caseSensitive: config.caseSensitive } : {}),
      ...(media ? { media } : {})
    }
  };
}

function projectPublicEventPayload(eventType: string, value: unknown): Record<string, unknown> | null {
  const allowedFields = PUBLIC_EVENT_FIELDS[eventType];
  if (!allowedFields) return null;
  const raw = value && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {};
  const result: Record<string, unknown> = {};

  for (const field of allowedFields) {
    const candidate = raw[field];
    if (field === "question") {
      const question = projectStudentQuestion(candidate);
      if (question) result.question = question;
    } else if (["questionIndex", "questionCount", "acceptedCount", "participantCount",
      "connectedParticipantCount", "remainingMs"].includes(field)) {
      if (typeof candidate === "number" && Number.isFinite(candidate) && candidate >= 0) {
        result[field] = candidate;
      }
    } else if (field === "reason") {
      if (candidate === "HOST_ADVANCE") result.reason = candidate;
    } else if (typeof candidate === "string" && candidate.length <= 2_048) {
      result[field] = candidate;
    }
  }

  return result;
}

function serializeLiveQuizEvent(event: RawLiveQuizEvent) {
  const payload = projectPublicEventPayload(event.eventType, event.payload);
  if (!payload) return null;
  return {
    eventId: event.id,
    sequence: event.sequence,
    type: event.eventType,
    payload,
    occurredAt: event.createdAt.toISOString()
  };
}


export async function GET(
  request: Request,
  context: { params: Promise<{ sessionId: string }> }
) {
  if (!isLiveQuizRuntimeEnabled()) {
    return error("SAGA Live Quiz sessions are not enabled in this environment.", 423);
  }

  const { sessionId } = await context.params;
  if (!sessionId || sessionId.length > 128) return error("Choose a valid Live Quiz session.", 400);

  const url = new URL(request.url);
  const afterRaw = request.headers.get("last-event-id") ?? url.searchParams.get("after") ?? "0";
  const limitRaw = url.searchParams.get("limit") ?? "50";
  if (!/^\d+$/.test(afterRaw) || !/^\d+$/.test(limitRaw)) {
    return error("The event replay cursor is invalid.", 400);
  }
  const after = Number(afterRaw);
  const limit = Number(limitRaw);
  if (!Number.isSafeInteger(after) || after < 0 ||
      !Number.isInteger(limit) || limit < 1 || limit > 100) {
    return error("The event replay cursor or page size is outside the allowed range.", 400);
  }

  const teacher = await requireRole("TEACHER");
  const student = teacher ? null : await requireRole("STUDENT");
  if (!teacher && !student) return error("Unauthorized.", 401);
  if (teacher?.isDemo || student?.isDemo) return error("Demo accounts cannot access live quiz sessions.", 423);

  const actorId = teacher?.id ?? student!.id;
  const throttle = await checkAuthThrottle(
    request,
    "live-quiz-events:" + actorId,
    1800,
    undefined,
    "identity"
  );
  if (!throttle.allowed) return error("Too many session sync requests. Try again shortly.", 429);

  try {
    const session = await prisma.lmsLiveQuizSession.findFirst({
      where: {
        id: sessionId,
        schoolId: teacher?.schoolId ?? student!.schoolId
      },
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
    if (!session) return error("Live Quiz session not found.", 404);

    if (teacher) {
      const subject = session.quiz.activity.module.subject;
      if (!canTeacherHostLiveQuizSession(teacher, {
        schoolId: session.schoolId,
        hostTeacherId: session.hostTeacherId,
        subjectSchoolId: subject.schoolId
      })) return error("Live Quiz session not found.", 404);
    } else {
      const subject = session.quiz.activity.module.subject;
      const [participant, enrollments] = await Promise.all([
        prisma.lmsLiveQuizParticipant.findUnique({
          where: {
            sessionId_studentId: { sessionId: session.id, studentId: student!.id }
          },
          select: { id: true, status: true }
        }),
        prisma.enrollment.findMany({
          where: {
            subjectId: subject.id,
            OR: activityEnrollmentIdentity(student!)
          },
          orderBy: { id: "asc" },
          select: { id: true, studentUserId: true }
        })
      ]);
      const enrollment = enrollments.find(row => row.studentUserId === student!.id) ?? enrollments[0] ?? null;
      const access = authorizeLiveQuizStudentSession({
        student: student!,
        sessionSchoolId: session.schoolId,
        subjectSchoolId: subject.schoolId,
        enrolled: Boolean(enrollment),
        participantStatus: participant?.status
      });
      if (!access.allowed) {
        if (access.reason === "TENANT_MISMATCH") return error("Live Quiz session not found.", 404);
        return error("Join this Live Quiz session before syncing its events.", 403);
      }
    }

    if (after > session.eventSequence) return error("The event cursor is ahead of the current session.", 409);

    if (request.headers.get("accept")?.includes("text/event-stream")) {
      const realtime = createUpstashLiveQuizTransport();
      return createLiveQuizEventStreamResponse(request, {
        sessionId: session.id,
        schoolId: session.schoolId,
        initialSession: {
          id: session.id,
          status: session.status,
          currentQuestionIndex: session.currentQuestionIndex,
          eventSequence: session.eventSequence
        },
        store: {
          countParticipants: sessionId => prisma.lmsLiveQuizParticipant.count({
            where: { sessionId, status: { not: "LEFT" } }
          }),
          countConnectedParticipants: (sessionId, presenceCutoff) => prisma.lmsLiveQuizParticipant.count({
            where: {
              sessionId,
              status: "CONNECTED",
              lastSeenAt: { gte: presenceCutoff }
            }
          }),
          findSession: async (currentSessionId, schoolId) => {
            const current = await prisma.lmsLiveQuizSession.findFirst({
              where: { id: currentSessionId, schoolId },
              select: {
                id: true,
                status: true,
                currentQuestionIndex: true,
                eventSequence: true
              }
            });
            return current;
          },
          ...(realtime.configured ? {
            subscribe: (currentSessionId: string, schoolId: string, signal: AbortSignal, onHint: () => void) =>
              realtime.subscribe(schoolId, currentSessionId, signal, onHint)
          } : {})
        },
        // With Pub/Sub configured, wake-ups interrupt the wait immediately.
        // The server poll is longer than this short stream window; authenticated
        // browser JSON replay recovers missed hints. The 1.5s database-poll path
        // is reserved for unconfigured development/test.
        timing: { pollMs: realtime.configured ? 30_000 : 1_500 }
      });
    }

    const presenceCutoff = new Date(Date.now() - 90_000);
    const [events, participantCount, connectedParticipantCount] = await Promise.all([
      prisma.lmsLiveQuizEvent.findMany({
        where: {
          sessionId: session.id,
          sequence: { gt: after }
        },
        orderBy: { sequence: "asc" },
        take: limit,
        select: {
          id: true,
          sequence: true,
          eventType: true,
          payload: true,
          createdAt: true
        }
      }),
      prisma.lmsLiveQuizParticipant.count({
        where: { sessionId: session.id, status: { not: "LEFT" } }
      }),
      prisma.lmsLiveQuizParticipant.count({
        where: {
          sessionId: session.id,
          status: "CONNECTED",
          lastSeenAt: { gte: presenceCutoff }
        }
      })
    ]);
    const lastSequence = events.length ? events[events.length - 1].sequence : after;

    return reply({
      session: {
        id: session.id,
        status: session.status,
        currentQuestionIndex: session.currentQuestionIndex,
        eventSequence: session.eventSequence,
        participantCount,
        connectedParticipantCount
      },
      events: events.flatMap(event => {
        const serialized = serializeLiveQuizEvent(event);
        return serialized ? [serialized] : [];
      }),
      nextAfterSequence: lastSequence,
      hasMore: lastSequence < session.eventSequence,
      serverNow: new Date().toISOString()
    });
  } catch {
    return error("Could not synchronize Live Quiz events. Retry without clearing your local answer queue.", 503);
  }
}
