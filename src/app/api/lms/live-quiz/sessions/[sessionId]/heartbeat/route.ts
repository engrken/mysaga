import { NextResponse } from "next/server";
import { requireRole } from "@/lib/auth";
import { checkAuthThrottle } from "@/lib/rate-limit";
import { prisma } from "@/lib/prisma";
import { activityEnrollmentIdentity } from "@/lib/class-activities";
import { isLiveQuizRuntimeEnabled } from "@/lib/live-quiz/feature-flags";
import { authorizeLiveQuizStudentSession } from "@/lib/live-quiz/access-control";
import { enqueueLiveQuizWakeup, dispatchPendingLiveQuizOutbox } from "@/lib/live-quiz/outbox";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const headers = { "Cache-Control": "private, no-store" };
const reply = (body: unknown, status = 200) => NextResponse.json(body, { status, headers });
const error = (message: string, status = 400) => reply({ error: message }, status);

const PRESENCE_WINDOW_MS = 90_000;

export async function POST(
  request: Request,
  context: { params: Promise<{ sessionId: string }> }
) {
  const student = await requireRole("STUDENT");
  if (!student) return error("Unauthorized.", 401);
  if (student.isDemo) return error("Demo student accounts cannot join Live Quiz sessions.", 423);
  if (!isLiveQuizRuntimeEnabled()) return error("SAGA Live Quiz sessions are not enabled in this environment.", 423);

  const { sessionId } = await context.params;
  if (!sessionId || sessionId.length > 128) return error("Choose a valid Live Quiz session.", 400);

  const throttle = await checkAuthThrottle(
    request,
    "live-quiz-heartbeat:" + student.id + ":" + sessionId,
    300,
    15 * 60_000,
    "identity"
  );
  if (!throttle.allowed) return error("Too many presence updates. Try again shortly.", 429);

  const now = new Date();
  const presenceCutoff = new Date(now.getTime() - PRESENCE_WINDOW_MS);

  try {
    // The common heartbeat path must not take the shared session-row lock.
    // Ninety students send presence on the same cadence; serializing those
    // writes behind one parent row adds avoidable lock wait to every class.
    // Read the authorization context in parallel, then conditionally refresh
    // only a still-connected participant while the session remains active.
    const [activeSession, existingParticipant] = await Promise.all([
      prisma.lmsLiveQuizSession.findFirst({
        where: {
          id: sessionId,
          schoolId: student.schoolId,
          status: { in: ["WAITING", "IN_PROGRESS", "PAUSED"] }
        },
        select: {
          id: true,
          schoolId: true,
          eventSequence: true,
          quiz: {
            select: {
              activity: {
                select: {
                  module: {
                    select: {
                      subject: { select: { id: true, schoolId: true } }
                    }
                  }
                }
              }
            }
          }
        }
      }),
      prisma.lmsLiveQuizParticipant.findUnique({
        where: {
          sessionId_studentId: { sessionId, studentId: student.id }
        },
        select: { id: true, status: true, lastSeenAt: true }
      })
    ]);

    if (!activeSession) return error("Live Quiz session not found or has ended.", 404);
    if (!existingParticipant) {
      return error("Join this Live Quiz session before sending presence updates.", 403);
    }

    const subject = activeSession.quiz.activity.module.subject;
    const enrollments = await prisma.enrollment.findMany({
      where: {
        subjectId: subject.id,
        OR: activityEnrollmentIdentity(student)
      },
      orderBy: { id: "asc" },
      select: { id: true, studentUserId: true }
    });
    const enrollment = enrollments.find(row => row.studentUserId === student.id) ?? enrollments[0] ?? null;
    const fastPathAccess = authorizeLiveQuizStudentSession({
      student,
      sessionSchoolId: activeSession.schoolId,
      subjectSchoolId: subject.schoolId,
      enrolled: Boolean(enrollment),
      participantStatus: existingParticipant.status
    });

    if (!fastPathAccess.allowed) {
      if (fastPathAccess.reason === "TENANT_MISMATCH") {
        return error("Live Quiz session not found.", 404);
      }
      if (fastPathAccess.reason === "NOT_ENROLLED") {
        return error("You are no longer enrolled in this class.", 403);
      }
      return error("Join this Live Quiz session before sending presence updates.", 403);
    }

    if (existingParticipant.status === "CONNECTED" && existingParticipant.lastSeenAt >= presenceCutoff) {
      const refreshed = await prisma.$executeRaw`
        UPDATE "LmsLiveQuizParticipant" AS participant
        SET "lastSeenAt" = ${now},
            "updatedAt" = ${now}
        WHERE participant."id" = ${existingParticipant.id}
          AND participant."sessionId" = ${sessionId}
          AND participant."studentId" = ${student.id}
          AND participant."status"::text = 'CONNECTED'
          AND participant."lastSeenAt" >= ${presenceCutoff}
          AND EXISTS (
            SELECT 1
            FROM "LmsLiveQuizSession" AS liveSession
            WHERE liveSession."id" = participant."sessionId"
              AND liveSession."schoolId" = ${student.schoolId}
              AND liveSession."status"::text IN ('WAITING', 'IN_PROGRESS', 'PAUSED')
          )
      `;

      if (refreshed === 1) {
        return reply({
          status: "CONNECTED",
          eventSequence: activeSession.eventSequence,
          serverNow: now.toISOString()
        });
      }
      // A concurrent leave, stale transition or session end won the race.
      // Re-read under the original session lock before deciding whether this
      // is a reconnect, a denial, or a terminal session.
    }

    const result = await prisma.$transaction(async tx => {
      await tx.$queryRawUnsafe<Array<{ id: string }>>(
        'SELECT "id" FROM "LmsLiveQuizSession" WHERE "id" = $1 AND "schoolId" = $2 FOR UPDATE',
        sessionId,
        student.schoolId
      );

      const session = await tx.lmsLiveQuizSession.findFirst({
        where: {
          id: sessionId,
          schoolId: student.schoolId,
          status: { in: ["WAITING", "IN_PROGRESS", "PAUSED"] }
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
      if (!session) return { failure: "Live Quiz session not found or has ended.", status: 404 as const };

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
        where: {
          sessionId_studentId: { sessionId: session.id, studentId: student.id }
        },
        select: { id: true, status: true, lastSeenAt: true }
      });
      if (!participant) {
        return { failure: "Join this Live Quiz session before sending presence updates.", status: 403 as const };
      }
      const access = authorizeLiveQuizStudentSession({
        student,
        sessionSchoolId: session.schoolId,
        subjectSchoolId: subject.schoolId,
        enrolled: Boolean(enrollment),
        participantStatus: participant.status
      });
      if (!access.allowed) {
        if (access.reason === "TENANT_MISMATCH") {
          return { failure: "Live Quiz session not found.", status: 404 as const };
        }
        if (access.reason === "NOT_ENROLLED") {
          return { failure: "You are no longer enrolled in this class.", status: 403 as const };
        }
        return { failure: "Join this Live Quiz session before sending presence updates.", status: 403 as const };
      }

      const wasDisconnected = participant.status !== "CONNECTED" ||
        participant.lastSeenAt < presenceCutoff;

      await tx.lmsLiveQuizParticipant.update({
        where: { id: participant.id },
        data: { status: "CONNECTED", lastSeenAt: now }
      });

      let eventSequence = session.eventSequence;
      if (wasDisconnected) {
        eventSequence += 1;
        const [participantCount, connectedParticipantCount] = await Promise.all([
          tx.lmsLiveQuizParticipant.count({
            where: { sessionId: session.id, status: { not: "LEFT" } }
          }),
          tx.lmsLiveQuizParticipant.count({
            where: {
              sessionId: session.id,
              status: "CONNECTED",
              lastSeenAt: { gte: presenceCutoff }
            }
          })
        ]);
        await tx.lmsLiveQuizSession.update({
          where: { id: session.id },
          data: { eventSequence }
        });
        await tx.lmsLiveQuizEvent.create({
          data: {
            sessionId: session.id,
            sequence: eventSequence,
            eventType: "PARTICIPANT_RECONNECTED",
            payload: { participantCount, connectedParticipantCount }
          }
        });
        await enqueueLiveQuizWakeup(tx, session.id, eventSequence);
      }

      return {
        status: "CONNECTED" as const,
        eventSequence,
        wakeupSequence: wasDisconnected ? eventSequence : null,
        serverNow: now.toISOString()
      };
    });

    if ("failure" in result && typeof result.failure === "string") return error(result.failure, result.status);
    if ("wakeupSequence" in result && typeof result.wakeupSequence === "number") {
      await dispatchPendingLiveQuizOutbox().catch(() => undefined);
    }
    return reply({ status: result.status, eventSequence: result.eventSequence, serverNow: result.serverNow });
  } catch {
    return error("Could not refresh Live Quiz presence. Keep your saved answers and retry.", 503);
  }
}
