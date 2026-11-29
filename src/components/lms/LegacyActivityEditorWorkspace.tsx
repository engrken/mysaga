"use client";

import { useState } from "react";
import { ActivityRichEditor } from "@/components/ActivityRichEditor";
import FeedbackDialog from "@/components/FeedbackDialog";
import styles from "./lms-workspace.module.css";

export type LegacyLearningDraft = {
  title: string;
  topic: string;
  instructions: string;
  materialUrl: string;
  opens: string;
  due: string;
  maxScore: string;
  practice: boolean;
  categoryId: string;
  itemWeight: string;
};

export type LegacyLearningKind = "ASSIGNMENT" | "RESOURCE";

export type LegacyActivityEditorWorkspaceProps = {
  draft: LegacyLearningDraft;
  categories: { id: string; label: string }[];
  isEditing: boolean;
  disabled?: boolean;
  publishDisabled?: boolean;
  saving?: boolean;
  onChange: (patch: Partial<LegacyLearningDraft>) => void;
  onClose: () => void;
  onSave: () => Promise<void>;
  onPublish: () => Promise<void>;
};

export function LegacyActivityEditorWorkspace({
  kind,
  draft,
  categories,
  isEditing,
  disabled = false,
  publishDisabled = false,
  saving = false,
  onChange,
  onClose,
  onSave,
  onPublish
}: LegacyActivityEditorWorkspaceProps & { kind: LegacyLearningKind }) {
  const [preview, setPreview] = useState(false);
  const [actionBusy, setActionBusy] = useState(false);
  const [dialog, setDialog] = useState<{ variant: "success" | "error"; title: string; message: string } | null>(null);
  const resource = kind === "RESOURCE";

  async function runAction(action: () => Promise<void>, publish: boolean) {
    if (actionBusy || saving) return;
    setActionBusy(true);
    setDialog(null);
    try {
      await action();
      setDialog({
        variant: "success",
        title: publish ? `${kindLabel} published` : `${kindLabel} draft saved`,
        message: publish
          ? `Your ${kindLabel.toLowerCase()} was published and is available according to its availability settings.`
          : `Your ${kindLabel.toLowerCase()} draft was saved. You can return to it to continue editing.`
      });
    } catch (cause) {
      setDialog({
        variant: "error",
        title: `${kindLabel} could not be saved`,
        message: cause instanceof Error ? cause.message : `Check the ${kindLabel.toLowerCase()} and try again.`
      });
    } finally {
      setActionBusy(false);
    }
  }
  const label = resource ? "RESOURCE" : "ASSIGNMENT";

  if (preview) {
    return (
      <div className={`${styles.workspace} ${styles.studioFullscreen}`}>
        <div className="lms-studio-shell lms-studio-preview-shell">
          <div className="lms-studio-header">
            <div>
              <p className="lms-eyebrow mb-1">STUDENT VIEW PREVIEW</p>
              <h1 className="h4 mb-0">{draft.title || `Untitled ${label.toLowerCase()}`}</h1>
              <small className="text-secondary">{resource ? "Resource" : "Assignment"}{draft.topic ? ` · ${draft.topic}` : ""}</small>
            </div>
            <button type="button" className="btn btn-outline-secondary btn-sm" onClick={() => setPreview(false)}>← Back to editor</button>
          </div>
          <article className="lms-studio-card d-grid gap-3">
            {draft.instructions.trim()
              ? <div className="lesson-content" dangerouslySetInnerHTML={{ __html: draft.instructions }} />
              : <p className="text-secondary mb-0">No instructions have been added yet.</p>}
            {draft.materialUrl && <a href={draft.materialUrl} target="_blank" rel="noreferrer">Open learning material ↗</a>}
            {!resource && <div className="d-flex flex-wrap gap-3 small text-secondary">
              <span>Maximum score: {draft.maxScore || "—"} points</span>
              {draft.due && <span>Due: {draft.due.replace("T", " ") } (Manila time)</span>}
              <span>{draft.practice ? "Practice activity" : "Graded assignment"}</span>
            </div>}
          </article>
        </div>
      </div>
    );
  }

  return (
    <div className={`${styles.workspace} ${styles.studioFullscreen}`}>
      <div className="lms-studio-shell lms-legacy-studio-shell">
        <header className="lms-studio-header lms-legacy-studio-header">
          <div className="lms-legacy-studio-title">
            <p className="lms-eyebrow mb-1">{isEditing ? `EDIT ${label}` : `CREATE ${label}`}</p>
            <input
              type="text"
              aria-label={resource ? "Resource title" : "Assignment title"}
              className="lms-quiz-title-input"
              value={draft.title}
              maxLength={120}
              required
              placeholder={resource ? "Enter resource title..." : "Enter assignment title..."}
              onChange={event => onChange({ title: event.target.value })}
            />
            <div className="d-flex flex-wrap align-items-center gap-2 mt-2">
              <span className="badge text-bg-secondary">Draft</span>
              <span className="small text-secondary">{resource ? "Reference material for enrolled students" : "Student work and submissions"}</span>
            </div>
          </div>
          <div className="lms-quiz-header-actions d-flex flex-wrap gap-2">
            <button type="button" className="btn btn-outline-secondary btn-sm" onClick={onClose} disabled={saving || actionBusy}>Close editor</button>
            <button type="button" className="btn btn-outline-primary btn-sm" onClick={() => setPreview(true)} disabled={saving || actionBusy}>Preview student view →</button>
            <button type="button" className="btn btn-outline-primary btn-sm" onClick={() => void runAction(onSave, false)} disabled={disabled || saving || actionBusy || !draft.title.trim()}>
              {saving ? "Saving…" : "Save draft"}
            </button>
            <button type="button" className="btn btn-primary btn-sm" onClick={() => void runAction(onPublish, true)} disabled={disabled || publishDisabled || saving || actionBusy || !draft.title.trim()}>
              {saving ? "Saving…" : resource ? "Publish resource" : "Publish assignment"}
            </button>
          </div>
        </header>

        <div className="lms-studio-grid lms-legacy-studio-grid">
          <section className="lms-studio-card d-grid gap-3">
            <div>
              <p className="lms-eyebrow mb-1">CONTENT CANVAS</p>
              <h2 className="h6 mb-0">{resource ? "Resource details" : "Assignment instructions"}</h2>
            </div>
            <label className="form-label small fw-semibold mb-0">Topic or lesson
              <input className="form-control" value={draft.topic} maxLength={100}
                onChange={event => onChange({ topic: event.target.value })} placeholder="Optional topic or module" />
            </label>
            <div className="d-grid gap-2">
              <label className="form-label small fw-semibold mb-0">Instructions and learning guidance</label>
              <ActivityRichEditor value={draft.instructions} onChange={instructions => onChange({ instructions })} disabled={disabled || saving} />
              <small className="text-secondary">{draft.instructions.replace(/<[^>]*>/g, "").replace(/&(?:nbsp|amp|lt|gt|quot|#39);/gi, "x").length.toLocaleString()} / 8,000 characters</small>
            </div>
            <label className="form-label small fw-semibold mb-0">Learning material (optional Google Drive link)
              <input type="url" className="form-control" maxLength={2048} value={draft.materialUrl}
                onChange={event => onChange({ materialUrl: event.target.value })} placeholder="https://drive.google.com/..." />
              <small className="text-secondary">Share a valid HTTPS Google Drive or Google Docs link with your enrolled students.</small>
            </label>
          </section>

          <aside className="lms-studio-card d-grid gap-3">
            <div><p className="lms-eyebrow mb-1">AVAILABILITY</p><h2 className="h6 mb-0">Student access</h2></div>
            <label className="form-label small fw-semibold mb-0">Opens (Manila time)
              <input type="datetime-local" className="form-control" value={draft.opens}
                onChange={event => onChange({ opens: event.target.value })} />
              <small className="text-secondary">Leave blank for immediate access after publication.</small>
            </label>
            {!resource && <>
              <label className="form-label small fw-semibold mb-0">Deadline (Manila time)
                <input type="datetime-local" className="form-control" value={draft.due}
                  onChange={event => onChange({ due: event.target.value })} />
              </label>
              <hr className="my-0" />
              <div><p className="lms-eyebrow mb-1">GRADING</p><h2 className="h6 mb-0">Score settings</h2></div>
              <label className="form-check">
                <input className="form-check-input" type="checkbox" checked={draft.practice}
                  onChange={event => onChange({ practice: event.target.checked, ...(event.target.checked ? { categoryId: "", itemWeight: "" } : {}) })} />
                <span className="form-check-label fw-semibold">Practice only</span>
                <small className="d-block text-secondary">Practice assignments do not change the official gradebook.</small>
              </label>
              {!draft.practice && <>
                <label className="form-label small fw-semibold mb-0">Record scores in
                  <select className="form-select" value={draft.categoryId} onChange={event => onChange({ categoryId: event.target.value })}>
                    <option value="">Choose before publishing</option>
                    {categories.map(category => <option key={category.id} value={category.id}>{category.label}</option>)}
                  </select>
                </label>
                <label className="form-label small fw-semibold mb-0">Item weight (%)
                  <input type="number" className="form-control" min="0.01" max="100" step="0.01"
                    value={draft.itemWeight} onChange={event => onChange({ itemWeight: event.target.value })} placeholder="Optional" />
                </label>
              </>}
              <label className="form-label small fw-semibold mb-0">Maximum points
                <input type="number" className="form-control" min="0.01" max="100000" step="0.01" required
                  value={draft.maxScore} onChange={event => onChange({ maxScore: event.target.value })} />
              </label>
            </>}
          </aside>
        </div>
      </div>
      <FeedbackDialog open={Boolean(dialog)} variant={dialog?.variant ?? "error"}
        title={dialog?.title ?? ""} message={dialog?.message ?? ""}
        onClose={() => setDialog(null)} />
    </div>
  );
}
