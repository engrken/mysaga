import { NextResponse } from "next/server";
import { requireRole } from "@/lib/auth";
import { checkAuthThrottle } from "@/lib/rate-limit";
import { prisma } from "@/lib/prisma";
import { activityEnrollmentIdentity } from "@/lib/class-activities";
import { isLiveQuizRuntimeEnabled } from "@/lib/live-quiz/feature-flags";
import { authorizeLiveQuizStudentSession, canTeacherHostLiveQuizSession } from "@/lib/live-quiz/access-control";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const headers = { "Cache-Control": "private, no-store" };
const reply = (body: unknown, status = 200) => NextResponse.json(body, { status, headers });
const error = (message: string, status = 400) => reply({ error: message }, status);

const PRESENCE_WINDOW_MS = 90_000;
const LEADERBOARD_LIMIT = 100;

export async function GET(
  request: Request,
  context: { params: Promise<{ sessionId: string }> }
) {
  if (!isLiveQuizRuntimeEnabled()) {
    return error("SAGA Live Quiz sessions are not enabled in this environment.", 423);
  }

  const teacher = await requireRole("TEACHER");
  const student = teacher ? null : await requireRole("STUDENT");
  if (!teacher && !student) return error("Unauthorized.", 401);
  if (teacher?.isDemo || student?.isDemo) return error("Demo accounts cannot access Live Quiz leaderboards.", 423);

  const actorId = teacher?.id ?? student!.id;
  const throttle = await checkAuthThrottle(
    request,
    "live-quiz-leaderboard:" + actorId,
    300,
    15 * 60_000,
    "identity"
  );
  if (!throttle.allowed) return error("Too many leaderboard requests. Try again shortly.", 429);

  const { sessionId } = await context.params;
  if (!sessionId || sessionId.length > 128) return error("Choose a valid Live Quiz session.", 400);

  const requestedOffset = new URL(request.url).searchParams.get("offset");
  const parsedOffset = requestedOffset === null ? 0 : Number(requestedOffset);
  if (!Number.isSafeInteger(parsedOffset) || parsedOffset < 0 || parsedOffset > 50_000) {
    return error("Choose a valid leaderboard page.", 400);
  }
  // Only the owning teacher can page through the full named roster. Students
  // always receive the anonymized top page and their own rank separately.
  const leaderboardOffset = teacher ? parsedOffset : 0;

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
        return error("Join this Live Quiz session before viewing its leaderboard.", 403);
      }
    }

    const [participants, totalParticipants, ownParticipant] = await Promise.all([
      prisma.lmsLiveQuizParticipant.findMany({
        where: { sessionId: session.id, status: { not: "LEFT" } },
        orderBy: [
          { gamePoints: "desc" },
          { correctCount: "desc" },
          { joinedAt: "asc" },
          { id: "asc" }
        ],
        skip: leaderboardOffset,
        take: LEADERBOARD_LIMIT,
        select: {
          id: true,
          studentId: true,
          status: true,
          lastSeenAt: true,
          joinedAt: true,
          gamePoints: true,
          correctCount: true,
          answerCount: true,
          student: { select: { fullName: true } }
        }
      }),
      prisma.lmsLiveQuizParticipant.count({
        where: { sessionId: session.id, status: { not: "LEFT" } }
      }),
      student
        ? prisma.lmsLiveQuizParticipant.findUnique({
            where: {
              sessionId_studentId: { sessionId: session.id, studentId: student.id }
            },
            select: {
              id: true,
              joinedAt: true,
              gamePoints: true,
              correctCount: true,
              answerCount: true
            }
          })
        : Promise.resolve(null)
    ]);

    const presenceCutoff = new Date(Date.now() - PRESENCE_WINDOW_MS);
    const leaderboard = participants.map((participant, index) => ({
      rank: leaderboardOffset + index + 1,
      label: teacher
        ? participant.student.fullName
        : participant.studentId === student!.id
          ? "You"
          : "Player " + String(index + 1).padStart(2, "0"),
      gamePoints: participant.gamePoints,
      correctCount: participant.correctCount,
      answerCount: participant.answerCount,
      connected: participant.status === "CONNECTED" && participant.lastSeenAt >= presenceCutoff
    }));

    let selfRank: number | null = null;
    let self = null;
    if (student && ownParticipant) {
      const participantsAhead = await prisma.lmsLiveQuizParticipant.count({
        where: {
          sessionId: session.id,
          status: { not: "LEFT" },
          OR: [
            { gamePoints: { gt: ownParticipant.gamePoints } },
            {
              gamePoints: ownParticipant.gamePoints,
              correctCount: { gt: ownParticipant.correctCount }
            },
            {
              gamePoints: ownParticipant.gamePoints,
              correctCount: ownParticipant.correctCount,
              joinedAt: { lt: ownParticipant.joinedAt }
            },
            {
              gamePoints: ownParticipant.gamePoints,
              correctCount: ownParticipant.correctCount,
              joinedAt: ownParticipant.joinedAt,
              id: { lt: ownParticipant.id }
            }
          ]
        }
      });
      selfRank = participantsAhead + 1;
      self = {
        rank: selfRank,
        gamePoints: ownParticipant.gamePoints,
        correctCount: ownParticipant.correctCount,
        answerCount: ownParticipant.answerCount
      };
    }

    return reply({
      sessionId: session.id,
      status: session.status,
      leaderboard,
      self,
      selfRank,
      totalParticipants,
      pageOffset: leaderboardOffset,
      pageSize: LEADERBOARD_LIMIT,
      hasMore: totalParticipants > leaderboardOffset + participants.length,
      updatedAt: new Date().toISOString()
    });
  } catch {
    return error("Could not load the Live Quiz leaderboard. Retry the session sync.", 503);
  }
}
