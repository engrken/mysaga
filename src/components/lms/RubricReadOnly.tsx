"use client";

import type { ActivityRubricConfig, ActivityRubricEvaluation } from "@/lib/activity-rubric";
import { rubricMaximumPoints } from "@/lib/activity-rubric";

export function RubricReadOnly({ rubric, evaluation, heading = "Assessment rubric" }: {
  rubric: ActivityRubricConfig | null | undefined;
  evaluation?: ActivityRubricEvaluation | null;
  heading?: string;
}) {
  if (!rubric) return null;
  const shownRubric = evaluation?.rubricSnapshot ?? rubric;
  const scores = new Map((evaluation?.criteria ?? []).map(item => [item.criterionId, item]));
  return (
    <section className="border rounded p-3 my-3" aria-label={heading}>
      <div className="d-flex flex-wrap justify-content-between align-items-center gap-2 mb-2">
        <h4 className="h6 mb-0">{heading}</h4>
        <span className="small text-secondary">Maximum: {rubricMaximumPoints(shownRubric)} points</span>
      </div>
      <div className="table-responsive">
        <table className="table table-bordered table-sm align-middle mb-0" style={{ minWidth: 520 }}>
          <thead className="table-light">
            <tr>
              <th style={{ minWidth: 160 }}>Criteria</th>
              {shownRubric.levels.map(level => <th key={level.id} style={{ minWidth: 150 }}>{level.label}</th>)}
            </tr>
          </thead>
          <tbody>
            {shownRubric.criteria.map(criterion => {
              const result = scores.get(criterion.id);
              return (
                <tr key={criterion.id}>
                  <th scope="row">
                    {criterion.title}
                    {criterion.description && <div className="small text-secondary fw-normal mt-1">{criterion.description}</div>}
                    {result && <div className="small text-success mt-2">Awarded: {result.points} pts · {result.levelLabel}</div>}
                    {result?.comment && <div className="small fw-normal mt-2">{result.comment}</div>}
                  </th>
                  {shownRubric.levels.map(level => {
                    const cell = criterion.levels.find(item => item.levelId === level.id);
                    const selected = result?.levelId === level.id;
                    return (
                      <td key={level.id} className={selected ? "table-success" : ""}>
                        <strong>{cell?.points ?? 0} pts</strong>
                        <div className="small mt-1">{cell?.descriptor || "—"}</div>
                        {selected && <span className="badge text-bg-success mt-2">Selected</span>}
                      </td>
                    );
                  })}
                </tr>
              );
            })}
          </tbody>
          {evaluation && <tfoot className="table-light">
            <tr>
              <th colSpan={shownRubric.levels.length + 1}>
                Score awarded: {evaluation.totalPoints} / {evaluation.maximumPoints}
                {evaluation.feedback && <p className="small fw-normal mb-0 mt-1" style={{ whiteSpace: "pre-wrap" }}>{evaluation.feedback}</p>}
              </th>
            </tr>
          </tfoot>}
        </table>
      </div>
    </section>
  );
}
