"use client";

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import type { FormEvent } from "react";
import type { JsonValue, LiveQuizAnswerStatus, PendingLiveQuizAnswer } from "@/lib/live-quiz/contracts";
import LiveQuizFeedbackForm from "@/components/lms/LiveQuizFeedbackForm";
import LiveQuizFeedbackSummary from "@/components/lms/LiveQuizFeedbackSummary";
import {
  acknowledgeLiveQuizAnswer,
  getPendingLiveQuizAnswers,
  queueLiveQuizAnswer
} from "@/lib/live-quiz/offline-answer-queue";

type SessionStatus = "WAITING" | "IN_PROGRESS" | "PAUSED" | "COMPLETED" | "CANCELLED";

const STUDENT_LIVE_QUIZ_PIN_STORAGE_KEY = "saga-live-quiz-student-pin";
const STUDENT_LIVE_QUIZ_PIN_EVENT = "saga-live-quiz-student-pin-change";

function subscribeToStudentLiveQuizPin(onStoreChange: () => void) {
  if (typeof window === "undefined") return () => {};
  const listener = () => onStoreChange();
  window.addEventListener(STUDENT_LIVE_QUIZ_PIN_EVENT, listener);
  return () => window.removeEventListener(STUDENT_LIVE_QUIZ_PIN_EVENT, listener);
}

function getStudentLiveQuizPinSnapshot(): string {
  if (typeof window === "undefined") return "";
  try {
    const storedPin = window.sessionStorage.getItem(STUDENT_LIVE_QUIZ_PIN_STORAGE_KEY);
    return storedPin && /^\d{6}$/.test(storedPin) ? storedPin : "";
  } catch {
    return "";
  }
}

function getServerStudentLiveQuizPinSnapshot(): string {
  return "";
}

function setSavedStudentLiveQuizPin(pin: string | null) {
  if (typeof window === "undefined") return;
  try {
    if (pin && /^\d{6}$/.test(pin)) {
      window.sessionStorage.setItem(STUDENT_LIVE_QUIZ_PIN_STORAGE_KEY, pin);
    } else {
      window.sessionStorage.removeItem(STUDENT_LIVE_QUIZ_PIN_STORAGE_KEY);
    }
    window.dispatchEvent(new Event(STUDENT_LIVE_QUIZ_PIN_EVENT));
  } catch {
    // Browser storage may be unavailable; the live session remains usable.
  }
}

type LiveQuestion = {
  id: string;
  questionType: string;
  prompt: string;
  points: number;
  config: {
    options?: Array<{ id: string; label: string; imageUrl?: string }>;
    media?: { kind: "IMAGE" | "AUDIO" | "VIDEO"; url: string; alt?: string };
  };
};

type HostSession = {
  id: string;
  status: SessionStatus;
  mode: "STANDARD" | "RESILIENT";
  gracePeriodSeconds: number;
  questionCount: number;
  createdAt: string;
  currentQuestionIndex?: number;
  currentQuestionEndsAt?: string | null;
  currentQuestion?: LiveQuestion | null;
  eventSequence?: number;
  serverNow?: string;
  questionSeconds?: number;
};

type StudentSession = {
  id: string;
  status: SessionStatus;
  mode: "STANDARD" | "RESILIENT";
  questionCount: number;
  currentQuestionIndex: number;
  currentQuestionStartedAt: string | null;
  currentQuestionEndsAt: string | null;
  gracePeriodSeconds: number;
  eventSequence: number;
  serverNow: string;
  class: {
    id: string;
    code: string;
    title: string;
    term: string;
    academicYear: string;
    teacherName: string;
  };
  participantCount: number;
  currentQuestion: LiveQuestion | null;
};

type LiveEvent = {
  sequence: number;
  type: string;
  payload: Record<string, unknown>;
};

type EventResponse = {
  session: {
    id: string;
    status: SessionStatus;
    currentQuestionIndex: number;
    eventSequence: number;
    participantCount: number;
    connectedParticipantCount: number;
  };
  events: LiveEvent[];
  nextAfterSequence: number;
  hasMore: boolean;
  serverNow: string;
};

type LeaderboardEntry = {
  rank: number;
  label: string;
  gamePoints: number;
  correctCount: number;
  answerCount: number;
  connected: boolean;
};

type LeaderboardResponse = {
  leaderboard: LeaderboardEntry[];
  self: { rank: number; gamePoints: number; correctCount: number; answerCount: number } | null;
  selfRank: number | null;
  totalParticipants: number;
  hasMore: boolean;
  updatedAt: string;
};

type AnswerReceipt = {
  idempotencyKey: string;
  questionKey: string;
  status: LiveQuizAnswerStatus;
  receivedAt: string;
  gamePoints: number;
  speedBonusPoints: number;
  eventSequence: number;
  alreadyReceived: boolean;
};

function subscribeOnlineStatus(onChange: () => void) {
  window.addEventListener("online", onChange);
  window.addEventListener("offline", onChange);
  return () => {
    window.removeEventListener("online", onChange);
    window.removeEventListener("offline", onChange);
  };
}

function getOnlineStatusSnapshot() {
  return navigator.onLine;
}

function getOnlineStatusServerSnapshot() {
  return true;
}

async function requestJson<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, {
    ...init,
    cache: "no-store",
    headers: {
      "Content-Type": "application/json",
      ...(init?.headers ?? {})
    }
  });
  const payload = await response.json().catch(() => null) as { error?: unknown } | null;
  if (!response.ok) {
    const message = payload && typeof payload.error === "string"
      ? payload.error
      : "SAGA could not complete this Live Quiz request.";
    const failure = new Error(message) as Error & { status?: number };
    failure.status = response.status;
    throw failure;
  }
  return payload as T;
}

function isRetryableStatus(status?: number) {
  return status === undefined || status === 423 || status === 429 || status >= 500;
}

