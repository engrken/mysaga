"use client";

import { useState } from "react";

type Item = {
  versionKey: string; questionId: string; isCurrent: boolean; questionType: string;
  prompt: string; points: number; orderIndex: number; attempts: number; answered: number;
  unanswered: number; graded: number; pendingManual: number; correct: number; correctSample: number;
  correctRate: number | null; facilityIndex: number | null; discriminationIndex: number | null;
  discriminationSample: number;
  options: { id: string; label: string; selected: number; isCorrect: boolean }[];
  recommendation: string;
};
type Analysis = {
  attemptsAnalyzed: number; totalSubmittedAttempts: number; truncated: boolean;
  analysisLimit: number; items: Item[];
};
const pct = (value: number | null) => value === null ? "Not available" : (value * 100).toFixed(1) + "%";
const coefficient = (value: number | null) => value === null ? "Insufficient sample" : value.toFixed(2);

export function LmsQuizItemAnalysis({ quizId, onReviseItem }: {
  quizId: string; onReviseItem: (questionId: string) => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const [loading, setLoading] = useState(false);
  const [analysis, setAnalysis] = useState<Analysis | null>(null);
  const [failure, setFailure] = useState("");

  async function toggle() {
    if (expanded) { setExpanded(false); return; }
    setExpanded(true);
    if (analysis || loading) return;
    setLoading(true);
    setFailure("");
    try {
      const response = await fetch("/api/lms/quizzes/" + encodeURIComponent(quizId) + "/item-analysis", { cache: "no-store" });
      const data = await response.json().catch(() => null);
      if (!response.ok || !data || !Array.isArray(data.items)) throw new Error(data?.error || "Quiz item analysis could not be loaded.");
      setAnalysis(data as Analysis);
    } catch (cause) {
      setFailure(cause instanceof Error ? cause.message : "Quiz item analysis could not be loaded.");
    } finally { setLoading(false); }
  }

  return <section className="mt-3 border rounded p-3 d-grid gap-3" aria-label="Quiz item analysis">
    <div className="d-flex flex-wrap align-items-center justify-content-between gap-2">
      <div><strong>Question item analysis</strong><p className="small text-secondary mb-0">Review item difficulty, discrimination, and student answer patterns.</p></div>
      <button type="button" className="btn btn-sm btn-outline-primary" aria-expanded={expanded} onClick={() => void toggle()}>
        {expanded ? "Hide item analysis" : "View item analysis"}
      </button>
    </div>
    {expanded && loading && <p className="small text-secondary mb-0" role="status">Loading submitted quiz responses…</p>}
    {expanded && failure && <div className="alert alert-warning mb-0" role="alert">{failure}
      <button type="button" className="btn btn-sm btn-link" onClick={() => { setAnalysis(null); setExpanded(false); setFailure(""); }}>Close and retry</button>
    </div>}
    {expanded && analysis && <>
      <div className="d-flex flex-wrap gap-3 small text-secondary">
        <span><strong>{analysis.totalSubmittedAttempts}</strong> submitted attempts</span>
        <span><strong>{analysis.attemptsAnalyzed}</strong> analyzed</span>
        {analysis.truncated && <span className="text-warning">Showing the {analysis.analysisLimit} most recent submissions.</span>}
      </div>
      <div className="d-grid gap-3">
        {analysis.items.map(item => <article className="border rounded p-3 d-grid gap-2" key={item.versionKey}>
          <div className="d-flex flex-wrap align-items-start justify-content-between gap-2">
            <div className="d-grid gap-1">
              <div className="d-flex flex-wrap gap-2 align-items-center">
                <strong>Question {item.orderIndex + 1}</strong>
                <span className="badge text-bg-light">{item.questionType.replaceAll("_", " ")}</span>
                {item.isCurrent ? <span className="badge text-bg-success">Current version</span> : <span className="badge text-bg-secondary">Previous version</span>}
              </div>
              <p className="mb-0">{item.prompt}</p>
            </div>
            <span className="small text-secondary">{item.points} point(s)</span>
          </div>
          <div className="row g-2">
            <div className="col-6 col-lg-3"><div className="bg-body-tertiary rounded p-2 h-100">
              <div className="small text-secondary">Facility</div><strong>{pct(item.facilityIndex)}</strong>
              <div className="small text-secondary">Average points earned / available</div>
            </div></div>
            <div className="col-6 col-lg-3"><div className="bg-body-tertiary rounded p-2 h-100">
              <div className="small text-secondary">Fully correct</div><strong>{pct(item.correctRate)}</strong>
              <div className="small text-secondary">{item.correct} of {item.correctSample} responses with correctness data</div>
            </div></div>
            <div className="col-6 col-lg-3"><div className="bg-body-tertiary rounded p-2 h-100">
              <div className="small text-secondary">Discrimination</div><strong>{coefficient(item.discriminationIndex)}</strong>
              <div className="small text-secondary">{item.discriminationSample} fully graded attempts</div>
            </div></div>
            <div className="col-6 col-lg-3"><div className="bg-body-tertiary rounded p-2 h-100">
              <div className="small text-secondary">Responses</div><strong>{item.answered} / {item.attempts}</strong>
              <div className="small text-secondary">{item.unanswered} unanswered · {item.pendingManual} pending review</div>
            </div></div>
          </div>
          {item.options.length > 0 && <div className="d-grid gap-1">
            <strong className="small">Answer-choice distribution</strong>
            <div className="table-responsive"><table className="table table-sm align-middle mb-0">
              <thead><tr><th scope="col">Choice</th><th scope="col" className="text-end">Selected</th><th scope="col">Key</th></tr></thead>
              <tbody>{item.options.map(option => <tr key={option.id}>
                <td>{option.label}</td><td className="text-end">{option.selected}</td>
                <td>{option.isCorrect ? <span className="text-success fw-semibold">Correct</span> : "Distractor"}</td>
              </tr>)}</tbody>
            </table></div>
          </div>}
          <div className="small"><strong>Suggested review:</strong> {item.recommendation}</div>
          {item.isCurrent && <div><button type="button" className="btn btn-sm btn-outline-primary" onClick={() => onReviseItem(item.questionId)}>Revise this item</button></div>}
        </article>)}
      </div>
      <p className="small text-secondary mb-0">Facility is average normalized points earned. Discrimination is the correlation between normalized item performance and normalized performance on the remaining quiz, using fully graded attempts. Treat small samples as guidance, not a final judgment.</p>
    </>}
  </section>;
}
