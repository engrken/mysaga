import { NextResponse } from "next/server";
import { z } from "zod";
import { requireRole } from "@/lib/auth";
import { checkAuthThrottle } from "@/lib/rate-limit";
import { readTextBodyLimited, RequestBodyTooLargeError } from "@/lib/request-body";
import { withSchoolPrincipalContextTransaction } from "@/lib/tenant-context";
import { activityEnrollmentIdentity } from "@/lib/class-activities";
import { isLiveQuizRuntimeEnabled } from "@/lib/live-quiz/feature-flags";
import {
  authorizeLiveQuizStudentSession,
  canTeacherHostLiveQuizSession
} from "@/lib/live-quiz/access-control";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const headers = { "Cache-Control": "private, no-store" };
const reply = (body: unknown, status = 200) => NextResponse.json(body, { status, headers });
const error = (message: string, status = 400) => reply({ error: message }, status);

const feedbackTags = [
  "REALTIME",
  "CONNECTION",
  "QUESTION_QUALITY",
  "ANSWER_CONTROLS",
  "LEADERBOARD",
  "MOBILE_EXPERIENCE",
  "OTHER"
] as const;

const inputSchema = z.object({
  rating: z.number().int().min(1).max(5),
  tags: z.array(z.enum(feedbackTags)).max(5).default([]),
  comment: z.string().trim().max(1500).optional()
}).strict();