function questionFromPayload(value: unknown): LiveQuestion | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const row = value as Record<string, unknown>;
  if (typeof row.id !== "string" || typeof row.prompt !== "string" ||
      typeof row.questionType !== "string" || !row.config ||
      typeof row.config !== "object" || Array.isArray(row.config)) return null;
  const config = row.config as Record<string, unknown>;
  const options = Array.isArray(config.options)
    ? config.options.filter((item): item is { id: string; label: string; imageUrl?: string } =>
        Boolean(item && typeof item === "object" &&
          typeof (item as Record<string, unknown>).id === "string" &&
          typeof (item as Record<string, unknown>).label === "string"))
    : undefined;
  return {
    id: row.id,
    questionType: row.questionType,
    prompt: row.prompt,
    points: typeof row.points === "number" ? row.points : 0,
    config: {
      options,
      media: config.media && typeof config.media === "object"
        ? config.media as LiveQuestion["config"]["media"]
        : undefined
    }
  };
}

function statusLabel(status: SessionStatus) {
  switch (status) {
    case "WAITING": return "Waiting for teacher";
    case "IN_PROGRESS": return "Live";
    case "PAUSED": return "Paused by teacher";
    case "COMPLETED": return "Completed";
    case "CANCELLED": return "Cancelled";
  }
}

function eventText(type: string) {
  switch (type) {
    case "ACCEPTED": return "Answer received by SAGA";
    case "ACCEPTED_GRACE": return "Answer received during the connection grace period";
    case "LATE_REJECTED": return "Answer arrived after the allowed time";
    default: return type;
  }
}

export function LiveQuizHostLauncher(props: { quizId: string; disabled?: boolean }) {
  if (process.env.NEXT_PUBLIC_SAGA_LIVE_QUIZ_UI_ENABLED !== "true") return null;
  return <LiveQuizHostLauncherEnabled {...props} />;
}

