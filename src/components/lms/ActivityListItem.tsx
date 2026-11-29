"use client";

import { useState } from "react";
import styles from "./lms-workspace.module.css";

export type ActivityListItemRecord = {
  id: string;
  title: string;
  kind: "QUIZ" | "ASSIGNMENT" | "RESOURCE" | "LESSON";
  status: "DRAFT" | "OPEN" | "CLOSED";
  instructions?: string | null;
  materialUrl?: string | null;
  meta?: string;
};

export function ActivityListItem({
  activity,
  disabled = false,
  canEdit = true,
  canPublish = true,
  canRemove = true,
  onPreview,
  onEdit,
  onPublish,
  onRemove
}: {
  activity: ActivityListItemRecord;
  disabled?: boolean;
  canEdit?: boolean;
  canPublish?: boolean;
  canRemove?: boolean;
  onPreview?: () => void;
  onEdit: () => void;
  onPublish: () => void;
  onRemove: () => void;
}) {
  const [previewOpen, setPreviewOpen] = useState(false);
  const kindLabel = {
    QUIZ: "Quiz",
    ASSIGNMENT: "Assignment",
    RESOURCE: "Resource",
    LESSON: "Lesson"
  }[activity.kind];

  function preview() {
    onPreview?.();
    setPreviewOpen(true);
  }

  return (
    <>
      <li className="list-group-item d-flex flex-wrap gap-2 justify-content-between align-items-center">
        <div className="text-break min-width-0">
          <strong>{activity.title}</strong>
          <div className="small text-secondary">{kindLabel} · {activity.meta ?? (activity.status === "OPEN" ? "Published" : activity.status === "CLOSED" ? "Closed" : "Draft")}</div>
        </div>
        <div className={styles.activityActions} role="group" aria-label={`${kindLabel} actions`}>
          <button type="button" className="btn btn-secondary text-xs px-3 py-1.5" disabled={disabled} onClick={preview}>Preview</button>
          <button type="button" className="btn btn-secondary text-xs px-3 py-1.5" disabled={disabled || !canEdit} onClick={onEdit}>Edit draft</button>
          <button type="button" className="btn btn-primary text-xs px-3 py-1.5" disabled={disabled || !canPublish} onClick={onPublish}>Publish activity</button>
          <button type="button" className={`btn text-xs px-2.5 py-1.5 ${styles.activityRemove}`} disabled={disabled || !canRemove} onClick={onRemove}>Remove</button>
        </div>
      </li>
      {previewOpen && <div className={styles.previewBackdrop} role="presentation" onMouseDown={event => {
        if (event.target === event.currentTarget) setPreviewOpen(false);
      }}>
        <section className={styles.previewPanel} role="dialog" aria-modal="true" aria-labelledby={`activity-preview-${activity.id}`}>
          <header className="d-flex align-items-start justify-content-between gap-3">
            <div>
              <p className="lms-eyebrow mb-1">LEARNING ITEM PREVIEW</p>
              <h2 className="h5 mb-1" id={`activity-preview-${activity.id}`}>{activity.title}</h2>
              <small className="text-secondary">{kindLabel} · {activity.status === "OPEN" ? "Published" : activity.status === "CLOSED" ? "Closed" : "Draft"}</small>
            </div>
            <button type="button" className="btn btn-outline-secondary btn-sm" onClick={() => setPreviewOpen(false)}>Close</button>
          </header>
          <div className="border-top pt-3 mt-3 d-grid gap-3">
            {activity.instructions?.trim()
              ? <div className="lesson-content" dangerouslySetInnerHTML={{ __html: activity.instructions }} />
              : <p className="text-secondary mb-0">No instructions have been added yet.</p>}
            {activity.materialUrl && <a href={activity.materialUrl} target="_blank" rel="noreferrer">Open learning material ↗</a>}
            <p className="small text-secondary mb-0">This is a teacher-side preview. Student availability follows the publication and opening settings.</p>
          </div>
        </section>
      </div>}
    </>
  );
}
