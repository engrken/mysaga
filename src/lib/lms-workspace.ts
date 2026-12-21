export type QuizDisplayMode = "SINGLE" | "FULL_PAGE";
export type QuizFeedbackMode = "AFTER_SUBMIT" | "INSTANT_REVEAL" | "RETRY";
export type QuizQuestionType =
  | "SINGLE_CHOICE"
  | "MULTIPLE_CHOICE"
  | "TRUE_FALSE"
  | "FILL_BLANK"
  | "SHORT_ANSWER"
  | "ESSAY"
  | "MATCHING"
  | "ORDERING"
  | "IMAGE_CHOICE"
  | "IMAGE_MARKING"
  | "RANGE_SLIDER";

export type QuizOption = { id: string; label: string; imageUrl?: string };
export type QuizMedia = { kind: "IMAGE" | "AUDIO" | "VIDEO"; url: string; alt?: string };

type QuestionBase = {
  id: string;
  type: QuizQuestionType;
  prompt: string;
  points: number;
  negativeMarking?: number;
  learningTopic?: string;
  learningObjective?: string;
  explanation?: string;
  media?: QuizMedia;
};

export type ChoiceQuestion = QuestionBase & {
  type: "SINGLE_CHOICE" | "MULTIPLE_CHOICE" | "TRUE_FALSE" | "IMAGE_CHOICE";
  options: QuizOption[];
  correctOptionIds: string[];
};

export type FillBlankQuestion = QuestionBase & {
  type: "FILL_BLANK";
  correctAnswers: string[];
  caseSensitive?: boolean;
};

export type ShortAnswerQuestion = QuestionBase & {
  type: "SHORT_ANSWER";
  acceptedAnswers: string[];
  gradingMode?: "AUTO" | "MANUAL";
};

export type EssayQuestion = QuestionBase & {
  type: "ESSAY";
  minCharacters?: number;
  maxCharacters?: number;
};

export type MatchingQuestion = QuestionBase & {
  type: "MATCHING";
  leftItems: { id: string; label: string }[];
  rightItems: { id: string; label: string }[];
  correctPairs: Record<string, string>;
};

export type OrderingQuestion = QuestionBase & {
  type: "ORDERING";
  items: { id: string; label: string }[];
  correctOrder: string[];
};

export type ImageMarkingQuestion = QuestionBase & {
  type: "IMAGE_MARKING";
  imageUrl: string;
  markers: { id: string; x: number; y: number; label?: string }[];
  tolerancePercent?: number;
};

export type RangeSliderQuestion = QuestionBase & {
  type: "RANGE_SLIDER";
  min: number;
  max: number;
  step: number;
  correctValue: number;
  tolerance: number;
};

export type QuizQuestion =
  | ChoiceQuestion
  | FillBlankQuestion
  | ShortAnswerQuestion
  | EssayQuestion
  | MatchingQuestion
  | OrderingQuestion
  | ImageMarkingQuestion
  | RangeSliderQuestion;

export type QuizResponseAttachment = {
  fileKey: string;
  fileName: string;
  fileSize: number;
  mimeType: string;
};

export type EssayQuizAnswer = {
  text: string;
  attachments: QuizResponseAttachment[];
};

export type QuizAnswer =
  | string
  | number
  | string[]
  | Record<string, string>
  | { x: number; y: number }[]
  | EssayQuizAnswer;

export type QuizAnswerMap = Record<string, QuizAnswer>;

export type QuizSettings = {
  timeLimitSeconds: number | null;
  hideTimer: boolean;
  displayMode: QuizDisplayMode;
  allowBacktracking: boolean;
  questionPoolSize: number | null;
  randomizeQuestions: boolean;
  shuffleChoices: boolean;
  feedbackMode: QuizFeedbackMode;
  releaseAnswers: boolean;
  maxAttempts: number;
  passPercent: number;
  partialCredit: boolean;
  defaultNegativeMarking: number;
};

