"use client";

import type { ReactNode } from "react";
import styles from "./lms-workspace.module.css";

export function ActivityListItem({
  title, description, statusLabel, isDraft, disabled = false, disabledReason, editDisabled = false, editDisabledReason,
  publishDisabled = false, previewDisabled = false, onPreview, onEdit, onPublish, onRemove, extraActions, children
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
  onPreview: () => void;
  onEdit: () => void;
  onPublish: () => void;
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
          <button type="button" className={`btn btn-sm ${styles.activityRemove}`}
            disabled={disabled || !isDraft} title={disabled ? disabledReason : !isDraft ? "Only draft learning items can be removed." : undefined} onClick={onRemove}>Remove</button>
          {extraActions}
        </div>
      </div>
      {children}
    </li>
  );
}
