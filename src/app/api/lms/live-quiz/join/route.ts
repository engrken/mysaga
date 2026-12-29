import { NextResponse } from "next/server";
import { z } from "zod";
import { requireRole } from "@/lib/auth";
import { SchoolPrincipalContextError, withSchoolPrincipalContextTransaction } from "@/lib/tenant-context";
import { checkAuthThrottle } from "@/lib/rate-limit";
import { readJsonBodyLimited, RequestBodyTooLargeError } from "@/lib/request-body";
import { activityEnrollmentIdentity } from "@/lib/class-activities";
import { getLiveQuizMaxParticipants, isLiveQuizRuntimeEnabled } from "@/lib/live-quiz/feature-flags";
import { authorizeLiveQuizStudentSession } from "@/lib/live-quiz/access-control";
import { digestLiveQuizJoinCode } from "@/lib/live-quiz/join-code";
import { enqueueLiveQuizWakeup, dispatchPendingLiveQuizOutboxForSchool } from "@/lib/live-quiz/outbox";
import {
  buildStudentQuestionPayload,
  validateQuizQuestion,
  LmsQuizEngineError,
  type LmsQuestionRecord
} from "@/lib/lms-quiz-engine";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const headers = { "Cache-Control": "private, no-store" };
const reply = (body: unknown, status = 200) => NextResponse.json(body, { status, headers });
const error = (message: string, status = 400) => reply({ error: message }, status);

const PRESENCE_WINDOW_MS = 45_000;

const inputSchema = z.object({
  joinCode: z.string().regex(/^\d{6}$/)
}).strict();

function parseQuestionSnapshot(value: unknown): LmsQuestionRecord[] {
  if (!Array.isArray(value)) throw new Error("The live quiz question snapshot is invalid.");
  return value as LmsQuestionRecord[];
}

