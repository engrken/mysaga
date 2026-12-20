export type LmsQuizAnalysisQuestion = {
  id: string;
  questionType: string;
  prompt: string;
  points: number;
  orderIndex: number;
  configJson: unknown;
};

export type LmsQuizAnalysisResponse = {
  questionId: string;
  studentAnswerJson: unknown;
  pointsEarned: number | null;
  isCorrect: boolean | null;
};

export type LmsQuizAnalysisAttempt = {
  id: string;
  scoreRaw: number | null;
  scoreMax: number | null;
  status: string;
  questionSnapshot: unknown;
  responses: LmsQuizAnalysisResponse[];
};

type OptionAnalysis = {
  id: string;
  label: string;
  selected: number;
  isCorrect: boolean;
};

export type LmsQuizItemAnalysis = {
  versionKey: string;
  questionId: string;
  isCurrent: boolean;
  questionType: string;
  prompt: string;
  points: number;
  orderIndex: number;
  attempts: number;
  answered: number;
  unanswered: number;
  graded: number;
  pendingManual: number;
  correct: number;
  correctSample: number;
  correctRate: number | null;
  facilityIndex: number | null;
  discriminationIndex: number | null;
  discriminationSample: number;
  options: OptionAnalysis[];
  recommendation: string;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return "[" + value.map(canonicalJson).join(",") + "]";
  if (isRecord(value)) {
    return "{" + Object.keys(value).sort().map(key =>
      JSON.stringify(key) + ":" + canonicalJson(value[key])
    ).join(",") + "}";
  }
  return JSON.stringify(value) ?? "null";
}

function questionFromSnapshot(value: unknown): LmsQuizAnalysisQuestion | null {
  if (!isRecord(value) || typeof value.id !== "string" ||
      typeof value.questionType !== "string" || typeof value.prompt !== "string" ||
      typeof value.points !== "number" || !Number.isFinite(value.points) ||
      typeof value.orderIndex !== "number" || !Number.isFinite(value.orderIndex)) return null;
  return {
    id: value.id,
    questionType: value.questionType,
    prompt: value.prompt,
    points: value.points,
    orderIndex: value.orderIndex,
    configJson: value.configJson
  };
}

function isBlankAnswer(value: unknown): boolean {
  if (value === null || value === undefined || value === "") return true;
  if (typeof value === "string") return value.trim().length === 0;
  if (Array.isArray(value)) return value.length === 0 || value.every(isBlankAnswer);
  if (isRecord(value)) return Object.values(value).every(isBlankAnswer);
  return false;
}

function supportsCorrectnessRate(question: LmsQuizAnalysisQuestion): boolean {
  if (question.questionType === "ESSAY") return false;
  if (question.questionType !== "SHORT_ANSWER") return true;
  if (!isRecord(question.configJson)) return false;
  const accepted = question.configJson.acceptedAnswers;
  return question.configJson.gradingMode === "AUTO" &&
    Array.isArray(accepted) &&
    accepted.some(value => typeof value === "string" && value.trim().length > 0);
}

function pearsonCorrelation(pairs: Array<{ item: number; rest: number }>): number | null {
  if (pairs.length < 5) return null;
  const itemMean = pairs.reduce((sum, pair) => sum + pair.item, 0) / pairs.length;
  const restMean = pairs.reduce((sum, pair) => sum + pair.rest, 0) / pairs.length;
  let covariance = 0;
  let itemVariance = 0;
  let restVariance = 0;
  for (const pair of pairs) {
    const itemDelta = pair.item - itemMean;
    const restDelta = pair.rest - restMean;
    covariance += itemDelta * restDelta;
    itemVariance += itemDelta * itemDelta;
    restVariance += restDelta * restDelta;
  }
  const denominator = Math.sqrt(itemVariance * restVariance);
  if (!Number.isFinite(denominator) || denominator === 0) return null;
  return Math.max(-1, Math.min(1, covariance / denominator));
}

function questionVersionKey(question: LmsQuizAnalysisQuestion): string {
  return JSON.stringify([
    question.id, question.questionType, question.prompt, question.points, question.orderIndex,
    canonicalJson(question.configJson)
  ]);
}

