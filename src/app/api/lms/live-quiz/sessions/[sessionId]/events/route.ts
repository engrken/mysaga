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
  const afterRaw = url.searchParams.get("after") ?? "0";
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
      events: events.map(event => ({
        eventId: event.id,
        sequence: event.sequence,
        type: event.eventType,
        payload: event.payload,
        occurredAt: event.createdAt.toISOString()
      })),
      nextAfterSequence: lastSequence,
      hasMore: lastSequence < session.eventSequence,
      serverNow: new Date().toISOString()
    });
  } catch {
    return error("Could not synchronize Live Quiz events. Retry without clearing your local answer queue.", 503);
  }
}
