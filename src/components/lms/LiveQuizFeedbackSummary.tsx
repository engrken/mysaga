"use client";

import { useState } from "react";

type LiveQuizFeedbackSummaryData = {
  responseCount: number;
  averageRating: number | null;
  ratingCounts: Record<string, number>;
  tagCounts: Record<string, number>;
  comments: Array<{ role: "Student" | "Host"; comment: string; submittedAt: string }>;
};

const tagLabels: Record<string, string> = {
  REALTIME: "Real-time updates",
  CONNECTION: "Connection or reconnecting",
  QUESTION_QUALITY: "Question display or quality",
  ANSWER_CONTROLS: "Answer controls",
  LEADERBOARD: "Leaderboard and scores",
  MOBILE_EXPERIENCE: "Phone or tablet experience",
  OTHER: "Something else"
};

export default function LiveQuizFeedbackSummary({ sessionId }: { sessionId: string }) {
  const [summary, setSummary] = useState<LiveQuizFeedbackSummaryData | null>(null);
  const [expanded, setExpanded] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");

  const load = async () => {
    setBusy(true);
    setMessage("");
    try {
      const response = await fetch(
        `/api/lms/live-quiz/sessions/${encodeURIComponent(sessionId)}/feedback`,
        { method: "GET", cache: "no-store", headers: { Accept: "application/json" } }
      );
      const payload = await response.json().catch(() => null) as {
        error?: unknown;
        summary?: LiveQuizFeedbackSummaryData;
      } | null;
      if (!response.ok || !payload?.summary) {
        setMessage(payload && typeof payload.error === "string"
          ? payload.error
          : "SAGA could not load the class feedback.");
        return;
      }
      setSummary(payload.summary);
      setExpanded(true);
    } catch {
      setMessage("Class feedback could not be loaded. Check your connection and try again.");
    } finally {
      setBusy(false);
    }
  };

  const tagEntries = summary
    ? Object.entries(summary.tagCounts).sort((a, b) => b[1] - a[1])
    : [];

  return <section className="d-grid gap-2">
    <button type="button" className="btn btn-sm btn-outline-primary align-self-start"
      disabled={busy} aria-expanded={expanded} onClick={() => expanded ? setExpanded(false) : void load()}>
      {busy ? "Loading class feedback…" : expanded ? "Hide class feedback" : "View class feedback"}
    </button>
    {message && <p className="small text-danger mb-0" role="alert">{message}</p>}
    {expanded && summary && <div className="border rounded p-3 d-grid gap-3" aria-label="Anonymized class feedback summary">
      <div className="d-flex flex-wrap align-items-center justify-content-between gap-2">
        <div>
          <strong className="d-block">Class feedback</strong>
          <small className="text-secondary">Responses are shown without student names.</small>
        </div>
        <div className="text-end">
          <strong className="fs-5">{summary.averageRating === null ? "—" : `${summary.averageRating}/5`}</strong>
          <small className="d-block text-secondary">{summary.responseCount} response(s)</small>
        </div>
      </div>

      <div className="d-grid gap-2">
        {[5, 4, 3, 2, 1].map(rating => {
          const count = summary.ratingCounts[String(rating)] ?? 0;
          const percent = summary.responseCount > 0 ? (count / summary.responseCount) * 100 : 0;
          return <div key={rating} className="d-flex align-items-center gap-2 small">
            <span className="text-nowrap">{rating} / 5</span>
            <div className="progress flex-grow-1" role="progressbar"
              aria-label={`${rating} out of 5 ratings`} aria-valuenow={count}
              aria-valuemin={0} aria-valuemax={summary.responseCount}>
              <div className="progress-bar" style={{ width: `${percent}%` }} />
            </div>
            <span className="text-secondary">{count}</span>
          </div>;
        })}
      </div>

      {tagEntries.length > 0 && <div>
        <strong className="small d-block mb-2">Common feedback areas</strong>
        <div className="d-flex flex-wrap gap-2">
          {tagEntries.map(([tag, count]) => <span key={tag} className="badge text-bg-light border text-dark">
            {tagLabels[tag] ?? tag} · {count}
          </span>)}
        </div>
      </div>}

      {summary.comments.length > 0 ? <div className="d-grid gap-2">
        <strong className="small">Comments</strong>
        {summary.comments.map((item, index) => <blockquote key={index} className="border-start border-3 ps-3 mb-0">
          <p className="small mb-1">{item.comment}</p>
          <footer className="text-secondary small">{item.role} · {new Date(item.submittedAt).toLocaleString()}</footer>
        </blockquote>)}
      </div> : <p className="small text-secondary mb-0">No written comments have been submitted.</p>}
    </div>}
  </section>;
}