function getOptions(question: LmsQuizAnalysisQuestion): OptionAnalysis[] {
  if (!isRecord(question.configJson) || !Array.isArray(question.configJson.options)) return [];
  const correct = Array.isArray(question.configJson.correctOptionIds)
    ? new Set(question.configJson.correctOptionIds.filter((id): id is string => typeof id === "string"))
    : new Set<string>();
  return question.configJson.options.filter(isRecord)
    .filter(option => typeof option.id === "string" && typeof option.label === "string")
    .map(option => ({
      id: option.id as string,
      label: option.label as string,
      selected: 0,
      isCorrect: correct.has(option.id as string)
    }));
}

type WorkingItem = {
  question: LmsQuizAnalysisQuestion;
  versionKey: string;
  attempts: number;
  answered: number;
  unanswered: number;
  graded: number;
  pendingManual: number;
  correct: number;
  correctSample: number;
  earnedRatios: number[];
  discriminationPairs: Array<{ item: number; rest: number }>;
  options: OptionAnalysis[];
};

function addDiscriminationPair(item: WorkingItem, attempt: LmsQuizAnalysisAttempt, earnedPoints: number) {
  if (attempt.status !== "SUBMITTED" ||
      typeof attempt.scoreRaw !== "number" || !Number.isFinite(attempt.scoreRaw) ||
      typeof attempt.scoreMax !== "number" || !Number.isFinite(attempt.scoreMax)) return;
  const itemMaximum = item.question.points;
  const restMaximum = attempt.scoreMax - itemMaximum;
  if (itemMaximum <= 0 || restMaximum <= 0) return;
  const itemPercent = Math.max(0, Math.min(1, earnedPoints / itemMaximum));
  const restPercent = Math.max(0, Math.min(1, (attempt.scoreRaw - earnedPoints) / restMaximum));
  item.discriminationPairs.push({ item: itemPercent, rest: restPercent });
}

function recommendation(item: WorkingItem, facilityIndex: number | null, discriminationIndex: number | null) {
  if (item.attempts === 0) return "No submitted attempts yet. This item is ready for a first response sample.";
  if (item.graded < 5) return "Limited scored responses. Collect more results before making an item-quality decision.";
  if (discriminationIndex !== null && discriminationIndex < 0) {
    return "Negative discrimination. Check the answer key, wording, and distractors before reusing this item.";
  }
  if (discriminationIndex !== null && discriminationIndex < 0.2) {
    return "Low discrimination. Review the clarity, learning objective, and quality of the distractors.";
  }
  if (facilityIndex !== null && facilityIndex < 0.3) {
    return "Difficult item. Check whether the concept was taught clearly and whether the wording or key is ambiguous.";
  }
  if (facilityIndex !== null && facilityIndex > 0.9) {
    return "Very easy item. Consider increasing the reasoning demand if the item is intended to assess mastery.";
  }
  if (discriminationIndex === null) {
    return "The sample does not yet provide a stable discrimination estimate. Review the response pattern alongside student work.";
  }
  return "No immediate warning from these measures. Review the response pattern and alignment with the learning outcome.";
}

