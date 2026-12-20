import { randomInt } from "node:crypto";
import { z } from "zod";

export const LMS_QUESTION_TYPES = [
  "SINGLE_CHOICE", "MULTIPLE_CHOICE", "TRUE_FALSE", "FILL_BLANK", "SHORT_ANSWER",
  "ESSAY", "MATCHING", "ORDERING", "IMAGE_CHOICE", "IMAGE_MARKING", "RANGE_SLIDER"
] as const;

export type LmsQuestionType = typeof LMS_QUESTION_TYPES[number];
export type LmsQuizFileAttachment = {
  fileKey: string;
  fileName: string;
  fileSize: number;
  mimeType: string;
};

export type LmsEssayResponse = {
  text: string;
  attachments: LmsQuizFileAttachment[];
};

export type LmsStudentAnswer =
  | string
  | number
  | string[]
  | Record<string, string>
  | { x: number; y: number }[]
  | LmsEssayResponse;

export type LmsQuestionRecord = {
  id: string;
  questionType: LmsQuestionType | string;
  prompt: string;
  points: number;
  orderIndex: number;
  configJson: unknown;
};

export type LmsQuestionGrade = {
  questionId: string;
  isCorrect: boolean | null;
  pointsEarned: number | null;
  maxPoints: number;
  needsManualGrading: boolean;
  skipped: boolean;
};

export type LmsQuizGrade = {
  scoreRaw: number;
  scoreMax: number;
  scorePercent: number | null;
  isPassed: boolean | null;
  needsManualGrading: boolean;
  manualQuestionCount: number;
  questionGrades: LmsQuestionGrade[];
};

export class LmsQuizEngineError extends Error {
  readonly statusCode: number;

  constructor(message: string, statusCode = 400) {
    super(message);
    this.name = "LmsQuizEngineError";
    this.statusCode = statusCode;
  }
}

const idSchema = z.string().min(1).max(128);
const labelSchema = z.string().max(2000);
const explanationSchema = z.string().max(5000).optional();
function isHttpUrl(value: string) {
  try {
    const url = new URL(value);
    return url.protocol === "https:" || url.protocol === "http:";
  } catch {
    return false;
  }
}
const mediaSchema = z.object({
  kind: z.enum(["IMAGE", "AUDIO", "VIDEO"]),
  url: z.string().url().max(2048).refine(isHttpUrl),
  alt: z.string().max(500).optional()
});

const optionSchema = z.object({
  id: idSchema,
  label: labelSchema,
  imageUrl: z.string().url().max(2048).refine(isHttpUrl).optional()
});
const choiceConfigSchema = z.object({
  options: z.array(optionSchema).min(2).max(100),
  correctOptionIds: z.array(idSchema).min(1).max(100),
  explanation: explanationSchema,
  media: mediaSchema.optional()
});
const fillConfigSchema = z.object({
  correctAnswers: z.array(z.string().max(1000)).min(1).max(30),
  caseSensitive: z.boolean().optional(),
  explanation: explanationSchema,
  media: mediaSchema.optional()
});
const shortAnswerConfigSchema = z.object({
  acceptedAnswers: z.array(z.string().max(1000)).max(100).optional(),
  gradingMode: z.enum(["AUTO", "MANUAL"]).optional().default("MANUAL"),
  explanation: explanationSchema,
  media: mediaSchema.optional()
}).superRefine((config, ctx) => {
  if (config.gradingMode === "AUTO" && !config.acceptedAnswers?.some(answer => answer.trim())) {
    ctx.addIssue({ code: "custom", path: ["acceptedAnswers"], message: "Automatic short-answer grading needs at least one accepted answer." });
  }
});
const essayConfigSchema = z.object({
  minCharacters: z.number().int().min(0).max(20000).optional(),
  maxCharacters: z.number().int().min(1).max(20000).optional(),
  explanation: explanationSchema,
  media: mediaSchema.optional()
});
const matchingConfigSchema = z.object({
  leftItems: z.array(z.object({ id: idSchema, label: labelSchema })).min(1).max(100),
  rightItems: z.array(z.object({ id: idSchema, label: labelSchema })).min(1).max(100),
  correctPairs: z.record(z.string(), idSchema),
  explanation: explanationSchema,
  media: mediaSchema.optional()
});
const orderingConfigSchema = z.object({
  items: z.array(z.object({ id: idSchema, label: labelSchema })).min(2).max(100),
  correctOrder: z.array(idSchema).min(2).max(100),
  explanation: explanationSchema,
  media: mediaSchema.optional()
});
const imageMarkingConfigSchema = z.object({
  imageUrl: z.string().url().max(2048).refine(isHttpUrl),
  markers: z.array(z.object({
    id: idSchema,
    x: z.number().min(0).max(100),
    y: z.number().min(0).max(100),
    label: z.string().max(200).optional()
  })).min(1).max(100),
  tolerancePercent: z.number().min(0).max(50).optional(),
  explanation: explanationSchema,
  media: mediaSchema.optional()
});
const rangeConfigSchema = z.object({
  min: z.number().finite(),
  max: z.number().finite(),
  step: z.number().positive(),
  correctValue: z.number().finite(),
  tolerance: z.number().min(0),
  explanation: explanationSchema,
  media: mediaSchema.optional()
}).refine(config => config.max > config.min && config.correctValue >= config.min &&
  config.correctValue <= config.max, "Range slider boundaries are invalid.");

