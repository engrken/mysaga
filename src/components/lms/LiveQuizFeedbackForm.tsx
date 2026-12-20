"use client";

import { useState, type FormEvent } from "react";

const feedbackOptions = [
  { value: "REALTIME", label: "Real-time updates" },
  { value: "CONNECTION", label: "Connection or reconnecting" },
  { value: "QUESTION_QUALITY", label: "Question display or quality" },
  { value: "ANSWER_CONTROLS", label: "Answer controls" },
  { value: "LEADERBOARD", label: "Leaderboard and scores" },
  { value: "MOBILE_EXPERIENCE", label: "Phone or tablet experience" },
  { value: "OTHER", label: "Something else" }
] as const;

type FeedbackTag = typeof feedbackOptions[number]["value"];

export default function LiveQuizFeedbackForm({ sessionId }: { sessionId: string }) {
  const [rating, setRating] = useState(0);
  const [tags, setTags] = useState<FeedbackTag[]>([]);
  const [comment, setComment] = useState("");
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);
  const [message, setMessage] = useState("");

  const toggleTag = (tag: FeedbackTag) => {
    setTags(current => current.includes(tag)
      ? current.filter(value => value !== tag)
      : current.length >= 5 ? current : [...current, tag]);
  };

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setMessage("");
    try {
      const response = await fetch(
        `/api/lms/live-quiz/sessions/${encodeURIComponent(sessionId)}/feedback`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          cache: "no-store",
          body: JSON.stringify({ rating, tags, comment })
        }
      );
      const payload = await response.json().catch(() => null) as { error?: unknown } | null;
      if (!response.ok) {
        setMessage(payload && typeof payload.error === "string"
          ? payload.error
          : "SAGA could not save this feedback. Please try again.");
        return;
      }
      setSaved(true);
      setMessage("Thank you. Your feedback was saved for this Live Quiz session.");
    } catch {
      setMessage("Your feedback could not be sent. Check your connection and try again.");
    } finally {
      setBusy(false);
    }
  };

  return <section className="border rounded p-3 d-grid gap-3" aria-label="Live Quiz feedback">
    <div>
      <strong className="d-block">How was this Live Quiz?</strong>
      <small className="text-secondary">Your feedback helps improve the real classroom experience. It does not affect academic grades.</small>
    </div>
    {saved ? <div className="d-flex flex-wrap align-items-center justify-content-between gap-2">
      <p className="small text-success mb-0" role="status">{message}</p>
      <button type="button" className="btn btn-sm btn-outline-secondary" onClick={() => { setSaved(false); setMessage(""); }}>
        Edit feedback
      </button>
    </div> : <form className="d-grid gap-3" onSubmit={submit}>
      <fieldset className="border-0 p-0 m-0">
        <legend className="form-label small fw-semibold mb-2">Overall experience</legend>
        <div className="d-flex flex-wrap gap-2" role="radiogroup" aria-label="Overall experience rating">
          {[1, 2, 3, 4, 5].map(value => <label key={value} className={`btn btn-sm btn-outline-secondary ${rating === value ? "active" : ""}`}>
            <input
              className="visually-hidden"
              type="radio"
              name={`live-quiz-rating-${sessionId}`}
              value={value}
              required={value === 1}
              checked={rating === value}
              disabled={busy}
              onChange={() => setRating(value)}
            />
            <span aria-hidden="true">{value}</span>
            <span className="visually-hidden">{value} out of 5</span>
          </label>)}
        </div>
        <small className="text-secondary">1 = needs major improvement · 5 = worked very well</small>
      </fieldset>

      <fieldset className="border-0 p-0 m-0">
        <legend className="form-label small fw-semibold mb-2">What should we review? (optional, up to 5)</legend>
        <div className="d-flex flex-wrap gap-2">
          {feedbackOptions.map(option => <label key={option.value} className="form-check form-check-inline border rounded px-2 py-1 m-0">
            <input
              className="form-check-input me-2"
              type="checkbox"
              checked={tags.includes(option.value)}
              disabled={busy || (!tags.includes(option.value) && tags.length >= 5)}
              onChange={() => toggleTag(option.value)}
            />
            <span className="form-check-label small">{option.label}</span>
          </label>)}
        </div>
      </fieldset>

      <label>
        <span className="form-label small fw-semibold">Comments (optional)</span>
        <textarea
          className="form-control"
          rows={3}
          maxLength={1500}
          value={comment}
          disabled={busy}
          onChange={event => setComment(event.target.value)}
          placeholder="What worked well or should we improve? Please do not include passwords or sensitive personal information."
        />
        <small className="text-secondary">{comment.length}/1500 characters</small>
      </label>

      <div className="d-flex flex-wrap align-items-center justify-content-between gap-2">
        {message && <small className="text-danger" role="alert">{message}</small>}
        <button type="submit" className="btn btn-sm btn-primary ms-auto" disabled={busy}>
          {busy ? "Saving feedback…" : "Send feedback"}
        </button>
      </div>
    </form>}
  </section>;
}
