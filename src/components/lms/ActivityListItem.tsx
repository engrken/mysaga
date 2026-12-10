"use client";

import type { MouseEvent, ReactNode } from "react";
import styles from "./lms-workspace.module.css";

export function ActivityListItem({
  title, description, metadata, statusLabel, isDraft, isPublished,
  disabled = false, disabledReason, editDisabled = false, editDisabledReason,
  publishDisabled = false, previewDisabled = false, moveToDraftDisabled = false, moveToDraftDisabledReason,
  removeDisabled = false, removeDisabledReason, onPreview, onEdit, onPublish, onMoveToDraft, onRemove, extraActions, children
}: {
  title: string;
  description: string;
  metadata?: ReactNode;
  statusLabel: string;
  isDraft: boolean;
  isPublished: boolean;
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
  const publishActionDisabled = disabled || !isDraft || publishDisabled;
  const publishActionReason = disabled
    ? disabledReason ?? "Publishing is unavailable in the current class state."
    : !isDraft
      ? statusLabel === "Closed"
        ? "This item is closed and cannot be republished. Create a new learning item instead."
        : "Only Draft learning items can be published."
      : publishDisabled ? "Publishing is unavailable in the current Activities mode." : undefined;

  const runMenuAction = (action: () => void) => (event: MouseEvent<HTMLButtonElement>) => {
    event.currentTarget.closest("details")?.removeAttribute("open");
    action();
  };

  return (
    <li className="list-group-item d-grid gap-2">
      <div className={styles.activityRow}>
        <div className={styles.activityContent}>
          <b className={styles.activityTitle}>{title}</b>
          <div className={styles.activityDescription}>{description}</div>
          {metadata && <div className={styles.activityMeta}>{metadata}</div>}
          <div className={styles.activityStatusRow}>
            <span className={`${styles.activityStatus} ${isPublished ? styles.activityStatusPublished : statusLabel === "Closed" ? styles.activityStatusClosed : styles.activityStatusDraft}`}>
              {statusLabel}
            </span>
          </div>
        </div>
        <div className={styles.activityActions} aria-label={`${title} actions`}>
          <button type="button" className={`${styles.activityButton} ${styles.activityButtonPrimary}`}
            disabled={disabled || editDisabled}
            title={disabled ? disabledReason ?? "Editing is unavailable in the current class state." : editDisabled ? editDisabledReason ?? "This item cannot be edited in its current state." : undefined}
            aria-label={`Edit ${description.toLowerCase()}: ${title}`}
             onClick={onEdit}>Edit</button>
          <button type="button" className={`${styles.activityButton} ${styles.activityButtonSecondary}`}
            disabled={previewDisabled}
            title={previewDisabled ? "Wait until the current save or action finishes before previewing." : undefined}
            onClick={onPreview}>Preview</button>
          <details className={styles.activityOverflow}>
            <summary className={styles.activityMore} aria-label={`More actions for ${title}`} title="More actions">
              <span aria-hidden="true">⋮</span>
            </summary>
            <div className={styles.activityMenu} aria-label={`${title} secondary actions`}>
              {isPublished && onMoveToDraft
                ? <button type="button" className={`${styles.activityButton} ${styles.activityMenuSecondary}`}
                    disabled={disabled || moveToDraftDisabled}
                    title={disabled ? disabledReason : moveToDraftDisabled ? moveToDraftDisabledReason ?? "Unpublishing is unavailable." : "Move this item to Draft and preserve student work."}
                    onClick={runMenuAction(onMoveToDraft)}>Unpublish</button>
                : <button type="button" className={`${styles.activityButton} ${styles.activityMenuPrimary}`}
                    disabled={publishActionDisabled}
                    title={publishActionDisabled ? publishActionReason : "Publish this learning item for students."}
                    onClick={runMenuAction(onPublish)}>Publish activity</button>}
              {extraActions && <div className={styles.activityMenuExtras}>{extraActions}</div>}
              <button type="button" className={`${styles.activityButton} ${styles.activityMenuDanger}`}
                disabled={disabled || !isDraft || removeDisabled}
                title={disabled ? disabledReason : !isDraft ? "Only Draft learning items can be removed." : removeDisabled ? removeDisabledReason : "Permanently remove this Draft learning item."}
                onClick={runMenuAction(onRemove)}>Remove</button>
            </div>
          </details>
        </div>
      </div>
      {editDisabled && editDisabledReason && <small className="text-warning" role="status">{editDisabledReason}</small>}
      {removeDisabled && removeDisabledReason && <small className="text-warning" role="status">{removeDisabledReason}</small>}
      {children}
    </li>
  );
}