type Config = Record<string, unknown>;

function recordConfig(value: unknown): Config {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new LmsQuizEngineError("A quiz question has invalid configuration.", 500);
  }
  return value as Config;
}

function parseConfig<T>(schema: z.ZodType<T>, config: Config): T {
  const parsed = schema.safeParse(config);
  if (!parsed.success) throw new LmsQuizEngineError("A quiz question has incomplete or invalid answer settings.", 500);
  return parsed.data;
}

export function validateQuizQuestion(question: LmsQuestionRecord) {
  if (!LMS_QUESTION_TYPES.includes(question.questionType as LmsQuestionType)) {
    throw new LmsQuizEngineError("A quiz contains an unsupported question type.", 500);
  }
  if (!Number.isFinite(question.points) || question.points <= 0 || question.points > 100000) {
    throw new LmsQuizEngineError("A quiz question has an invalid point value.", 500);
  }
  if (!question.prompt.trim() || question.prompt.length > 12000) {
    throw new LmsQuizEngineError("A quiz question has an empty or oversized prompt.", 500);
  }
  const config = recordConfig(question.configJson);
  if (config.negativeMarking !== undefined &&
      (typeof config.negativeMarking !== "number" || !Number.isFinite(config.negativeMarking) ||
        config.negativeMarking < 0 || config.negativeMarking > 1000)) {
    throw new LmsQuizEngineError("A question has an invalid negative-marking override.", 500);
  }
  switch (question.questionType as LmsQuestionType) {
    case "SINGLE_CHOICE":
    case "MULTIPLE_CHOICE":
    case "TRUE_FALSE":
    case "IMAGE_CHOICE": {
      const result = parseConfig(choiceConfigSchema, config);
      const ids = result.options.map(option => option.id);
      if (new Set(ids).size !== ids.length ||
          new Set(result.correctOptionIds).size !== result.correctOptionIds.length ||
          result.correctOptionIds.some(id => !ids.includes(id))) {
        throw new LmsQuizEngineError("A quiz question has invalid choice IDs.", 500);
      }
      if (question.questionType === "SINGLE_CHOICE" || question.questionType === "TRUE_FALSE" || question.questionType === "IMAGE_CHOICE") {
        if (result.correctOptionIds.length !== 1) {
          throw new LmsQuizEngineError("This question type must have exactly one correct choice.", 500);
        }
      }
      if (question.questionType === "TRUE_FALSE" && (
        result.options.length !== 2 ||
        !result.options.some(option => option.id === "true" && option.label.toLowerCase() === "true") ||
        !result.options.some(option => option.id === "false" && option.label.toLowerCase() === "false")
      )) throw new LmsQuizEngineError("True/False questions must contain True and False choices.", 500);
      return result;
    }
    case "FILL_BLANK": {
      const result = parseConfig(fillConfigSchema, config);
      const blankCount = (question.prompt.match(/\{dash\}/g) ?? []).length;
      if (!blankCount || blankCount !== result.correctAnswers.length ||
          result.correctAnswers.some(answer => !answer.trim())) {
        throw new LmsQuizEngineError("Fill-in-the-blanks configuration does not match its prompt.", 500);
      }
      return result;
    }
    case "SHORT_ANSWER":
      return parseConfig(shortAnswerConfigSchema, config);
    case "ESSAY": {
      const result = parseConfig(essayConfigSchema, config);
      if ((result.minCharacters ?? 0) > (result.maxCharacters ?? 20000)) {
        throw new LmsQuizEngineError("Essay character limits are invalid.", 500);
      }
      return result;
    }
    case "MATCHING": {
      const result = parseConfig(matchingConfigSchema, config);
      const leftIds = result.leftItems.map(item => item.id);
      const rightIds = result.rightItems.map(item => item.id);
      if (Object.keys(result.correctPairs).length === 0 ||
          new Set(leftIds).size !== leftIds.length || new Set(rightIds).size !== rightIds.length ||
          Object.keys(result.correctPairs).some(id => !leftIds.includes(id)) ||
          Object.values(result.correctPairs).some(id => !rightIds.includes(id))) {
        throw new LmsQuizEngineError("A matching question has invalid pair references.", 500);
      }
      return result;
    }
    case "ORDERING": {
      const result = parseConfig(orderingConfigSchema, config);
      const ids = result.items.map(item => item.id);
      if (new Set(ids).size !== ids.length || result.correctOrder.length !== ids.length ||
          new Set(result.correctOrder).size !== ids.length || result.correctOrder.some(id => !ids.includes(id))) {
        throw new LmsQuizEngineError("An ordering question has an invalid correct sequence.", 500);
      }
      return result;
    }
    case "IMAGE_MARKING": {
      const result = parseConfig(imageMarkingConfigSchema, config);
      const markerIds = result.markers.map(marker => marker.id);
      if (new Set(markerIds).size !== markerIds.length) {
        throw new LmsQuizEngineError("Image marking target IDs must be unique.", 500);
      }
      return result;
    }
    case "RANGE_SLIDER":
      const result = parseConfig(rangeConfigSchema, config);
      if (Math.abs((result.correctValue - result.min) / result.step -
          Math.round((result.correctValue - result.min) / result.step)) > 1e-8) {
        throw new LmsQuizEngineError("The range slider correct value does not align with its step size.", 500);
      }
      return result;
  }
}

