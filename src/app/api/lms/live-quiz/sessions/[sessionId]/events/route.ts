import { NextResponse } from "next/server";
import { requireRole } from "@/lib/auth";
import { checkAuthThrottle } from "@/lib/rate-limit";
import { prisma } from "@/lib/prisma";
import { activityEnrollmentIdentity } from "@/lib/class-activities";
import { isLiveQuizRuntimeEnabled } from "@/lib/live-quiz/feature-flags";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const headers = { "Cache-Control": "private, no-store" };
const reply = (body: unknown, status = 200) => NextResponse.json(body, { status, headers });
const error = (message: string, status = 400) => reply({ error: message }, status);
export const maxDuration = 25;

const STREAM_WINDOW_MS = 22_000;
const STREAM_POLL_MS = 1_500;
const PRESENCE_REFRESH_MS = 5_000;
const STREAM_TERMINAL_STATUSES = new Set(["COMPLETED", "CANCELLED"]);

type StreamSessionSnapshot = {
  id: string;
  status: string;
  currentQuestionIndex: number;
  eventSequence: number;
  participantCount: number;
  connectedParticipantCount: number;
};

async function createEventStreamResponse(
  request: Request,
  input: {
    sessionId: string;
    schoolId: string;
    initialSession: { status: string; currentQuestionIndex: number; eventSequence: number };
    initialAfter: number;
  }
) {
  const headers = {
    "Content-Type": "text/event-stream; charset=utf-8",
    "Cache-Control": "private, no-cache, no-transform",
    "Connection": "keep-alive",
    "X-Accel-Buffering": "no"
  };

  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      const encoder = new TextEncoder();
      let cancelled = false;
      let lastHeartbeatAt = Date.now();
      const emit = (value: string) => {
        if (cancelled || request.signal.aborted) return;
        controller.enqueue(encoder.encode(value));
      };
      const emitSnapshot = (snapshot: StreamSessionSnapshot) => {
        emit(`id: ${snapshot.eventSequence}\ndata: ${JSON.stringify({
          session: snapshot,
          serverNow: new Date().toISOString()
        })}\n\n`);
        lastHeartbeatAt = Date.now();
      };

      const run = async () => {
        try {
          emit("retry: 2000\n\n");
          const presenceCutoff = () => new Date(Date.now() - 45_000);
          const [participantCount, connectedParticipantCount] = await Promise.all([
            prisma.lmsLiveQuizParticipant.count({
              where: { sessionId: input.sessionId, status: { not: "LEFT" } }
            }),
            prisma.lmsLiveQuizParticipant.count({
              where: {
                sessionId: input.sessionId,
                status: "CONNECTED",
                lastSeenAt: { gte: presenceCutoff() }
              }
            })
          ]);

          let lastSnapshot: StreamSessionSnapshot = {
            id: input.sessionId,
            status: input.initialSession.status,
            currentQuestionIndex: input.initialSession.currentQuestionIndex,
            eventSequence: input.initialSession.eventSequence,
            participantCount,
            connectedParticipantCount
          };
          emitSnapshot(lastSnapshot);

          if (STREAM_TERMINAL_STATUSES.has(lastSnapshot.status)) {
            controller.close();
            return;
          }

          const deadline = Date.now() + STREAM_WINDOW_MS;
          let nextPresenceRefreshAt = Date.now() + PRESENCE_REFRESH_MS;

          while (!cancelled && !request.signal.aborted && Date.now() < deadline) {
            await new Promise(resolve => setTimeout(resolve, STREAM_POLL_MS));
            if (cancelled || request.signal.aborted) break;

            const current = await prisma.lmsLiveQuizSession.findFirst({
              where: { id: input.sessionId, schoolId: input.schoolId },
              select: {
                id: true,
                status: true,
                currentQuestionIndex: true,
                eventSequence: true
              }
            });
            if (!current) break;

            let nextParticipantCount = lastSnapshot.participantCount;
            let nextConnectedParticipantCount = lastSnapshot.connectedParticipantCount;
            if (Date.now() >= nextPresenceRefreshAt) {
              const [total, connected] = await Promise.all([
                prisma.lmsLiveQuizParticipant.count({
                  where: { sessionId: input.sessionId, status: { not: "LEFT" } }
                }),
                prisma.lmsLiveQuizParticipant.count({
                  where: {
                    sessionId: input.sessionId,
                    status: "CONNECTED",
                    lastSeenAt: { gte: presenceCutoff() }
                  }
                })
              ]);
              nextParticipantCount = total;
              nextConnectedParticipantCount = connected;
              nextPresenceRefreshAt = Date.now() + PRESENCE_REFRESH_MS;
            }

            const nextSnapshot: StreamSessionSnapshot = {
              id: current.id,
              status: current.status,
              currentQuestionIndex: current.currentQuestionIndex,
              eventSequence: current.eventSequence,
              participantCount: nextParticipantCount,
              connectedParticipantCount: nextConnectedParticipantCount
            };
            const changed =
              nextSnapshot.eventSequence !== lastSnapshot.eventSequence ||
              nextSnapshot.status !== lastSnapshot.status ||
              nextSnapshot.currentQuestionIndex !== lastSnapshot.currentQuestionIndex ||
              nextSnapshot.participantCount !== lastSnapshot.participantCount ||
              nextSnapshot.connectedParticipantCount !== lastSnapshot.connectedParticipantCount;

            if (changed) {
              emitSnapshot(nextSnapshot);
              lastSnapshot = nextSnapshot;
            } else if (Date.now() - lastHeartbeatAt >= 10_000) {
              emit(": keep-alive\n\n");
              lastHeartbeatAt = Date.now();
            }

            if (STREAM_TERMINAL_STATUSES.has(nextSnapshot.status)) break;
          }
        } catch {
          emit(": stream-reconnect\n\n");
        } finally {
          if (!cancelled) {
            try { controller.close(); } catch {}
          }
        }
      };

      void run();
    },
    cancel() {
      // Ending the response releases this short-lived stream; the browser reconnects
      // with Last-Event-ID and the regular JSON endpoint remains the durable replay path.
    }
  });

  return new Response(stream, { status: 200, headers });
}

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
      if (session.hostTeacherId !== teacher.id) return error("Live Quiz session not found.", 404);
    } else {
      const subject = session.quiz.activity.module.subject;
      if (subject.schoolId !== student!.schoolId) return error("Live Quiz session not found.", 404);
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
      if (!participant || participant.status === "LEFT" || !enrollment) {
        return error("Join this Live Quiz session before syncing its events.", 403);
      }
    }

    if (after > session.eventSequence) return error("The event cursor is ahead of the current session.", 409);

    if (request.headers.get("accept")?.includes("text/event-stream")) {
      return createEventStreamResponse(request, {
        sessionId: session.id,
        schoolId: session.schoolId,
        initialSession: {
          status: session.status,
          currentQuestionIndex: session.currentQuestionIndex,
          eventSequence: session.eventSequence
        },
        initialAfter: after
      });
    }

    const presenceCutoff = new Date(Date.now() - 45_000);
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
