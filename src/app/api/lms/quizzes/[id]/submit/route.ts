import { NextResponse } from "next/server";
import { z } from "zod";
import { requireRole } from "@/lib/auth";
import { normalizeAssessmentRawPoints } from "@/lib/grades";
import { activitiesExplorationOnly, assertActivitiesWritable } from "@/lib/activity-feature-flags";
import { aggregateLmsQuizGradebookPoints, gradeLmsQuiz, isQuizTimeLimitExpired, LmsQuizEngineError, resolveLmsQuizRuntimeSettings, type LmsQuestionRecord } from "@/lib/lms-quiz-engine";
import { withPublishedStudentQuizTransaction } from "@/lib/lms-quiz-access";
import { readJsonBodyLimited, RequestBodyTooLargeError } from "@/lib/request-body";
import { isCrossOriginMutation } from "@/lib/request-origin";

export const dynamic = "force-dynamic";
const headers = { "Cache-Control": "private, no-store" };
const json = (body: unknown, status = 200) => NextResponse.json(body, { status, headers });
const error = (message: string, status = 400) => json({ error: message }, status);
const submitSchema = z.object({ attemptId: z.string().trim().min(1).max(128) });

function jsonValue(value: unknown) {
  return JSON.parse(JSON.stringify(value));
}

function questionSnapshot(value: unknown, fallback: LmsQuestionRecord[]) {
  return Array.isArray(value) ? value as LmsQuestionRecord[] : fallback;
}

