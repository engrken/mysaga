import { NextResponse } from "next/server";
import { requireRole } from "@/lib/auth";
import { checkAuthThrottle } from "@/lib/rate-limit";
import { prisma } from "@/lib/prisma";
import { isLiveQuizRuntimeEnabled } from "@/lib/live-quiz/feature-flags";
import { canTeacherHostLiveQuizSession } from "@/lib/live-quiz/access-control";
import { digestLiveQuizJoinCode, generateLiveQuizJoinCode } from "@/lib/live-quiz/join-code";
import { enqueueLiveQuizWakeup, dispatchPendingLiveQuizOutbox } from "@/lib/live-quiz/outbox";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const headers = { "Cache-Control": "private, no-store" };
const reply = (body: unknown, status = 200) => NextResponse.json(body, { status, headers });
const error = (message: string, status = 400) => reply({ error: message }, status);

function isJoinCodeCollision(cause: unknown): boolean {
  if (!cause || typeof cause !== "object") return false;
  const value = cause as { code?: unknown; meta?: { target?: unknown } };
  if (value.code !== "P2002") return false;
  const target = value.meta?.target;
  if (Array.isArray(target)) return target.some(item => String(item).includes("joinCodeHash"));
  return typeof target === "string" && target.includes("joinCodeHash");
}

export async function POST(
  request: Request,
  context: { params: Promise<{ sessionId: string }> }
) {
  const teacher = await requireRole("TEACHER");
  if (!teacher) return error("Unauthorized.", 401);
  if (teacher.isDemo) return error("Demo teacher accounts cannot rotate Live Quiz PINs.", 423);
  if (!isLiveQuizRuntimeEnabled()) return error("SAGA Live Quiz sessions are not enabled in this environment.", 423);

  const { sessionId } = await context.params;
  if (!sessionId || sessionId.length > 128) return error("Choose a valid Live Quiz session.", 400);

  const throttle = await checkAuthThrottle(request, "live-quiz-pin-rotate:" + teacher.id, 5, 15 * 60_000, "identity");
  if (!throttle.allowed) return error("Too many PIN changes. Wait before generating another.", 429);

  const secret = process.env.SAGA_LIVE_QUIZ_JOIN_CODE_SECRET;
  if (!secret || Buffer.byteLength(secret, "utf8") < 32) {
    return error("Live Quiz PIN security is not configured for this environment.", 503);
  }

  for (let attempt = 0; attempt < 5; attempt += 1) {
    const joinCode = generateLiveQuizJoinCode();
    const joinCodeHash = digestLiveQuizJoinCode(joinCode, secret);
    try {
      const result = await prisma.$transaction(async tx => {
        await tx.$queryRawUnsafe<Array<{ id: string }>>(
          'SELECT "id" FROM "LmsLiveQuizSession" WHERE "id" = $1 AND "schoolId" = $2 FOR UPDATE',
          sessionId,
          teacher.schoolId
        );

        const session = await tx.lmsLiveQuizSession.findFirst({
          where: {
            id: sessionId,
            schoolId: teacher.schoolId,
            hostTeacherId: teacher.id,
            status: { in: ["WAITING", "IN_PROGRESS", "PAUSED"] }
          },
          select: { id: true, schoolId: true, hostTeacherId: true, status: true, eventSequence: true }
        });
        if (!session || !canTeacherHostLiveQuizSession(teacher, session)) {
          return { failure: "Live Quiz session not found.", status: 404 as const };
        }

        const now = new Date();
        const nextSequence = session.eventSequence + 1;
        await tx.lmsLiveQuizSession.update({
          where: { id: session.id },
          data: { joinCodeHash, eventSequence: nextSequence }
        });
        await tx.lmsLiveQuizEvent.create({
          data: {
            sessionId: session.id,
            sequence: nextSequence,
            eventType: "JOIN_CODE_ROTATED",
            payload: { rotatedAt: now.toISOString() }
          }
        });
        await enqueueLiveQuizWakeup(tx, session.id, nextSequence);
        return { joinCode, rotatedAt: now.toISOString(), eventSequence: nextSequence };
      });

      if ("failure" in result && typeof result.failure === "string") return error(result.failure, result.status);
      await dispatchPendingLiveQuizOutbox().catch(() => undefined);
      return reply(result);
    } catch (cause) {
      if (isJoinCodeCollision(cause)) continue;
      return error("Could not rotate the Live Quiz PIN. The current PIN remains valid; retry after checking the session.", 500);
    }
  }

  return error("SAGA could not reserve a unique replacement PIN. The current PIN remains valid; please retry.", 503);
}