export function buildLmsQuizItemAnalysis(
  attempts: LmsQuizAnalysisAttempt[],
  currentQuestions: LmsQuizAnalysisQuestion[],
  options: { truncated?: boolean } = {}
) {
  const working = new Map<string, WorkingItem>();
  const currentVersionKeys = new Set(currentQuestions.map(questionVersionKey));

  for (const attempt of attempts) {
    const snapshot = Array.isArray(attempt.questionSnapshot)
      ? attempt.questionSnapshot.map(questionFromSnapshot).filter((item): item is LmsQuizAnalysisQuestion => item !== null)
      : [];
    const responses = new Map(attempt.responses.map(response => [response.questionId, response]));
    for (const question of snapshot) {
      const versionKey = questionVersionKey(question);
      let item = working.get(versionKey);
      if (!item) {
        item = {
          question,
          versionKey,
          attempts: 0,
          answered: 0,
          unanswered: 0,
          graded: 0,
          pendingManual: 0,
          correct: 0,
          correctSample: 0,
          earnedRatios: [],
          discriminationPairs: [],
          options: getOptions(question)
        };
        working.set(versionKey, item);
      }
      item.attempts += 1;
      const response = responses.get(question.id);
      if (!response || isBlankAnswer(response.studentAnswerJson)) {
        item.unanswered += 1;
        if (!response) {
          item.graded += 1;
          item.earnedRatios.push(0);
          if (supportsCorrectnessRate(question)) item.correctSample += 1;
          addDiscriminationPair(item, attempt, 0);
        }
        if (response && response.pointsEarned !== null && Number.isFinite(response.pointsEarned)) {
          item.graded += 1;
          item.earnedRatios.push(question.points > 0
            ? Math.max(0, Math.min(1, response.pointsEarned / question.points)) : 0);
          if (supportsCorrectnessRate(question) && typeof response.isCorrect === "boolean") {
            item.correctSample += 1;
            if (response.isCorrect) item.correct += 1;
          }
          addDiscriminationPair(item, attempt, response.pointsEarned);
        }
        continue;
      }
      item.answered += 1;
      if (response.pointsEarned === null || !Number.isFinite(response.pointsEarned)) {
        item.pendingManual += 1;
      } else {
        item.graded += 1;
        item.earnedRatios.push(question.points > 0
          ? Math.max(0, Math.min(1, response.pointsEarned / question.points)) : 0);
        if (supportsCorrectnessRate(question) && typeof response.isCorrect === "boolean") {
          item.correctSample += 1;
          if (response.isCorrect) item.correct += 1;
        }
        if (attempt.status === "SUBMITTED" && typeof attempt.scoreRaw === "number" && Number.isFinite(attempt.scoreRaw)) {
          addDiscriminationPair(item, attempt, response.pointsEarned);
        }
      }

      const selectedIds = typeof response.studentAnswerJson === "string"
        ? [response.studentAnswerJson]
        : Array.isArray(response.studentAnswerJson)
          ? response.studentAnswerJson.filter((value): value is string => typeof value === "string")
          : [];
      const selected = new Set(selectedIds);
      item.options.forEach(option => { if (selected.has(option.id)) option.selected += 1; });
    }
  }

  for (const question of currentQuestions) {
    const versionKey = questionVersionKey(question);
    if (!working.has(versionKey)) {
      working.set(versionKey, {
        question, versionKey, attempts: 0, answered: 0, unanswered: 0, graded: 0,
        pendingManual: 0, correct: 0, correctSample: 0, earnedRatios: [], discriminationPairs: [],
        options: getOptions(question)
      });
    }
  }

  const items = [...working.values()].map(item => {
    const facilityIndex = item.earnedRatios.length
      ? item.earnedRatios.reduce((sum, value) => sum + value, 0) / item.earnedRatios.length
      : null;
    const discriminationIndex = pearsonCorrelation(item.discriminationPairs);
    const correctRate = item.correctSample
      ? item.correct / item.correctSample
      : null;
    return {
      versionKey: item.versionKey,
      questionId: item.question.id,
      isCurrent: currentVersionKeys.has(item.versionKey),
      questionType: item.question.questionType,
      prompt: item.question.prompt,
      points: item.question.points,
      orderIndex: item.question.orderIndex,
      attempts: item.attempts,
      answered: item.answered,
      unanswered: item.unanswered,
      graded: item.graded,
      pendingManual: item.pendingManual,
      correct: item.correct,
      correctSample: item.correctSample,
      correctRate,
      facilityIndex,
      discriminationIndex,
      discriminationSample: item.discriminationPairs.length,
      options: item.options,
      recommendation: recommendation(item, facilityIndex, discriminationIndex)
    };
  }).sort((a, b) => Number(b.isCurrent) - Number(a.isCurrent) ||
    a.orderIndex - b.orderIndex || a.questionId.localeCompare(b.questionId));

  return {
    attemptsAnalyzed: attempts.length,
    truncated: Boolean(options.truncated),
    items
  };
}
