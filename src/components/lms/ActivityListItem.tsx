"use client";

import type { ReactNode } from "react";
import styles from "./lms-workspace.module.css";

export function ActivityListItem({
  title, description, statusLabel, isDraft, disabled = false, disabledReason, editDisabled = false, editDisabledReason,
  publishDisabled = false, previewDisabled = false, moveToDraftDisabled = false, moveToDraftDisabledReason,
  removeDisabled = false, removeDisabledReason, onPreview, onEdit, onPublish, onMoveToDraft, onRemove, extraActions, children
}: {
  title: string;
  description: string;
  statusLabel: string;
  isDraft: boolean;
  disabled?: boolean;
  disabledReason?: string;
  editDisabled?: boolean;
  editDisabledReason?: string;
  publishDisabled?: boolean;
  previewDisabled?: boolean;
  moveToDraftDisabled?: boolean;
  moveToDraftDisabledReason?: string;
  removeDisabled?: boolean;
  removeDisabledReason?: string;
  onPreview: () => void;
  onEdit: () => void;
  onPublish: () => void;
  onMoveToDraft?: () => void;
  onRemove: () => void;
  extraActions?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <li className="list-group-item d-grid gap-2">
      <div className="d-flex flex-wrap justify-content-between align-items-center gap-2">
        <div className="text-break min-width-0">
          <b>{title}</b>
          <div className="small text-secondary">{description} · {statusLabel}</div>
        </div>
        <div className={styles.activityActions} aria-label={`${title} actions`}>
          <button type="button" className="btn btn-secondary btn-sm px-3 py-1"
            disabled={previewDisabled} title={previewDisabled ? "Wait until the current save or action finishes before previewing." : undefined} onClick={onPreview}>Preview</button>
          <button type="button" className="btn btn-secondary btn-sm px-3 py-1"
            disabled={disabled || editDisabled} title={disabled ? disabledReason ?? "Editing is unavailable in the current class state." : editDisabled ? editDisabledReason ?? "This item cannot be edited in its current state." : undefined} onClick={onEdit}>Edit</button>
          <button type="button" className="btn btn-primary btn-sm px-3 py-1"
            disabled={disabled || !isDraft || publishDisabled} title={disabled || publishDisabled ? disabledReason ?? "Publishing is unavailable in the current state." : !isDraft ? statusLabel === "Closed" ? "The teacher closed this item; it cannot be republished." : "Edit the published item and save it as a draft before republishing." : undefined} onClick={onPublish}>Publish activity</button>
          {onMoveToDraft && <button type="button" className="btn btn-outline-primary btn-sm px-3 py-1"
            disabled={disabled || moveToDraftDisabled}
            title={disabled ? disabledReason : moveToDraftDisabled ? moveToDraftDisabledReason ?? "Moving this item to Draft is unavailable." : "Hide this item from students and preserve all existing student work."}
            onClick={onMoveToDraft}>Move to Draft</button>}
          <button type="button" className={`btn btn-sm ${styles.activityRemove}`}
            disabled={disabled || !isDraft || removeDisabled}
            title={disabled ? disabledReason : !isDraft ? "Only draft learning items can be removed." : removeDisabled ? removeDisabledReason : undefined}
            onClick={onRemove}>Remove</button>
          {extraActions}
        </div>
      </div>
      {removeDisabled && removeDisabledReason && <small className="text-warning" role="status">{removeDisabledReason}</small>}
      {children}
    </li>
  );
}
