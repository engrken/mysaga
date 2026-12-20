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

export type LmsStudentTopicObservation = {
  topic: string;
  objective: string | null;
  pointsEarned: number;
  pointsPossible: number;
  attemptId: string;
  quizId: string;
  moduleTitle: string;
  classCode: string;
};

export type LmsStudentLearningObjectiveInsight = {
  objective: string;
  scorePercent: number;
  observationCount: number;
  attemptCount: number;
  quizCount: number;
};

export type LmsStudentLearningTopicInsight = {
  topic: string;
  scorePercent: number;
  observationCount: number;
  attemptCount: number;
  quizCount: number;
  evidence: "LIMITED" | "NEEDS_PRACTICE" | "DEVELOPING" | "STRONG";
  moduleReferences: string[];
  objectives: LmsStudentLearningObjectiveInsight[];
};

type TopicAccumulator = {
  label: string;
  earned: number;
  possible: number;
  observations: number;
  attempts: Set<string>;
  quizzes: Set<string>;
  modules: Set<string>;
  objectives: Map<string, {
    label: string;
    earned: number;
    possible: number;
    observations: number;
    attempts: Set<string>;
    quizzes: Set<string>;
  }>;
};

function normalizedLearningTag(value: unknown, maxLength: number): string | null {
  if (typeof value !== "string") return null;
  const normalized = value.replace(/\s+/g, " ").trim();
  if (!normalized || normalized.length > maxLength) return null;
  return normalized;
}

function insightEvidence(scorePercent: number, observationCount: number): LmsStudentLearningTopicInsight["evidence"] {
  if (observationCount < 2) return "LIMITED";
  if (scorePercent < 60) return "NEEDS_PRACTICE";
  if (scorePercent < 80) return "DEVELOPING";
  return "STRONG";
}

/**
 * Aggregate only server-approved, score-visible question marks. This helper never
 * receives student answer text, question prompts, snapshots, or answer keys.
 */
export function buildLmsStudentTopicInsights(
  observations: LmsStudentTopicObservation[]
): LmsStudentLearningTopicInsight[] {
  const topics = new Map<string, TopicAccumulator>();

  for (const observation of observations) {
    const topic = normalizedLearningTag(observation.topic, 100);
    const objective = normalizedLearningTag(observation.objective, 240);
    const pointsEarned = observation.pointsEarned;
    const pointsPossible = observation.pointsPossible;
    if (!topic || !Number.isFinite(pointsEarned) || !Number.isFinite(pointsPossible) || pointsPossible <= 0 ||
        !observation.attemptId || !observation.quizId) continue;

    const earned = Math.max(0, Math.min(pointsPossible, pointsEarned));
    const possible = pointsPossible;
    const topicKey = topic.toLocaleLowerCase();
    let group = topics.get(topicKey);
    if (!group) {
      group = {
        label: topic,
        earned: 0,
        possible: 0,
        observations: 0,
        attempts: new Set(),
        quizzes: new Set(),
        modules: new Set(),
        objectives: new Map()
      };
      topics.set(topicKey, group);
    }

    group.earned += earned;
    group.possible += possible;
    group.observations += 1;
    group.attempts.add(observation.attemptId);
    group.quizzes.add(observation.quizId);
    const moduleReference = [observation.classCode, observation.moduleTitle]
      .filter(value => typeof value === "string" && value.trim())
      .join(" · ");
    if (moduleReference) group.modules.add(moduleReference);

    if (objective) {
      const objectiveKey = objective.toLocaleLowerCase();
      let objectiveGroup = group.objectives.get(objectiveKey);
      if (!objectiveGroup) {
        objectiveGroup = {
          label: objective,
          earned: 0,
          possible: 0,
          observations: 0,
          attempts: new Set(),
          quizzes: new Set()
        };
        group.objectives.set(objectiveKey, objectiveGroup);
      }
      objectiveGroup.earned += earned;
      objectiveGroup.possible += possible;
      objectiveGroup.observations += 1;
      objectiveGroup.attempts.add(observation.attemptId);
      objectiveGroup.quizzes.add(observation.quizId);
    }
  }

  return [...topics.values()].map(group => {
    const scorePercent = group.possible > 0 ? roundToOneDecimal(group.earned / group.possible * 100) : 0;
    const objectives = [...group.objectives.values()].map(item => ({
      objective: item.label,
      scorePercent: item.possible > 0 ? roundToOneDecimal(item.earned / item.possible * 100) : 0,
      observationCount: item.observations,
      attemptCount: item.attempts.size,
      quizCount: item.quizzes.size
    })).sort((a, b) => a.scorePercent - b.scorePercent || b.observationCount - a.observationCount);

    return {
      topic: group.label,
      scorePercent,
      observationCount: group.observations,
      attemptCount: group.attempts.size,
      quizCount: group.quizzes.size,
      evidence: insightEvidence(scorePercent, group.observations),
      moduleReferences: [...group.modules].slice(0, 3),
      objectives
    };
  }).sort((a, b) => a.scorePercent - b.scorePercent || b.observationCount - a.observationCount);
}
