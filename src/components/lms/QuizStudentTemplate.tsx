"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { MouseEvent } from "react";
import {
  drawQuestionPool,
  scoreQuiz,
  shuffleQuizChoices,
  shuffleArray,
  type EssayQuizAnswer,
  type QuizAnswer,
  type QuizAnswerMap,
  type QuizQuestion,
  type QuizResponseAttachment,
  type QuizScore,
  type QuizSettings
} from "@/lib/lms-workspace";
import styles from "./lms-workspace.module.css";
import FeedbackDialog from "@/components/FeedbackDialog";
import { LmsQuizResultReview, type LmsQuizResultReviewData } from "@/components/lms/LmsQuizResultReview";

function createAttemptRandom(seedValue: number) {
  let seed = seedValue >>> 0 || 1;
  return () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
}

function formatClock(totalSeconds: number) {
  const safe = Math.max(0, totalSeconds);
  const minutes = Math.floor(safe / 60);
  const seconds = safe % 60;
  return String(minutes).padStart(2, "0") + ":" + String(seconds).padStart(2, "0");
}

function isEmptyAnswer(answer: QuizAnswer | undefined) {
  if (answer === undefined || answer === "") return true;
  if (Array.isArray(answer)) return answer.length === 0;
  if (typeof answer === "object" && answer !== null && "text" in answer && "attachments" in answer) {
    const essay = answer as EssayQuizAnswer;
    return !essay.text.trim() && essay.attachments.length === 0;
  }
  if (typeof answer === "object") return Object.keys(answer).length === 0;
  return false;
}

function displayAnswer(question: QuizQuestion, answer: QuizAnswer | undefined) {
  if (answer === undefined || isEmptyAnswer(answer)) return "No answer";
  if (question.type === "SINGLE_CHOICE" || question.type === "TRUE_FALSE" || question.type === "IMAGE_CHOICE") {
    return question.options.find(option => option.id === answer)?.label ?? String(answer);
  }
  if (question.type === "MULTIPLE_CHOICE") {
    const ids = Array.isArray(answer) ? answer : [String(answer)];
    return ids.map(id => question.options.find(option => option.id === id)?.label ?? id).join(", ");
  }
  if (question.type === "MATCHING") {
    const pairs = answer as Record<string, string>;
    return question.leftItems.map(item => item.label + " → " +
      (question.rightItems.find(candidate => candidate.id === pairs[item.id])?.label ?? "—")).join("; ");
  }
  if (question.type === "ORDERING") {
    const ids = Array.isArray(answer) ? answer : [];
    return ids.map(id => question.items.find(item => item.id === id)?.label ?? id).join(" → ");
  }
  if (question.type === "ESSAY" && answer && typeof answer === "object" && !Array.isArray(answer)) {
    const essay = answer as EssayQuizAnswer;
    const attachmentLabel = essay.attachments.length
      ? essay.attachments.length + " file attachment(s): " + essay.attachments.map(file => file.fileName).join(", ")
      : "";
    return [essay.text || "No written text", attachmentLabel].filter(Boolean).join(" · ");
  }
  if (question.type === "IMAGE_MARKING") return Array.isArray(answer) ? answer.length + " marker(s) placed" : "No markers";
  if (Array.isArray(answer)) return answer.join(", ");
  return String(answer);
}

function displayCorrectAnswer(question: QuizQuestion) {
  if (question.type === "SINGLE_CHOICE" || question.type === "TRUE_FALSE" || question.type === "IMAGE_CHOICE" || question.type === "MULTIPLE_CHOICE") {
    return question.options.filter(option => question.correctOptionIds.includes(option.id)).map(option => option.label).join(", ");
  }
  if (question.type === "FILL_BLANK") return question.correctAnswers.join(" · ");
  if (question.type === "SHORT_ANSWER") return question.acceptedAnswers.join(" / ");
  if (question.type === "ESSAY") return "Requires teacher review";
  if (question.type === "MATCHING") return Object.entries(question.correctPairs).map(([leftId, rightId]) =>
    (question.leftItems.find(item => item.id === leftId)?.label ?? leftId) + " → " +
    (question.rightItems.find(item => item.id === rightId)?.label ?? rightId)).join("; ");
  if (question.type === "ORDERING") return question.correctOrder.map(id => question.items.find(item => item.id === id)?.label ?? id).join(" → ");
  if (question.type === "IMAGE_MARKING") return question.markers.length + " target marker(s)";
  if (question.type === "RANGE_SLIDER") return String(question.correctValue) + " (±" + question.tolerance + ")";
  return "No configured answer";
}

export function QuizTimer({ seconds, hidden }: { seconds: number; hidden?: boolean }) {
  if (hidden) return <span className="small text-secondary">Timer hidden</span>;
  return <span className="lms-timer" data-low={seconds < 60 ? "true" : "false"} role="timer" aria-live="off">
    <span aria-hidden="true">◷</span>{formatClock(seconds)}
  </span>;
}