function questionOrder(value: unknown, questions: LmsQuestionRecord[]) {
  if (Array.isArray(value) && value.every(id => typeof id === "string")) return value as string[];
  return questions.map(question => question.id);
}

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  if (isCrossOriginMutation(request)) return error("Cross-origin quiz submissions are not allowed.", 403);
  const student = await requireRole("STUDENT");
  if (!student) return error("Unauthorized.", 401);
  if (student.isDemo) return error("Demo student accounts cannot submit quiz attempts.", 423);
  if (activitiesExplorationOnly || !assertActivitiesWritable("student")) {
    return error("Quiz submissions are disabled while Activities are in exploration mode.", 423);
  }

  let body: unknown;
  try {
    body = await readJsonBodyLimited(request, 4 * 1024);
  } catch (cause) {
    const tooLarge = cause instanceof RequestBodyTooLargeError;
    return error(tooLarge ? "The quiz submission payload is too large." : "A valid attempt ID is required.", tooLarge ? 413 : 400);
  }
  const parsed = submitSchema.safeParse(body);
  if (!parsed.success) return error("A valid attempt ID is required.");
  const { id } = await context.params;
  try {
    const submitted = await withPublishedStudentQuizTransaction(id, student, async (tx, access) => {
      await tx.$queryRawUnsafe<Array<{ id: string }>>(
        'SELECT "id" FROM "LmsQuizAttempt" WHERE "id" = $1 AND "quizId" = $2 AND "studentId" = $3 FOR UPDATE',
        parsed.data.attemptId, access.quiz.id, student.id
      );
      const attempt = await tx.lmsQuizAttempt.findFirst({
        where: {
          id: parsed.data.attemptId,
          quizId: access.quiz.id,
          studentId: student.id,
          enrollmentId: access.enrollment.id
        },
        include: { responses: true }
      });
      if (!attempt) return { failure: "Quiz attempt not found.", status: 404 as const };
      if (attempt.status !== "IN_PROGRESS" || attempt.submittedAt) {
        return { failure: "This quiz attempt has already been submitted.", status: 409 as const };
      }
      await tx.$queryRawUnsafe<Array<{ id: string }>>(
        'SELECT "id" FROM "Subject" WHERE "id" = $1 AND "schoolId" = $2 FOR UPDATE',
        access.subject.id, student.schoolId
      );
      const [lockedSubject, currentActivity] = await Promise.all([
        tx.subject.findFirst({
          where: { id: access.subject.id, schoolId: student.schoolId },
          select: { gradeStatus: true, isPublished: true }
        }),
        tx.lmsActivity.findFirst({
          where: { id: access.activity.id, type: "QUIZ", isPublished: true },
          select: { id: true, practice: true, moduleId: true, assessmentId: true }
        })
      ]);
      const currentModule = currentActivity
        ? await tx.lmsModule.findFirst({
            where: { id: currentActivity.moduleId, classId: access.subject.id, isPublished: true },
            select: { id: true }
          })
        : null;
      if (!lockedSubject || !currentActivity || !currentModule) {
        return { failure: "Quiz is no longer published or available.", status: 409 as const };
      }
      if (!currentActivity.practice && lockedSubject.gradeStatus !== "DRAFT") {
        return { failure: "The class grade record is closed. Ask the teacher to recall grades before submitting this graded quiz.", status: 409 as const };
      }

      const runtimeSettings = resolveLmsQuizRuntimeSettings(attempt.settingsSnapshot, {
        timeLimitMinutes: access.quiz.timeLimitMinutes,
        hideTimer: access.quiz.hideTimer,
        displayMode: access.quiz.displayMode,
        preventBacktracking: access.quiz.preventBacktracking,
        randomizeQuestions: access.quiz.randomizeQuestions,
        shuffleChoices: access.quiz.shuffleChoices,
        questionPoolSize: access.quiz.questionPoolSize,
        feedbackMode: access.quiz.feedbackMode,
        passThresholdPercent: access.quiz.passThresholdPercent,
        partialCredit: access.quiz.partialCredit,
        maxAttempts: access.quiz.maxAttempts,
        negativeMarkingFactor: access.quiz.negativeMarkingFactor
      });
      const snapshot = questionSnapshot(attempt.questionSnapshot, access.quiz.questions);
      const order = questionOrder(attempt.questionOrder, snapshot);
      const questionMap = new Map(snapshot.map(question => [question.id, question]));
      const questions = order.map(questionId => questionMap.get(questionId))
        .filter((question): question is LmsQuestionRecord => !!question);
      if (!questions.length || questions.length !== order.length) {
        return { failure: "The saved quiz question snapshot is invalid.", status: 500 as const };
      }

      const liveQuestions = await tx.lmsQuizQuestion.findMany({
        where: { id: { in: questions.map(question => question.id) }, quizId: access.quiz.id },
        select: { id: true }
      });
      const liveQuestionIds = new Set(liveQuestions.map(question => question.id));
      const responseMap = new Map(attempt.responses.map(response => [response.questionId, response.studentAnswerJson]));
      const answers: Record<string, unknown> = {};
      for (const question of questions) {
        const saved = responseMap.get(question.id);
        if (saved !== undefined) answers[question.id] = saved;
      }
      const grade = gradeLmsQuiz(
        questions,
        answers,
        runtimeSettings.passThresholdPercent,
        runtimeSettings.negativeMarkingFactor,
        runtimeSettings.partialCredit
      );
      const now = new Date();
      const isLate = isQuizTimeLimitExpired(attempt.startedAt, runtimeSettings.timeLimitMinutes, now);

      for (const result of grade.questionGrades) {
        const existing = attempt.responses.find(response => response.questionId === result.questionId);
        if (existing) {
          await tx.lmsQuizResponse.update({
            where: { id: existing.id },
            data: { isCorrect: result.isCorrect, pointsEarned: result.pointsEarned }
          });
        } else {
          await tx.lmsQuizResponse.create({
            data: {
              attemptId: attempt.id,
              questionId: result.questionId,
              sourceQuestionId: liveQuestionIds.has(result.questionId) ? result.questionId : null,
              studentAnswerJson: jsonValue({}),
              isCorrect: result.isCorrect,
              pointsEarned: result.pointsEarned
            }
          });
        }
      }

      const updated = await tx.lmsQuizAttempt.update({
        where: { id: attempt.id },
        data: {
          submittedAt: now,
          scoreRaw: grade.scoreRaw,
          scoreMax: grade.scoreMax,
          scorePercent: grade.scorePercent,
          isPassed: grade.isPassed,
          isLate,
          status: grade.needsManualGrading ? "NEEDS_MANUAL_GRADING" : "SUBMITTED"
        },
        select: {
          id: true,
          attemptNumber: true,
          submittedAt: true,
          scoreRaw: true,
          scoreMax: true,
          scorePercent: true,
          isPassed: true,
          isLate: true,
          status: true
        }
      });

      // The LMS engine owns the authoritative raw points. Write those raw points
      // into the linked SAGA assessment only after all objective items are final.
      if (!grade.needsManualGrading && !currentActivity.practice && currentActivity.assessmentId) {
        const pendingManualAttempts = await tx.lmsQuizAttempt.count({
          where: {
            quizId: access.quiz.id,
            studentId: student.id,
            enrollmentId: access.enrollment.id,
            status: "NEEDS_MANUAL_GRADING"
          }
        });
        if (pendingManualAttempts === 0) {
          const completedAttempts = await tx.lmsQuizAttempt.findMany({
          where: {
            quizId: access.quiz.id,
            studentId: student.id,
            enrollmentId: access.enrollment.id,
            status: "SUBMITTED"
          },
          orderBy: { attemptNumber: "asc" },
          select: { scoreRaw: true, scoreMax: true }
        });
        const assessmentMaxScore = access.activity.assessment?.maxScore ?? grade.scoreMax;
        const gradebookRawTotal = normalizeAssessmentRawPoints(
          aggregateLmsQuizGradebookPoints(completedAttempts, access.quiz.gradingMethod, assessmentMaxScore),
          assessmentMaxScore
        );
          await tx.score.upsert({
            where: { enrollmentId_assessmentId: {
              enrollmentId: access.enrollment.id,
              assessmentId: currentActivity.assessmentId
            } },
            create: {
              enrollmentId: access.enrollment.id,
              assessmentId: currentActivity.assessmentId,
              points: gradebookRawTotal
            },
            update: { points: gradebookRawTotal, remark: null }
          });
        }
      }
      const scoreVisible = updated.status === "SUBMITTED" &&
        (lockedSubject.isPublished || currentActivity.practice);
      return {
        attempt: {
          ...updated,
          scoreRaw: scoreVisible ? updated.scoreRaw : null,
          scoreMax: scoreVisible ? updated.scoreMax : null,
          scorePercent: scoreVisible ? updated.scorePercent : null,
          isPassed: scoreVisible ? updated.isPassed : null
        },
        manualQuestionCount: grade.manualQuestionCount
      };
    });

    if (submitted === null) return error("Quiz not found or not available to this student.", 404);
    if (!("attempt" in submitted) || !submitted.attempt) {
      return error(
        "failure" in submitted && submitted.failure ? submitted.failure : "Could not submit this quiz attempt.",
        "status" in submitted && submitted.status ? submitted.status : 409
      );
    }
    const submittedAttempt = submitted.attempt;
    return json({
      ok: true,
      attempt: submittedAttempt,
      manualQuestionCount: submitted.manualQuestionCount,
      resultPending: submittedAttempt.status === "NEEDS_MANUAL_GRADING",
      message: submittedAttempt.status === "NEEDS_MANUAL_GRADING"
        ? "Your objective answers have been scored. Your final result is pending instructor review."
        : "Your quiz has been submitted and scored."
    }, 200);
  } catch (cause) {
    if (cause instanceof LmsQuizEngineError) return error(cause.message, cause.statusCode);
    return error("Could not submit this quiz attempt.", 500);
  }
}
