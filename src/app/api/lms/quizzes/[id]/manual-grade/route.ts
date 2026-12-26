import { NextResponse } from "next/server";
import { z } from "zod";
import { requireRole } from "@/lib/auth";
import { normalizeAssessmentRawPoints } from "@/lib/grades";
import { readJsonBodyLimited, RequestBodyTooLargeError } from "@/lib/request-body";
import { SchoolPrincipalContextError, withSchoolPrincipalContextTransaction } from "@/lib/tenant-context";
import { activityHeaders } from "@/lib/class-activities";
import { activitiesExplorationOnly, assertActivitiesActionAllowed, assertActivitiesWritable } from "@/lib/activity-feature-flags";
import {
  aggregateLmsQuizGradebookPoints,
  gradeLmsQuestion,
  LmsQuizEngineError,
  resolveLmsQuizRuntimeSettings,
  type LmsQuestionRecord
} from "@/lib/lms-quiz-engine";

export const dynamic = "force-dynamic";
const headers = { ...activityHeaders, "Cache-Control": "private, no-store" };
const json = (body: unknown, status = 200) => NextResponse.json(body, { status, headers });
const error = (message: string, status = 400) => json({ error: message }, status);
const inputSchema = z.object({
  attemptId: z.string().trim().min(1).max(128),
  manualScores: z.record(z.string().max(128), z.number().min(0).max(100000)),
  questionFeedback: z.record(z.string().max(128), z.string().max(4000)).optional().default({}),
  feedback: z.string().trim().max(4000).optional().default("")
});

function snapshotQuestions(value: unknown): LmsQuestionRecord[] {
  if (!Array.isArray(value)) throw new LmsQuizEngineError("The saved quiz question snapshot is invalid.", 500);
  return value as LmsQuestionRecord[];
}