export function SingleChoiceQuestion({
  question,
  value,
  onChange
}: {
  question: Extract<QuizQuestion, { options: unknown }>;
  value: QuizAnswer | undefined;
  onChange: (answer: QuizAnswer) => void;
}) {
  const multiple = question.type === "MULTIPLE_CHOICE";
  const selected: string[] = multiple && Array.isArray(value)
    ? value.filter((item): item is string => typeof item === "string")
    : typeof value === "string" ? [value] : [];
  return (
    <div className="d-grid gap-2" role={multiple ? "group" : "radiogroup"} aria-label={question.prompt}>
      {question.options.map(option => {
        const active = selected.includes(option.id);
        return (
          <button
            type="button"
            key={option.id}
            className="lms-question-option"
            aria-pressed={active}
            onClick={() => {
              if (multiple) {
                onChange(active ? selected.filter(id => id !== option.id) : [...selected, option.id]);
              } else {
                onChange(option.id);
              }
            }}
          >
            <span className="lms-question-option-indicator" aria-hidden="true">{active ? "✓" : ""}</span>
            {option.imageUrl && (
              <>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={option.imageUrl} alt="" width={72} height={54} style={{ objectFit: "cover", borderRadius: 8 }} />
              </>
            )}
            <span>{option.label}</span>
          </button>
        );
      })}
    </div>
  );
}

export function MatchingQuestion({
  question,
  value,
  onChange
}: {
  question: Extract<QuizQuestion, { type: "MATCHING" }>;
  value: QuizAnswer | undefined;
  onChange: (answer: QuizAnswer) => void;
}) {
  const pairs = value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, string> : {};
  return (
    <div className="d-grid gap-2">
      {question.leftItems.map(item => (
        <label className="row g-2 align-items-center" key={item.id}>
          <span className="col-5 fw-semibold">{item.label}</span>
          <span className="col-1 text-center text-secondary">↔</span>
          <span className="col-6">
            <select className="form-select" aria-label={"Match for " + item.label}
              value={pairs[item.id] ?? ""}
              onChange={event => onChange({ ...pairs, [item.id]: event.target.value })}>
              <option value="">Choose a match…</option>
              {question.rightItems.map(right => <option key={right.id} value={right.id}>{right.label}</option>)}
            </select>
          </span>
        </label>
      ))}
    </div>
  );
}

export function OrderingQuestion({
  question,
  value,
  onChange
}: {
  question: Extract<QuizQuestion, { type: "ORDERING" }>;
  value: QuizAnswer | undefined;
  onChange: (answer: QuizAnswer) => void;
}) {
  const order = Array.isArray(value) && value.length ? value as string[] : question.items.map(item => item.id);
  const move = (index: number, offset: number) => {
    const next = [...order];
    const target = index + offset;
    if (target < 0 || target >= next.length) return;
    [next[index], next[target]] = [next[target], next[index]];
    onChange(next);
  };
  return (
    <ol className="list-group list-group-numbered d-grid gap-2">
      {order.map((id, index) => {
        const item = question.items.find(candidate => candidate.id === id);
        return <li className="list-group-item d-flex align-items-center justify-content-between gap-2 rounded" key={id}>
          <span>{item?.label ?? id}</span>
          <span className="d-flex gap-1">
            <button type="button" className="btn btn-sm btn-outline-secondary" aria-label={"Move " + (item?.label ?? "item") + " up"}
              disabled={index === 0} onClick={() => move(index, -1)}>↑</button>
            <button type="button" className="btn btn-sm btn-outline-secondary" aria-label={"Move " + (item?.label ?? "item") + " down"}
              disabled={index === order.length - 1} onClick={() => move(index, 1)}>↓</button>
          </span>
        </li>;
      })}
    </ol>
  );
}

