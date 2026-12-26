import { NextResponse } from "next/server";
import { requireRole } from "@/lib/auth";
import { SchoolPrincipalContextError, withSchoolPrincipalContextTransaction } from "@/lib/tenant-context";
import { findPublishedStudentQuizInTransaction } from "@/lib/lms-quiz-access";
import {
  LmsQuizEngineError,
  validateQuizQuestion,
  type LmsQuestionRecord
} from "@/lib/lms-quiz-engine";
import { formatLmsQuizCorrectAnswer, formatLmsQuizStudentAnswer } from "@/lib/lms-quiz-review";

export const dynamic = "force-dynamic";
const headers = { "Cache-Control": "private, no-store" };
const json = (body: unknown, status = 200) => NextResponse.json(body, { status, headers });
const error = (message: string, status = 400) => json({ error: message }, status);

function snapshotQuestions(value: unknown, fallback: LmsQuestionRecord[]): LmsQuestionRecord[] {
  if (Array.isArray(value) && value.length > 0) return value as LmsQuestionRecord[];
  return fallback;
}

function questionOrder(value: unknown, questions: LmsQuestionRecord[]): string[] {
  if (Array.isArray(value) && value.every(id => typeof id === "string")) return value as string[];
  return questions.map(question => question.id);
}

export async function GET(
  _request: Request,
  context: { params: Promise<{ id: string; attemptId: string }> }
) {
  const student = await requireRole("STUDENT");
  if (!student) return error("Unauthorized.", 401);
  if (student.isDemo) return error("Demo student accounts cannot access quiz results.", 423);

  const { id: quizId, attemptId } = await context.params;
  if (!quizId || quizId.length > 128 || !attemptId || attemptId.length > 128) {
    return error("A valid quiz and attempt are required.");
  }

  try {
    // Past-due attempts remain reviewable, but only while the quiz is still
    // published to this enrolled student and belongs to the student's school.
    // Quiz publication, enrollment, attempt and responses are revalidated in one
    // principal transaction. Past-due attempts remain reviewable only while the
    // quiz is still published to this enrolled student and school.
    const loaded = await withSchoolPrincipalContextTransaction({
      id: student.id,
      schoolId: student.schoolId,
      role: "STUDENT",
      isDemo: student.isDemo
    }, async tx => {
      const access = await findPublishedStudentQuizInTransaction(tx, quizId, student, { allowPastDue: true });
      if (!access) return { kind: "unavailable" as const };
  
      const attempt = await tx.lmsQuizAttempt.findFirst({
        where: {
          id: attemptId,
          quizId: access.quiz.id,
          studentId: student.id,
          enrollmentId: access.enrollment.id,
          submittedAt: { not: null }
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
          status: true,
          questionOrder: true,
          questionSnapshot: true,
          responses: {
            select: {
              questionId: true,
              studentAnswerJson: true,
              isCorrect: true,
              pointsEarned: true,
              instructorFeedback: true
            }
          }
        }
      });
      if (!attempt) return { kind: "not-found" as const };
      return { kind: "data" as const, data: { access, attempt } };
    });
    if (loaded.kind === "unavailable") return error("Quiz result not found or unavailable.", 404);
    if (loaded.kind === "not-found") return error("Quiz result not found.", 404);
    const { access, attempt } = loaded.data;

    const scoreVisible = attempt.status === "SUBMITTED" && (access.subject.isPublished || access.activity.practice);
    const summary = {
      attemptId: attempt.id,
      attemptNumber: attempt.attemptNumber,
      submittedAt: attempt.submittedAt,
      scoreRaw: scoreVisible ? attempt.scoreRaw : null,
      scoreMax: scoreVisible ? attempt.scoreMax : null,
      scorePercent: scoreVisible ? attempt.scorePercent : null,
      isPassed: scoreVisible ? attempt.isPassed : null,
      isLate: attempt.isLate,
      resultPending: attempt.status === "NEEDS_MANUAL_GRADING"
    };

    if (attempt.status === "NEEDS_MANUAL_GRADING") {
      return json({
        ...summary,
        reviewAvailable: false,
        reviewReason: "Your written responses are still awaiting instructor review."
      });
    }
    if (attempt.status !== "SUBMITTED") {
      return error("This quiz attempt has not reached a reviewable result.", 409);
    }
    if (!access.quiz.releaseAnswers) {
      return json({
        ...summary,
        reviewAvailable: false,
        reviewReason: "Your teacher has not enabled answer-key review for this quiz."
      });
    }

    const questions = snapshotQuestions(attempt.questionSnapshot, access.quiz.questions);
    questions.forEach(validateQuizQuestion);
    const byId = new Map(questions.map(question => [question.id, question]));
    const order = questionOrder(attempt.questionOrder, questions);
    const responses = new Map(attempt.responses.map(response => [response.questionId, response]));

    const reviewQuestions = order.map((questionId, index) => {
      const question = byId.get(questionId);
      if (!question) return null;
      const response = responses.get(question.id);
      return {
        id: question.id,
        number: index + 1,
        questionType: question.questionType,
        prompt: question.prompt,
        points: question.points,
        yourAnswer: formatLmsQuizStudentAnswer(question, response?.studentAnswerJson),
        correctAnswer: formatLmsQuizCorrectAnswer(question),
        isCorrect: response?.isCorrect ?? null,
        pointsEarned: response?.pointsEarned ?? null,
        instructorFeedback: response?.instructorFeedback ?? null,
        media: (() => {
          const media = (question.configJson as Record<string, unknown> | null)?.media;
          if (!media || typeof media !== "object" || Array.isArray(media)) return null;
          const value = media as Record<string, unknown>;
          return typeof value.kind === "string" && typeof value.url === "string"
            ? { kind: value.kind, url: value.url, alt: typeof value.alt === "string" ? value.alt : null }
            : null;
        })(),
        imageUrl: question.questionType === "IMAGE_MARKING" &&
          typeof (question.configJson as Record<string, unknown> | null)?.imageUrl === "string"
          ? (question.configJson as Record<string, unknown>).imageUrl as string
          : null,
        explanation: typeof (question.configJson as Record<string, unknown> | null)?.explanation === "string"
          ? (question.configJson as Record<string, unknown>).explanation as string
          : null
      };
    });

    if (reviewQuestions.some(question => question === null)) {
      return error("The saved quiz result could not be reviewed because its question snapshot is incomplete.", 500);
    }

    return json({
      ...summary,
      reviewAvailable: true,
      reviewReason: null,
      questions: reviewQuestions
    });
  } catch (cause) {
    if (cause instanceof SchoolPrincipalContextError) return error("Unauthorized.", 401);
    if (cause instanceof LmsQuizEngineError) return error(cause.message, cause.statusCode);
    console.error("LMS quiz result review failed:", cause);
    return error("Quiz result review could not be loaded. Try again.", 500);
  }
}
