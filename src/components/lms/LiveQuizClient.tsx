"use client";

import { Fragment, useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import type { FormEvent, MouseEvent } from "react";
import type { JsonValue, LiveQuizAnswerStatus, PendingLiveQuizAnswer } from "@/lib/live-quiz/contracts";
import { LIVE_QUIZ_MAX_PARTICIPANTS } from "@/lib/live-quiz/contracts";
import { addKeyboardLiveQuizImageMarker, LIVE_QUIZ_MAX_IMAGE_MARKERS, moveLastLiveQuizImageMarker } from "@/lib/live-quiz/image-marking";
import {
  acknowledgeLiveQuizAnswer,
  clearPendingLiveQuizAnswers,
  getPendingLiveQuizAnswers,
  queueLiveQuizAnswer
} from "@/lib/live-quiz/offline-answer-queue";
import { subscribeLiveQuizResume } from "@/lib/live-quiz/client-recovery";
import {
  pendingLiveQuizAnswerFailureMessage,
  shouldRetainPendingLiveQuizAnswer
} from "@/lib/live-quiz/answer-queue-policy";

type SessionStatus = "WAITING" | "IN_PROGRESS" | "PAUSED" | "COMPLETED" | "CANCELLED";

type LiveQuestionItem = { id: string; label: string };

type LiveQuestion = {
  id: string;
  questionType: string;
  prompt: string;
  points: number;
  config: {
    options?: Array<{ id: string; label: string; imageUrl?: string }>;
    items?: LiveQuestionItem[];
    leftItems?: LiveQuestionItem[];
    rightItems?: LiveQuestionItem[];
    imageUrl?: string;
    min?: number;
    max?: number;
    step?: number;
    caseSensitive?: boolean;
    media?: { kind: "IMAGE" | "AUDIO" | "VIDEO"; url: string; alt?: string };
  };
};

const EMPTY_LIVE_QUESTION: LiveQuestion = {
  id: "",
  questionType: "",
  prompt: "",
  points: 0,
  config: {}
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
  pageOffset: number;
  pageSize: number;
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

function isHttpUrl(value: string): boolean {
  return value.startsWith("https://") || value.startsWith("http://");
}

function questionFromPayload(value: unknown): LiveQuestion | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const row = value as Record<string, unknown>;
  if (typeof row.id !== "string" || typeof row.prompt !== "string" ||
      typeof row.questionType !== "string" || !row.config ||
      typeof row.config !== "object" || Array.isArray(row.config)) return null;
  const config = row.config as Record<string, unknown>;
  const readItems = (value: unknown): LiveQuestionItem[] | undefined =>
    Array.isArray(value)
      ? value.flatMap(item => {
          if (!item || typeof item !== "object" || Array.isArray(item)) return [];
          const candidate = item as Record<string, unknown>;
          return typeof candidate.id === "string" && typeof candidate.label === "string"
            ? [{ id: candidate.id, label: candidate.label }]
            : [];
        })
      : undefined;
  const options = Array.isArray(config.options)
    ? config.options.flatMap(item => {
        if (!item || typeof item !== "object" || Array.isArray(item)) return [];
        const candidate = item as Record<string, unknown>;
        if (typeof candidate.id !== "string" || typeof candidate.label !== "string") return [];
        return [{
          id: candidate.id,
          label: candidate.label,
          ...(typeof candidate.imageUrl === "string" ? { imageUrl: candidate.imageUrl } : {})
        }];
      })
    : undefined;
  const min = typeof config.min === "number" && Number.isFinite(config.min) ? config.min : undefined;
  const max = typeof config.max === "number" && Number.isFinite(config.max) ? config.max : undefined;
  const step = typeof config.step === "number" && Number.isFinite(config.step) && config.step > 0 ? config.step : undefined;
  const imageUrl = typeof config.imageUrl === "string" && isHttpUrl(config.imageUrl)
    ? config.imageUrl
    : undefined;
  const rawMedia = config.media && typeof config.media === "object" && !Array.isArray(config.media)
    ? config.media as Record<string, unknown>
    : null;
  const media = rawMedia && ["IMAGE", "AUDIO", "VIDEO"].includes(String(rawMedia.kind)) &&
    typeof rawMedia.url === "string" && isHttpUrl(rawMedia.url)
    ? {
        kind: rawMedia.kind as "IMAGE" | "AUDIO" | "VIDEO",
        url: rawMedia.url,
        ...(typeof rawMedia.alt === "string" ? { alt: rawMedia.alt } : {})
      }
    : undefined;
  return {
    id: row.id,
    questionType: row.questionType,
    prompt: row.prompt,
    points: typeof row.points === "number" ? row.points : 0,
    config: {
      options,
      items: readItems(config.items),
      leftItems: readItems(config.leftItems),
      rightItems: readItems(config.rightItems),
      imageUrl,
      min,
      max,
      step,
      caseSensitive: typeof config.caseSensitive === "boolean" ? config.caseSensitive : undefined,
      media
    }
  };
}

function defaultAnswerForQuestion(question: LiveQuestion): JsonValue | null {
  switch (question.questionType) {
    case "FILL_BLANK":
      return Array.from({ length: (question.prompt.match(/\{dash\}/g) ?? []).length }, () => "");
    case "MATCHING":
      return Object.fromEntries((question.config.leftItems ?? []).map(item => [item.id, ""]));
    case "ORDERING":
      return (question.config.items ?? []).map(item => item.id);
    case "IMAGE_MARKING":
      return [];
    case "RANGE_SLIDER":
      return question.config.min ?? 0;
    default:
      return null;
  }
}

function isAnswerReady(question: LiveQuestion, answer: JsonValue | null): boolean {
  if (answer === null) return false;
  if (question.questionType === "MULTIPLE_CHOICE") return Array.isArray(answer) && answer.length > 0;
  if (question.questionType === "FILL_BLANK") {
    return Array.isArray(answer) && answer.length > 0 &&
      answer.every(value => typeof value === "string" && value.trim().length > 0);
  }
  if (question.questionType === "MATCHING") {
    if (!answer || typeof answer !== "object" || Array.isArray(answer)) return false;
    const matchingAnswers = answer as Record<string, JsonValue>;
    return (question.config.leftItems ?? []).length > 0 &&
      (question.config.leftItems ?? []).every(item => {
        const value = matchingAnswers[item.id];
        return typeof value === "string" && value.length > 0;
      });
  }
  if (question.questionType === "ORDERING") {
    return Array.isArray(answer) && answer.length === (question.config.items ?? []).length &&
      answer.every(value => typeof value === "string");
  }
  if (question.questionType === "IMAGE_MARKING") return Array.isArray(answer) && answer.length > 0;
  if (question.questionType === "RANGE_SLIDER") return typeof answer === "number" && Number.isFinite(answer);
  return typeof answer === "string" && answer.length > 0;
}

function imageMarkFromClick(event: MouseEvent<HTMLButtonElement>) {
  const rect = event.currentTarget.getBoundingClientRect();
  if (event.detail === 0 || rect.width <= 0 || rect.height <= 0) return { x: 50, y: 50 };
  return {
    x: Math.round(Math.min(100, Math.max(0, ((event.clientX - rect.left) / rect.width) * 100)) * 100) / 100,
    y: Math.round(Math.min(100, Math.max(0, ((event.clientY - rect.top) / rect.height) * 100)) * 100) / 100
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
  const [leaderboardOffset, setLeaderboardOffset] = useState(0);
  const [leaderboardTotal, setLeaderboardTotal] = useState(0);
  const [leaderboardHasMore, setLeaderboardHasMore] = useState(false);
  const leaderboardOffsetRef = useRef(0);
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
        if (stored?.sessionId === result.session.id) {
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
    let fallback: number | null = null;
    const startFallback = () => {
      if (fallback !== null) return;
      fallback = window.setInterval(() => { void pollEvents(); }, 30_000);
    };
    const stopFallback = () => {
      if (fallback === null) return;
      window.clearInterval(fallback);
      fallback = null;
    };
    const source = typeof EventSource === "undefined" ? null : new EventSource(
      `/api/lms/live-quiz/sessions/${encodeURIComponent(session.id)}/events?after=${sequenceRef.current}`
    );
    if (source) {
      source.onmessage = () => { void pollEvents(); };
      source.onopen = stopFallback;
      source.onerror = startFallback;
    } else {
      // Use durable JSON replay only when this browser cannot open an SSE stream.
      startFallback();
    }
    const onOnline = () => { void pollEvents(); };
    const unsubscribeResume = subscribeLiveQuizResume(document, window, () => {
      void pollEvents();
    });
    window.addEventListener("online", onOnline);
    return () => {
      source?.close();
      if (fallback !== null) window.clearInterval(fallback);
      window.removeEventListener("online", onOnline);
      unsubscribeResume();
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

  const refreshLeaderboard = useCallback(async (sessionId: string, offset = leaderboardOffsetRef.current) => {
    try {
      const safeOffset = Math.max(0, Math.min(50_000, Math.trunc(offset)));
      const data = await requestJson<LeaderboardResponse>(
        `/api/lms/live-quiz/sessions/${encodeURIComponent(sessionId)}/leaderboard?offset=${safeOffset}`
      );
      if (data.totalParticipants > 0 && safeOffset >= data.totalParticipants && safeOffset > 0) {
        const lastOffset = Math.floor((data.totalParticipants - 1) / data.pageSize) * data.pageSize;
        if (lastOffset !== safeOffset) {
          leaderboardOffsetRef.current = lastOffset;
          setLeaderboardOffset(lastOffset);
          return;
        }
      }
      setLeaderboard(data.leaderboard);
      setLeaderboardTotal(data.totalParticipants);
      setLeaderboardHasMore(data.hasMore);
    } catch {
      // Leaderboard refresh is supplemental; do not interrupt host controls or session playback.
    }
  }, []);

  useEffect(() => {
    if (!session?.id) return;
    const refresh = () => void refreshLeaderboard(session.id, leaderboardOffsetRef.current);
    refresh();
    const active = ["WAITING", "IN_PROGRESS", "PAUSED"].includes(session.status);
    const handle = active ? window.setInterval(refresh, 15_000) : null;
    return () => {
      if (handle !== null) window.clearInterval(handle);
    };
  }, [leaderboardOffset, refreshLeaderboard, session?.id, session?.status]);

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

  const rotatePin = async () => {
    if (!session) return;
    setBusy(true);
    setMessage("");
    try {
      const result = await requestJson<{ joinCode: string; eventSequence: number }>(
        `/api/lms/live-quiz/sessions/${encodeURIComponent(session.id)}/rotate-pin`,
        { method: "POST", body: JSON.stringify({}) }
      );
      setJoinCode(result.joinCode);
      let storedInTab = true;
      try {
        window.sessionStorage.setItem(hostStorageKey, JSON.stringify({
          sessionId: session.id,
          joinCode: result.joinCode
        }));
      } catch {
        storedInTab = false;
      }
      setMessage(storedInTab
        ? "A new PIN is ready. The previous PIN is now invalid."
        : "A new PIN was generated, but this browser could not retain it. Keep the PIN displayed until the class joins.");
    } catch (cause) {
      setMessage(cause instanceof Error ? cause.message : "Could not generate a replacement PIN.");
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
      <div className="small text-secondary">Supports nine auto-graded formats: Single Choice, Multiple Choice, True/False, Fill in the Blanks, Matching, Ordering, Image Choice, Image Marking, and Range Slider. Short Answer and Essay remain in the regular LMS Quiz.</div>
      <button type="button" className="btn btn-outline-primary btn-sm align-self-start" disabled={disabled || busy} onClick={() => void createSession()}>
        {busy ? "Creating session…" : "Host live session"}
      </button>
    </> : <>
      {!joinCode && ["WAITING", "IN_PROGRESS", "PAUSED"].includes(session.status) &&
        <div className="rounded border p-3 d-grid gap-2">
          <p className="small mb-0">The one-time PIN is not available in this tab. Generate a replacement to admit students who have not joined yet; the previous PIN will stop working.</p>
          <button type="button" className="btn btn-sm btn-outline-primary align-self-start" disabled={busy || disabled}
            onClick={() => void rotatePin()}>{busy ? "Generating PIN…" : "Generate a new join PIN"}</button>
        </div>}
      {joinCode && <div className="rounded border p-3 text-center bg-body-tertiary">
        <div className="small text-secondary mb-1">Share this six-digit PIN with your class</div>
        <div className="display-5 fw-bold font-monospace" aria-label={`Join PIN ${joinCode}`}>{joinCode}</div>
        <div className="d-flex flex-wrap justify-content-center gap-2 mt-2">
          <button type="button" className="btn btn-sm btn-outline-secondary" disabled={busy || disabled} onClick={() => void copyPin()}>Copy PIN</button>
          <button type="button" className="btn btn-sm btn-outline-danger" disabled={busy || disabled} onClick={() => void rotatePin()}>
            {busy ? "Updating…" : "Replace PIN"}
          </button>
        </div>
      </div>}
      <div className="d-flex flex-wrap gap-3 small">
        <span><strong>{connectedParticipantCount}</strong> connected · {participantCount} joined / {LIVE_QUIZ_MAX_PARTICIPANTS} max</span>
        <span><strong>{acceptedAnswerCount}</strong> answer(s) received for this question</span>
        <span>Question {session.currentQuestionIndex !== undefined && session.currentQuestionIndex >= 0 ? session.currentQuestionIndex + 1 : 0} / {session.questionCount}</span>
      </div>
      {leaderboard.length > 0 && <div className="border rounded p-3" aria-label="Live Quiz leaderboard">
        <div className="d-flex justify-content-between align-items-center gap-2 mb-2">
          <strong>Leaderboard</strong>
          <small className="text-secondary">Game points only</small>
        </div>
        <ol className="list-group list-group-numbered" style={{ maxHeight: 360, overflowY: "auto" }}>
          {leaderboard.slice(0, 100).map(entry => <li key={entry.rank} className="list-group-item d-flex justify-content-between align-items-center gap-2">
            <span className="min-width-0">
              <strong>{entry.label}</strong>
              <small className="d-block text-secondary">{entry.correctCount} correct · {entry.answerCount} answers · {entry.connected ? "Connected" : "Away"}</small>
            </span>
            <span className="fw-semibold text-nowrap">{entry.gamePoints} pts</span>
          </li>)}
        </ol>
        {leaderboardTotal > 100 && <div className="d-flex flex-wrap align-items-center justify-content-between gap-2 mt-2">
          <small className="text-secondary">
            Showing {leaderboardOffset + 1}–{Math.min(leaderboardOffset + leaderboard.length, leaderboardTotal)} of {leaderboardTotal} joined players
          </small>
          <div className="btn-group btn-group-sm" role="group" aria-label="Leaderboard pages">
            <button type="button" className="btn btn-outline-secondary" disabled={leaderboardOffset === 0}
              onClick={() => {
                const next = Math.max(0, leaderboardOffset - 100);
                leaderboardOffsetRef.current = next;
                setLeaderboardOffset(next);
              }}>Previous</button>
            <button type="button" className="btn btn-outline-secondary" disabled={!leaderboardHasMore}
              onClick={() => {
                const next = Math.min(50_000, leaderboardOffset + 100);
                leaderboardOffsetRef.current = next;
                setLeaderboardOffset(next);
              }}>Next</button>
          </div>
        </div>}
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

    {message && <p className="small mb-0" role="status">{message}</p>}
  </section>;
}

export function LiveQuizStudentPanel(props: { disabled?: boolean }) {
  if (process.env.NEXT_PUBLIC_SAGA_LIVE_QUIZ_UI_ENABLED !== "true") return null;
  return <LiveQuizStudentPanelEnabled {...props} />;
}

function LiveQuizStudentPanelEnabled({ disabled = false }: { disabled?: boolean }) {
  const [joinCode, setJoinCode] = useState("");
  const [session, setSession] = useState<StudentSession | null>(null);
  const [participantId, setParticipantId] = useState<string | null>(null);
  const [selectedAnswer, setSelectedAnswer] = useState<JsonValue | null>(null);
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
  const [pendingAnswerCount, setPendingAnswerCount] = useState(0);
  const [confirmDiscardPending, setConfirmDiscardPending] = useState(false);
  const [discardingPending, setDiscardingPending] = useState(false);
  const sequenceRef = useRef(0);
  const pollingRef = useRef(false);
  const syncingRef = useRef(false);
  const discardingPendingRef = useRef(false);

  const syncPending = useCallback(async (sessionId: string, participantId: string, currentQuestionId?: string) => {
    if (syncingRef.current || discardingPendingRef.current) return;
    syncingRef.current = true;
    let pendingFailureMessage: string | null = null;
    try {
      const pending = await getPendingLiveQuizAnswers(sessionId, participantId);
      setPendingAnswerCount(pending.length);
      if (!navigator.onLine) {
        const currentStillQueued = currentQuestionId
          ? pending.some(item => item.questionKey === currentQuestionId)
          : false;
        if (pending.length > 0) {
          if (currentStillQueued) {
            setAnswerState(current => current === "confirmed" || current === "rejected" ? current : "queued");
            setMessage("Saved on this device — waiting to sync. SAGA has not confirmed receipt yet.");
          } else {
            setMessage("One or more earlier answers are still saved on this device and are not confirmed by SAGA. Reconnect and return with the same student account before leaving.");
          }
        }
        return;
      }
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
          } else {
            const isSameRetry = result.receipt.idempotencyKey === item.idempotencyKey;
            setMessage(result.receipt.status === "LATE_REJECTED"
              ? "SAGA confirmed that an earlier saved answer was received after its question closed; it was not scored."
              : isSameRetry
                ? "SAGA confirmed this previously saved answer. Its original receipt has been recovered."
                : "An answer for this question was already recorded. This duplicate retry was not applied; SAGA recovered the original receipt.");
          }
        } catch (cause) {
          const status = cause && typeof cause === "object" ? (cause as { status?: number }).status : undefined;
          if (shouldRetainPendingLiveQuizAnswer(status)) {
            pendingFailureMessage = pendingLiveQuizAnswerFailureMessage(status) ??
              "Saved on this device — waiting to sync. SAGA has not confirmed receipt yet.";
            if (isCurrentQuestion) setAnswerState("queued");
            break;
          }
          await acknowledgeLiveQuizAnswer(item.idempotencyKey);
          const rejectionMessage = cause instanceof Error ? cause.message : "SAGA could not accept this answer.";
          if (isCurrentQuestion) {
            setAnswerState("rejected");
            setMessage(rejectionMessage);
          } else {
            setMessage("An earlier saved answer was not accepted: " + rejectionMessage);
          }
        }
      }

      const remaining = await getPendingLiveQuizAnswers(sessionId, participantId);
      const currentStillQueued = currentQuestionId
        ? remaining.some(item => item.questionKey === currentQuestionId)
        : false;
      setPendingAnswerCount(remaining.length);
      if (remaining.length > 0) {
        if (currentStillQueued) {
          setAnswerState(current => current === "confirmed" || current === "rejected" ? current : "queued");
          setMessage(pendingFailureMessage ?? "Saved on this device — waiting to sync. SAGA has not confirmed receipt yet.");
        } else {
          setMessage(pendingFailureMessage ??
            "One or more earlier answers are still saved on this device and are not confirmed by SAGA. Reconnect and return with the same student account before leaving.");
        }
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
            setSelectedAnswer(nextQuestion ? defaultAnswerForQuestion(nextQuestion) : null);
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
        const replayCursorBeforePage = sequenceRef.current;
        const replayCursor = Number.isSafeInteger(data.nextAfterSequence)
          ? data.nextAfterSequence
          : replayCursorBeforePage;
        sequenceRef.current = Math.max(sequenceRef.current, replayCursor);
        // Student event payloads intentionally omit host-only events. The raw
        // server cursor must still advance over those filtered database rows.
        hasMore = data.hasMore && replayCursor > replayCursorBeforePage;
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
    const handle = sessionIsActive ? window.setInterval(refresh, 30_000) : null;
    return () => {
      if (handle !== null) window.clearInterval(handle);
    };
  }, [refreshLeaderboard, session?.id, sessionIsActive]);

  useEffect(() => {
    if (!session?.id || !participantId) return;
    const sync = () => {
      const replay = sessionIsActive ? pollEvents(session.id) : Promise.resolve();
      void replay.then(() => syncPending(session.id, participantId, currentQuestionId));
    };
    sync();
    let fallback: number | null = null;
    const startFallback = () => {
      if (fallback !== null) return;
      fallback = window.setInterval(sync, 15_000);
    };
    const stopFallback = () => {
      if (fallback === null) return;
      window.clearInterval(fallback);
      fallback = null;
    };
    const source = sessionIsActive && typeof EventSource !== "undefined"
      ? new EventSource(
          `/api/lms/live-quiz/sessions/${encodeURIComponent(session.id)}/events?after=${sequenceRef.current}`
        )
      : null;
    if (source) {
      source.onmessage = sync;
      source.onopen = stopFallback;
      source.onerror = startFallback;
    } else if (sessionIsActive) {
      // Keep answer-outbox retries and durable replay available without SSE support.
      startFallback();
    }
    const unsubscribeResume = subscribeLiveQuizResume(document, window, sync);
    window.addEventListener("online", sync);
    return () => {
      source?.close();
      if (fallback !== null) window.clearInterval(fallback);
      window.removeEventListener("online", sync);
      unsubscribeResume();
    };
  }, [pollEvents, session?.id, sessionIsActive, currentQuestionId, participantId, syncPending]);

  useEffect(() => {
    if (!session?.id || !sessionIsActive) return;
    let heartbeatInFlight = false;
    const sendHeartbeat = () => {
      if (!navigator.onLine || heartbeatInFlight) return;
      heartbeatInFlight = true;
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
      }).finally(() => {
        heartbeatInFlight = false;
      });
    };
    sendHeartbeat();
    const handle = window.setInterval(sendHeartbeat, 30_000);
    const unsubscribeResume = subscribeLiveQuizResume(document, window, sendHeartbeat);
    window.addEventListener("online", sendHeartbeat);
    return () => {
      window.clearInterval(handle);
      window.removeEventListener("online", sendHeartbeat);
      unsubscribeResume();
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
      setSession(result.session);
      setParticipantId(result.participant.id);
      setPendingAnswerCount(0);
      setConfirmDiscardPending(false);
      setLeaderboard([]);
      setSelfRank(null);
      setSelfGamePoints(0);
      setSelectedAnswer(
        result.session.currentQuestion
          ? defaultAnswerForQuestion(result.session.currentQuestion)
          : null
      );
      setReceipt(null);
      setAnswerState("idle");
      sequenceRef.current = result.session.eventSequence;
      setServerOffsetMs(Date.parse(result.session.serverNow) - Date.now());
      setMessage(result.alreadyJoined ? "Reconnected to your Live Quiz session." : "You joined the Live Quiz. Waiting for your teacher.");
      void syncPending(result.session.id, result.participant.id, result.session.currentQuestion?.id);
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
    if (discardingPendingRef.current || !session?.currentQuestion || !participantId || selectedAnswer === null || answerState === "queued" || answerState === "sending" || receipt) return;
    if (Array.isArray(selectedAnswer) && selectedAnswer.length === 0) return;

    const queuedAt = new Date().toISOString();
    const idempotencyKey = crypto.randomUUID();
    const pending: PendingLiveQuizAnswer = {
      idempotencyKey,
      sessionId: session.id,
      participantId,
      questionKey: session.currentQuestion.id,
      answer: selectedAnswer as JsonValue,
      queuedAt
    };
    try {
      await queueLiveQuizAnswer(pending);
      setPendingAnswerCount(current => current + 1);
      setAnswerState("queued");
      setMessage("Saved on this device — waiting to sync. SAGA has not confirmed receipt yet.");
      if (navigator.onLine) await syncPending(session.id, participantId, session.currentQuestion.id);
    } catch (cause) {
      setMessage(cause instanceof Error ? cause.message : "This browser could not save your answer locally.");
      setAnswerState("idle");
    }
  };

  const discardPendingAnswers = async () => {
    if (discardingPendingRef.current || discardingPending || !session?.id || !participantId) return;
    if (syncingRef.current) {
      setMessage("An answer sync is already in progress. Wait for it to finish before discarding local retry copies.");
      return;
    }

    discardingPendingRef.current = true;
    setDiscardingPending(true);
    try {
      const pendingBefore = await getPendingLiveQuizAnswers(session.id, participantId);
      if (pendingBefore.length === 0) {
        setPendingAnswerCount(0);
        setConfirmDiscardPending(false);
        setMessage("There are no locally saved answers left to discard.");
        return;
      }

      await clearPendingLiveQuizAnswers(session.id, participantId);
      const remaining = await getPendingLiveQuizAnswers(session.id, participantId);
      setPendingAnswerCount(remaining.length);
      if (remaining.length > 0) {
        setMessage("Some saved answers remain in another open tab or were added during cleanup. Keep this session open and retry after those tabs finish syncing.");
        return;
      }

      setConfirmDiscardPending(false);
      setSelectedAnswer(session.currentQuestion
        ? defaultAnswerForQuestion(session.currentQuestion)
        : null);
      setReceipt(null);
      setAnswerState("idle");
      setMessage(
        `Removed ${pendingBefore.length} locally saved answer retry copy/copies. SAGA's receipt status remains unknown: a request may already have reached the server, and this action cannot undo any answer SAGA has recorded.`
      );
    } catch (cause) {
      setMessage(cause instanceof Error
        ? `Could not discard the local answer copies: ${cause.message}`
        : "Could not discard the local answer copies. Keep this session open and retry.");
    } finally {
      discardingPendingRef.current = false;
      setDiscardingPending(false);
    }
  };

  const leavePanel = async () => {
    if (leaving || discardingPendingRef.current) return;
    const activeSessionId = session?.id;
    const activeParticipantId = participantId;
    setLeaving(true);
    if (activeSessionId && !activeParticipantId) {
      setMessage("SAGA could not verify your participant identity. Rejoin the session before leaving.");
      setLeaving(false);
      return;
    }
    if (activeSessionId && activeParticipantId) {
      try {
        const queuedBeforeSync = await getPendingLiveQuizAnswers(activeSessionId, activeParticipantId);
        setPendingAnswerCount(queuedBeforeSync.length);
        if (queuedBeforeSync.length > 0 && navigator.onLine) {
          await syncPending(activeSessionId, activeParticipantId, session?.currentQuestion?.id);
        }
        const stillQueued = await getPendingLiveQuizAnswers(activeSessionId, activeParticipantId);
        setPendingAnswerCount(stillQueued.length);
        if (stillQueued.length > 0) {
          setMessage("One or more saved answers are still waiting for SAGA confirmation. Stay in the session and reconnect before leaving.");
          setLeaving(false);
          return;
        }
      } catch {
        setMessage("SAGA could not verify whether all saved answers were received. Stay in the session and reconnect before leaving.");
        setLeaving(false);
        return;
      }
    }
    if (activeSessionId && navigator.onLine) {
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
    } else if (activeSessionId) {
      setMessage("The player panel was closed while offline. SAGA will mark this connection stale after 90 seconds.");
    }

    setSession(null);
    setParticipantId(null);
    setPendingAnswerCount(0);
    setConfirmDiscardPending(false);
    setLeaderboard([]);
    setSelfRank(null);
    setSelfGamePoints(0);
    setSelectedAnswer(null);
    setReceipt(null);
    setAnswerState("idle");
    setJoinCode("");
    sequenceRef.current = 0;
    setLeaving(false);
  };

  const question = session?.currentQuestion ?? EMPTY_LIVE_QUESTION;
  const isMultipleChoice = question?.questionType === "MULTIPLE_CHOICE";
  const answerReady = question ? isAnswerReady(question, selectedAnswer) : false;
  const canAnswer = session?.status === "IN_PROGRESS" && Boolean(question) && !receipt &&
    answerState !== "queued" && answerState !== "sending";

  return <section className="border rounded p-3 mt-3 d-grid gap-3" aria-label="Join a SAGA Live Quiz">
    <div className="d-flex flex-wrap align-items-center justify-content-between gap-2">
      <div>
        <strong className="d-block">Join a Live Quiz</strong>
        <small className="text-secondary">Enter the six-digit PIN shared by your teacher. Sessions accept up to {LIVE_QUIZ_MAX_PARTICIPANTS} students.</small>
      </div>
      <span className={`badge ${isOnline ? "text-bg-success" : "text-bg-warning"}`}>{isOnline ? "Online" : "Offline"}</span>
    </div>

    {!session ? <form className="d-flex flex-wrap align-items-end gap-2" onSubmit={join}>
      <label className="flex-grow-1">
        <span className="form-label small mb-1">Six-digit join PIN</span>
        <input className="form-control font-monospace" inputMode="numeric" autoComplete="one-time-code"
          pattern="[0-9]{6}" maxLength={6} minLength={6} required value={joinCode}
          disabled={disabled || joining}
          onChange={event => setJoinCode(event.target.value.replace(/\D/g, "").slice(0, 6))} />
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
      {pendingAnswerCount > 0 && <div className="alert alert-warning small mb-0" role="group" aria-label="Unconfirmed saved answers">
        <p className="mb-2">
          <strong>{pendingAnswerCount} unconfirmed saved answer{pendingAnswerCount === 1 ? "" : "s"}.</strong>
          {" "}SAGA has not confirmed these local copies. Reconnect and return with the student account that originally joined to retry them.
        </p>
        {!confirmDiscardPending ? <button type="button" className="btn btn-sm btn-outline-danger"
          disabled={disabled || leaving || discardingPending}
          onClick={() => setConfirmDiscardPending(true)}>
          Discard local retry copies…
        </button> : <div className="d-grid gap-2">
          <p className="mb-0">
            This permanently removes only the saved copies from this browser for this session and participant. A request may already have reached SAGA, or may still finish in another open tab; discarding cannot undo a server receipt or restore these local copies.
          </p>
          <div className="d-flex flex-wrap gap-2">
            <button type="button" className="btn btn-sm btn-danger"
              disabled={disabled || leaving || discardingPending}
              onClick={() => void discardPendingAnswers()}>
              {discardingPending ? "Discarding…" : "Confirm discard local copies"}
            </button>
            <button type="button" className="btn btn-sm btn-outline-secondary"
              disabled={discardingPending}
              onClick={() => setConfirmDiscardPending(false)}>
              Keep saved answers
            </button>
          </div>
        </div>}
      </div>}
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
      {(session.status === "IN_PROGRESS" || session.status === "PAUSED") && session.currentQuestion && <div className="border rounded p-3 d-grid gap-3">
        <div className="d-flex flex-wrap align-items-center justify-content-between gap-2">
          <span className="small text-secondary">Question {session.currentQuestionIndex + 1} of {session.questionCount}</span>
          <span className={`fw-semibold ${secondsLeft !== null && secondsLeft <= 5 ? "text-danger" : ""}`}>{session.status === "PAUSED" ? "Paused" : secondsLeft === null ? "Timer syncing…" : `${secondsLeft}s left`}</span>
        </div>
        <div>
          <div className="small text-secondary mb-1">{session.currentQuestion.questionType.replace(/_/g, " ")} · {session.currentQuestion.points} game points</div>
          {session.currentQuestion.questionType !== "FILL_BLANK" &&
            <h3 className="h5 mb-0">{session.currentQuestion.prompt}</h3>}
        </div>
        {session.currentQuestion.config.media?.kind === "IMAGE" && <>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={session.currentQuestion.config.media.url}
            alt={session.currentQuestion.config.media.alt ?? "Question image"} className="img-fluid rounded" />
        </>}
        {session.currentQuestion.config.media?.kind === "AUDIO" && <audio controls className="w-100" src={session.currentQuestion.config.media.url}>Your browser does not support audio playback.</audio>}
        {session.currentQuestion.config.media?.kind === "VIDEO" && <video controls className="w-100 rounded" src={session.currentQuestion.config.media.url}>Your browser does not support video playback.</video>}
        {(question.questionType === "SINGLE_CHOICE" || question.questionType === "MULTIPLE_CHOICE" ||
          question.questionType === "TRUE_FALSE" || question.questionType === "IMAGE_CHOICE") &&
          question.config.options?.map(option => {
            const checked = Array.isArray(selectedAnswer)
              ? selectedAnswer.includes(option.id)
              : selectedAnswer === option.id;
            return <label key={option.id} className={`border rounded p-2 d-flex align-items-center gap-2 ${checked ? "border-primary bg-primary-subtle" : ""}`}>
              <input type={isMultipleChoice ? "checkbox" : "radio"}
                name={`live-quiz-${question.id}`}
                checked={checked}
                disabled={!canAnswer || disabled}
                onChange={() => isMultipleChoice
                  ? toggleMultipleChoice(option.id)
                  : setSelectedAnswer(option.id)} />
              <span className="flex-grow-1">{option.label}</span>
              {option.imageUrl && <>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={option.imageUrl} alt="" width={64} height={48} className="rounded" style={{ objectFit: "cover" }} />
              </>}
            </label>;
          })}
        {question.questionType === "FILL_BLANK" && Array.isArray(selectedAnswer) &&
          <fieldset className="d-grid gap-2">
            <legend className="form-label small">Complete each blank</legend>
            {question.prompt.split("{dash}").map((segment, index, segments) => <Fragment key={index}>
              {segment && <span>{segment}</span>}
              {index < segments.length - 1 && <label key={`fill-input-${index}`} className="d-grid gap-1">
                <span className="small text-secondary">Blank {index + 1}</span>
                <input className="form-control" type="text" maxLength={1000}
                  value={typeof selectedAnswer[index] === "string" ? selectedAnswer[index] : ""}
                  disabled={!canAnswer || disabled}
                  aria-label={`Answer blank ${index + 1}`}
                  onChange={event => setSelectedAnswer(current => {
                    const next = Array.isArray(current) ? [...current] : [];
                    next[index] = event.target.value;
                    return next;
                  })} />
              </label>}
            </Fragment>)}
          </fieldset>}
        {question.questionType === "MATCHING" && (question.config.leftItems?.length ?? 0) > 0 && (question.config.rightItems?.length ?? 0) > 0 &&
          selectedAnswer && typeof selectedAnswer === "object" && !Array.isArray(selectedAnswer) &&
          <fieldset className="d-grid gap-2">
            <legend className="form-label small">Match each item with its pair</legend>
            {(question.config.leftItems ?? []).map(item => <label key={item.id} className="d-grid gap-1">
              <span className="fw-semibold">{item.label}</span>
              <select className="form-select" value={typeof selectedAnswer[item.id] === "string" ? selectedAnswer[item.id] as string : ""}
                disabled={!canAnswer || disabled}
                onChange={event => setSelectedAnswer(current => ({
                  ...(current && typeof current === "object" && !Array.isArray(current) ? current : {}),
                  [item.id]: event.target.value
                }))}>
                <option value="">Choose a match</option>
                {(question.config.rightItems ?? []).map(option => <option key={option.id} value={option.id}>{option.label}</option>)}
              </select>
            </label>)}
          </fieldset>}
        {question.questionType === "ORDERING" && question.config.items && Array.isArray(selectedAnswer) &&
          <fieldset className="d-grid gap-2">
            <legend className="form-label small">Arrange the items in the correct order</legend>
            {selectedAnswer.map((itemId, index) => {
              const item = question.config.items?.find(candidate => candidate.id === itemId);
              if (!item) return null;
              return <div key={item.id} className="border rounded p-2 d-flex align-items-center gap-2">
                <span className="fw-semibold">{index + 1}.</span>
                <span className="flex-grow-1">{item.label}</span>
                <button type="button" className="btn btn-sm btn-outline-secondary" aria-label={`Move ${item.label} up`}
                  disabled={!canAnswer || disabled || index === 0}
                  onClick={() => setSelectedAnswer(current => {
                    if (!Array.isArray(current)) return current;
                    const next = [...current];
                    [next[index - 1], next[index]] = [next[index], next[index - 1]];
                    return next;
                  })}>↑</button>
                <button type="button" className="btn btn-sm btn-outline-secondary" aria-label={`Move ${item.label} down`}
                  disabled={!canAnswer || disabled || index === selectedAnswer.length - 1}
                  onClick={() => setSelectedAnswer(current => {
                    if (!Array.isArray(current)) return current;
                    const next = [...current];
                    [next[index], next[index + 1]] = [next[index + 1], next[index]];
                    return next;
                  })}>↓</button>
              </div>;
            })}
          </fieldset>}
        {question.questionType === "IMAGE_MARKING" && question.config.imageUrl &&
          <div className="d-grid gap-2">
            <span id="live-quiz-image-marking-help" className="form-label small mb-0">
              Tap or click to place a marker. Keyboard: focus this target and press Enter or Space to add one at the center, then use the arrow keys to move the last marker. Each arrow moves it by 2%. Up to 100 markers are allowed; remove the last marker to make room.
            </span>
            <button type="button" className="position-relative border rounded p-0 bg-body w-100 overflow-hidden"
              aria-label="Image marking target area"
              aria-describedby="live-quiz-image-marking-help"
              disabled={!canAnswer || disabled || (Array.isArray(selectedAnswer) && selectedAnswer.length >= LIVE_QUIZ_MAX_IMAGE_MARKERS)}
              onKeyDown={event => {
                if (!["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(event.key)) return;
                event.preventDefault();
                setSelectedAnswer(current => {
                  const points = Array.isArray(current)
                    ? current.flatMap(point => {
                        if (!point || typeof point !== "object" || Array.isArray(point) ||
                            typeof point.x !== "number" || typeof point.y !== "number") return [];
                        return [{ x: point.x, y: point.y }];
                      })
                    : [];
                  return moveLastLiveQuizImageMarker(points, event.key);
                });
              }}
              onClick={event => {
                setSelectedAnswer(current => {
                  const points = Array.isArray(current)
                    ? current.flatMap(point => {
                        if (!point || typeof point !== "object" || Array.isArray(point) ||
                            typeof point.x !== "number" || typeof point.y !== "number") return [];
                        return [{ x: point.x, y: point.y }];
                      })
                    : [];
                  if (points.length >= LIVE_QUIZ_MAX_IMAGE_MARKERS) return points;
                  return event.detail === 0
                    ? addKeyboardLiveQuizImageMarker(points)
                    : [...points, imageMarkFromClick(event)];
                });
              }}>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={question.config.imageUrl} alt="Question diagram to mark" className="d-block w-100" />
              {Array.isArray(selectedAnswer) && selectedAnswer.map((point, index) => {
                if (!point || typeof point !== "object" || Array.isArray(point)) return null;
                const x = typeof point.x === "number" ? point.x : 0;
                const y = typeof point.y === "number" ? point.y : 0;
                return <span key={index} className="position-absolute badge rounded-pill text-bg-primary border border-white"
                  style={{ left: `${x}%`, top: `${y}%`, transform: "translate(-50%, -50%)" }}>{index + 1}</span>;
              })}
            </button>
            <p className="small text-secondary mb-0" aria-live="polite">
              {Array.isArray(selectedAnswer) ? selectedAnswer.length : 0} marker(s) placed.
              {Array.isArray(selectedAnswer) && selectedAnswer.length > 0 &&
                (() => {
                  const last = selectedAnswer[selectedAnswer.length - 1];
                  return last && typeof last === "object" && !Array.isArray(last) &&
                    typeof last.x === "number" && typeof last.y === "number"
                    ? ` Last marker: ${last.x.toFixed(1)}%, ${last.y.toFixed(1)}%.`
                    : "";
                })()}
            </p>
            {Array.isArray(selectedAnswer) && selectedAnswer.length > 0 &&
              <button type="button" className="btn btn-sm btn-outline-secondary align-self-start"
                disabled={!canAnswer || disabled}
                onClick={() => setSelectedAnswer(current => Array.isArray(current) ? current.slice(0, -1) : current)}>
                Remove last marker
              </button>}
          </div>}
        {question.questionType === "RANGE_SLIDER" &&
          <label className="d-grid gap-2">
            <span className="form-label small mb-0">Choose a value: {typeof selectedAnswer === "number" ? selectedAnswer : question.config.min ?? 0}</span>
            <input type="range" className="form-range" min={question.config.min ?? 0} max={question.config.max ?? 100}
              step={question.config.step ?? 1}
              value={typeof selectedAnswer === "number" ? selectedAnswer : question.config.min ?? 0}
              disabled={!canAnswer || disabled}
              onChange={event => setSelectedAnswer(Number(event.target.value))} />
            <output className="small text-secondary" aria-live="polite">{typeof selectedAnswer === "number" ? selectedAnswer : question.config.min ?? 0}</output>
          </label>}
        {canAnswer && <button type="button" className="btn btn-primary" disabled={disabled || !answerReady}
          onClick={() => void submitAnswer()}>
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
        <button type="button" className="btn btn-sm btn-outline-secondary" disabled={leaving || discardingPending} onClick={() => void leavePanel()}>{leaving ? "Leaving…" : "Leave session"}</button>
      </div>
    </>}

    {message && <p className="small mb-0" role="status">{message}</p>}
  </section>;
}