function QuestionInput({
  question,
  value,
  onChange,
  onUploadAttachment
}: {
  question: QuizQuestion;
  value: QuizAnswer | undefined;
  onChange: (answer: QuizAnswer) => void;
  onUploadAttachment?: (questionId: string, file: File) => Promise<QuizResponseAttachment>;
}) {
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState("");
  if (question.type === "SINGLE_CHOICE" || question.type === "MULTIPLE_CHOICE" || question.type === "TRUE_FALSE" || question.type === "IMAGE_CHOICE") {
    return <SingleChoiceQuestion question={question} value={value} onChange={onChange} />;
  }
  if (question.type === "MATCHING") return <MatchingQuestion question={question} value={value} onChange={onChange} />;
  if (question.type === "ORDERING") return <OrderingQuestion question={question} value={value} onChange={onChange} />;
  if (question.type === "FILL_BLANK") {
    const values = Array.isArray(value) ? value as string[] : [];
    const parts = question.prompt.split("{dash}");
    return <div className="d-flex flex-wrap align-items-center gap-2">
      {parts.map((part, index) => <span key={index} className="d-flex align-items-center gap-2">
        <span>{part}</span>
        {index < parts.length - 1 && <input className="form-control" style={{ width: "min(200px, 42vw)" }}
          aria-label={"Blank " + (index + 1)} value={values[index] ?? ""}
          onChange={event => onChange(parts.slice(1).map((_, position) => position === index ? event.target.value : values[position] ?? ""))} />}
      </span>)}
    </div>;
  }
  if (question.type === "ESSAY") {
    const essay = value && typeof value === "object" && !Array.isArray(value) && "text" in value
      ? value as EssayQuizAnswer
      : { text: typeof value === "string" ? value : "", attachments: [] };
    const maximumCharacters = question.maxCharacters ?? 5000;
    const uploadFiles = async (files: File[]) => {
      if (!onUploadAttachment) {
        setUploadError("File uploads are available for active student quiz attempts.");
        return;
      }
      if (essay.attachments.length + files.length > 5) {
        setUploadError("You can attach up to five files to one essay response.");
        return;
      }
      const combinedSize = essay.attachments.reduce((total, item) => total + item.fileSize, 0) +
        files.reduce((total, file) => total + file.size, 0);
      if (combinedSize > 10 * 1024 * 1024) {
        setUploadError("The combined size of essay attachments cannot exceed 10 MB.");
        return;
      }
      setUploading(true);
      setUploadError("");
      try {
        let attachments = [...essay.attachments];
        for (const file of files) {
          if (file.size < 1 || file.size > 3 * 1024 * 1024) {
            throw new Error(file.name + " is larger than the 3 MB per-file limit.");
          }
          const attachment = await onUploadAttachment(question.id, file);
          attachments = [...attachments, attachment];
          onChange({ text: essay.text, attachments });
        }
      } catch (cause) {
        setUploadError(cause instanceof Error ? cause.message : "The file could not be uploaded.");
      } finally {
        setUploading(false);
      }
    };
    return <div className="d-grid gap-2">
      <textarea className="form-control" rows={7} maxLength={maximumCharacters}
        value={essay.text}
        onChange={event => onChange({ ...essay, text: event.target.value })}
        aria-label="Essay response" />
      <small className="text-secondary text-end">{essay.text.length.toLocaleString()} / {maximumCharacters.toLocaleString()} characters · Teacher review required</small>
      <div className="border rounded p-3 d-grid gap-2">
        <div>
          <strong className="small d-block">Attach supporting files</strong>
          <small className="text-secondary">Up to five files, 3 MB each. Files are stored privately in SAGA.</small>
        </div>
        {onUploadAttachment ? <>
          <input className="form-control form-control-sm" type="file" multiple
            accept=".pdf,.doc,.docx,.ppt,.pptx,.xls,.xlsx,.jpg,.jpeg,.png,.gif,.txt,.zip"
            disabled={uploading || essay.attachments.length >= 5}
            aria-label="Attach files to essay response"
            onChange={event => {
              const selected = Array.from(event.target.files ?? []);
              event.target.value = "";
              void uploadFiles(selected);
            }} />
          {uploading && <small className="text-primary" role="status">Uploading and verifying file(s)…</small>}
          {uploadError && <small className="text-danger" role="alert">{uploadError}</small>}
        </> : <small className="text-secondary">File attachments are enabled when a student opens a live quiz attempt.</small>}
        {essay.attachments.length > 0 && <ul className="small mb-0 ps-3">
          {essay.attachments.map(file => <li key={file.fileKey} className="text-break">
            {file.fileName} <span className="text-secondary">· {(file.fileSize / 1024).toFixed(0)} KB</span>
          </li>)}
        </ul>}
      </div>
    </div>;
  }
  if (question.type === "SHORT_ANSWER") {
    const text = typeof value === "string" ? value : "";
    return <div className="d-grid gap-1">
      <textarea className="form-control" rows={3} maxLength={1200} value={text}
        onChange={event => onChange(event.target.value)} aria-label="Short answer" />
      <small className="text-secondary text-end">{text.length.toLocaleString()} / 1,200 characters</small>
    </div>;
  }
  if (question.type === "RANGE_SLIDER") {
    const selected = typeof value === "number" ? value : question.min;
    return <div className="d-grid gap-2">
      <input type="range" className="form-range" min={question.min} max={question.max} step={question.step}
        value={selected} onChange={event => onChange(Number(event.target.value))} aria-label="Select a value" />
      <div className="d-flex justify-content-between small text-secondary"><span>{question.min}</span><strong>{selected}</strong><span>{question.max}</span></div>
    </div>;
  }
  if (question.type !== "IMAGE_MARKING") return null;
  const points = Array.isArray(value)
    ? value.filter((point): point is { x: number; y: number } =>
        !!point && typeof point === "object" && "x" in point && "y" in point)
    : [];
  const addPin = (event: MouseEvent<HTMLDivElement>) => {
    const rect = event.currentTarget.getBoundingClientRect();
    const x = Math.round(((event.clientX - rect.left) / rect.width) * 1000) / 10;
    const y = Math.round(((event.clientY - rect.top) / rect.height) * 1000) / 10;
    onChange([...points, { x, y }]);
  };
  return <div className="d-grid gap-2">
    {question.imageUrl ? <div onClick={addPin} role="button" tabIndex={0}
      aria-label="Click on the image to place a marker" onKeyDown={event => {
        if (event.key === "Enter" || event.key === " ") {
          onChange([...points, { x: 50, y: 50 }]);
        }
      }} style={{ position: "relative", maxWidth: 700, cursor: "crosshair" }}>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={question.imageUrl} alt="Image marking question" style={{ display: "block", width: "100%", borderRadius: 10 }} />
      {points.map((point, index) => <span key={index} aria-label={"Marker " + (index + 1)}
        style={{ position: "absolute", left: point.x + "%", top: point.y + "%", transform: "translate(-50%, -50%)", width: 18, height: 18, borderRadius: "50%", border: "3px solid white", background: "#3955D5", boxShadow: "0 1px 5px #0f172a" }} />)}
    </div> : <p className="small text-secondary mb-0">The teacher has not added an image yet.</p>}
    <small className="text-secondary">{points.length} marker(s) placed · Select the image to add markers.</small>
    <button type="button" className="btn btn-sm btn-outline-secondary align-self-start" disabled={!points.length}
      onClick={() => onChange(points.slice(0, -1))}>Undo last marker</button>
  </div>;
}