function LiveQuizHostLauncherEnabled({ quizId, disabled = false }: { quizId: string; disabled?: boolean }) {
  const [questionSeconds, setQuestionSeconds] = useState(20);
  const [graceSeconds, setGraceSeconds] = useState(15);
  const [speedBonus, setSpeedBonus] = useState(false);
  const [session, setSession] = useState<HostSession | null>(null);
  const [joinCode, setJoinCode] = useState("");
  const [participantCount, setParticipantCount] = useState(0);
  const [connectedParticipantCount, setConnectedParticipantCount] = useState(0);
  const [acceptedAnswerCount, setAcceptedAnswerCount] = useState(0);
  const [leaderboard, setLeaderboard] = useState<LeaderboardEntry[]>([]);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [clockNow, setClockNow] = useState(0);
  const [serverOffsetMs, setServerOffsetMs] = useState(0);
  const sequenceRef = useRef(1);
  const pollingRef = useRef(false);
  const hostSessionRef = useRef<HostSession | null>(null);
  const hostStorageKey = `saga-live-quiz-host:${quizId}`;

  useEffect(() => {
    let cancelled = false;
    const restore = async () => {
      let stored: { sessionId: string; joinCode: string } | null = null;
      try {
        const raw = window.sessionStorage.getItem(hostStorageKey);
        if (raw) {
          const parsed = JSON.parse(raw) as Record<string, unknown>;
          if (typeof parsed.sessionId === "string" && typeof parsed.joinCode === "string" && /^\d{6}$/.test(parsed.joinCode)) {
            stored = { sessionId: parsed.sessionId, joinCode: parsed.joinCode };
          } else {
            window.sessionStorage.removeItem(hostStorageKey);
          }
        }
      } catch {
        setMessage("This browser could not read the tab's saved Live Quiz PIN. You can still recover the session controls.");
      }

      try {
        const result = await requestJson<{ session: HostSession | null }>(
          `/api/lms/quizzes/${encodeURIComponent(quizId)}/live-sessions`
        );
        if (cancelled) return;
        if (!result.session) {
          try { window.sessionStorage.removeItem(hostStorageKey); } catch {}
          return;
        }
        setSession(result.session);
        setJoinCode(stored?.sessionId === result.session.id ? stored.joinCode : "");
        setParticipantCount(0);
        setAcceptedAnswerCount(0);
        sequenceRef.current = result.session.eventSequence ?? 1;
        if (result.session.serverNow) {
          setServerOffsetMs(Date.parse(result.session.serverNow) - Date.now());
        }
        const isFinishedSession = result.session.status === "COMPLETED" || result.session.status === "CANCELLED";
        if (isFinishedSession) {
          setMessage("Finished Live Quiz session restored. You can review the class feedback.");
        } else if (stored?.sessionId === result.session.id) {
          setMessage("Active Live Quiz session restored in this tab.");
        } else {
          setMessage("Active session restored. Its one-time PIN was not saved in this tab; existing students can continue, but new students cannot join with a recovered PIN.");
        }
      } catch (cause) {
        if (!cancelled) setMessage(cause instanceof Error ? cause.message : "Could not restore the active Live Quiz session.");
      }
    };
    void restore();
    return () => { cancelled = true; };
  }, [hostStorageKey, quizId]);

  useEffect(() => {
    hostSessionRef.current = session;
  }, [session]);

  const pollEvents = useCallback(async () => {
    const activeSession = hostSessionRef.current;
    if (!activeSession?.id || pollingRef.current || !["WAITING", "IN_PROGRESS", "PAUSED"].includes(activeSession.status)) return;
    pollingRef.current = true;
    try {
      let hasMore = true;
      let pages = 0;
      while (hasMore && pages < 4) {
        const data = await requestJson<EventResponse>(
          `/api/lms/live-quiz/sessions/${encodeURIComponent(activeSession.id)}/events?after=${sequenceRef.current}&limit=100`
        );
        setServerOffsetMs(Date.parse(data.serverNow) - Date.now());
        setParticipantCount(data.session.participantCount);
        setConnectedParticipantCount(data.session.connectedParticipantCount);
        for (const event of data.events) {
          sequenceRef.current = Math.max(sequenceRef.current, event.sequence);
          const payload = event.payload ?? {};
          if (event.type === "PARTICIPANT_JOINED" || event.type === "PARTICIPANT_RECONNECTED" || event.type === "PARTICIPANT_COUNT") {
            if (typeof payload.participantCount === "number") setParticipantCount(payload.participantCount);
            if (typeof payload.connectedParticipantCount === "number") setConnectedParticipantCount(payload.connectedParticipantCount);
          } else if (event.type === "ANSWER_COUNT" && typeof payload.acceptedCount === "number" &&
              payload.questionIndex === hostSessionRef.current?.currentQuestionIndex) {
            setAcceptedAnswerCount(payload.acceptedCount);
          } else if (event.type === "SESSION_STARTED") {
            setSession(current => current ? { ...current, status: "IN_PROGRESS" } : current);
          } else if (event.type === "QUESTION_OPENED") {
            const question = questionFromPayload(payload.question);
            setSession(current => current ? {
              ...current,
              status: "IN_PROGRESS",
              currentQuestionIndex: typeof payload.questionIndex === "number" ? payload.questionIndex : current.currentQuestionIndex,
              currentQuestionEndsAt: typeof payload.deadlineAt === "string" ? payload.deadlineAt : null,
              currentQuestion: question
            } : current);
            setAcceptedAnswerCount(0);
          } else if (event.type === "SESSION_PAUSED") {
            setSession(current => current ? { ...current, status: "PAUSED" } : current);
          } else if (event.type === "SESSION_RESUMED") {
            setSession(current => current ? {
              ...current,
              status: "IN_PROGRESS",
              currentQuestionEndsAt: typeof payload.deadlineAt === "string" ? payload.deadlineAt : current.currentQuestionEndsAt,
              currentQuestion: questionFromPayload(payload.question) ?? current.currentQuestion
            } : current);
          } else if (event.type === "SESSION_COMPLETED") {
            setSession(current => current ? { ...current, status: "COMPLETED", currentQuestionEndsAt: null } : current);
            setJoinCode("");
            try { window.sessionStorage.removeItem(hostStorageKey); } catch {}
          } else if (event.type === "SESSION_CANCELLED") {
            setSession(current => current ? { ...current, status: "CANCELLED", currentQuestionEndsAt: null } : current);
            setJoinCode("");
            try { window.sessionStorage.removeItem(hostStorageKey); } catch {}
          }
        }
        hasMore = data.hasMore;
        if (data.events.length === 0) hasMore = false;
        pages += 1;
        if (data.session.eventSequence > sequenceRef.current && !hasMore) {
          sequenceRef.current = Math.max(sequenceRef.current, data.nextAfterSequence);
        }
      }
    } catch (cause) {
      setMessage(cause instanceof Error ? cause.message : "The live session is temporarily unable to sync.");
    } finally {
      pollingRef.current = false;
    }
  }, [hostStorageKey]);

  useEffect(() => {
    if (!session?.id || !["WAITING", "IN_PROGRESS", "PAUSED"].includes(session.status)) return;
    void pollEvents();
    const source = new EventSource(
      `/api/lms/live-quiz/sessions/${encodeURIComponent(session.id)}/events?after=${sequenceRef.current}`
    );
    source.onmessage = () => { void pollEvents(); };
    // The durable JSON replay endpoint remains a low-frequency safety net if streaming is blocked.
    const fallback = window.setInterval(() => { void pollEvents(); }, 15_000);
    const onOnline = () => { void pollEvents(); };
    window.addEventListener("online", onOnline);
    return () => {
      source.close();
      window.clearInterval(fallback);
      window.removeEventListener("online", onOnline);
    };
  }, [pollEvents, session?.id, session?.status]);

  useEffect(() => {
    if (!session?.currentQuestionEndsAt || session.status !== "IN_PROGRESS") return;
    const handle = window.setInterval(() => setClockNow(Date.now()), 500);
    return () => window.clearInterval(handle);
  }, [session?.currentQuestionEndsAt, session?.status]);

  const secondsLeft = session?.currentQuestionEndsAt && clockNow > 0
    ? Math.max(0, Math.ceil((Date.parse(session.currentQuestionEndsAt) - (clockNow + serverOffsetMs)) / 1000))
    : null;

  const refreshLeaderboard = useCallback(async (sessionId: string) => {
    try {
      const data = await requestJson<LeaderboardResponse>(
        `/api/lms/live-quiz/sessions/${encodeURIComponent(sessionId)}/leaderboard`
      );
      setLeaderboard(data.leaderboard);
    } catch {
      // Leaderboard refresh is supplemental; do not interrupt host controls or session playback.
    }
  }, []);

  useEffect(() => {
    if (!session?.id) return;
    const refresh = () => void refreshLeaderboard(session.id);
    refresh();
    const active = ["WAITING", "IN_PROGRESS", "PAUSED"].includes(session.status);
    const handle = active ? window.setInterval(refresh, 5000) : null;
    return () => {
      if (handle !== null) window.clearInterval(handle);
    };
  }, [refreshLeaderboard, session?.id, session?.status]);

  const createSession = async () => {
    setBusy(true);
    setMessage("");
    try {
      const result = await requestJson<{ session: HostSession; joinCode: string }>(
        `/api/lms/quizzes/${encodeURIComponent(quizId)}/live-sessions`,
        {
          method: "POST",
          body: JSON.stringify({
            mode: "RESILIENT",
            questionSeconds,
            gracePeriodSeconds: graceSeconds,
            speedBonusEnabled: speedBonus,
            maxSpeedBonusPoints: speedBonus ? 50 : 0
          })
        }
      );
      setSession(result.session);
      setJoinCode(result.joinCode);
      try {
        window.sessionStorage.setItem(hostStorageKey, JSON.stringify({
          sessionId: result.session.id,
          joinCode: result.joinCode
        }));
      } catch {
        setMessage("The session started, but this browser could not retain the one-time PIN across a refresh. Keep the PIN displayed here.");
      }
      setParticipantCount(0);
      setConnectedParticipantCount(0);
      setAcceptedAnswerCount(0);
      sequenceRef.current = result.session.eventSequence ?? 1;
    } catch (cause) {
      setMessage(cause instanceof Error ? cause.message : "Could not create the Live Quiz session.");
    } finally {
      setBusy(false);
    }
  };

  const control = async (action: "start" | "pause" | "resume" | "advance" | "close" | "cancel") => {
    if (!session) return;
    setBusy(true);
    setMessage("");
    try {
      const result = await requestJson<{ session: HostSession & { serverNow: string; eventSequence: number } }>(
        `/api/lms/live-quiz/sessions/${encodeURIComponent(session.id)}/control`,
        { method: "POST", body: JSON.stringify({ action }) }
      );
      setServerOffsetMs(Date.parse(result.session.serverNow) - Date.now());
      setSession(current => current ? { ...current, ...result.session } : current);
      if (action === "advance") setAcceptedAnswerCount(0);
      void refreshLeaderboard(session.id);
      if (result.session.status === "COMPLETED" || result.session.status === "CANCELLED") {
        setJoinCode("");
        try { window.sessionStorage.removeItem(hostStorageKey); } catch {}
      }
      // Keep the replay cursor where it is; polling will consume every control event in sequence.
    } catch (cause) {
      setMessage(cause instanceof Error ? cause.message : "Could not update the session.");
    } finally {
      setBusy(false);
    }
  };

  const copyPin = async () => {
    try {
      await navigator.clipboard.writeText(joinCode);
      setMessage("The six-digit join PIN was copied.");
    } catch {
      setMessage("Copy is unavailable in this browser. Students can enter the displayed PIN manually.");
    }
  };

  return <section className="border rounded p-3 mt-2 d-grid gap-2" aria-label="Live Quiz host controls">
    <div className="d-flex flex-wrap align-items-center justify-content-between gap-2">
      <div>
        <strong className="d-block">Live Quiz</strong>
        <small className="text-secondary">A separate game session using this LMS quiz</small>
      </div>
      {session && <span className={`badge ${session.status === "IN_PROGRESS" ? "text-bg-success" : "text-bg-secondary"}`}>{statusLabel(session.status)}</span>}
    </div>

    {!session ? <>
      <div className="row g-2">
        <div className="col-6 col-md-3">
          <label className="form-label small mb-1">Seconds per question</label>
          <input className="form-control form-control-sm" type="number" min={5} max={300} value={questionSeconds}
            disabled={disabled || busy} onChange={event => setQuestionSeconds(Math.max(5, Math.min(300, Number(event.target.value) || 5)))} />
        </div>
        <div className="col-6 col-md-3">
          <label className="form-label small mb-1">Connection grace (sec)</label>
          <input className="form-control form-control-sm" type="number" min={0} max={90} value={graceSeconds}
            disabled={disabled || busy} onChange={event => setGraceSeconds(Math.max(0, Math.min(90, Number(event.target.value) || 0)))} />
        </div>
        <div className="col-12 col-md-6 d-flex align-items-end">
          <label className="form-check mb-2">
            <input className="form-check-input" type="checkbox" checked={speedBonus} disabled={disabled || busy}
              onChange={event => setSpeedBonus(event.target.checked)} />
            <span className="form-check-label small">Enable speed bonus (game points only)</span>
          </label>
        </div>
      </div>
      <div className="small text-secondary">Only Single Choice, Multiple Choice, True/False, and Image Choice questions can be hosted in this first player version.</div>
      <button type="button" className="btn btn-outline-primary btn-sm align-self-start" disabled={disabled || busy} onClick={() => void createSession()}>
        {busy ? "Creating session…" : "Host live session"}
      </button>
    </> : <>
      {joinCode && <div className="rounded border p-3 text-center bg-body-tertiary">
        <div className="small text-secondary mb-1">Share this six-digit PIN with your class</div>
        <div className="display-5 fw-bold font-monospace" aria-label={`Join PIN ${joinCode}`}>{joinCode}</div>
        <button type="button" className="btn btn-sm btn-outline-secondary mt-2" onClick={() => void copyPin()}>Copy PIN</button>
      </div>}
      <div className="d-flex flex-wrap gap-3 small">
        <span><strong>{connectedParticipantCount}</strong> connected · {participantCount} joined</span>
        <span><strong>{acceptedAnswerCount}</strong> answer(s) received for this question</span>
        <span>Question {session.currentQuestionIndex !== undefined && session.currentQuestionIndex >= 0 ? session.currentQuestionIndex + 1 : 0} / {session.questionCount}</span>
      </div>
      {leaderboard.length > 0 && <div className="border rounded p-3" aria-label="Live Quiz leaderboard">
        <div className="d-flex justify-content-between align-items-center gap-2 mb-2">
          <strong>Leaderboard</strong>
          <small className="text-secondary">Game points only</small>
        </div>
        <ol className="list-group list-group-numbered">
          {leaderboard.slice(0, 10).map(entry => <li key={entry.rank} className="list-group-item d-flex justify-content-between align-items-center gap-2">
            <span className="min-width-0">
              <strong>{entry.label}</strong>
              <small className="d-block text-secondary">{entry.correctCount} correct · {entry.answerCount} answers · {entry.connected ? "Connected" : "Away"}</small>
            </span>
            <span className="fw-semibold text-nowrap">{entry.gamePoints} pts</span>
          </li>)}
        </ol>
        {participantCount > 10 && <small className="text-secondary d-block mt-2">Showing the top 10 of {participantCount} joined players.</small>}
      </div>}
      {session.currentQuestion && <div className="border rounded p-3">
        <div className="small text-secondary mb-2">Current question · {session.currentQuestion.questionType.replace(/_/g, " ")}</div>
        <strong>{session.currentQuestion.prompt}</strong>
        {session.currentQuestion.config.options?.map(option => <div key={option.id} className="small mt-2">• {option.label}</div>)}
        {session.status === "IN_PROGRESS" && <div className="fw-semibold mt-2">Time remaining: {secondsLeft ?? "—"} sec</div>}
      </div>}
      {session.status === "WAITING" && <div className="d-flex flex-wrap gap-2">
        <button type="button" className="btn btn-sm btn-primary" disabled={busy || disabled} onClick={() => void control("start")}>Start quiz</button>
        <button type="button" className="btn btn-sm btn-outline-danger" disabled={busy || disabled} onClick={() => void control("cancel")}>Cancel session</button>
      </div>}
      {session.status === "IN_PROGRESS" && <div className="d-flex flex-wrap gap-2">
        <button type="button" className="btn btn-sm btn-outline-secondary" disabled={busy} onClick={() => void control("pause")}>Pause</button>
        <button type="button" className="btn btn-sm btn-primary" disabled={busy} onClick={() => void control("advance")}>Next question</button>
        <button type="button" className="btn btn-sm btn-outline-danger" disabled={busy} onClick={() => void control("close")}>End quiz</button>
      </div>}
      {session.status === "PAUSED" && <div className="d-flex flex-wrap gap-2">
        <button type="button" className="btn btn-sm btn-primary" disabled={busy} onClick={() => void control("resume")}>Resume</button>
        <button type="button" className="btn btn-sm btn-outline-primary" disabled={busy} onClick={() => void control("advance")}>Next question</button>
        <button type="button" className="btn btn-sm btn-outline-danger" disabled={busy} onClick={() => void control("close")}>End quiz</button>
      </div>}
      {(session.status === "COMPLETED" || session.status === "CANCELLED") && <button type="button" className="btn btn-sm btn-outline-secondary align-self-start"
        onClick={() => { setSession(null); setJoinCode(""); setParticipantCount(0); setConnectedParticipantCount(0); setAcceptedAnswerCount(0); setLeaderboard([]); try { window.sessionStorage.removeItem(hostStorageKey); } catch {} }}>
        Close host panel
      </button>}
    </>}

    {session && (session.status === "COMPLETED" || session.status === "CANCELLED") && <><LiveQuizFeedbackForm sessionId={session.id} /><LiveQuizFeedbackSummary sessionId={session.id} /></>}
    {session && (session.status === "COMPLETED" || session.status === "CANCELLED") && <LiveQuizFeedbackForm sessionId={session.id} />}
    {message && <p className="small mb-0" role="status">{message}</p>}
  </section>;
}

