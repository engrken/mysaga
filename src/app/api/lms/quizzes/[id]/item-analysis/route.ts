import { NextResponse } from "next/server";
import { requireRole } from "@/lib/auth";
import { SchoolPrincipalContextError, withSchoolPrincipalContextTransaction } from "@/lib/tenant-context";
import { buildLmsQuizItemAnalysis } from "@/lib/lms-quiz-item-analysis";

export const dynamic = "force-dynamic";
const headers = { "Cache-Control": "private, no-store" };
const json = (body: unknown, status = 200) => NextResponse.json(body, { status, headers });

export async function GET(_request: Request, context: { params: Promise<{ id: string }> }) {
  const teacher = await requireRole("TEACHER");
  if (!teacher) return json({ error: "Unauthorized." }, 401);

  const { id } = await context.params;
  if (!id || id.length > 128) return json({ error: "Invalid quiz." }, 400);

  try {
    const loaded = await withSchoolPrincipalContextTransaction({
      id: teacher.id,
      schoolId: teacher.schoolId,
      role: "TEACHER"
    }, async tx => {
      const quiz = await tx.lmsQuiz.findUnique({
        where: { id },
        select: {
          id: true,
          activity: {
            select: {
              module: { select: { classId: true } }
            }
          },
          questions: {
            orderBy: [{ orderIndex: "asc" }, { id: "asc" }],
            select: { id: true, questionType: true, prompt: true, points: true, orderIndex: true, configJson: true }
          }
        }
      });
      if (!quiz) return { kind: "not-found" as const };
  
      const ownedSubject = await tx.subject.findFirst({
        where: {
          id: quiz.activity.module.classId,
          teacherId: teacher.id,
          schoolId: teacher.schoolId
        },
        select: { id: true }
      });
      if (!ownedSubject) return { kind: "not-found" as const };
  
      const submittedFilter = { quizId: quiz.id, submittedAt: { not: null } } as const;
      const [attempts, totalSubmittedAttempts] = await Promise.all([
        tx.lmsQuizAttempt.findMany({
          where: submittedFilter,
          orderBy: [{ submittedAt: "desc" }, { id: "desc" }],
          take: 501,
          select: {
            id: true,
            scoreRaw: true,
            scoreMax: true,
            status: true,
            questionSnapshot: true,
            responses: {
              select: {
                questionId: true,
                studentAnswerJson: true,
                pointsEarned: true,
                isCorrect: true
              }
            }
          }
        }),
        tx.lmsQuizAttempt.count({ where: submittedFilter })
      ]);
      return { kind: "data" as const, data: { quiz, attempts, totalSubmittedAttempts } };
  
    });
    if (loaded.kind === "not-found") return json({ error: "Quiz not found." }, 404);
    const { quiz, attempts, totalSubmittedAttempts } = loaded.data;
    const truncated = totalSubmittedAttempts > 500;
    const analysis = buildLmsQuizItemAnalysis(
      attempts.slice(0, 500),
      quiz.questions,
      { truncated }
    );
    return json({
      ...analysis,
      totalSubmittedAttempts,
      analysisLimit: 500,
      scope: "submitted attempts for this quiz"
    });
  } catch (cause) {
    if (cause instanceof SchoolPrincipalContextError) return json({ error: "Unauthorized." }, 401);
    console.error("LMS quiz item analysis failed:", cause);
    return json({ error: "Quiz item analysis could not be loaded. Try again." }, 500);
  }
}