function InstantFeedback({ question, answer }: { question: QuizQuestion; answer: QuizAnswer }) {
  const result = scoreQuiz([question], { [question.id]: answer }, 0, true, question.negativeMarking ?? 0).breakdown[0];
  if (result.correct === null) return <p className="small text-info mb-0">Your response has been recorded for teacher review.</p>;
  return (
    <div className={"alert " + (result.correct ? "alert-success" : "alert-danger") + " mt-3 mb-0"} role="status">
      <strong>{result.correct ? "Correct" : "Not quite"}</strong>
      <span className="ms-2">{result.earned} / {result.maximum} points</span>
      {question.explanation && <p className="small mb-0 mt-2">{question.explanation}</p>}
    </div>
  );
}

export function QuizSummary({
  questions,
  answers,
  score,
  elapsedSeconds,
  onClose,
  onRetry,
  attemptsLabel
}: {
  questions: QuizQuestion[];
  answers: QuizAnswerMap;
  score: QuizScore;
  elapsedSeconds: number;
  onClose?: () => void;
  onRetry?: () => void;
  attemptsLabel?: string;
}) {
  return (
    <section className="lms-question-card" aria-labelledby="lms-quiz-results-title">
      <div className="text-center mb-4">
        <span className={"badge rounded-pill " + (score.passed ? "text-bg-success" : "text-bg-danger")}>
          {score.passed ? "Passed" : "Not passed"}
        </span>
        <h2 className="h4 mt-2 mb-1" id="lms-quiz-results-title">Your quiz results</h2>
        <p className="text-secondary mb-2">Passing score: {score.passed ? "achieved" : "not yet achieved"}</p>
        {attemptsLabel && <p className="small text-secondary mb-3">{attemptsLabel}</p>}
        <svg className="lms-result-gauge-svg" viewBox="0 0 120 120" role="img" aria-label={"Quiz score " + score.percentage + " percent"}>
          <circle cx="60" cy="60" r="52" fill="none" stroke="#e2e8f0" strokeWidth="10" />
          <circle cx="60" cy="60" r="52" fill="none" stroke="#3955d5" strokeWidth="10"
            strokeLinecap="round" strokeDasharray={2 * Math.PI * 52}
            strokeDashoffset={2 * Math.PI * 52 * (1 - score.percentage / 100)}
            transform="rotate(-90 60 60)" />
          <text x="60" y="66" textAnchor="middle" fontSize="20" fontWeight="750" fill="#1e293b">{score.percentage}%</text>
        </svg>
        <p className="h5 mt-3 mb-0">{score.earnedPoints} / {score.maximumPoints} points</p>
        {score.manualGradeCount > 0 && <p className="small text-info mt-2">{score.manualGradeCount} response(s) still need teacher grading.</p>}
      </div>
      <div className="row g-2 text-center mb-4">
        <div className="col-6 col-md"><div className="lms-studio-card h-100"><strong>{formatClock(elapsedSeconds)}</strong><small className="d-block text-secondary">Time spent</small></div></div>
        <div className="col-6 col-md"><div className="lms-studio-card h-100"><strong>{score.earnedPoints}</strong><small className="d-block text-secondary">Points earned</small></div></div>
        <div className="col-4 col-md"><div className="lms-studio-card h-100"><strong>{score.correctCount}</strong><small className="d-block text-secondary">Correct</small></div></div>
        <div className="col-4 col-md"><div className="lms-studio-card h-100"><strong>{score.incorrectCount}</strong><small className="d-block text-secondary">Incorrect</small></div></div>
        <div className="col-4 col-md"><div className="lms-studio-card h-100"><strong>{score.skippedCount}</strong><small className="d-block text-secondary">Skipped</small></div></div>
      </div>
      <h3 className="h6 mb-3">Question review</h3>
      <div className="d-grid gap-2">
        {questions.map((question, index) => {
          const item = score.breakdown.find(result => result.questionId === question.id);
          const answer = answers[question.id];
          return <details className="lms-studio-card" key={question.id}>
            <summary className="d-flex align-items-center justify-content-between gap-2">
              <span><strong>Question {index + 1}.</strong> {question.prompt.replace(/\{dash\}/g, "_____").slice(0, 100)}</span>
              <span className="small text-secondary">{item?.earned === null ? "Pending" : (item?.earned ?? 0) + " / " + question.points}</span>
            </summary>
            <div className="small mt-3 d-grid gap-2">
              <p className="mb-0"><strong>Your answer:</strong> {displayAnswer(question, answer)}</p>
              <p className="mb-0"><strong>Correct answer:</strong> {displayCorrectAnswer(question)}</p>
              {question.explanation && <div className="alert alert-info mb-0"><strong>Explanation</strong><p className="mb-0">{question.explanation}</p></div>}
            </div>
          </details>;
        })}
      </div>
      {(onRetry || onClose) && <div className="d-flex flex-wrap justify-content-end gap-2 mt-4">
        {onRetry && <button type="button" className="btn btn-outline-primary" onClick={onRetry}>Retry quiz</button>}
        {onClose && <button type="button" className="btn btn-primary" onClick={onClose}>Close results</button>}
      </div>}
    </section>
  );
}

