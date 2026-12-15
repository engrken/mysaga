import { gradeQuizAnswers } from "./class-activities.ts";
import type { QuizAnswer, QuizQuestion } from "./class-activities.ts";

type Attempt = {
  enrollmentId: string; answers: unknown; points: number | null; manualGrades: unknown; gradedAt: Date | null;
};
export function buildQuizStatistics(title: string, questions: QuizQuestion[], attempts: Attempt[], gradingMethod: string, maxScore: number) {
  const byStudent = new Map<string, Attempt[]>();
  for (const attempt of attempts) byStudent.set(attempt.enrollmentId, [...(byStudent.get(attempt.enrollmentId) ?? []), attempt]);
  const scores = [...byStudent.values()].map(list => {
    const graded = list.filter(item => item.points !== null && item.gradedAt);
    if (!graded.length) return null;
    const values = graded.map(item => item.points!);
    if (gradingMethod === "FIRST") return values[0];
    if (gradingMethod === "LAST") return values[values.length - 1];
    if (gradingMethod === "AVERAGE") return values.reduce((a, b) => a + b, 0) / values.length;
    return Math.max(...values);
  }).filter((value): value is number => value !== null);

  const questionStats = questions.map(question => {
    const marks: number[] = [];
    const completedMarks: number[] = [];
    const completedTotals: number[] = [];
    for (const attempt of attempts) {
      const answers = (attempt.answers ?? {}) as Record<string, QuizAnswer>;
      const manual = (attempt.manualGrades ?? {}) as Record<string, number>;
      const mark = question.type === "ESSAY" ? manual[question.id] : gradeQuizAnswers([question], answers).points;
      if (mark === undefined) continue;
      marks.push(mark);

      // A submitted attempt can have an automatic subtotal while written answers
      // are still awaiting review. Only pair item marks with a completed total.
      if (attempt.gradedAt && attempt.points !== null) {
        completedMarks.push(mark);
        completedTotals.push(attempt.points);
      }
    }

    const mean = marks.length ? marks.reduce((a, b) => a + b, 0) / marks.length : 0;
    const variance = marks.length ? marks.reduce((sum, value) => sum + (value - mean) ** 2, 0) / marks.length : 0;
    const completedMean = completedMarks.length
      ? completedMarks.reduce((a, b) => a + b, 0) / completedMarks.length : 0;
    const completedTotalMean = completedTotals.length
      ? completedTotals.reduce((a, b) => a + b, 0) / completedTotals.length : 0;
    const completedVariance = completedMarks.length
      ? completedMarks.reduce((sum, value) => sum + (value - completedMean) ** 2, 0) / completedMarks.length : 0;
    const completedTotalVariance = completedTotals.length
      ? completedTotals.reduce((sum, value) => sum + (value - completedTotalMean) ** 2, 0) / completedTotals.length : 0;
    const completedCovariance = completedMarks.length
      ? completedMarks.reduce((sum, value, index) =>
        sum + (value - completedMean) * (completedTotals[index] - completedTotalMean), 0) / completedMarks.length
      : 0;

    return {
      id: question.id,
      prompt: question.prompt,
      type: question.type,
      attempts: marks.length,
      discriminationAttempts: completedMarks.length,
      facilityIndex: marks.length ? mean / question.points * 100 : null,
      standardDeviation: Math.sqrt(variance),
      discriminationIndex: completedMarks.length > 1 && completedVariance && completedTotalVariance
        ? completedCovariance / Math.sqrt(completedVariance * completedTotalVariance)
        : null
    };
  });
  const distribution = [0, 20, 40, 60, 80].map((lower, index) => {
    const upper = index === 4 ? 100 : lower + 20;
    return { range: `${lower}–${upper}%`, count: scores.filter(score => {
      const percent = maxScore ? score / maxScore * 100 : 0;
      return percent >= lower && (index === 4 ? percent <= upper : percent < upper);
    }).length };
  });
  return { title, attempts: attempts.length, gradedAttempts: attempts.filter(item => item.points !== null && item.gradedAt).length,
    students: scores.length, classAverage: scores.length ? scores.reduce((a, b) => a + b, 0) / scores.length : null,
    maxScore, distribution, questions: questionStats };
}