export type QuizReviewItem = {
  questionId: string;
  earned: number | null;
  maximum: number;
  correct: boolean | null;
  skipped: boolean;
  feedback: string;
};

export type QuizScore = {
  earnedPoints: number;
  maximumPoints: number;
  percentage: number;
  passed: boolean;
  correctCount: number;
  incorrectCount: number;
  skippedCount: number;
  manualGradeCount: number;
  breakdown: QuizReviewItem[];
};

export type LessonVideoSource = "YOUTUBE" | "VIMEO" | "MP4_URL" | "EMBED_CODE";
export type LessonCompletionTrigger = "MANUAL" | "SCROLL_90" | "VIDEO_COMPLETE";

export type LessonAttachment = {
  id: string;
  name: string;
  url: string;
  fileType: string;
  sizeBytes: number;
  extension: string;
  fileKey?: string | null;
  driveFileId?: string | null;
  storageProvider?: "CLOUDFLARE_R2" | "GOOGLE_DRIVE" | "EXTERNAL_LINK";
};

export type LessonMediaConfig = {
  sourceType: LessonVideoSource;
  sourceUrl: string;
  durationSeconds: number | null;
  posterUrl: string;
};

export type LessonDocument = {
  id: string;
  title: string;
  slug: string;
  moduleId: string | null;
  orderIndex: number;
  body: string;
  estimatedReadMinutes: number;
  media: LessonMediaConfig | null;
  attachments: LessonAttachment[];
  isPreview: boolean;
  isLocked: boolean;
  prerequisiteLessonId: string | null;
  completionTrigger: LessonCompletionTrigger;
};

export type LessonModule = {
  id: string;
  title: string;
  orderIndex: number;
  lessons: LessonDocument[];
};

/** Enforce the total-score rule only for quiz records. */
export function validateActivityTotalPoints(
  activityType: string,
  questions: readonly { points: number }[]
): { valid: boolean; totalPoints: number | null } {
  if (activityType !== "QUIZ") return { valid: true, totalPoints: null };
  const totalPoints = questions.reduce((total, question) =>
    total + (Number.isFinite(question.points) ? question.points : 0), 0);
  return { valid: Number.isFinite(totalPoints) && totalPoints > 0, totalPoints };
}