type ServerFeedback = {
  correct: boolean | null;
  pointsEarned: number | null;
  needsManualGrading: boolean;
  explanation?: string;
};
type ServerSubmission = {
  ok: boolean;
  message: string;
  resultPending: boolean;
  manualQuestionCount: number;
  attempt: {
    scoreRaw: number | null;
    scoreMax: number | null;
    scorePercent: number | null;
    isPassed: boolean | null;
    isLate: boolean;
    status: string;
  };
  resultReview?: LmsQuizResultReviewData | null;
};
type ServerAttemptConfig = {
  attemptId: string;
  attemptNumber: number;
  startedAt: string;
  remainingSeconds: number | null;
  resumeIndex: number;
  preventBacktracking: boolean;
  initialAnswers: QuizAnswerMap;
  onSaveAnswer: (questionId: string, answer: QuizAnswer) => Promise<{ instantFeedback?: ServerFeedback }>;
  onUploadAttachment: (questionId: string, file: File) => Promise<QuizResponseAttachment>;
  onSubmit: () => Promise<ServerSubmission>;
};

function emptyServerAnswer(question: QuizQuestion): QuizAnswer {
  if (question.type === "MULTIPLE_CHOICE" || question.type === "ORDERING" || question.type === "IMAGE_MARKING") return [];
  if (question.type === "MATCHING") return {};
  if (question.type === "ESSAY") return { text: "", attachments: [] };
  return "";
}

