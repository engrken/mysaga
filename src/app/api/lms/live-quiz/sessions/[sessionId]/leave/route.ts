import { NextResponse } from "next/server";
import { requireRole } from "@/lib/auth";
import { SchoolPrincipalContextError, withSchoolPrincipalContextTransaction } from "@/lib/tenant-context";
import { checkAuthThrottle } from "@/lib/rate-limit";
import { isLiveQuizRuntimeEnabled } from "@/lib/live-quiz/feature-flags";
import { authorizeLiveQuizStudentSession } from "@/lib/live-quiz/access-control";
import { enqueueLiveQuizWakeup, dispatchPendingLiveQuizOutboxForSchool } from "@/lib/live-quiz/outbox";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const headers = { "Cache-Control": "private, no-store" };
const reply = (body: unknown, status = 200) => NextResponse.json(body, { status, headers });
const error = (message: string, status = 400) => reply({ error: message }, status);

export async function POST(
  request: Request,
  context: { params: Promise<{ sessionId: string }> }
) {
  const student = await requireRole("STUDENT");
  if (!student) return error("Unauthorized.", 401);
  if (student.isDemo) return error("Demo student accounts cannot manage Live Quiz participation.", 423);
  if (!isLiveQuizRuntimeEnabled()) return error("SAGA Live Quiz sessions are not enabled in this environment.", 423);

  const { sessionId } = await context.params;
  if (!sessionId || sessionId.length > 128) return error("Choose a valid Live Quiz session.", 400);

  const throttle = await checkAuthThrottle(
    request,
    "live-quiz-leave:" + student.id,
    30,
    15 * 60_000,
    "identity"
  );
  if (!throttle.allowed) return error("Too many leave requests. Try again shortly.", 429);

  const now = new Date();
  try {
    const result = await withSchoolPrincipalContextTransaction({ id: student.id, schoolId: student.schoolId, role: "STUDENT", sessionVersion: student.sessionVersion, isDemo: student.isDemo }, async tx => {
      await tx.$queryRawUnsafe<Array<{ id: string }>>(
        'SELECT "id" FROM "LmsLiveQuizSession" WHERE "id" = $1 AND "schoolId" = $2 FOR UPDATE',
        sessionId,
        student.schoolId
      );

      const session = await tx.lmsLiveQuizSession.findFirst({
        where: { id: sessionId, schoolId: student.schoolId },
        select: { id: true, schoolId: true, eventSequence: true }
      });
      if (!session) return { failure: "Live Quiz session not found.", status: 404 as const };

      const participant = await tx.lmsLiveQuizParticipant.findUnique({
        where: {
          sessionId_studentId: { sessionId: session.id, studentId: student.id }
        },
        select: { id: true, status: true }
      });
      if (!participant) {
        return { failure: "You have not joined this Live Quiz session.", status: 404 as const };
      }
      const access = authorizeLiveQuizStudentSession({
        student,
        sessionSchoolId: session.schoolId,
        subjectSchoolId: session.schoolId,
        enrolled: true,
        participantStatus: participant.status,
        requireEnrollment: false,
        participantAccess: "existing"
      });
      if (!access.allowed) {
        return { failure: "You have not joined this Live Quiz session.", status: access.status as 403 | 404 };
      }
      if (participant.status === "LEFT") {
        return { left: true, alreadyLeft: true, participantCount: await tx.lmsLiveQuizParticipant.count({
          where: { sessionId: session.id, status: { not: "LEFT" } }
        }) };
      }

      const participantCount = await tx.lmsLiveQuizParticipant.count({
        where: {
          sessionId: session.id,
          status: { not: "LEFT" },
          id: { not: participant.id }
        }
      });
      const connectedParticipantCount = await tx.lmsLiveQuizParticipant.count({
        where: {
          sessionId: session.id,
          status: "CONNECTED",
          lastSeenAt: { gte: new Date(now.getTime() - 45_000) },
          id: { not: participant.id }
        }
      });

      const eventSequence = session.eventSequence + 1;
      await tx.lmsLiveQuizParticipant.update({
        where: { id: participant.id },
        data: { status: "LEFT", lastSeenAt: now }
      });
      await tx.lmsLiveQuizSession.update({
        where: { id: session.id },
        data: { eventSequence }
      });
      await tx.lmsLiveQuizEvent.create({
        data: {
          sessionId: session.id,
          sequence: eventSequence,
          eventType: "PARTICIPANT_LEFT",
          payload: { participantCount, connectedParticipantCount }
        }
      });
      await enqueueLiveQuizWakeup(tx, session.id, eventSequence);

      return { left: true, alreadyLeft: false, participantCount, connectedParticipantCount, eventSequence, serverNow: now.toISOString() };
    });

    if ("failure" in result && typeof result.failure === "string") return error(result.failure, result.status);
    await dispatchPendingLiveQuizOutboxForSchool({ id: student.id, schoolId: student.schoolId, role: "STUDENT", sessionVersion: student.sessionVersion, isDemo: student.isDemo }).catch(() => undefined);
    return reply(result);
  } catch (cause) {
    if (cause instanceof SchoolPrincipalContextError) return error("Unauthorized.", 401);
    return error("Could not confirm that you left the Live Quiz session.", 503);
  }
}