/** Validate lesson content and attachment metadata independently of quiz scoring. */
export function validateLessonDraft(
  title: string,
  body: string,
  attachments: readonly LessonAttachment[] = [],
  hasMedia = false
): string | null {
  if (!title.trim()) return "Enter a lesson title before saving.";
  const plainText = body
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;|&(?:amp|lt|gt|quot|#39);/gi, " ")
    .trim();
  const hasMediaContent = hasMedia || /<(img|video|audio|table|hr)\b/i.test(body);
  if (!plainText && !hasMediaContent) return "Add lesson content or media before saving or publishing.";
  const invalidAttachment = attachments.some(file => {
    const name = file.name.trim();
    const fileType = file.fileType.trim();
    const fileKey = file.fileKey?.trim() ?? "";
    const driveFileId = file.driveFileId?.trim() ?? "";
    const url = file.url.trim();
    const linkOnly = file.storageProvider === "EXTERNAL_LINK" && !fileKey && !driveFileId;
    const sizeValid = Number.isSafeInteger(file.sizeBytes) &&
      (linkOnly ? file.sizeBytes >= 0 : file.sizeBytes > 0);
    if (!name || !fileType || !sizeValid) return true;
    if (fileKey) return fileKey.includes("..") || fileKey.includes("\\") || !file.storageProvider;
    if (!url) return true;
    try {
      return new URL(url).protocol !== "https:";
    } catch {
      return true;
    }
  });
  if (invalidAttachment) return "Check the selected lesson attachment details before saving.";
  return null;
}

export const DEFAULT_QUIZ_SETTINGS: QuizSettings = {
  timeLimitSeconds: null,
  hideTimer: false,
  displayMode: "SINGLE",
  allowBacktracking: true,
  questionPoolSize: null,
  randomizeQuestions: false,
  shuffleChoices: false,
  feedbackMode: "AFTER_SUBMIT",
  releaseAnswers: false,
  maxAttempts: 1,
  passPercent: 80,
  partialCredit: true,
  defaultNegativeMarking: 0
};

export const QUIZ_QUESTION_TYPES: { value: QuizQuestionType; label: string; group: string }[] = [
  { value: "SINGLE_CHOICE", label: "Single choice", group: "Recall & standard" },
  { value: "MULTIPLE_CHOICE", label: "Multiple choice", group: "Recall & standard" },
  { value: "TRUE_FALSE", label: "True / False", group: "Recall & standard" },
  { value: "FILL_BLANK", label: "Fill in the blanks", group: "Recall & standard" },
  { value: "SHORT_ANSWER", label: "Short answer", group: "Evaluative" },
  { value: "ESSAY", label: "Open-ended / essay", group: "Evaluative" },
  { value: "MATCHING", label: "Matching", group: "Interactive & visual" },
  { value: "ORDERING", label: "Ordering", group: "Interactive & visual" },
  { value: "IMAGE_CHOICE", label: "Image answer", group: "Interactive & visual" },
  { value: "IMAGE_MARKING", label: "Image marking / pinning", group: "Interactive & visual" },
  { value: "RANGE_SLIDER", label: "Range slider", group: "Interactive & visual" }
];

export function createEmptyQuestion(type: QuizQuestionType = "SINGLE_CHOICE", index = 1): QuizQuestion {
  const uniqueId = globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${index}-${Math.random().toString(36).slice(2)}`;
  const base = { id: "question-" + uniqueId, prompt: "", points: 1, negativeMarking: undefined, explanation: "" };
  if (type === "SINGLE_CHOICE" || type === "MULTIPLE_CHOICE" || type === "TRUE_FALSE" || type === "IMAGE_CHOICE") {
    return {
      ...base,
      type,
      options: type === "TRUE_FALSE"
        ? [{ id: "true", label: "True" }, { id: "false", label: "False" }]
        : [{ id: "option-a", label: "Option A" }, { id: "option-b", label: "Option B" }],
      correctOptionIds: type === "TRUE_FALSE" ? ["true"] : ["option-a"]
    };
  }
  if (type === "FILL_BLANK") return { ...base, type, prompt: "The capital of the Philippines is {dash}.", correctAnswers: ["Manila"] };
  if (type === "SHORT_ANSWER") return { ...base, type, acceptedAnswers: [""], gradingMode: "MANUAL" };
  if (type === "ESSAY") return { ...base, type, minCharacters: 0, maxCharacters: 5000 };
  if (type === "MATCHING") return {
    ...base, type,
    leftItems: [{ id: "left-a", label: "Prompt A" }, { id: "left-b", label: "Prompt B" }],
    rightItems: [{ id: "right-a", label: "Match A" }, { id: "right-b", label: "Match B" }],
    correctPairs: { "left-a": "right-a", "left-b": "right-b" }
  };
  if (type === "ORDERING") {
    const items = [{ id: "step-a", label: "First step" }, { id: "step-b", label: "Second step" }, { id: "step-c", label: "Third step" }];
    return { ...base, type, items, correctOrder: items.map(item => item.id) };
  }
  if (type === "IMAGE_MARKING") return {
    ...base, type, imageUrl: "", markers: [{ id: "marker-a", x: 50, y: 50, label: "Target" }], tolerancePercent: 5
  };
  return { ...base, type: "RANGE_SLIDER", min: 0, max: 100, step: 1, correctValue: 50, tolerance: 5 };
}

export function shuffleArray<T>(items: T[], random: () => number = Math.random): T[] {
  const result = [...items];
  for (let index = result.length - 1; index > 0; index -= 1) {
    const target = Math.floor(random() * (index + 1));
    [result[index], result[target]] = [result[target], result[index]];
  }
  return result;
}

export function drawQuestionPool<T>(pool: T[], count: number, random: () => number = Math.random): T[] {
  const safeCount = Math.max(0, Math.min(pool.length, Math.floor(count)));
  return shuffleArray(pool, random).slice(0, safeCount);
}

export function shuffleQuizChoices(question: QuizQuestion, random: () => number = Math.random): QuizQuestion {
  if (!("options" in question)) return question;
  return { ...question, options: shuffleArray(question.options, random) };
}

function normalizeAnswer(value: string, caseSensitive = false) {
  const normalized = value.trim().replace(/\s+/g, " ");
  return caseSensitive ? normalized : normalized.toLocaleLowerCase();
}

function asStringArray(value: QuizAnswer | undefined): string[] {
  if (Array.isArray(value)) return value.filter((item): item is string => typeof item === "string");
  return typeof value === "string" ? [value] : [];
}

export function needsManualQuizGrading(question: QuizQuestion): boolean {
  if (question.type === "ESSAY") return true;
  if (question.type === "SHORT_ANSWER") {
    return question.gradingMode !== "AUTO" ||
      !Array.isArray(question.acceptedAnswers) ||
      !question.acceptedAnswers.some(answer => typeof answer === "string" && answer.trim().length > 0);
  }
  return false;
}

export function scoreQuiz(questions: QuizQuestion[], answers: QuizAnswerMap, passPercent = 80, partialCredit = true, defaultNegativeMarking = 0): QuizScore {
  let earnedPoints = 0;
  let maximumPoints = 0;
  let correctCount = 0;
  let incorrectCount = 0;
  let skippedCount = 0;
  let manualGradeCount = 0;
  const breakdown: QuizReviewItem[] = [];

  for (const question of questions) {
    const answer = answers[question.id];
    const maximum = Math.max(0, question.points);
    maximumPoints += maximum;
    let earned: number | null = 0;
    let correct: boolean | null = false;
    const skipped = answer === undefined || answer === "" ||
      (Array.isArray(answer) && answer.length === 0) ||
      (!!answer && typeof answer === "object" && !Array.isArray(answer) &&
        !Object.values(answer).some(value => String(value).trim()));
    const deduction = Math.max(0, question.negativeMarking ?? defaultNegativeMarking);

    if (!skipped && needsManualQuizGrading(question)) {
      earned = null;
      correct = null;
      manualGradeCount += 1;
    } else if (!skipped && (question.type === "SINGLE_CHOICE" || question.type === "TRUE_FALSE" || question.type === "IMAGE_CHOICE")) {
      const response = typeof answer === "string" ? answer : "";
      correct = question.correctOptionIds.includes(response);
      earned = correct ? maximum : -deduction;
    } else if (question.type === "MULTIPLE_CHOICE") {
      const selected = new Set(asStringArray(answer));
      const expected = new Set(question.correctOptionIds);
      const hit = [...selected].filter(id => expected.has(id)).length;
      const miss = [...selected].filter(id => !expected.has(id)).length;
      correct = hit === expected.size && miss === 0;
      earned = partialCredit
        ? (expected.size ? (hit / expected.size) * maximum : 0) - miss * deduction
        : correct ? maximum : -deduction;
    } else if (!skipped && question.type === "FILL_BLANK") {
      const response = asStringArray(answer);
      const matches = question.correctAnswers.filter((expected, index) =>
        normalizeAnswer(response[index] ?? "", !!question.caseSensitive) === normalizeAnswer(expected, !!question.caseSensitive)).length;
      correct = matches === question.correctAnswers.length;
      earned = partialCredit
        ? (question.correctAnswers.length ? matches / question.correctAnswers.length : 0) * maximum -
          (question.correctAnswers.length - matches) * deduction
        : correct ? maximum : -deduction;
    } else if (!skipped && question.type === "SHORT_ANSWER") {
      const response = typeof answer === "string" ? normalizeAnswer(answer) : "";
      const acceptedAnswers = question.acceptedAnswers.filter(expected =>
        typeof expected === "string" && expected.trim().length > 0
      );
      correct = acceptedAnswers.some(expected => normalizeAnswer(expected) === response);
      earned = correct ? maximum : -deduction;
    } else if (!skipped && question.type === "MATCHING") {
      const response = answer && typeof answer === "object" && !Array.isArray(answer) ? answer as Record<string, string> : {};
      const matches = Object.entries(question.correctPairs).filter(([leftId, rightId]) => response[leftId] === rightId).length;
      correct = matches === Object.keys(question.correctPairs).length;
      earned = partialCredit
        ? (Object.keys(question.correctPairs).length ? matches / Object.keys(question.correctPairs).length : 0) * maximum -
          (Object.keys(question.correctPairs).length - matches) * deduction
        : correct ? maximum : -deduction;
    } else if (!skipped && question.type === "ORDERING") {
      const response = asStringArray(answer);
      const matches = question.correctOrder.filter((id, index) => response[index] === id).length;
      correct = matches === question.correctOrder.length;
      earned = partialCredit
        ? (question.correctOrder.length ? matches / question.correctOrder.length : 0) * maximum -
          (question.correctOrder.length - matches) * deduction
        : correct ? maximum : -deduction;
    } else if (!skipped && question.type === "IMAGE_MARKING") {
      const response = Array.isArray(answer) ? answer as { x: number; y: number }[] : [];
      const tolerance = Math.max(0, question.tolerancePercent ?? 5);
      const remaining = [...response];
      const matched = question.markers.filter(marker => {
        const found = remaining.findIndex(point => Math.hypot(point.x - marker.x, point.y - marker.y) <= tolerance);
        if (found < 0) return false;
        remaining.splice(found, 1);
        return true;
      }).length;
      correct = matched === question.markers.length;
      earned = partialCredit
        ? (question.markers.length ? matched / question.markers.length : 0) * maximum -
          (question.markers.length - matched) * deduction
        : correct ? maximum : -deduction;
    } else if (!skipped && question.type === "RANGE_SLIDER") {
      const response = typeof answer === "number" ? answer : Number.NaN;
      correct = Number.isFinite(response) && Math.abs(response - question.correctValue) <= question.tolerance;
      earned = correct ? maximum : -deduction;
    }

    if (skipped) skippedCount += 1;
    else if (correct === true) correctCount += 1;
    else if (correct === false) incorrectCount += 1;
    const finalEarned = earned === null ? null : Number(earned.toFixed(3));
    if (finalEarned !== null) earnedPoints += finalEarned;
    breakdown.push({
      questionId: question.id,
      earned: finalEarned,
      maximum,
      correct,
      skipped,
      feedback: question.explanation ?? ""
    });
  }

  const percentage = maximumPoints ? Math.max(0, (earnedPoints / maximumPoints) * 100) : 0;
  return {
    earnedPoints: Number(earnedPoints.toFixed(3)),
    maximumPoints,
    percentage: Number(percentage.toFixed(1)),
    passed: percentage >= passPercent,
    correctCount,
    incorrectCount,
    skippedCount,
    manualGradeCount,
    breakdown
  };
}

export function estimateReadMinutes(htmlOrText: string): number {
  const plainText = htmlOrText
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&[a-z#0-9]+;/gi, " ");
  const words = plainText.trim().split(/\s+/).filter(Boolean).length;
  return Math.max(1, Math.ceil(words / 220));
}

export function createEmptyLesson(id = "lesson-" + Date.now()): LessonDocument {
  return {
    id, title: "Untitled lesson", slug: "untitled-lesson", moduleId: null, orderIndex: 0,
    body: "<h2>Lesson overview</h2><p>Start writing your lesson content here.</p>",
    estimatedReadMinutes: 1, media: null, attachments: [], isPreview: false, isLocked: false,
    prerequisiteLessonId: null, completionTrigger: "MANUAL"
  };
}