export function QuizStudentTemplate({
  title,
  breadcrumb = "Course > Module > Quiz",
  questions,
  settings,
  onExit,
  serverAttempt
}: {
  title: string;
  breadcrumb?: string;
  questions: QuizQuestion[];
  settings: QuizSettings;
  onExit?: () => void;
  serverAttempt?: ServerAttemptConfig;
}) {
  const [attemptNumber, setAttemptNumber] = useState(serverAttempt?.attemptNumber ?? 1);
  const preparedQuestions = useMemo(() => {
    if (serverAttempt) return questions;
    const random = createAttemptRandom(attemptNumber);
    let current = settings.questionPoolSize && settings.questionPoolSize < questions.length
      ? drawQuestionPool(questions, settings.questionPoolSize, random)
      : [...questions];
    if (settings.randomizeQuestions && !settings.questionPoolSize) current = shuffleArray(current, random);
    return settings.shuffleChoices ? current.map(question => shuffleQuizChoices(question, random)) : current;
  }, [serverAttempt, questions, settings.questionPoolSize, settings.randomizeQuestions, settings.shuffleChoices, attemptNumber]);
  const [currentIndex, setCurrentIndex] = useState(serverAttempt?.resumeIndex ?? 0);
  const [answers, setAnswers] = useState<QuizAnswerMap>(serverAttempt?.initialAnswers ?? {});
  const [result, setResult] = useState<QuizScore | null>(null);
  const [serverSubmission, setServerSubmission] = useState<ServerSubmission | null>(null);
  const [serverFeedback, setServerFeedback] = useState<Record<string, ServerFeedback>>({});
  const [serverSaving, setServerSaving] = useState(false);
  const [serverDialog, setServerDialog] = useState<string | null>(null);
  const [hideTimer, setHideTimer] = useState(settings.hideTimer);
  const [remainingSeconds, setRemainingSeconds] = useState(serverAttempt?.remainingSeconds ?? settings.timeLimitSeconds ?? 0);
  const [elapsedSeconds, setElapsedSeconds] = useState(0);
  const startedAt = useRef<number | null>(serverAttempt ? Date.parse(serverAttempt.startedAt) : null);
  const submitRef = useRef<() => void>(() => undefined);
  const highestSavedIndex = useRef(serverAttempt?.resumeIndex ?? 0);
  const answerSaveTimers = useRef(new Map<string, number>());
  const timeExpired = useRef(false);
  const retry = useCallback(() => {
    setAttemptNumber(current => current + 1);
    setAnswers({});
    setCurrentIndex(0);
    setResult(null);
    setElapsedSeconds(0);
    setRemainingSeconds(settings.timeLimitSeconds ?? 0);
    timeExpired.current = false;
    startedAt.current = Date.now();
  }, [settings.timeLimitSeconds]);

  const saveServerAnswer = useCallback(async (questionId: string, answer: QuizAnswer) => {
    if (!serverAttempt) return;
    try {
      const response = await serverAttempt.onSaveAnswer(questionId, answer);
      const questionIndex = preparedQuestions.findIndex(question => question.id === questionId);
      if (questionIndex >= 0) highestSavedIndex.current = Math.max(highestSavedIndex.current, questionIndex);
      if (response.instantFeedback) {
        setServerFeedback(previous => ({ ...previous, [questionId]: response.instantFeedback! }));
      }
    } catch (cause) {
      setServerDialog(cause instanceof Error ? cause.message : "Your answer could not be saved.");
      throw cause;
    }
  }, [serverAttempt, preparedQuestions]);

  const submit = useCallback(async () => {
    setElapsedSeconds(Math.max(0, Math.round((Date.now() - (startedAt.current ?? Date.now())) / 1000)));
    if (!serverAttempt) {
      setResult(scoreQuiz(preparedQuestions, answers, settings.passPercent, settings.partialCredit, settings.defaultNegativeMarking));
      return;
    }
    if (serverSaving || serverSubmission) return;
    setServerSaving(true);
    setServerDialog(null);
    try {
      // Once the timer reaches zero, the server rejects further answer writes.
      // Submit the attempt ID directly; the server grades saved answers and treats
      // unanswered questions as blank.
      const timedOut = timeExpired.current || (settings.timeLimitSeconds !== null && remainingSeconds <= 0);
      answerSaveTimers.current.forEach(timer => window.clearTimeout(timer));
      answerSaveTimers.current.clear();
      if (!timedOut) {
        // A no-backtracking attempt may resume after earlier answers have been saved.
        // Continue from the server checkpoint rather than rewriting earlier indexes.
        const firstIndex = serverAttempt.preventBacktracking ? highestSavedIndex.current : 0;
        for (let index = firstIndex; index < preparedQuestions.length; index += 1) {
          const question = preparedQuestions[index];
          try {
            await saveServerAnswer(question.id, answers[question.id] ?? emptyServerAnswer(question));
          } catch (cause) {
            const message = cause instanceof Error ? cause.message : "";
            if (/time limit has expired/i.test(message)) {
              // The server deadline may be reached before the client timer's next tick.
              // Keep the answers already saved and let the submit endpoint finalize the attempt.
              timeExpired.current = true;
              break;
            }
            throw cause;
          }
        }
      }
      const submitted = await serverAttempt.onSubmit();
      setServerSubmission(submitted);
    } catch {
      // saveServerAnswer has already surfaced the error in the dialog.
    } finally {
      setServerSaving(false);
    }
  }, [serverAttempt, serverSaving, serverSubmission, preparedQuestions, answers, settings.passPercent,
    settings.partialCredit, settings.defaultNegativeMarking, settings.timeLimitSeconds, remainingSeconds, saveServerAnswer]);

  useEffect(() => {
    submitRef.current = () => { void submit(); };
  }, [submit]);

  useEffect(() => () => {
    answerSaveTimers.current.forEach(timer => window.clearTimeout(timer));
    answerSaveTimers.current.clear();
  }, []);

  useEffect(() => {
    if (startedAt.current === null) startedAt.current = Date.now();
    if (result || serverSubmission) return;
    const interval = window.setInterval(() => {
      setElapsedSeconds(Math.max(0, Math.round((Date.now() - (startedAt.current ?? Date.now())) / 1000)));
      if (settings.timeLimitSeconds !== null) {
        setRemainingSeconds(current => {
          if (current <= 1) {
            timeExpired.current = true;
            window.setTimeout(() => submitRef.current(), 0);
            return 0;
          }
          return current - 1;
        });
      }
    }, 1000);
    return () => window.clearInterval(interval);
  }, [result, serverSubmission, settings.timeLimitSeconds]);

  const current = preparedQuestions[currentIndex];
  const clearPendingAnswerSave = (questionId?: string) => {
    if (questionId) {
      const timer = answerSaveTimers.current.get(questionId);
      if (timer !== undefined) window.clearTimeout(timer);
      answerSaveTimers.current.delete(questionId);
      return;
    }
    answerSaveTimers.current.forEach(timer => window.clearTimeout(timer));
    answerSaveTimers.current.clear();
  };

  const updateAnswer = (id: string, answer: QuizAnswer) => {
    setAnswers(previous => ({ ...previous, [id]: answer }));
    if (!serverAttempt) return;
    clearPendingAnswerSave(id);
    const timer = window.setTimeout(() => {
      answerSaveTimers.current.delete(id);
      void saveServerAnswer(id, answer).catch(() => undefined);
    }, 450);
    answerSaveTimers.current.set(id, timer);
  };
  const goToPrevious = async () => {
    if (serverAttempt && current) {
      clearPendingAnswerSave(current.id);
      try { await saveServerAnswer(current.id, answers[current.id] ?? emptyServerAnswer(current)); }
      catch { return; }
    }
    setCurrentIndex(index => Math.max(0, index - 1));
  };
  const goToNext = async () => {
    if (serverAttempt && current) {
      clearPendingAnswerSave(current.id);
      try { await saveServerAnswer(current.id, answers[current.id] ?? emptyServerAnswer(current)); }
      catch { return; }
    }
    setCurrentIndex(index => Math.min(preparedQuestions.length - 1, index + 1));
  };
  const progress = preparedQuestions.length ? ((currentIndex + 1) / preparedQuestions.length) * 100 : 0;
  const answeredCount = preparedQuestions.filter(question => !isEmptyAnswer(answers[question.id])).length;

  if (serverSubmission) {
    return <div className={styles.workspace}>
      <section className="lms-studio-card d-grid gap-3">
        <p className="lms-eyebrow mb-0">QUIZ SUBMISSION</p>
        <h2 className="h4 mb-0">{serverSubmission.resultPending ? "Submitted · Awaiting instructor review" : "Quiz submitted"}</h2>
        <p className="mb-0">{serverSubmission.message}</p>
        {!serverSubmission.resultPending && serverSubmission.attempt.scoreRaw !== null &&
          <div className="d-flex flex-wrap align-items-end gap-3">
            <strong className="display-6">{serverSubmission.attempt.scoreRaw.toFixed(2)} / {(serverSubmission.attempt.scoreMax ?? 0).toFixed(2)}</strong>
            <span className={serverSubmission.attempt.isPassed ? "text-success fw-semibold" : "text-secondary"}>
              {serverSubmission.attempt.isPassed ? "Passed" : "Below pass mark"}
            </span>
          </div>}
        {serverSubmission.attempt.isLate && <p className="small text-warning mb-0">This attempt was submitted after the server-calculated time limit.</p>}
        {serverSubmission.resultReview && <LmsQuizResultReview
          title={title}
          result={serverSubmission.resultReview}
          onClose={onExit}
        />}
        {!serverSubmission.resultReview && <div className="d-flex justify-content-end">
          {onExit && <button type="button" className="btn btn-primary" onClick={onExit}>Return to activities</button>}
        </div>}
      </section>
    </div>;
  }

  if (result) {
    return <div className={styles.workspace}>
      <QuizSummary questions={preparedQuestions} answers={answers} score={result} elapsedSeconds={elapsedSeconds}
        onClose={onExit} onRetry={attemptNumber < settings.maxAttempts ? retry : undefined}
        attemptsLabel={"Attempt " + attemptNumber + " of " + settings.maxAttempts} />
    </div>;
  }

  if (!preparedQuestions.length) return <div className={styles.workspace}><div className="alert alert-warning">This quiz does not have any questions yet.</div></div>;

  const questionCard = (question: QuizQuestion, index: number) => {
    const answer = answers[question.id];
    return (
      <article className="lms-question-card" key={question.id} aria-labelledby={"lms-question-" + question.id}>
        <div className="d-flex justify-content-between align-items-start gap-3 mb-3">
          <div>
            <p className="lms-eyebrow mb-1">QUESTION {index + 1}</p>
            <h2 className="h5 mb-0" id={"lms-question-" + question.id}>{question.prompt.replace(/\{dash\}/g, "_____")}</h2>
          </div>
          <span className="badge text-bg-light border text-dark text-nowrap">{question.points.toFixed(1)} pts</span>
        </div>
        {question.media?.kind === "IMAGE" && (
          <>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={question.media.url} alt={question.media.alt ?? "Question illustration"} style={{ width: "100%", maxWidth: 700, maxHeight: 430, objectFit: "contain", borderRadius: 12, marginBottom: 16 }} />
          </>
        )}
        {question.media?.kind === "AUDIO" && <audio controls src={question.media.url} className="w-100 mb-3">Your browser does not support audio.</audio>}
        {question.media?.kind === "VIDEO" && <video controls src={question.media.url} className="w-100 mb-3" style={{ maxHeight: 430, borderRadius: 12 }}>Your browser does not support video.</video>}
        <QuestionInput question={question} value={answer}
          onChange={value => updateAnswer(question.id, value)}
          onUploadAttachment={serverAttempt?.onUploadAttachment} />
        {serverAttempt && serverFeedback[question.id] && <div className={`alert ${serverFeedback[question.id].correct === null ? "alert-info" : serverFeedback[question.id].correct ? "alert-success" : "alert-danger"} mt-3 mb-0`} role="status">
          <strong>{serverFeedback[question.id].needsManualGrading ? "Recorded for teacher review" : serverFeedback[question.id].correct ? "Correct" : "Not quite"}</strong>
          {serverFeedback[question.id].pointsEarned !== null && <span className="ms-2">{serverFeedback[question.id].pointsEarned} points earned</span>}
          {serverFeedback[question.id].explanation && <p className="small mb-0 mt-2">{serverFeedback[question.id].explanation}</p>}
        </div>}
        {!serverAttempt && settings.feedbackMode === "INSTANT_REVEAL" && !isEmptyAnswer(answer) && <InstantFeedback question={question} answer={answer!} />}
      </article>
    );
  };

  return (
    <div className={styles.workspace}>
      <div className="lms-quiz-topbar">
        <div className="min-width-0">
          <p className="small text-secondary mb-0">{breadcrumb}</p>
          <strong className="d-block text-truncate">{title}</strong>
        </div>
        <div className="lms-quiz-topbar-progress">
          <div className="d-flex justify-content-between small mb-1">
            <span>Question {currentIndex + 1} of {preparedQuestions.length}</span>
            <span>{answeredCount} answered</span>
          </div>
          <div className="lms-progress-track" role="progressbar" aria-valuenow={Math.round(progress)} aria-valuemin={0} aria-valuemax={100} aria-label="Quiz progress">
            <div className="lms-progress-fill" style={{ width: progress + "%" }} />
          </div>
        </div>
        <div className="d-flex align-items-center gap-2 justify-content-end">
          {settings.timeLimitSeconds !== null && <QuizTimer seconds={remainingSeconds} hidden={hideTimer} />}
          {settings.timeLimitSeconds !== null && <button type="button" className="btn btn-sm btn-link text-decoration-none px-1"
            aria-pressed={hideTimer} onClick={() => setHideTimer(value => !value)}>{hideTimer ? "Show timer" : "Hide timer"}</button>}
          {onExit && <button type="button" className="btn btn-sm btn-outline-secondary" onClick={onExit}>Close</button>}
        </div>
      </div>
      <main className="container py-2">
        <div className="d-flex justify-content-between align-items-center gap-2 flex-wrap pt-3">
          <span className="small text-secondary">Choose the best answer for each question.</span>
          <span className="small text-secondary">{answeredCount} of {preparedQuestions.length} completed</span>
        </div>
        {settings.displayMode === "FULL_PAGE"
          ? <div>{preparedQuestions.map((question, index) => questionCard(question, index))}</div>
          : current && questionCard(current, currentIndex)}
        <div className="lms-bottom-bar">
          {settings.displayMode === "SINGLE" && settings.allowBacktracking && currentIndex > 0
            ? <button type="button" className="btn btn-outline-secondary" onClick={() => void goToPrevious()} disabled={serverSaving}>Previous</button>
            : <span />}
          <span className="small text-secondary">{answeredCount}/{preparedQuestions.length} answered</span>
          {settings.displayMode === "SINGLE" && currentIndex < preparedQuestions.length - 1
            ? <button type="button" className="btn btn-primary" onClick={() => void goToNext()} disabled={serverSaving}>Next question →</button>
            : <button type="button" className="btn btn-primary" onClick={() => void submit()} disabled={serverSaving}>
              {serverSaving ? "Saving and submitting…" : "Submit quiz"}
            </button>}
        </div>
      </main>
      <FeedbackDialog open={Boolean(serverDialog)} variant="error" title="Quiz answer could not be saved"
        message={serverDialog ?? ""} onClose={() => setServerDialog(null)} />
    </div>
  );
}
