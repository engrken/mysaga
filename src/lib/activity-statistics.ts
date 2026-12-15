import { gradeQuizAnswers, QuizAnswer, QuizQuestion } from "@/lib/class-activities";
import { buildQuizStatisticsCore } from "@/lib/activity-statistics-core";

type Attempt = {
  enrollmentId: string; answers: unknown; points: number | null; manualGrades: unknown; gradedAt: Date | null;
};
export function buildQuizStatistics(title: string, questions: QuizQuestion[], attempts: Attempt[], gradingMethod: string, maxScore: number) {
  return buildQuizStatisticsCore(title, questions, attempts, gradingMethod, maxScore, (question, attempt) => {
    const answers = (attempt.answers ?? {}) as Record<string, QuizAnswer>;
    const manual = (attempt.manualGrades ?? {}) as Record<string, number>;
    return question.type === "ESSAY" ? manual[question.id] : gradeQuizAnswers([question], answers).points;
  });
}
