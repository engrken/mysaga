"use client";

import { useState } from "react";
import type {
  ActivityRubricConfig,
  ActivityRubricEvaluation,
  ActivityRubricSelection
} from "@/lib/activity-rubric";

export function RubricGradingPanel({ rubric, initialEvaluation, disabled = false, submitLabel = "Save rubric grade", onSubmit }: {
  rubric: ActivityRubricConfig;
  initialEvaluation?: ActivityRubricEvaluation | null;
  disabled?: boolean;
  submitLabel?: string;
  onSubmit: (grade: { criterionScores: ActivityRubricSelection[]; feedback: string }) => void;
}) {
  const initialByCriterion = Object.fromEntries((initialEvaluation?.criteria ?? []).map(item => [item.criterionId, item]));
  const [levels, setLevels] = useState<Record<string, string>>(() => Object.fromEntries(
    rubric.criteria.map(criterion => [criterion.id, initialByCriterion[criterion.id]?.levelId ?? ""])
  ));
  const [comments, setComments] = useState<Record<string, string>>(() => Object.fromEntries(
    rubric.criteria.map(criterion => [criterion.id, initialByCriterion[criterion.id]?.comment ?? ""])
  ));
  const [feedback, setFeedback] = useState(initialEvaluation?.feedback ?? "");
  const complete = rubric.criteria.every(criterion =>
    !!levels[criterion.id] && criterion.levels.some(cell => cell.levelId === levels[criterion.id])
  );
  const total = rubric.criteria.reduce((sum, criterion) =>
    sum + (criterion.levels.find(cell => cell.levelId === levels[criterion.id])?.points ?? 0), 0
  );
  const maximum = rubric.criteria.reduce((sum, criterion) =>
    sum + (criterion.levels.find(cell => cell.levelId === rubric.levels[0].id)?.points ?? 0), 0
  );

  return (
    <form className="border rounded p-3 d-grid gap-3" onSubmit={event => {
      event.preventDefault();
      if (!complete || disabled) return;
      onSubmit({
        criterionScores: rubric.criteria.map(criterion => ({
          criterionId: criterion.id,
          levelId: levels[criterion.id],
          comment: comments[criterion.id] ?? ""
        })),
        feedback
      });
    }}>
      <div className="d-flex justify-content-between align-items-center gap-2">
        <strong>Rubric assessment</strong>
        <span className="badge text-bg-primary">{complete ? total : "—"} / {maximum} pts</span>
      </div>
      {rubric.criteria.map((criterion, index) => {
        const selectedCell = criterion.levels.find(cell => cell.levelId === levels[criterion.id]);
        const selectedLevel = rubric.levels.find(level => level.id === levels[criterion.id]);
        return (
          <fieldset className="border-top pt-3 d-grid gap-2" key={criterion.id}>
            <legend className="float-none fs-6 fw-semibold mb-0">{index + 1}. {criterion.title}</legend>
            {criterion.description && <p className="small text-secondary mb-0">{criterion.description}</p>}
            <label className="form-label small mb-0">Performance level
              <select className="form-select form-select-sm" required value={levels[criterion.id] ?? ""}
                onChange={event => setLevels(current => ({ ...current, [criterion.id]: event.target.value }))}
                disabled={disabled}>
                <option value="">Choose a level</option>
                {rubric.levels.map(level => {
                  const cell = criterion.levels.find(item => item.levelId === level.id);
                  return <option key={level.id} value={level.id}>{level.label} · {cell?.points ?? 0} pts</option>;
                })}
              </select>
            </label>
            {selectedCell && <div className="rounded bg-body-tertiary p-2 small">
              <strong>{selectedLevel?.label} · {selectedCell.points} points</strong>
              <p className="mb-0 mt-1">{selectedCell.descriptor}</p>
            </div>}
            <label className="form-label small mb-0">Criterion feedback (optional)
              <textarea className="form-control form-control-sm" rows={2} maxLength={1000}
                value={comments[criterion.id] ?? ""}
                onChange={event => setComments(current => ({ ...current, [criterion.id]: event.target.value }))}
                disabled={disabled} />
            </label>
          </fieldset>
        );
      })}
      <label className="form-label small mb-0">Overall feedback (optional)
        <textarea className="form-control" rows={3} maxLength={4000} value={feedback}
          onChange={event => setFeedback(event.target.value)} disabled={disabled} />
      </label>
      <div className="d-flex flex-wrap justify-content-between align-items-center gap-2">
        <span className="small text-secondary">Every criterion needs one selected performance level.</span>
        <button type="submit" className="btn btn-outline-primary btn-sm" disabled={disabled || !complete}>{submitLabel}</button>
      </div>
    </form>
  );
}