export async function POST(request: Request) {
  const student = await requireRole("STUDENT");
  if (!student) return error("Unauthorized.", 401);
  if (student.isDemo) return error("Demo student accounts cannot join live quiz sessions.", 423);
  if (!isLiveQuizRuntimeEnabled()) return error("SAGA Live Quiz sessions are not enabled in this environment.", 423);

  let rawBody: unknown;
  try {
    rawBody = await readJsonBodyLimited(request, 2048);
  } catch (cause) {
    const tooLarge = cause instanceof RequestBodyTooLargeError;
    return error(tooLarge ? "The Live Quiz join request is too large." : "Enter the six-digit Live Quiz PIN.", tooLarge ? 413 : 400);
  }
  const parsed = inputSchema.safeParse(rawBody);
  if (!parsed.success) return error("Enter the six-digit Live Quiz PIN.", 400);

  const secret = process.env.SAGA_LIVE_QUIZ_JOIN_CODE_SECRET;
  if (!secret || Buffer.byteLength(secret, "utf8") < 32) {
    return error("Live Quiz PIN security is not configured for this environment.", 503);
  }

  const joinCodeHash = digestLiveQuizJoinCode(parsed.data.joinCode, secret);
  const [networkThrottle, identityThrottle] = await Promise.all([
    // This key is intentionally independent of the PIN digest so changing guesses
    // cannot reset the per-network attempt counter. Allow classroom join bursts.
    checkAuthThrottle(request, "live-quiz-join:network", 300, 60_000),
    // Authenticated accounts have a separate cross-network guessing limit.
    checkAuthThrottle(request, "live-quiz-join:student:" + student.id, 10, 15 * 60_000, "identity")
  ]);
  if (!networkThrottle.allowed || !identityThrottle.allowed) {
    return error("Too many PIN attempts. Wait before trying again.", 429);
  }

  try {
    const joined = await withSchoolPrincipalContextTransaction({ id: student.id, schoolId: student.schoolId, role: "STUDENT", sessionVersion: student.sessionVersion, isDemo: student.isDemo }, async tx => {
      // Lock the session row so participant presence and replay sequence updates
      // remain ordered when a student reconnects from multiple browser tabs.
      await tx.$queryRawUnsafe<Array<{ id: string }>>(
        'SELECT "id" FROM "LmsLiveQuizSession" WHERE "joinCodeHash" = $1 FOR UPDATE',
        joinCodeHash
      );

      const session = await tx.lmsLiveQuizSession.findFirst({
        where: {
          joinCodeHash,
          schoolId: student.schoolId,
          status: { in: ["WAITING", "IN_PROGRESS", "PAUSED", "COMPLETED", "CANCELLED"] }
        },
        include: {
          quiz: {
            include: {
              activity: {
                include: {
                  module: {
                    include: {
                      subject: {
                        select: {
                          id: true,
                          schoolId: true,
                          teacherId: true,
                          code: true,
                          title: true,
                          term: true,
                          academicYear: true,
                          gradeStatus: true,
                          teacher: { select: { fullName: true } }
                        }
                      }
                    }
                  }
                }
              }
            }
          }
        }
      });
      if (!session) return null;

      const activity = session.quiz.activity;
      const courseModule = activity.module;
      const subject = courseModule.subject;
      const now = new Date();
      if (activity.type !== "QUIZ" ||
          !activity.isPublished ||
          !courseModule.isPublished ||
          (activity.availableAt && activity.availableAt > now) ||
          (activity.dueAt && activity.dueAt <= now) ||
          (!activity.practice && subject.gradeStatus !== "DRAFT")) {
        return null;
      }

      const enrollments = await tx.enrollment.findMany({
        where: {
          subjectId: subject.id,
          OR: activityEnrollmentIdentity(student)
        },
        orderBy: { id: "asc" },
        select: { id: true, studentUserId: true }
      });
      const enrollment = enrollments.find(row => row.studentUserId === student.id) ?? enrollments[0] ?? null;
      const access = authorizeLiveQuizStudentSession({
        student,
        sessionSchoolId: session.schoolId,
        subjectSchoolId: subject.schoolId,
        enrolled: Boolean(enrollment),
        participantAccess: "none"
      });
      if (!access.allowed) return null;

      const existing = await tx.lmsLiveQuizParticipant.findUnique({
        where: { sessionId_studentId: { sessionId: session.id, studentId: student.id } },
        select: { id: true, status: true, lastSeenAt: true, lastAcknowledgedSequence: true, joinedAt: true }
      });
      const isTerminal = session.status === "COMPLETED" || session.status === "CANCELLED";
      // A closed session may only be reopened in the player by someone who was
      // already a participant. Knowing an old PIN is not enough to enter a finished game.
      if (isTerminal && !existing) return null;

      // The session row is already locked above, so concurrent joins cannot exceed
      // the configured per-session participant limit even when many students submit the PIN together.
      if (!isTerminal && (!existing || existing.status === "LEFT")) {
        const activeParticipantCount = await tx.lmsLiveQuizParticipant.count({
          where: { sessionId: session.id, status: { not: "LEFT" } }
        });
        if (activeParticipantCount >= getLiveQuizMaxParticipants()) {
          return {
            failure: "This Live Quiz has reached its participant limit. Ask the teacher to end the session before starting another.",
            status: 409 as const
          };
        }
      }

      const participant = isTerminal ? existing : await tx.lmsLiveQuizParticipant.upsert({
        where: { sessionId_studentId: { sessionId: session.id, studentId: student.id } },
        create: {
          schoolId: student.schoolId,
          sessionId: session.id,
          studentId: student.id,
          status: "CONNECTED",
          lastSeenAt: now
        },
        update: {
          status: "CONNECTED",
          lastSeenAt: now
        },
        select: { id: true, status: true, lastAcknowledgedSequence: true, joinedAt: true }
      });
      if (!participant) return null;

      const wasDisconnected = !isTerminal && (!existing || existing.status !== "CONNECTED" ||
        existing.lastSeenAt < new Date(now.getTime() - PRESENCE_WINDOW_MS));

      if (wasDisconnected) {
        const sequence = session.eventSequence + 1;
        const [participantCount, connectedParticipantCount] = await Promise.all([
          tx.lmsLiveQuizParticipant.count({
            where: { sessionId: session.id, status: { not: "LEFT" } }
          }),
          tx.lmsLiveQuizParticipant.count({
            where: {
              sessionId: session.id,
              status: "CONNECTED",
              lastSeenAt: { gte: new Date(now.getTime() - PRESENCE_WINDOW_MS) }
            }
          })
        ]);
        await tx.lmsLiveQuizSession.update({
          where: { id: session.id },
          data: { eventSequence: sequence }
        });
        await tx.lmsLiveQuizEvent.create({
          data: {
            sessionId: session.id,
            sequence,
            eventType: existing ? "PARTICIPANT_RECONNECTED" : "PARTICIPANT_JOINED",
            payload: {
              participantCount,
              connectedParticipantCount
            }
          }
        });
        await enqueueLiveQuizWakeup(tx, session.id, sequence);
      }

      const questionSnapshot = parseQuestionSnapshot(session.questionSnapshot);
      let currentQuestion: ReturnType<typeof buildStudentQuestionPayload> | null = null;
      if (session.status === "IN_PROGRESS" &&
          session.currentQuestionIndex >= 0 &&
          session.currentQuestionIndex < questionSnapshot.length) {
        const question = questionSnapshot[session.currentQuestionIndex];
        validateQuizQuestion(question);
        // Never serialize the private snapshot; the LMS serializer removes answer keys.
        currentQuestion = buildStudentQuestionPayload(question, undefined, false);
      }

      const [participantCount, connectedParticipantCount] = await Promise.all([
        tx.lmsLiveQuizParticipant.count({
          where: { sessionId: session.id, status: { not: "LEFT" } }
        }),
        tx.lmsLiveQuizParticipant.count({
          where: {
            sessionId: session.id,
            status: "CONNECTED",
            lastSeenAt: { gte: new Date(now.getTime() - PRESENCE_WINDOW_MS) }
          }
        })
      ]);

      return {
        session: {
          id: session.id,
          status: session.status,
          mode: session.mode,
          questionCount: questionSnapshot.length,
          currentQuestionIndex: session.currentQuestionIndex,
          currentQuestionStartedAt: session.currentQuestionStartedAt,
          currentQuestionEndsAt: session.currentQuestionEndsAt,
          gracePeriodSeconds: session.gracePeriodSeconds,
          eventSequence: session.eventSequence + (wasDisconnected ? 1 : 0),
          wakeupSequence: wasDisconnected ? session.eventSequence + 1 : null,
          serverNow: now.toISOString(),
          class: {
            id: subject.id,
            code: subject.code,
            title: subject.title,
            term: subject.term,
            academicYear: subject.academicYear,
            teacherName: subject.teacher.fullName
          },
          participantCount,
          connectedParticipantCount,
          currentQuestion
        },
        participant: {
          id: participant.id,
          status: participant.status,
          lastAcknowledgedSequence: participant.lastAcknowledgedSequence,
          joinedAt: participant.joinedAt
        },
        alreadyJoined: Boolean(existing)
      };
    });

    if (!joined) return error("No active Live Quiz session was found for this PIN and account.", 404);
    if ("failure" in joined) return error(joined.failure || "This Live Quiz session is at capacity.", joined.status ?? 409);
    const { wakeupSequence, ...session } = joined.session;
    if (typeof wakeupSequence === "number") {
      await dispatchPendingLiveQuizOutboxForSchool({ id: student.id, schoolId: student.schoolId, role: "STUDENT", sessionVersion: student.sessionVersion, isDemo: student.isDemo }).catch(() => undefined);
    }
    return reply({ ...joined, session });
  } catch (cause) {
    if (cause instanceof SchoolPrincipalContextError) return error("Unauthorized.", 401);
    if (cause instanceof LmsQuizEngineError) return error(cause.message, cause.statusCode);
    return error("Could not join this Live Quiz session. Check your connection and try again.", 500);
  }
}
