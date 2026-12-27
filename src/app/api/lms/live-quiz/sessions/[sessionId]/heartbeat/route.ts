import { NextResponse } from "next/server";
import { requireRole } from "@/lib/auth";
import { SchoolPrincipalContextError, withSchoolPrincipalContextTransaction } from "@/lib/tenant-context";
import { checkAuthThrottle } from "@/lib/rate-limit";
import { activityEnrollmentIdentity } from "@/lib/class-activities";
import { isLiveQuizRuntimeEnabled } from "@/lib/live-quiz/feature-flags";
import { authorizeLiveQuizStudentSession } from "@/lib/live-quiz/access-control";
import { enqueueLiveQuizWakeup, dispatchPendingLiveQuizOutboxForSchool } from "@/lib/live-quiz/outbox";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const headers = { "Cache-Control": "private, no-store" };
const reply = (body: unknown, status = 200) => NextResponse.json(body, { status, headers });
const error = (message: string, status = 400) => reply({ error: message }, status);

const PRESENCE_WINDOW_MS = 45_000;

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
    const result = await withSchoolPrincipalContextTransaction({ id: student.id, schoolId: student.schoolId, role: "STUDENT", sessionVersion: student.sessionVersion, isDemo: student.isDemo }, async tx => {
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
      await dispatchPendingLiveQuizOutboxForSchool({ id: student.id, schoolId: student.schoolId, role: "STUDENT", sessionVersion: student.sessionVersion, isDemo: student.isDemo }).catch(() => undefined);
    }
    return reply({ status: result.status, eventSequence: result.eventSequence, serverNow: result.serverNow });
  } catch (cause) {
    if (cause instanceof SchoolPrincipalContextError) return error("Unauthorized.", 401);
    return error("Could not refresh Live Quiz presence. Keep your saved answers and retry.", 503);
  }
}
