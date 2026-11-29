"use client";

import type { ReactNode } from "react";
import styles from "./lms-workspace.module.css";

export type ActivityKind = "QUIZ" | "ASSIGNMENT" | "LESSON" | "RESOURCE";

const choices: { kind: ActivityKind; title: string; description: string; symbol: string }[] = [
  { kind: "QUIZ", title: "Create Quiz", description: "Assess learning with question types, a timer, scoring, and feedback.", symbol: "Q" },
  { kind: "ASSIGNMENT", title: "Assignment", description: "Collect student work, documents, media, and written responses.", symbol: "A" },
  { kind: "LESSON", title: "Create Lesson", description: "Build a guided reading lesson with video, files, and completion rules.", symbol: "L" },
  { kind: "RESOURCE", title: "Resource", description: "Share a reference, reading, link, or downloadable material.", symbol: "R" }
];

export function AddActivityModal({
  open,
  disabled,
  onClose,
  onSelect
}: {
  open: boolean;
  disabled?: boolean;
  onClose: () => void;
  onSelect: (kind: ActivityKind) => void;
}) {
  if (!open) return null;

  return (
    <div className={styles.workspace}>
    <div className="lms-modal-backdrop" role="presentation" onMouseDown={event => {
      if (event.target === event.currentTarget) onClose();
    }}>
      <section className="lms-modal-panel" role="dialog" aria-modal="true" aria-labelledby="lms-add-activity-title">
        <header className="d-flex align-items-start justify-content-between gap-3 mb-3">
          <div>
            <p className="lms-eyebrow mb-1">ACTIVITY WORKSPACE</p>
            <h2 className="h5 mb-1" id="lms-add-activity-title">What would you like to create?</h2>
            <p className="small text-secondary mb-0">Choose an activity type to open its editor.</p>
          </div>
          <button type="button" className="btn btn-sm btn-outline-secondary" onClick={onClose} aria-label="Close activity selector">Close</button>
        </header>
        <div className="lms-activity-choice-grid">
          {choices.map(choice => (
            <button
              type="button"
              className="lms-activity-choice"
              key={choice.kind}
              disabled={disabled}
              onClick={() => onSelect(choice.kind)}
            >
              <span className="lms-activity-choice-icon" aria-hidden="true">{choice.symbol}</span>
              <span className="lms-activity-choice-copy">
                <strong>{choice.title}</strong>
                <span>{choice.description}</span>
              </span>
              <span aria-hidden="true" className="lms-activity-choice-arrow">→</span>
            </button>
          ))}
        </div>
        <footer className="d-flex justify-content-end mt-3">
          <button type="button" className="btn btn-outline-secondary btn-sm" onClick={onClose}>Cancel</button>
        </footer>
      </section>
    </div>
    </div>
  );
}

export function WorkspacePreviewNotice({ children }: { children?: ReactNode }) {
  return (
    <div className="alert alert-info small mb-3" role="note">
      <strong>Builder preview.</strong> {children ?? "This first UI foundation is interactive in the editor, but the advanced settings are not yet saved to the activity API or used for official student grading."}
    </div>
  );
}