export function LiveQuizStudentPanel(props: { disabled?: boolean }) {
  if (process.env.NEXT_PUBLIC_SAGA_LIVE_QUIZ_UI_ENABLED !== "true") return null;
  return <LiveQuizStudentPanelEnabled {...props} />;
}

function LiveQuizStudentPanelEnabled({ disabled = false }: { disabled?: boolean }) {
  const storedJoinCode = useSyncExternalStore(
    subscribeToStudentLiveQuizPin,
    getStudentLiveQuizPinSnapshot,
    getServerStudentLiveQuizPinSnapshot
  );
  const [joinCodeOverride, setJoinCodeOverride] = useState<string | null>(null);
  const joinCode = joinCodeOverride ?? storedJoinCode;
  const [session, setSession] = useState<StudentSession | null>(null);
  const [selectedAnswer, setSelectedAnswer] = useState<string | string[] | null>(null);
  const [answerState, setAnswerState] = useState<"idle" | "queued" | "sending" | "confirmed" | "rejected">("idle");
  const [receipt, setReceipt] = useState<AnswerReceipt | null>(null);
  const [leaderboard, setLeaderboard] = useState<LeaderboardEntry[]>([]);
  const [selfRank, setSelfRank] = useState<number | null>(null);
  const [selfGamePoints, setSelfGamePoints] = useState(0);
  const [message, setMessage] = useState("");
  const isOnline = useSyncExternalStore(subscribeOnlineStatus, getOnlineStatusSnapshot, getOnlineStatusServerSnapshot);
  const [clockNow, setClockNow] = useState(0);
  const [serverOffsetMs, setServerOffsetMs] = useState(0);
  const [joining, setJoining] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const sequenceRef = useRef(0);
  const pollingRef = useRef(false);
  const syncingRef = useRef(false);

  const syncPending = useCallback(async (sessionId: string, currentQuestionId?: string) => {
    if (syncingRef.current || !navigator.onLine) return;
    syncingRef.current = true;
    try {
      const pending = await getPendingLiveQuizAnswers(sessionId);
      for (const item of pending) {
        const isCurrentQuestion = currentQuestionId === item.questionKey;
        if (isCurrentQuestion) setAnswerState("sending");
        try {
          const result = await requestJson<{ receipt: AnswerReceipt }>(
            `/api/lms/live-quiz/sessions/${encodeURIComponent(sessionId)}/answers`,
            {
              method: "POST",
              body: JSON.stringify({
                questionKey: item.questionKey,
                idempotencyKey: item.idempotencyKey,
                answer: item.answer,
                clientQueuedAt: item.queuedAt
              })
            }
          );
          await acknowledgeLiveQuizAnswer(item.idempotencyKey);
          if (isCurrentQuestion) {
            setReceipt(result.receipt);
            setAnswerState(result.receipt.status === "LATE_REJECTED" ? "rejected" : "confirmed");
            setMessage(eventText(result.receipt.status));
          }
        } catch (cause) {
          const status = cause && typeof cause === "object" ? (cause as { status?: number }).status : undefined;
          if (isRetryableStatus(status)) {
            if (isCurrentQuestion) {
              setAnswerState("queued");
              setMessage("Saved on this device — waiting to sync. SAGA has not confirmed receipt yet.");
            }
            break;
          }
          await acknowledgeLiveQuizAnswer(item.idempotencyKey);
          if (isCurrentQuestion) {
            setAnswerState("rejected");
            setMessage(cause instanceof Error ? cause.message : "SAGA could not accept this answer.");
          }
        }
      }

      const remaining = await getPendingLiveQuizAnswers(sessionId);
      const currentStillQueued = currentQuestionId
        ? remaining.some(item => item.questionKey === currentQuestionId)
        : false;
      if (currentStillQueued) {
        setAnswerState(current => current === "confirmed" || current === "rejected" ? current : "queued");
        setMessage(current => current || "Saved on this device — waiting to sync. SAGA has not confirmed receipt yet.");
      } else {
        setAnswerState(current => current === "sending" || current === "queued" ? "idle" : current);
      }
    } catch {
      setAnswerState(current => current === "confirmed" || current === "rejected" ? current : "queued");
      setMessage("Offline answer storage is not available. Reconnect and try again before leaving this page.");
    } finally {
      syncingRef.current = false;
    }
  }, []);

  const pollEvents = useCallback(async (sessionId: string) => {
    if (pollingRef.current) return;
    pollingRef.current = true;
    try {
      let hasMore = true;
      let pages = 0;
      while (hasMore && pages < 4) {
        const data = await requestJson<EventResponse>(
          `/api/lms/live-quiz/sessions/${encodeURIComponent(sessionId)}/events?after=${sequenceRef.current}&limit=100`
        );
        setServerOffsetMs(Date.parse(data.serverNow) - Date.now());
        setSession(current => current ? {
          ...current,
          status: data.session.status,
          currentQuestionIndex: data.session.currentQuestionIndex,
          eventSequence: data.session.eventSequence
        } : current);
        for (const event of data.events) {
          sequenceRef.current = Math.max(sequenceRef.current, event.sequence);
          const payload = event.payload ?? {};
          if (event.type === "SESSION_STARTED") {
            setSession(current => current ? { ...current, status: "IN_PROGRESS" } : current);
          } else if (event.type === "QUESTION_OPENED") {
            const nextQuestion = questionFromPayload(payload.question);
            setSession(current => current ? {
              ...current,
              status: "IN_PROGRESS",
              currentQuestionIndex: typeof payload.questionIndex === "number" ? payload.questionIndex : current.currentQuestionIndex,
              currentQuestionStartedAt: typeof payload.openedAt === "string" ? payload.openedAt : current.currentQuestionStartedAt,
              currentQuestionEndsAt: typeof payload.deadlineAt === "string" ? payload.deadlineAt : null,
              currentQuestion: nextQuestion
            } : current);
            setSelectedAnswer(null);
            setReceipt(null);
            setAnswerState("idle");
            setMessage("");
          } else if (event.type === "SESSION_PAUSED") {
            setSession(current => current ? { ...current, status: "PAUSED", currentQuestionEndsAt: null } : current);
          } else if (event.type === "SESSION_RESUMED") {
            setSession(current => current ? {
              ...current,
              status: "IN_PROGRESS",
              currentQuestionEndsAt: typeof payload.deadlineAt === "string" ? payload.deadlineAt : current.currentQuestionEndsAt,
              currentQuestion: questionFromPayload(payload.question) ?? current.currentQuestion
            } : current);
          } else if (event.type === "SESSION_COMPLETED") {
            setSession(current => current ? { ...current, status: "COMPLETED", currentQuestionEndsAt: null, currentQuestion: null } : current);
          } else if (event.type === "SESSION_CANCELLED") {
            setSession(current => current ? { ...current, status: "CANCELLED", currentQuestionEndsAt: null, currentQuestion: null } : current);
          }
        }
        hasMore = data.hasMore;
        if (data.events.length === 0) hasMore = false;
        pages += 1;
      }
    } catch (cause) {
      setMessage(cause instanceof Error ? cause.message : "The Live Quiz state could not be synchronized.");
    } finally {
      pollingRef.current = false;
    }
  }, []);

  const currentQuestionId = session?.currentQuestion?.id;
  const sessionIsActive = session ? ["WAITING", "IN_PROGRESS", "PAUSED"].includes(session.status) : false;

  const refreshLeaderboard = useCallback(async (sessionId: string) => {
    try {
      const data = await requestJson<LeaderboardResponse>(
        `/api/lms/live-quiz/sessions/${encodeURIComponent(sessionId)}/leaderboard`
      );
      setLeaderboard(data.leaderboard);
      setSelfRank(data.selfRank);
      setSelfGamePoints(data.self?.gamePoints ?? 0);
    } catch {
      // A scoreboard outage must not block answers or event replay.
    }
  }, []);

  useEffect(() => {
    if (!session?.id) return;
    const refresh = () => void refreshLeaderboard(session.id);
    refresh();
    const handle = sessionIsActive ? window.setInterval(refresh, 5000) : null;
    return () => {
      if (handle !== null) window.clearInterval(handle);
    };
  }, [refreshLeaderboard, session?.id, sessionIsActive]);

  useEffect(() => {
    if (!session?.id) return;
    const sync = () => {
      const replay = sessionIsActive ? pollEvents(session.id) : Promise.resolve();
      void replay.then(() => syncPending(session.id, currentQuestionId));
    };
    sync();
    const source = sessionIsActive
      ? new EventSource(
          `/api/lms/live-quiz/sessions/${encodeURIComponent(session.id)}/events?after=${sequenceRef.current}`
        )
      : null;
    if (source) source.onmessage = sync;
    // Keep answer-outbox retries and durable replay working if the stream is unavailable.
    const fallback = sessionIsActive
      ? window.setInterval(sync, 15_000)
      : null;
    window.addEventListener("online", sync);
    return () => {
      source?.close();
      if (fallback !== null) window.clearInterval(fallback);
      window.removeEventListener("online", sync);
    };
  }, [pollEvents, session?.id, sessionIsActive, currentQuestionId, syncPending]);

  useEffect(() => {
    if (!session?.id || !sessionIsActive) return;
    const sendHeartbeat = () => {
      if (!navigator.onLine) return;
      void requestJson<{ serverNow: string }>(
        `/api/lms/live-quiz/sessions/${encodeURIComponent(session.id)}/heartbeat`,
        { method: "POST", body: JSON.stringify({}) }
      ).then(result => {
        setServerOffsetMs(Date.parse(result.serverNow) - Date.now());
      }).catch(cause => {
        const status = cause && typeof cause === "object" ? (cause as { status?: number }).status : undefined;
        if (status === 403 || status === 404 || status === 423) {
          setMessage(cause instanceof Error ? cause.message : "Your Live Quiz presence could not be refreshed.");
        }
      });
    };
    sendHeartbeat();
    const handle = window.setInterval(sendHeartbeat, 15_000);
    window.addEventListener("online", sendHeartbeat);
    return () => {
      window.clearInterval(handle);
      window.removeEventListener("online", sendHeartbeat);
    };
  }, [session?.id, sessionIsActive]);

  useEffect(() => {
    if (!session?.currentQuestionEndsAt || session.status !== "IN_PROGRESS") return;
    const handle = window.setInterval(() => setClockNow(Date.now()), 500);
    return () => window.clearInterval(handle);
  }, [session?.currentQuestionEndsAt, session?.status]);

  const secondsLeft = session?.currentQuestionEndsAt && clockNow > 0
    ? Math.max(0, Math.ceil((Date.parse(session.currentQuestionEndsAt) - (clockNow + serverOffsetMs)) / 1000))
    : null;

  const join = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (disabled || joining) return;
    setJoining(true);
    setMessage("");
    try {
      const result = await requestJson<{
        session: StudentSession;
        participant: { id: string; status: string };
        alreadyJoined: boolean;
      }>("/api/lms/live-quiz/join", {
        method: "POST",
        body: JSON.stringify({ joinCode })
      });
      setSavedStudentLiveQuizPin(joinCode);
      setSession(result.session);
      setLeaderboard([]);
      setSelfRank(null);
      setSelfGamePoints(0);
      setSelectedAnswer(null);
      setReceipt(null);
      setAnswerState("idle");
      sequenceRef.current = result.session.eventSequence;
      setServerOffsetMs(Date.parse(result.session.serverNow) - Date.now());
      setMessage(result.alreadyJoined ? "Reconnected to your Live Quiz session." : "You joined the Live Quiz. Waiting for your teacher.");
      void syncPending(result.session.id, result.session.currentQuestion?.id);
    } catch (cause) {
      setMessage(cause instanceof Error ? cause.message : "Could not join this Live Quiz.");
    } finally {
      setJoining(false);
    }
  };

  const toggleMultipleChoice = (optionId: string) => {
    setSelectedAnswer(current => {
      const selected = Array.isArray(current) ? current : [];
      return selected.includes(optionId)
        ? selected.filter(id => id !== optionId)
        : [...selected, optionId];
    });
  };

  const submitAnswer = async () => {
    if (!session?.currentQuestion || selectedAnswer === null || answerState === "queued" || answerState === "sending" || receipt) return;
    if (Array.isArray(selectedAnswer) && selectedAnswer.length === 0) return;

    const queuedAt = new Date().toISOString();
    const idempotencyKey = crypto.randomUUID();
    const pending: PendingLiveQuizAnswer = {
      idempotencyKey,
      sessionId: session.id,
      questionKey: session.currentQuestion.id,
      answer: selectedAnswer as JsonValue,
      queuedAt
    };
    try {
      await queueLiveQuizAnswer(pending);
      setAnswerState("queued");
      setMessage("Saved on this device — waiting to sync. SAGA has not confirmed receipt yet.");
      if (navigator.onLine) await syncPending(session.id, session.currentQuestion.id);
    } catch (cause) {
      setMessage(cause instanceof Error ? cause.message : "This browser could not save your answer locally.");
      setAnswerState("idle");
    }
  };

  const leavePanel = async () => {
    if (leaving) return;
    const activeSessionId = session?.id;
    setLeaving(true);
    if (activeSessionId && sessionIsActive && navigator.onLine) {
      try {
        await requestJson<{ left: boolean }>(
          `/api/lms/live-quiz/sessions/${encodeURIComponent(activeSessionId)}/leave`,
          { method: "POST", body: JSON.stringify({}) }
        );
      } catch (cause) {
        setMessage(cause instanceof Error
          ? `The player panel will close, but SAGA could not confirm the leave: ${cause.message}`
          : "The player panel will close, but SAGA could not confirm the leave. Presence will expire automatically.");
      }
    } else if (activeSessionId && sessionIsActive) {
      setMessage("The player panel was closed while offline. SAGA will mark this connection stale after 45 seconds.");
    }

    setSavedStudentLiveQuizPin(null);
    setSession(null);
    setLeaderboard([]);
    setSelfRank(null);
    setSelfGamePoints(0);
    setSelectedAnswer(null);
    setReceipt(null);
    setAnswerState("idle");
    setJoinCodeOverride("");
    sequenceRef.current = 0;
    setLeaving(false);
  };

  const isMultipleChoice = session?.currentQuestion?.questionType === "MULTIPLE_CHOICE";
  const canAnswer = session?.status === "IN_PROGRESS" && Boolean(session.currentQuestion) && !receipt &&
    answerState !== "queued" && answerState !== "sending";

  return <section className="border rounded p-3 mt-3 d-grid gap-3" aria-label="Join a SAGA Live Quiz">
    <div className="d-flex flex-wrap align-items-center justify-content-between gap-2">
      <div>
        <strong className="d-block">Join a Live Quiz</strong>
        <small className="text-secondary">Enter the six-digit PIN shared by your teacher.</small>
      </div>
      <span className={`badge ${isOnline ? "text-bg-success" : "text-bg-warning"}`}>{isOnline ? "Online" : "Offline"}</span>
    </div>

    {!session ? <form className="d-flex flex-wrap align-items-end gap-2" onSubmit={join}>
      <label className="flex-grow-1">
        <span className="form-label small mb-1">Six-digit join PIN</span>
        <input className="form-control font-monospace" inputMode="numeric" autoComplete="one-time-code"
          pattern="[0-9]{6}" maxLength={6} minLength={6} required value={joinCode}
          disabled={disabled || joining}
          onChange={event => setJoinCodeOverride(event.target.value.replace(/\D/g, "").slice(0, 6))} />
      </label>
      <button type="submit" className="btn btn-primary" disabled={disabled || joining || joinCode.length !== 6}>
        {joining ? "Joining…" : "Join session"}
      </button>
    </form> : <>
      <div className="d-flex flex-wrap justify-content-between gap-2">
        <div>
          <strong>{session.class.code} · {session.class.title}</strong>
          <div className="small text-secondary">{session.class.term} · {session.class.academicYear} · {session.class.teacherName}</div>
        </div>
        <span className={`badge ${session.status === "IN_PROGRESS" ? "text-bg-success" : "text-bg-secondary"}`}>{statusLabel(session.status)}</span>
      </div>
      {session.status === "WAITING" && <p className="alert alert-info small mb-0">You are in the lobby. The question will appear when your teacher starts.</p>}
      {session.status === "PAUSED" && <p className="alert alert-warning small mb-0">The session is paused. Your teacher will resume the quiz.</p>}
      {leaderboard.length > 0 && <div className="border rounded p-3" aria-label="Class Live Quiz leaderboard">
        <div className="d-flex justify-content-between align-items-center gap-2 mb-2">
          <strong>Class leaderboard</strong>
          <small className="text-secondary">Names hidden</small>
        </div>
        <ol className="list-group list-group-numbered">
          {leaderboard.slice(0, 5).map(entry => <li key={entry.rank} className="list-group-item d-flex justify-content-between align-items-center gap-2">
            <span><strong>{entry.label}</strong><small className="d-block text-secondary">{entry.connected ? "Connected" : "Away"}</small></span>
            <span className="fw-semibold text-nowrap">{entry.gamePoints} pts</span>
          </li>)}
        </ol>
        <div className="small text-secondary mt-2">
          {selfRank === null ? "Your rank will appear after you join." : `Your rank: #${selfRank} · ${selfGamePoints} game point(s)`}
        </div>
      </div>}
      {session.status === "IN_PROGRESS" && session.currentQuestion && <div className="border rounded p-3 d-grid gap-3">
        <div className="d-flex flex-wrap align-items-center justify-content-between gap-2">
          <span className="small text-secondary">Question {session.currentQuestionIndex + 1} of {session.questionCount}</span>
          <span className={`fw-semibold ${secondsLeft !== null && secondsLeft <= 5 ? "text-danger" : ""}`}>{secondsLeft === null ? "Timer syncing…" : `${secondsLeft}s left`}</span>
        </div>
        <div>
          <div className="small text-secondary mb-1">{session.currentQuestion.questionType.replace(/_/g, " ")} · {session.currentQuestion.points} game points</div>
          <h3 className="h5 mb-0">{session.currentQuestion.prompt}</h3>
        </div>
        {session.currentQuestion.config.media?.kind === "IMAGE" && <>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={session.currentQuestion.config.media.url}
            alt={session.currentQuestion.config.media.alt ?? "Question image"} className="img-fluid rounded" />
        </>}
        {session.currentQuestion.config.media?.kind === "AUDIO" && <audio controls className="w-100" src={session.currentQuestion.config.media.url}>Your browser does not support audio playback.</audio>}
        {session.currentQuestion.config.media?.kind === "VIDEO" && <video controls className="w-100 rounded" src={session.currentQuestion.config.media.url}>Your browser does not support video playback.</video>}
        {session.currentQuestion.config.options?.map(option => {
          const checked = Array.isArray(selectedAnswer)
            ? selectedAnswer.includes(option.id)
            : selectedAnswer === option.id;
          return <label key={option.id} className={`border rounded p-2 d-flex align-items-center gap-2 ${checked ? "border-primary bg-primary-subtle" : ""}`}>
            <input type={isMultipleChoice ? "checkbox" : "radio"}
              name={`live-quiz-${session.currentQuestion!.id}`}
              checked={checked}
              disabled={!canAnswer || disabled}
              onChange={() => isMultipleChoice ? toggleMultipleChoice(option.id) : setSelectedAnswer(option.id)} />
            <span className="flex-grow-1">{option.label}</span>
            {option.imageUrl && <>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={option.imageUrl} alt="" width={64} height={48} className="rounded" style={{ objectFit: "cover" }} />
            </>}
          </label>;
        })}
        {canAnswer && <button type="button" className="btn btn-primary" disabled={disabled || selectedAnswer === null ||
          (Array.isArray(selectedAnswer) && selectedAnswer.length === 0)} onClick={() => void submitAnswer()}>
          Submit answer
        </button>}
        {answerState === "queued" && <p className="alert alert-warning small mb-0" role="status">Saved on this device — waiting to sync. It is not yet confirmed by SAGA.</p>}
        {answerState === "sending" && <p className="alert alert-info small mb-0" role="status">Sending your saved answer to SAGA…</p>}
        {receipt && <div className={`alert ${receipt.status === "LATE_REJECTED" ? "alert-warning" : "alert-success"} small mb-0`} role="status">
          {eventText(receipt.status)} · {receipt.gamePoints} game point(s)
        </div>}
      </div>}
      {session.status === "IN_PROGRESS" && !session.currentQuestion && <p className="alert alert-info small mb-0">Syncing the current question. Keep this page open while your connection recovers.</p>}
      {(session.status === "COMPLETED" || session.status === "CANCELLED") && <p className="alert alert-secondary small mb-0">This Live Quiz session has ended.</p>}
      <div className="d-flex flex-wrap justify-content-between align-items-center gap-2">
        <small className="text-secondary">Connection recovery uses saved answers and event replay. The teacher’s server timer decides whether a retry is on time.</small>
        <button type="button" className="btn btn-sm btn-outline-secondary" disabled={leaving} onClick={() => void leavePanel()}>{leaving ? (sessionIsActive ? "Leaving…" : "Closing…") : sessionIsActive ? "Leave session" : "Close session"}</button>
      </div>
    </>}

    {message && <p className="small mb-0" role="status">{message}</p>}
  </section>;
}