function normalizeText(value: string, caseSensitive = false) {
  const trimmed = value.trim().replace(/\s+/g, " ");
  return caseSensitive ? trimmed : trimmed.toLocaleLowerCase();
}

function isBlankAnswer(answer: LmsStudentAnswer | null | undefined): boolean {
  if (answer === undefined || answer === null || answer === "") return true;
  if (typeof answer === "string") return answer.trim().length === 0;
  if (Array.isArray(answer)) return answer.length === 0 ||
    answer.every(value => typeof value === "string" && value.trim().length === 0);
  if (typeof answer === "object" && answer !== null) {
    return !Object.values(answer).some(value => String(value).trim().length > 0);
  }
  return false;
}

function validateAnswer(question: LmsQuestionRecord, answer: unknown): LmsStudentAnswer {
  const config = recordConfig(question.configJson);
  validateQuizQuestion(question);
  const invalid = (): never => { throw new LmsQuizEngineError("The submitted answer is invalid for question " + question.id + "."); };
  switch (question.questionType as LmsQuestionType) {
    case "SINGLE_CHOICE":
    case "TRUE_FALSE":
    case "IMAGE_CHOICE": {
      const choiceConfig = parseConfig(choiceConfigSchema, config);
      if (typeof answer !== "string" || !choiceConfig.options.some(option => option.id === answer)) invalid();
      return answer as string;
    }
    case "MULTIPLE_CHOICE": {
      const choiceConfig = parseConfig(choiceConfigSchema, config);
      if (!Array.isArray(answer) || answer.length > choiceConfig.options.length ||
          answer.some(value => typeof value !== "string" || !choiceConfig.options.some(option => option.id === value)) ||
          new Set(answer).size !== answer.length) invalid();
      return answer as string[];
    }
    case "FILL_BLANK": {
      const fillConfig = parseConfig(fillConfigSchema, config);
      if (!Array.isArray(answer) || answer.length !== fillConfig.correctAnswers.length ||
          answer.some(value => typeof value !== "string" || value.length > 1000)) invalid();
      return answer as string[];
    }
    case "SHORT_ANSWER": {
      if (typeof answer !== "string" || answer.length > 2000) invalid();
      return answer as string;
    }
    case "ESSAY": {
      const essayConfig = parseConfig(essayConfigSchema, config);
      const maximumCharacters = essayConfig.maxCharacters ?? 20000;
      const minimumCharacters = essayConfig.minCharacters ?? 0;
      if (typeof answer === "string") {
        if (answer.length > maximumCharacters || answer.length < minimumCharacters) invalid();
        return answer;
      }
      if (!answer || typeof answer !== "object" || Array.isArray(answer)) invalid();
      const payload = answer as Record<string, unknown>;
      const textValue = typeof payload.text === "string" ? payload.text : invalid();
      const attachmentValues = Array.isArray(payload.attachments) ? payload.attachments as unknown[] : invalid();
      if (textValue.length > maximumCharacters || textValue.length < minimumCharacters || attachmentValues.length > 5) invalid();
      const seenKeys = new Set<string>();
      const attachments: LmsQuizFileAttachment[] = attachmentValues.map((value: unknown) => {
        if (!value || typeof value !== "object" || Array.isArray(value)) invalid();
        const item = value as Record<string, unknown>;
        const fileKey = typeof item.fileKey === "string" ? item.fileKey : invalid();
        const fileName = typeof item.fileName === "string" ? item.fileName : invalid();
        const fileSize = typeof item.fileSize === "number" ? item.fileSize : invalid();
        const mimeType = typeof item.mimeType === "string" ? item.mimeType : invalid();
        const mimeParts = mimeType.split("/");
        if (!fileKey.startsWith("quiz-responses/") || fileKey.length > 1024 || fileKey.includes("..") ||
            !fileName.trim() || fileName.length > 180 || !Number.isSafeInteger(fileSize) ||
            fileSize < 1 || fileSize > 3 * 1024 * 1024 || mimeType.length > 255 || mimeParts.length !== 2 ||
            mimeParts.some(part => !/^[a-z0-9][a-z0-9!#$&^_.+-]*$/i.test(part)) || seenKeys.has(fileKey)) invalid();
        seenKeys.add(fileKey);
        return { fileKey, fileName, fileSize, mimeType };
      });
      if (!textValue.trim() && attachments.length === 0) invalid();
      return { text: textValue, attachments } as LmsEssayResponse;
    }
    case "MATCHING": {
      const matchingConfig = parseConfig(matchingConfigSchema, config);
      if (!answer || typeof answer !== "object" || Array.isArray(answer)) invalid();
      const pairs = answer as Record<string, unknown>;
      const leftIds = matchingConfig.leftItems.map(item => item.id);
      const rightIds = matchingConfig.rightItems.map(item => item.id);
      if (Object.keys(pairs).some(id => !leftIds.includes(id)) ||
          Object.values(pairs).some(value => value !== "" && (typeof value !== "string" || !rightIds.includes(value)))) invalid();
      return Object.fromEntries(Object.entries(pairs).filter(([, value]) => value !== "")) as Record<string, string>;
    }
    case "ORDERING": {
      const orderingConfig = parseConfig(orderingConfigSchema, config);
      const itemIds = orderingConfig.items.map(item => item.id);
      if (!Array.isArray(answer) || answer.length !== itemIds.length ||
          answer.some(id => typeof id !== "string" || !itemIds.includes(id)) ||
          new Set(answer).size !== itemIds.length) invalid();
      return answer as string[];
    }
    case "IMAGE_MARKING": {
      parseConfig(imageMarkingConfigSchema, config);
      if (!Array.isArray(answer) || answer.length > 100 ||
          answer.some(point => !point || typeof point !== "object" ||
            !Number.isFinite((point as { x: number }).x) || !Number.isFinite((point as { y: number }).y) ||
            (point as { x: number }).x < 0 || (point as { x: number }).x > 100 ||
            (point as { y: number }).y < 0 || (point as { y: number }).y > 100)) invalid();
      return answer as { x: number; y: number }[];
    }
    case "RANGE_SLIDER": {
      const rangeConfig = parseConfig(rangeConfigSchema, config);
      if (typeof answer !== "number" || !Number.isFinite(answer) || answer < rangeConfig.min || answer > rangeConfig.max ||
          Math.abs((answer - rangeConfig.min) / rangeConfig.step - Math.round((answer - rangeConfig.min) / rangeConfig.step)) > 1e-8) invalid();
      return answer as number;
    }
  }
  return invalid();
}

function round(value: number) {
  return Math.round(value * 10000) / 10000;
}

export function gradeLmsQuestion(
  question: LmsQuestionRecord,
  rawAnswer: unknown,
  negativeMarkingFactor: number,
  partialCredit = true
): LmsQuestionGrade {
  const config = recordConfig(question.configJson);
  validateQuizQuestion(question);
  const skipped = rawAnswer === undefined || isBlankAnswer(rawAnswer as LmsStudentAnswer);
  if (skipped) {
    return {
      questionId: question.id, isCorrect: false, pointsEarned: 0,
      maxPoints: question.points, needsManualGrading: false, skipped: true
    };
  }
  const answer = validateAnswer(question, rawAnswer);
  if (question.questionType === "SHORT_ANSWER") {
    const shortConfig = parseConfig(shortAnswerConfigSchema, config);
    if (shortConfig.gradingMode !== "AUTO") {
      return {
        questionId: question.id, isCorrect: null, pointsEarned: null,
        maxPoints: question.points, needsManualGrading: true, skipped: false
      };
    }
    if (!Number.isFinite(negativeMarkingFactor) || negativeMarkingFactor < 0 || negativeMarkingFactor > 1) {
      throw new LmsQuizEngineError("Quiz negative-marking factor must be between 0 and 1.", 500);
    }
    const accepted = shortConfig.acceptedAnswers ?? [];
    const correct = accepted.some(value => normalizeText(value) === normalizeText(answer as string));
    const configuredDeduction = config.negativeMarking;
    const deduction = typeof configuredDeduction === "number"
      ? configuredDeduction
      : question.points * negativeMarkingFactor;
    return {
      questionId: question.id,
      isCorrect: correct,
      pointsEarned: round(correct ? question.points : -deduction),
      maxPoints: question.points,
      needsManualGrading: false,
      skipped: false
    };
  }
  if (question.questionType === "ESSAY") {
    return {
      questionId: question.id, isCorrect: null, pointsEarned: null,
      maxPoints: question.points, needsManualGrading: true, skipped: false
    };
  }

  if (!Number.isFinite(negativeMarkingFactor) || negativeMarkingFactor < 0 || negativeMarkingFactor > 1) {
    throw new LmsQuizEngineError("Quiz negative-marking factor must be between 0 and 1.", 500);
  }
  const configuredDeduction = config.negativeMarking;
  const deduction = typeof configuredDeduction === "number"
    ? configuredDeduction
    : question.points * negativeMarkingFactor;
  let earned = 0;
  let correct = false;
  switch (question.questionType as LmsQuestionType) {
    case "SINGLE_CHOICE":
    case "TRUE_FALSE":
    case "IMAGE_CHOICE": {
      const choiceConfig = parseConfig(choiceConfigSchema, config);
      correct = choiceConfig.correctOptionIds.includes(answer as string);
      earned = correct ? question.points : -deduction;
      break;
    }
    case "MULTIPLE_CHOICE": {
      const choiceConfig = parseConfig(choiceConfigSchema, config);
      const selected = new Set(answer as string[]);
      const expected = new Set(choiceConfig.correctOptionIds);
      const matched = [...selected].filter(id => expected.has(id)).length;
      const wrong = [...selected].filter(id => !expected.has(id)).length;
      correct = matched === expected.size && wrong === 0;
      earned = partialCredit
        ? (expected.size ? matched / expected.size : 0) * question.points - wrong * deduction
        : correct ? question.points : -deduction;
      break;
    }
    case "FILL_BLANK": {
      const fillConfig = parseConfig(fillConfigSchema, config);
      const values = answer as string[];
      const matches = fillConfig.correctAnswers.filter((expected, index) =>
        normalizeText(values[index] ?? "", !!fillConfig.caseSensitive) === normalizeText(expected, !!fillConfig.caseSensitive)).length;
      const wrong = fillConfig.correctAnswers.length - matches;
      correct = matches === fillConfig.correctAnswers.length;
      earned = partialCredit
        ? (matches / fillConfig.correctAnswers.length) * question.points - wrong * deduction
        : correct ? question.points : -deduction;
      break;
    }
    case "MATCHING": {
      const matchingConfig = parseConfig(matchingConfigSchema, config);
      const pairs = answer as Record<string, string>;
      const entries = Object.entries(matchingConfig.correctPairs);
      const matches = entries.filter(([leftId, rightId]) => pairs[leftId] === rightId).length;
      const wrong = entries.length - matches;
      correct = matches === entries.length;
      earned = partialCredit
        ? (entries.length ? matches / entries.length : 0) * question.points - wrong * deduction
        : correct ? question.points : -deduction;
      break;
    }
    case "ORDERING": {
      const orderingConfig = parseConfig(orderingConfigSchema, config);
      const values = answer as string[];
      const matches = orderingConfig.correctOrder.filter((id, index) => values[index] === id).length;
      const wrong = values.length - matches;
      correct = matches === orderingConfig.correctOrder.length;
      earned = partialCredit
        ? (matches / orderingConfig.correctOrder.length) * question.points - wrong * deduction
        : correct ? question.points : -deduction;
      break;
    }
    case "IMAGE_MARKING": {
      const imageConfig = parseConfig(imageMarkingConfigSchema, config);
      const points = answer as { x: number; y: number }[];
      const remaining = [...points];
      const tolerance = imageConfig.tolerancePercent ?? 5;
      const matches = imageConfig.markers.filter(marker => {
        const index = remaining.findIndex(point => Math.hypot(point.x - marker.x, point.y - marker.y) <= tolerance);
        if (index < 0) return false;
        remaining.splice(index, 1);
        return true;
      }).length;
      correct = matches === imageConfig.markers.length;
      const missedTargets = imageConfig.markers.length - matches;
      earned = partialCredit
        ? (imageConfig.markers.length ? matches / imageConfig.markers.length : 0) * question.points - missedTargets * deduction
        : correct ? question.points : -deduction;
      break;
    }
    case "RANGE_SLIDER": {
      const rangeConfig = parseConfig(rangeConfigSchema, config);
      correct = Math.abs((answer as number) - rangeConfig.correctValue) <= rangeConfig.tolerance;
      earned = correct ? question.points : -deduction;
      break;
    }
    case "SHORT_ANSWER":
    case "ESSAY":
      break;
    default:
      throw new LmsQuizEngineError("A quiz contains an unsupported question type.", 500);
  }

  return {
    questionId: question.id,
    isCorrect: correct,
    pointsEarned: round(earned),
    maxPoints: question.points,
    needsManualGrading: false,
    skipped: false
  };
}

export function gradeLmsQuiz(
  questions: LmsQuestionRecord[],
  answers: Record<string, unknown>,
  passThresholdPercent: number,
  negativeMarkingFactor: number,
  partialCredit = true
): LmsQuizGrade {
  const questionGrades = questions.map(question =>
    gradeLmsQuestion(question, answers[question.id], negativeMarkingFactor, partialCredit));
  const scoreMax = round(questions.reduce((sum, question) => sum + question.points, 0));
  const needsManualGrading = questionGrades.some(result => result.needsManualGrading);
  const scoreRaw = round(questionGrades.reduce((sum, result) => sum + (result.pointsEarned ?? 0), 0));
  const scorePercent = needsManualGrading || scoreMax <= 0
    ? null
    : round(Math.max(0, Math.min(100, (scoreRaw / scoreMax) * 100)));
  return {
    scoreRaw,
    scoreMax,
    scorePercent,
    isPassed: scorePercent === null ? null : scorePercent >= passThresholdPercent,
    needsManualGrading,
    manualQuestionCount: questionGrades.filter(result => result.needsManualGrading).length,
    questionGrades
  };
}

export function shuffleSecure<T>(items: T[]): T[] {
  const result = [...items];
  for (let index = result.length - 1; index > 0; index -= 1) {
    const target = randomInt(index + 1);
    [result[index], result[target]] = [result[target], result[index]];
  }
  return result;
}

export function makeAttemptQuestionOrder(
  questions: LmsQuestionRecord[],
  options: { randomize: boolean; questionPoolSize: number | null }
): string[] {
  let ids = [...questions].sort((a, b) => a.orderIndex - b.orderIndex).map(question => question.id);
  if (options.questionPoolSize !== null && options.questionPoolSize < ids.length) {
    ids = shuffleSecure(ids).slice(0, Math.max(1, options.questionPoolSize));
  } else if (options.randomize) {
    ids = shuffleSecure(ids);
  }
  return ids;
}

export function makeAttemptChoiceOrders(
  questions: LmsQuestionRecord[],
  questionOrder: string[],
  shuffleChoices: boolean
): Record<string, string[]> {
  const orders: Record<string, string[]> = {};
  for (const questionId of questionOrder) {
    const question = questions.find(item => item.id === questionId);
    if (!question) continue;
    const config = recordConfig(question.configJson);
    const options = Array.isArray(config.options) ? config.options as Array<{ id?: unknown }> : [];
    const ids = options.map(option => typeof option?.id === "string" ? option.id : "").filter(Boolean);
    orders[questionId] = shuffleChoices ? shuffleSecure(ids) : ids;
  }
  return orders;
}

const answerKeyFields = new Set([
  "correctOptionIds", "correctAnswers", "acceptedAnswers", "answer", "answerText",
  "correctPairs", "correctOrder", "markers", "correctValue", "solution", "isCorrect"
]);

function stripAnswerKeyFields(value: unknown, includeExplanation: boolean): unknown {
  if (Array.isArray(value)) return value.map(item => stripAnswerKeyFields(item, includeExplanation));
  if (!value || typeof value !== "object") return value;
  const clean: Record<string, unknown> = {};
  for (const [key, child] of Object.entries(value)) {
    if (answerKeyFields.has(key) || /^(answer|correct|solution)/i.test(key)) continue;
    if (!includeExplanation && key === "explanation") continue;
    clean[key] = stripAnswerKeyFields(child, includeExplanation);
  }
  return clean;
}

export function buildStudentQuestionPayload(
  question: LmsQuestionRecord,
  choiceOrder: string[] | undefined,
  includeExplanation: boolean
) {
  const config = stripAnswerKeyFields(recordConfig(question.configJson), includeExplanation) as Config;
  if (Array.isArray(config.options) && choiceOrder) {
    const options = config.options as Array<{ id: string }>;
    const byId = new Map(options.map(option => [option.id, option]));
    config.options = choiceOrder.map(id => byId.get(id)).filter(Boolean);
  }
  return {
    id: question.id,
    questionType: question.questionType,
    prompt: question.prompt,
    points: question.points,
    config
  };
}

export function canAnswerQuestionAtIndex(
  questionIndex: number,
  furthestQuestionIndex: number,
  preventBacktracking: boolean
) {
  if (!Number.isInteger(questionIndex) || questionIndex < 0 ||
      !Number.isInteger(furthestQuestionIndex) || furthestQuestionIndex < 0) return false;
  if (!preventBacktracking) return true;
  return questionIndex >= furthestQuestionIndex && questionIndex <= furthestQuestionIndex + 1;
}

export function assertQuizAttemptAvailable(attemptsUsed: number, maxAttempts: number) {
  if (!Number.isInteger(attemptsUsed) || attemptsUsed < 0 ||
      !Number.isInteger(maxAttempts) || maxAttempts < 1 || maxAttempts > 20) {
    throw new LmsQuizEngineError("Quiz attempt settings are invalid.", 500);
  }
  if (attemptsUsed >= maxAttempts) {
    throw new LmsQuizEngineError("You have used all allowed attempts.", 409);
  }
}

export function isQuizTimeLimitExpired(
  startedAt: Date | string,
  timeLimitMinutes: number | null,
  now = new Date()
) {
  if (timeLimitMinutes === null) return false;
  const start = startedAt instanceof Date ? startedAt.getTime() : Date.parse(startedAt);
  if (!Number.isFinite(start) || !Number.isInteger(timeLimitMinutes) || timeLimitMinutes < 1) {
    throw new LmsQuizEngineError("Quiz attempt timing data is invalid.", 500);
  }
  return now.getTime() > start + timeLimitMinutes * 60_000;
}

export function validateQuizSettings(input: {
  timeLimitMinutes: number | null;
  maxAttempts: number;
  passThresholdPercent: number;
  negativeMarkingFactor: number;
  questionPoolSize: number | null;
}) {
  if (input.timeLimitMinutes !== null && (!Number.isInteger(input.timeLimitMinutes) || input.timeLimitMinutes < 1 || input.timeLimitMinutes > 600)) {
    throw new LmsQuizEngineError("Quiz time limit must be between 1 and 600 minutes.", 500);
  }
  if (!Number.isInteger(input.maxAttempts) || input.maxAttempts < 1 || input.maxAttempts > 20) {
    throw new LmsQuizEngineError("Quiz attempt limit must be between 1 and 20.", 500);
  }
  if (!Number.isFinite(input.passThresholdPercent) || input.passThresholdPercent < 0 || input.passThresholdPercent > 100) {
    throw new LmsQuizEngineError("Quiz passing threshold must be between 0 and 100.", 500);
  }
  if (!Number.isFinite(input.negativeMarkingFactor) || input.negativeMarkingFactor < 0 || input.negativeMarkingFactor > 1) {
    throw new LmsQuizEngineError("Quiz negative marking factor must be between 0 and 1.", 500);
  }
  if (input.questionPoolSize !== null && (!Number.isInteger(input.questionPoolSize) || input.questionPoolSize < 1 || input.questionPoolSize > 500)) {
    throw new LmsQuizEngineError("Quiz question-pool size is invalid.", 500);
  }
}


const lmsQuizRuntimeSettingsSchema = z.object({
  timeLimitMinutes: z.number().int().min(1).max(600).nullable(),
  hideTimer: z.boolean(),
  displayMode: z.enum(["SINGLE", "FULL"]),
  preventBacktracking: z.boolean(),
  randomizeQuestions: z.boolean(),
  shuffleChoices: z.boolean(),
  questionPoolSize: z.number().int().min(1).max(500).nullable(),
  feedbackMode: z.enum(["DEFAULT", "INSTANT", "RETRY"]),
  passThresholdPercent: z.number().min(0).max(100),
  partialCredit: z.boolean(),
  maxAttempts: z.number().int().min(1).max(20),
  negativeMarkingFactor: z.number().min(0).max(1)
});

export type LmsQuizRuntimeSettings = z.infer<typeof lmsQuizRuntimeSettingsSchema>;

export function createLmsQuizRuntimeSettings(input: LmsQuizRuntimeSettings): LmsQuizRuntimeSettings {
  validateQuizSettings(input);
  const parsed = lmsQuizRuntimeSettingsSchema.safeParse(input);
  if (!parsed.success) throw new LmsQuizEngineError("Quiz delivery settings are invalid.", 500);
  return parsed.data;
}

export function resolveLmsQuizRuntimeSettings(
  snapshot: unknown,
  fallback: LmsQuizRuntimeSettings
): LmsQuizRuntimeSettings {
  if (snapshot === null || snapshot === undefined) return createLmsQuizRuntimeSettings(fallback);
  const parsed = lmsQuizRuntimeSettingsSchema.safeParse(snapshot);
  if (!parsed.success) throw new LmsQuizEngineError("The stored quiz settings snapshot is invalid.", 500);
  return createLmsQuizRuntimeSettings(parsed.data);
}


export function aggregateLmsQuizScore(
  scores: number[],
  method: "HIGHEST" | "AVERAGE" | "FIRST" | "LAST" | string
) {
  if (!scores.length) return 0;
  let value: number;
  if (method === "FIRST") value = scores[0];
  else if (method === "LAST") value = scores[scores.length - 1];
  else if (method === "AVERAGE") value = scores.reduce((sum, score) => sum + score, 0) / scores.length;
  else value = Math.max(...scores);
  return Math.round((value + Number.EPSILON) * 100) / 100;
}


export function aggregateLmsQuizGradebookPoints(
  attempts: Array<{ scoreRaw: number | null; scoreMax: number | null }>,
  method: "HIGHEST" | "AVERAGE" | "FIRST" | "LAST" | string,
  assessmentMaxScore: number
) {
  if (!Number.isFinite(assessmentMaxScore) || assessmentMaxScore <= 0) {
    throw new LmsQuizEngineError("The linked gradebook assessment maximum is invalid.", 500);
  }
  const normalized = attempts.map(attempt => {
    if (attempt.scoreRaw === null || attempt.scoreMax === null ||
        !Number.isFinite(attempt.scoreRaw) || !Number.isFinite(attempt.scoreMax) || attempt.scoreMax <= 0) {
      throw new LmsQuizEngineError("A completed quiz attempt has invalid raw score data.", 500);
    }
    return attempt.scoreRaw / attempt.scoreMax * assessmentMaxScore;
  });
  if (!normalized.length) return 0;
  let value: number;
  if (method === "FIRST") value = normalized[0];
  else if (method === "LAST") value = normalized[normalized.length - 1];
  else if (method === "AVERAGE") value = normalized.reduce((sum, score) => sum + score, 0) / normalized.length;
  else value = Math.max(...normalized);
  return Math.round((value + Number.EPSILON) * 100) / 100;
}
