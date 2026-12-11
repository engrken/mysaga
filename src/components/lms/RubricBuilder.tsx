"use client";

import type { ActivityRubricConfig } from "@/lib/activity-rubric";
import { rubricMaximumPoints } from "@/lib/activity-rubric";

type Props = {
  rubric: ActivityRubricConfig;
  disabled?: boolean;
  onChange: (rubric: ActivityRubricConfig) => void;
};

function newId(prefix: string) {
  return `${prefix}-${globalThis.crypto?.randomUUID?.() ?? Math.random().toString(36).slice(2)}`;
}

export function RubricBuilder({ rubric, disabled = false, onChange }: Props) {
  const total = rubricMaximumPoints(rubric);

  function updateLevelLabel(levelId: string, label: string) {
    onChange({
      ...rubric,
      levels: rubric.levels.map(level => level.id === levelId ? { ...level, label } : level)
    });
  }

  function addLevel() {
    if (rubric.levels.length >= 6) return;
    const level = { id: newId("level"), label: `Performance level ${rubric.levels.length + 1}` };
    onChange({
      levels: [...rubric.levels, level],
      criteria: rubric.criteria.map(criterion => {
        const last = criterion.levels[criterion.levels.length - 1];
        return {
          ...criterion,
          levels: [...criterion.levels, {
            levelId: level.id,
            points: Math.max(0, (last?.points ?? 1) - 1),
            descriptor: "Describe the expected performance at this level."
          }]
        };
      })
    });
  }

  function removeLevel(levelId: string) {
    if (rubric.levels.length <= 2) return;
    onChange({
      levels: rubric.levels.filter(level => level.id !== levelId),
      criteria: rubric.criteria.map(criterion => ({
        ...criterion,
        levels: criterion.levels.filter(cell => cell.levelId !== levelId)
      }))
    });
  }

  function updateCriterion(criterionId: string, patch: { title?: string; description?: string }) {
    onChange({
      ...rubric,
      criteria: rubric.criteria.map(criterion =>
        criterion.id === criterionId ? { ...criterion, ...patch } : criterion
      )
    });
  }

  function updateCell(criterionId: string, levelId: string, patch: { points?: number; descriptor?: string }) {
    onChange({
      ...rubric,
      criteria: rubric.criteria.map(criterion => criterion.id !== criterionId ? criterion : ({
        ...criterion,
        levels: criterion.levels.map(cell => cell.levelId === levelId ? { ...cell, ...patch } : cell)
      }))
    });
  }

  function addCriterion() {
    if (rubric.criteria.length >= 20) return;
    const id = newId("criterion");
    onChange({
      ...rubric,
      criteria: [...rubric.criteria, {
        id,
        title: `Criterion ${rubric.criteria.length + 1}`,
        description: "",
        levels: rubric.levels.map((level, index) => ({
          levelId: level.id,
          points: Math.max(0, 5 - index),
          descriptor: "Describe the evidence expected at this level."
        }))
      }]
    });
  }

  function removeCriterion(criterionId: string) {
    if (rubric.criteria.length <= 1) return;
    onChange({ ...rubric, criteria: rubric.criteria.filter(criterion => criterion.id !== criterionId) });
  }

  return (
    <section className="lms-studio-card d-grid gap-3" aria-labelledby="rubric-builder-heading">
      <div className="d-flex flex-wrap justify-content-between align-items-start gap-2">
        <div>
          <p className="lms-eyebrow mb-1">RUBRIC DESIGN</p>
          <h3 id="rubric-builder-heading" className="h6 mb-1">Criteria and performance levels</h3>
          <p className="small text-secondary mb-0">Set your own number of criteria, performance levels, point values, and descriptors.</p>
        </div>
        <span className="badge text-bg-primary fs-6">Total: {total.toLocaleString()} pts</span>
      </div>

      <div>
        <div className="d-flex flex-wrap justify-content-between align-items-center gap-2 mb-2">
          <strong className="small">Performance levels · Highest to lowest</strong>
          <button type="button" className="btn btn-outline-primary btn-sm" onClick={addLevel}
            disabled={disabled || rubric.levels.length >= 6}>Add performance level</button>
        </div>
        <div className="row g-2">
          {rubric.levels.map((level, index) => (
            <div className="col-12 col-sm-6 col-lg-4" key={level.id}>
              <label className="form-label small fw-semibold">Level {index + 1}
                <div className="input-group input-group-sm">
                  <input className="form-control" value={level.label} maxLength={60}
                    aria-label={`Performance level ${index + 1} name`}
                    onChange={event => updateLevelLabel(level.id, event.target.value)}
                    disabled={disabled} />
                  <button type="button" className="btn btn-outline-danger" aria-label={`Remove ${level.label || `level ${index + 1}`}`}
                    onClick={() => removeLevel(level.id)} disabled={disabled || rubric.levels.length <= 2}>×</button>
                </div>
              </label>
            </div>
          ))}
        </div>
        <p className="form-text mb-0">Use 2 to 6 levels. Their order determines the highest-to-lowest scoring sequence.</p>
      </div>

      <div className="border-top pt-3">
        <div className="d-flex flex-wrap justify-content-between align-items-center gap-2 mb-2">
          <div><strong className="small">Assessment criteria</strong><div className="small text-secondary">Use one row for each skill, outcome, or requirement to assess.</div></div>
          <button type="button" className="btn btn-outline-primary btn-sm" onClick={addCriterion}
            disabled={disabled || rubric.criteria.length >= 20}>Add criterion</button>
        </div>
        <div className="table-responsive">
          <table className="table table-bordered align-middle mb-0" style={{ minWidth: Math.max(620, 250 + rubric.levels.length * 250) }}>
            <thead className="table-light">
              <tr>
                <th style={{ minWidth: 220, width: 240 }}>Criterion</th>
                {rubric.levels.map(level => <th key={level.id} style={{ minWidth: 250 }}>{level.label || "Unnamed level"}</th>)}
              </tr>
            </thead>
            <tbody>
              {rubric.criteria.map((criterion, criterionIndex) => (
                <tr key={criterion.id}>
                  <td className="align-top">
                    <label className="form-label small fw-semibold">Criterion {criterionIndex + 1}
                      <input className="form-control form-control-sm" value={criterion.title} maxLength={120}
                        aria-label={`Criterion ${criterionIndex + 1} title`}
                        onChange={event => updateCriterion(criterion.id, { title: event.target.value })}
                        disabled={disabled} />
                    </label>
                    <label className="form-label small">What is being assessed?
                      <textarea className="form-control form-control-sm" rows={3} maxLength={600}
                        value={criterion.description} aria-label={`Criterion ${criterionIndex + 1} description`}
                        onChange={event => updateCriterion(criterion.id, { description: event.target.value })}
                        disabled={disabled} />
                    </label>
                    <button type="button" className="btn btn-link btn-sm text-danger p-0"
                      onClick={() => removeCriterion(criterion.id)} disabled={disabled || rubric.criteria.length <= 1}>
                      Remove criterion
                    </button>
                  </td>
                  {rubric.levels.map((level, levelIndex) => {
                    const cell = criterion.levels.find(item => item.levelId === level.id);
                    const previous = levelIndex > 0
                      ? criterion.levels.find(item => item.levelId === rubric.levels[levelIndex - 1].id)?.points
                      : undefined;
                    const next = levelIndex < rubric.levels.length - 1
                      ? criterion.levels.find(item => item.levelId === rubric.levels[levelIndex + 1].id)?.points
                      : undefined;
                    return (
                      <td className="align-top" key={level.id}>
                        <label className="form-label small fw-semibold">Points
                          <input type="number" className="form-control form-control-sm" min={next ?? 0}
                            max={previous ?? 100000} step="0.01" value={cell?.points ?? ""}
                            aria-label={`${criterion.title || `Criterion ${criterionIndex + 1}`} points for ${level.label}`}
                            onChange={event => updateCell(criterion.id, level.id, {
                              points: event.target.value === "" ? 0 : Number(event.target.value)
                            })} disabled={disabled} />
                        </label>
                        <label className="form-label small">Performance descriptor
                          <textarea className="form-control form-control-sm" rows={4} maxLength={600}
                            value={cell?.descriptor ?? ""}
                            aria-label={`${criterion.title || `Criterion ${criterionIndex + 1}`} descriptor for ${level.label}`}
                            placeholder="Describe the work or evidence expected at this level."
                            onChange={event => updateCell(criterion.id, level.id, { descriptor: event.target.value })}
                            disabled={disabled} />
                        </label>
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="form-text mb-0">The maximum score for each criterion is its highest-level score. Scores must stay the same or decrease toward the lowest level. Add a descriptor in every cell before publishing.</p>
      </div>
    </section>
  );
}