function answers(value: unknown): Record<string, unknown> {
  if (!Array.isArray(value)) return {};
  return Object.fromEntries(value.map((response: { questionId: string; studentAnswerJson: unknown }) =>
    [response.questionId, response.studentAnswerJson]));
}

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  const teacher = await requireRole("TEACHER");
  if (!teacher) return error("Unauthorized.", 401);
  if (teacher.isDemo) return error("Demo teacher accounts cannot grade quiz attempts.", 423);
  if (!assertActivitiesWritable("teacher") || activitiesExplorationOnly || !assertActivitiesActionAllowed("grade")) {
    return error("LMS grading is disabled while Activities are read-only or in exploration mode.", 423);
  }

  let body: unknown;
  try {
    body = await readJsonBodyLimited(request, 1024 * 1024);
  } catch (cause) {
    const tooLarge = cause instanceof RequestBodyTooLargeError;
    return error(
      tooLarge ? "The grading payload is too large." : "Enter a valid score for each written-answer question.",
      tooLarge ? 413 : 400
    );
  }
  const parsed = inputSchema.safeParse(body);
  if (!parsed.success) return error("Enter a valid score for each written-answer question.");
  const { id: quizId } = await context.params;
  const input = parsed.data;

  const principal = { id: teacher.id, schoolId: teacher.schoolId, role: "TEACHER" as const, isDemo: teacher.isDemo };
  try {
    const result = await withSchoolPrincipalContextTransaction(principal, async tx => {
      const lockedAttempts = await tx.$queryRaw<Array<{ id: string }>>`
        SELECT attempt."id"
        FROM "LmsQuizAttempt" AS attempt
        INNER JOIN "LmsQuiz" AS quiz ON quiz."id" = attempt."quizId"
        INNER JOIN "LmsActivity" AS activity ON activity."id" = quiz."activityId"
        INNER JOIN "LmsModule" AS courseModule ON courseModule."id" = activity."moduleId"
        INNER JOIN "Subject" AS subject ON subject."id" = courseModule."classId"
        WHERE attempt."id" = ${input.attemptId}
          AND quiz."id" = ${quizId}
          AND subject."teacherId" = ${teacher.id}
          AND subject."schoolId" = ${teacher.schoolId}
        FOR UPDATE OF attempt
      `;
      if (!lockedAttempts.length) {
        return { failure: "This quiz attempt is not awaiting grading or does not belong to your class.", status: 404 as const };
      }
      const attempt = await tx.lmsQuizAttempt.findFirst({
        where: {
          id: input.attemptId,
          quizId,
          status: "NEEDS_MANUAL_GRADING",
          quiz: { activity: { module: { subject: { teacherId: teacher.id, schoolId: teacher.schoolId } } } }
        },
        include: {
          responses: true,
          quiz: {
            include: {
              activity: {
                include: {
                  module: { include: { subject: { select: { id: true, gradeStatus: true, schoolId: true } } } },
                  assessment: { select: { id: true, maxScore: true } }
                }
              }
            }
          }
        }
      });
      if (!attempt) return { failure: "This quiz attempt is not awaiting grading or does not belong to your class.", status: 404 as const };
      const subject = attempt.quiz.activity.module.subject;
      if (subject.schoolId !== teacher.schoolId) return { failure: "Quiz attempt not found.", status: 404 as const };
      await tx.$queryRawUnsafe<Array<{ id: string }>>(
        'SELECT "id" FROM "Subject" WHERE "id" = $1 AND "teacherId" = $2 AND "schoolId" = $3 FOR UPDATE',
        subject.id, teacher.id, teacher.schoolId
      );
      const lockedSubject = await tx.subject.findFirst({
        where: { id: subject.id, teacherId: teacher.id, schoolId: teacher.schoolId },
        select: { gradeStatus: true }
      });
      if (!lockedSubject || lockedSubject.gradeStatus !== "DRAFT") {
        return { failure: "Recall the class record to Draft before finalizing this quiz grade.", status: 409 as const };
      }

      const questions = snapshotQuestions(attempt.questionSnapshot);
      const responseMap = new Map(attempt.responses.map(response => [response.questionId, response]));
      const answerMap = answers(attempt.responses);
      const manualQuestions = questions.filter(question =>
        question.questionType === "SHORT_ANSWER" || question.questionType === "ESSAY"
      );
      const pending = manualQuestions.filter(question => gradeLmsQuestion(
        question, answerMap[question.id], 0, true
      ).needsManualGrading);

      const allowedIds = new Set(pending.map(question => question.id));
      const suppliedIds = Object.keys(input.manualScores);
      if (suppliedIds.length !== allowedIds.size || suppliedIds.some(questionId => !allowedIds.has(questionId))) {
        return { failure: "Provide a score for every non-empty written response and do not score other question types.", status: 400 as const };
      }
      for (const question of pending) {
        const score = input.manualScores[question.id];
        if (!Number.isFinite(score) || score < 0 || score > question.points) {
          return { failure: "A written-answer score exceeds its question's maximum points.", status: 400 as const };
        }
      }

      const settings = resolveLmsQuizRuntimeSettings(attempt.settingsSnapshot, {
        timeLimitMinutes: attempt.quiz.timeLimitMinutes,
        hideTimer: attempt.quiz.hideTimer,
        displayMode: attempt.quiz.displayMode,
        preventBacktracking: attempt.quiz.preventBacktracking,
        randomizeQuestions: attempt.quiz.randomizeQuestions,
        shuffleChoices: attempt.quiz.shuffleChoices,
        questionPoolSize: attempt.quiz.questionPoolSize,
        feedbackMode: attempt.quiz.feedbackMode,
        passThresholdPercent: attempt.quiz.passThresholdPercent,
        partialCredit: attempt.quiz.partialCredit,
        maxAttempts: attempt.quiz.maxAttempts,
        negativeMarkingFactor: attempt.quiz.negativeMarkingFactor
      });
      const manualTotal = pending.reduce((sum, question) => sum + input.manualScores[question.id], 0);
      const raw = Math.round(((attempt.scoreRaw ?? 0) + manualTotal + Number.EPSILON) * 100) / 100;
      const max = attempt.scoreMax ?? questions.reduce((sum, question) => sum + question.points, 0);
      const percent = max > 0 ? Math.round((Math.max(0, Math.min(max, raw)) / max * 100 + Number.EPSILON) * 100) / 100 : 0;
      const passed = percent >= settings.passThresholdPercent;

      for (const question of pending) {
        const response = responseMap.get(question.id);
        if (!response) return { failure: "A written response was not saved. Ask the student to reopen and submit the quiz again.", status: 409 as const };
        await tx.lmsQuizResponse.update({
          where: { id: response.id },
          data: {
            pointsEarned: input.manualScores[question.id],
            instructorFeedback: input.questionFeedback[question.id]?.trim() || null
          }
        });
      }

      const updated = await tx.lmsQuizAttempt.update({
        where: { id: attempt.id },
        data: {
          scoreRaw: raw,
          scoreMax: max,
          scorePercent: percent,
          isPassed: passed,
          status: "SUBMITTED"
        },
        select: { id: true, attemptNumber: true, scoreRaw: true, scoreMax: true, scorePercent: true, isPassed: true, submittedAt: true, isLate: true }
      });

      if (!attempt.quiz.activity.practice && attempt.quiz.activity.assessmentId && attempt.enrollmentId) {
        const pendingManualAttempts = await tx.lmsQuizAttempt.count({
          where: {
            quizId: attempt.quizId,
            studentId: attempt.studentId,
            enrollmentId: attempt.enrollmentId,
            status: "NEEDS_MANUAL_GRADING"
          }
        });
        if (pendingManualAttempts === 0) {
          const completedAttempts = await tx.lmsQuizAttempt.findMany({
          where: {
            quizId: attempt.quizId,
            studentId: attempt.studentId,
            enrollmentId: attempt.enrollmentId,
            status: "SUBMITTED"
          },
          orderBy: { attemptNumber: "asc" },
          select: { scoreRaw: true, scoreMax: true }
        });
        const assessmentMaxScore = attempt.quiz.activity.assessment?.maxScore ?? max;
        const gradebookRawTotal = normalizeAssessmentRawPoints(
          aggregateLmsQuizGradebookPoints(completedAttempts, attempt.quiz.gradingMethod, assessmentMaxScore),
          assessmentMaxScore
        );
          await tx.score.upsert({
            where: { enrollmentId_assessmentId: {
              enrollmentId: attempt.enrollmentId,
              assessmentId: attempt.quiz.activity.assessmentId
            } },
            create: {
              enrollmentId: attempt.enrollmentId,
              assessmentId: attempt.quiz.activity.assessmentId,
              points: gradebookRawTotal
            },
            update: { points: gradebookRawTotal, remark: null }
          });
        }
      }
      await tx.auditEvent.create({
        data: {
          actorId: teacher.id,
          entity: "lms-quiz-attempt",
          entityId: attempt.id,
          action: "completed manual grading for written quiz responses"
        }
      });
      return { attempt: updated, feedback: input.feedback };
    });

    if ("failure" in result && result.failure) return error(result.failure, result.status ?? 400);
    return json({ ok: true, attempt: result.attempt, message: "Written responses graded and the official class score updated." });
  } catch (cause) {
    if (cause instanceof SchoolPrincipalContextError) return error("Your school access is no longer active. Sign in again.", 401);
    if (cause instanceof LmsQuizEngineError) return error(cause.message, cause.statusCode);
    console.error("LMS manual quiz grading failed:", cause);
    return error("The written responses could not be graded. Try again.", 500);
  }
}
