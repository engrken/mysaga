export type LmsStudentInsightAttempt = {
  id: string;
  attemptNumber: number;
  submittedAt: string | null;
  scorePercent: number | null;
  status: string;
};

export type LmsStudentInsightActivity = {
  id: string;
  type: string;
  title: string;
  practice: boolean;
  quiz: {
    id: string;
    attempts: LmsStudentInsightAttempt[];
  } | null;
};

export type LmsStudentInsightModule = {
  id: string;
  classId: string;
  title: string;
  subject: {
    id: string;
    code: string;
    title: string;
  };
  activities: LmsStudentInsightActivity[];
};

export type LmsStudentQuizSummary = {
  quizId: string;
  title: string;
  moduleTitle: string;
  classCode: string;
  practice: boolean;
  attemptCount: number;
  firstScore: number;
  latestScore: number;
  scoreChange: number | null;
  latestSubmittedAt: string;
};

export type LmsStudentQuizInsights = {
  availableQuizCount: number;
  quizzesWithScores: number;
  scoredAttemptCount: number;
  pendingManualGradingCount: number;
  averageLatestScore: number | null;
  improvingCount: number;
  decliningCount: number;
  stableCount: number;
  recentQuizzes: LmsStudentQuizSummary[];
};

function roundToOneDecimal(value: number): number {
  return Math.round((value + Number.EPSILON) * 10) / 10;
}

/**
 * Build a student's private quiz overview from the already-authorized LMS activity
 * response. Only submitted attempts with a visible numeric score are aggregated.
 * The student API redacts scores when class result visibility is disabled.
 */
export function buildLmsStudentQuizInsights(
  modules: LmsStudentInsightModule[]
): LmsStudentQuizInsights {
  const summaries: LmsStudentQuizSummary[] = [];
  const pendingAttemptIds = new Set<string>();
  let availableQuizCount = 0;
  let scoredAttemptCount = 0;

  for (const courseModule of modules) {
    for (const activity of courseModule.activities) {
      if (activity.type !== "QUIZ" || !activity.quiz) continue;
      availableQuizCount += 1;

      const uniqueAttempts = new Map<string, LmsStudentInsightAttempt>();
      for (const attempt of activity.quiz.attempts ?? []) {
        if (!attempt?.id) continue;
        uniqueAttempts.set(attempt.id, attempt);
        if (attempt.status === "NEEDS_MANUAL_GRADING" && attempt.submittedAt) {
          pendingAttemptIds.add(attempt.id);
        }
      }

      const scoredAttempts = [...uniqueAttempts.values()]
        .filter(attempt =>
          attempt.status === "SUBMITTED" &&
          !!attempt.submittedAt &&
          typeof attempt.scorePercent === "number" &&
          Number.isFinite(attempt.scorePercent)
        )
        .sort((a, b) =>
          a.attemptNumber - b.attemptNumber ||
          Date.parse(a.submittedAt ?? "") - Date.parse(b.submittedAt ?? "")
        );

      if (!scoredAttempts.length) continue;

      const first = scoredAttempts[0];
      const latest = scoredAttempts[scoredAttempts.length - 1];
      const scoreChange = scoredAttempts.length > 1
        ? roundToOneDecimal(latest.scorePercent! - first.scorePercent!)
        : null;

      scoredAttemptCount += scoredAttempts.length;
      summaries.push({
        quizId: activity.quiz.id,
        title: activity.title,
        moduleTitle: courseModule.title,
        classCode: courseModule.subject.code,
        practice: activity.practice,
        attemptCount: scoredAttempts.length,
        firstScore: roundToOneDecimal(first.scorePercent!),
        latestScore: roundToOneDecimal(latest.scorePercent!),
        scoreChange,
        latestSubmittedAt: latest.submittedAt!
      });
    }
  }

  summaries.sort((a, b) =>
    Date.parse(b.latestSubmittedAt) - Date.parse(a.latestSubmittedAt)
  );

  const latestScores = summaries.map(summary => summary.latestScore);
  const averageLatestScore = latestScores.length
    ? roundToOneDecimal(latestScores.reduce((total, score) => total + score, 0) / latestScores.length)
    : null;

  const changed = summaries.filter(summary => summary.scoreChange !== null);
  return {
    availableQuizCount,
    quizzesWithScores: summaries.length,
    scoredAttemptCount,
    pendingManualGradingCount: pendingAttemptIds.size,
    averageLatestScore,
    improvingCount: changed.filter(summary => summary.scoreChange! > 0.5).length,
    decliningCount: changed.filter(summary => summary.scoreChange! < -0.5).length,
    stableCount: changed.filter(summary => Math.abs(summary.scoreChange!) <= 0.5).length,
    recentQuizzes: summaries
  };
}