export async function POST(
  request: Request,
  context: { params: Promise<{ sessionId: string }> }
) {
  if (!isLiveQuizRuntimeEnabled()) {
    return error("SAGA Live Quiz sessions are not enabled in this environment.", 423);
  }

  const teacher = await requireRole("TEACHER");
  const student = teacher ? null : await requireRole("STUDENT");
  if (!teacher && !student) return error("Unauthorized.", 401);
  if (teacher?.isDemo || student?.isDemo) return error("Demo accounts cannot submit Live Quiz feedback.", 423);

  const actor = teacher ?? student!;
  const role = teacher ? "TEACHER" : "STUDENT";
  const principal = {
    id: actor.id,
    schoolId: actor.schoolId,
    role,
    isDemo: actor.isDemo
  } as const;
  const actorId = actor.id;
  const throttle = await checkAuthThrottle(
    request,
    "live-quiz-feedback:" + actorId,
    10,
    15 * 60_000,
    "identity"
  );
  if (!throttle.allowed) return error("Too many feedback updates. Try again later.", 429);

  const { sessionId } = await context.params;
  if (!sessionId || sessionId.length > 128) return error("Choose a valid Live Quiz session.", 400);

  let bodyText: string;
  try {
    bodyText = await readTextBodyLimited(request, 6_000);
  } catch (cause) {
    if (cause instanceof RequestBodyTooLargeError) {
      return error("The feedback payload is empty or too large.", 413);
    }
    return error("The feedback payload is not valid JSON.", 400);
  }
  if (!bodyText) return error("The feedback payload is empty or too large.", 413);

  let body: unknown;
  try {
    body = JSON.parse(bodyText);
  } catch {
    return error("The feedback payload is not valid JSON.", 400);
  }
  const parsed = inputSchema.safeParse(body);
  if (!parsed.success) return error("Choose a rating from 1 to 5 and check your feedback entries.", 400);

  try {
    return await withSchoolPrincipalContextTransaction(principal, async tx => {
    const session = await tx.lmsLiveQuizSession.findFirst({
      where: {
        id: sessionId,
        schoolId: actor.schoolId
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
    if (session.status !== "COMPLETED" && session.status !== "CANCELLED") {
      return error("Feedback becomes available after the teacher ends the session.", 409);
    }

    const subject = session.quiz.activity.module.subject;
    if (teacher) {
      if (!canTeacherHostLiveQuizSession(teacher, {
            schoolId: session.schoolId,
            hostTeacherId: session.hostTeacherId,
            subjectSchoolId: subject.schoolId
          })) {
        return error("Live Quiz session not found.", 404);
      }
    } else {
      const [participant, enrollments] = await Promise.all([
        tx.lmsLiveQuizParticipant.findUnique({
          where: {
            sessionId_studentId: { sessionId: session.id, studentId: student!.id }
          },
          select: { id: true, status: true }
        }),
        tx.enrollment.findMany({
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
        participantStatus: participant?.status,
        participantAccess: "existing"
      });
      if (!access.allowed) {
        if (access.reason === "TENANT_MISMATCH") {
          return error("Live Quiz session not found.", 404);
        }
        return error("Only students who joined this Live Quiz may submit feedback.", 403);
      }
    }

    const feedback = await tx.lmsLiveQuizFeedback.upsert({
      where: {
        sessionId_userId: { sessionId: session.id, userId: actorId }
      },
      create: {
        sessionId: session.id,
        schoolId: session.schoolId,
        userId: actorId,
        role,
        rating: parsed.data.rating,
        tags: parsed.data.tags,
        comment: parsed.data.comment || null
      },
      update: {
        rating: parsed.data.rating,
        tags: parsed.data.tags,
        comment: parsed.data.comment || null
      },
      select: { rating: true, tags: true, comment: true, createdAt: true, updatedAt: true }
    });

    return reply({ feedback, saved: true });
    });
  } catch {
    return error("Could not save Live Quiz feedback. Please try again.", 503);
  }
}


/** Hosts can review only anonymized feedback for their own completed session. */
export async function GET(
  request: Request,
  context: { params: Promise<{ sessionId: string }> }
) {
  if (!isLiveQuizRuntimeEnabled()) {
    return error("SAGA Live Quiz sessions are not enabled in this environment.", 423);
  }

  const teacher = await requireRole("TEACHER");
  if (!teacher) return error("Unauthorized.", 401);
  if (teacher.isDemo) return error("Demo accounts cannot review Live Quiz feedback.", 423);

  const throttle = await checkAuthThrottle(
    request,
    "live-quiz-feedback-review:" + teacher.id,
    60,
    15 * 60_000,
    "identity"
  );
  if (!throttle.allowed) return error("Too many feedback review requests. Try again later.", 429);

  const principal = { id: teacher.id, schoolId: teacher.schoolId, role: "TEACHER" as const, isDemo: teacher.isDemo };

  const { sessionId } = await context.params;
  if (!sessionId || sessionId.length > 128) return error("Choose a valid Live Quiz session.", 400);

  try {
    return await withSchoolPrincipalContextTransaction(principal, async tx => {
    const session = await tx.lmsLiveQuizSession.findFirst({
      where: {
        id: sessionId,
        schoolId: teacher.schoolId,
        hostTeacherId: teacher.id
      },
      select: { id: true, status: true }
    });
    if (!session) return error("Live Quiz session not found.", 404);
    if (session.status !== "COMPLETED" && session.status !== "CANCELLED") {
      return error("Feedback can be reviewed after the session ends.", 409);
    }

    const rows = await tx.lmsLiveQuizFeedback.findMany({
      where: { sessionId: session.id, schoolId: teacher.schoolId },
      orderBy: { createdAt: "desc" },
      take: 100,
      select: { role: true, rating: true, tags: true, comment: true, createdAt: true }
    });

    const ratingCounts: Record<string, number> = { "1": 0, "2": 0, "3": 0, "4": 0, "5": 0 };
    const tagCounts: Record<string, number> = {};
    let ratingTotal = 0;
    for (const row of rows) {
      ratingCounts[String(row.rating)] = (ratingCounts[String(row.rating)] ?? 0) + 1;
      ratingTotal += row.rating;
      for (const tag of row.tags) tagCounts[tag] = (tagCounts[tag] ?? 0) + 1;
    }

    return reply({
      summary: {
        responseCount: rows.length,
        averageRating: rows.length ? Math.round((ratingTotal / rows.length) * 10) / 10 : null,
        ratingCounts,
        tagCounts,
        comments: rows.flatMap(row => {
          const comment = row.comment?.trim();
          return comment ? [{
            role: row.role === "STUDENT" ? "Student" : "Host",
            comment,
            submittedAt: row.createdAt.toISOString()
          }] : [];
        })
      }
    });
    });
  } catch {
    return error("Could not load Live Quiz feedback. Please try again.", 503);
  }
}
