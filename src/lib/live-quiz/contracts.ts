/**
 * Shared, transport-neutral contracts for SAGA Live Quiz.
 *
 * Never add correct-answer keys to student-facing event payloads.
 * The private question snapshot belongs on the server only.
 */

export type LiveQuizMode = "STANDARD" | "RESILIENT";

/** Maximum concurrent unique student participants until a larger live-provider load test is approved. */
export const LIVE_QUIZ_MAX_PARTICIPANTS = 90;

export const LIVE_QUIZ_SUPPORTED_QUESTION_TYPES = [
  "SINGLE_CHOICE",
  "MULTIPLE_CHOICE",
  "TRUE_FALSE",
  "FILL_BLANK",
  "MATCHING",
  "ORDERING",
  "IMAGE_CHOICE",
  "IMAGE_MARKING",
  "RANGE_SLIDER"
] as const;

export type LiveQuizSupportedQuestionType = (typeof LIVE_QUIZ_SUPPORTED_QUESTION_TYPES)[number];

export function isLiveQuizSupportedQuestionType(value: string): value is LiveQuizSupportedQuestionType {
  return (LIVE_QUIZ_SUPPORTED_QUESTION_TYPES as readonly string[]).includes(value);
}

export type LiveQuizSessionStatus =
  | "WAITING"
  | "IN_PROGRESS"
  | "PAUSED"
  | "COMPLETED"
  | "CANCELLED";

export type LiveQuizParticipantStatus = "CONNECTED" | "DISCONNECTED" | "LEFT";

export type LiveQuizAnswerStatus = "ACCEPTED" | "ACCEPTED_GRACE" | "LATE_REJECTED";

export type LiveQuizEventType =
  | "SESSION_CREATED"
  | "SESSION_SNAPSHOT"
  | "PARTICIPANT_JOINED"
  | "PARTICIPANT_RECONNECTED"
  | "PARTICIPANT_COUNT"
  | "SESSION_STARTED"
  | "QUESTION_OPENED"
  | "ANSWER_COUNT"
  | "QUESTION_CLOSED"
  | "LEADERBOARD_UPDATED"
  | "SESSION_PAUSED"
  | "SESSION_RESUMED"
  | "SESSION_COMPLETED"
  | "SESSION_CANCELLED";

export type JsonValue =
  | string
  | number
  | boolean
  | null
  | JsonValue[]
  | { [key: string]: JsonValue };

export type LiveQuizEventEnvelope<TPayload extends JsonValue = JsonValue> = {
  eventId: string;
  sessionId: string;
  sequence: number;
  type: LiveQuizEventType;
  occurredAt: string;
  payload: TPayload;
};

export type LiveQuizStudentQuestion = {
  questionKey: string;
  questionIndex: number;
  prompt: string;
  questionType: string;
  points: number;
  options?: Array<{ id: string; label: string; imageUrl?: string }>;
  openedAt: string;
  deadlineAt: string | null;
};

export type PendingLiveQuizAnswer = {
  idempotencyKey: string;
  sessionId: string;
  participantId: string;
  questionKey: string;
  answer: JsonValue;
  queuedAt: string;
};

export type LiveQuizAnswerReceipt = {
  idempotencyKey: string;
  sessionId: string;
  questionKey: string;
  status: LiveQuizAnswerStatus;
  receivedAt: string;
  gamePoints: number;
  speedBonusPoints: number;
  eventSequence: number;
};

export type LiveQuizReconnectState = {
  sessionId: string;
  status: LiveQuizSessionStatus;
  currentQuestionIndex: number;
  lastEventSequence: number;
  currentQuestion: LiveQuizStudentQuestion | null;
  serverNow: string;
};
