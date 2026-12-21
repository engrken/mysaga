"use client";

import { useState } from "react";
import { ActivityRichEditor } from "@/components/ActivityRichEditor";
import FeedbackDialog from "@/components/FeedbackDialog";
import styles from "./lms-workspace.module.css";
import { LmsPortalLayer } from "./LmsPortalLayer";
import { LessonAttachmentUploader } from "./LessonEditorWorkspace";
import { DocumentAttachmentViewer, safeExternalAttachmentUrl } from "./DocumentAttachmentViewer";
import type { LessonAttachment } from "@/lib/lms-workspace";
import type { ContentImageDraft } from "@/lib/content-images";
import {
  rubricMaximumPoints, validateActivityRubric,
  type ActivityRubricConfig
} from "@/lib/activity-rubric";
import { RubricBuilder } from "@/components/lms/RubricBuilder";
import { RubricReadOnly } from "@/components/lms/RubricReadOnly";

export type ActivityStudioDraft = {
  title: string;
  topic: string;
  instructions: string;
  materialUrl: string;
  attachments: LessonAttachment[];
  opens: string;
  due: string;
  practice: boolean;
  categoryId: string;
  itemWeight: string;
  maxScore: string;
  gradingMode: "POINTS" | "RUBRIC";
  rubric: ActivityRubricConfig;
  rubricLocked: boolean;
};

export type ActivityStudioProps = {
  subjectId: string;
  draft: ActivityStudioDraft;
  categories: { id: string; label: string }[];
  isEditing: boolean;
  disabled?: boolean;
  publishDisabled?: boolean;
  onChange: (patch: Partial<ActivityStudioDraft>) => void;
  onClose: () => void;
  onSave: (draft: ActivityStudioDraft, publish: boolean, contentImages: ContentImageDraft[]) => Promise<void>;
};

type Props = ActivityStudioProps & { kind: "ASSIGNMENT" | "RESOURCE" };

const plainText = (html: string) => html
  .replace(/<script[\s\S]*?<\/script>/gi, " ")
  .replace(/<style[\s\S]*?<\/style>/gi, " ")
  .replace(/<[^>]+>/g, " ")
  .replace(/&nbsp;|&amp;|&lt;|&gt;|&quot;|&#39;/gi, " ")
  .replace(/\s+/g, " ")
  .trim();

const toManilaDate = (value: string) => value ? new Date(`${value}:00+08:00`) : null;

export function ActivityStudioWorkspace({
  kind, subjectId, draft, categories, isEditing, disabled = false, publishDisabled = false, onChange, onClose, onSave
}: Props) {
  const [preview, setPreview] = useState(false);
  const [saving, setSaving] = useState(false);
  const [contentImages, setContentImages] = useState<ContentImageDraft[]>([]);
  const [dialog, setDialog] = useState<{ variant: "success" | "error"; title: string; message: string } | null>(null);
  const isAssignment = kind === "ASSIGNMENT";
  const label = isAssignment ? "ASSIGNMENT" : "RESOURCE";
  const contentText = plainText(draft.instructions);
  const hasCanvasContent = Boolean(contentText || /<img\b/i.test(draft.instructions));
  const previewDocument = "<!doctype html><html lang='en'><head><meta charset='utf-8'>" +
    "<meta http-equiv='Content-Security-Policy' content=\"default-src 'none'; img-src 'self' https: data:; style-src 'unsafe-inline'; object-src 'none'; frame-src 'none'; form-action 'none'; base-uri 'none'; navigate-to 'none'\">" +
    "<meta name='referrer' content='no-referrer'><meta name='viewport' content='width=device-width,initial-scale=1'>" +
    "<style>body{margin:0;padding:18px;font:16px/1.65 system-ui,sans-serif;color:#243247;overflow-wrap:anywhere}img{max-width:100%;height:auto}.saga-content-image{display:block;max-width:100%;height:auto;margin:1rem auto;border-radius:7px}.saga-content-image[data-width='25%']{width:25%}.saga-content-image[data-width='50%']{width:50%}.saga-content-image[data-width='75%']{width:75%}.saga-content-image[data-width='100%']{width:100%}.saga-content-image[data-align='left']{margin-left:0;margin-right:auto}.saga-content-image[data-align='right']{margin-left:auto;margin-right:0}table{max-width:100%;border-collapse:collapse}td,th{padding:7px 9px;border:1px solid #d9e1ec}blockquote{border-left:3px solid #3567cc;padding-left:1rem;color:#607087}pre{overflow:auto;padding:12px;background:#f2f5fa;border-radius:8px}.saga-content-callout{margin:1rem 0;padding:1rem;border:1px solid #cbd8ee;border-left:4px solid #3567cc;border-radius:10px;background:#f3f7ff}.saga-content-columns{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:14px;margin:1rem 0}.saga-content-column{padding:12px;border:1px solid #dbe3ed;border-radius:10px}@media(max-width:620px){.saga-content-columns{grid-template-columns:1fr}}</style>" +
    "</head><body>" + draft.instructions + "</body></html>";

  async function save(publish: boolean) {
    if (saving || disabled) return;
    if (publish && publishDisabled) {
      setDialog({ variant: "error", title: "Publishing is disabled",
        message: "This Class Learning release allows draft editing but does not allow publishing yet." });
      return;
    }
    if (!draft.title.trim()) {
      setDialog({ variant: "error", title: `${isAssignment ? "Assignment" : "Resource"} could not be saved`,
        message: `Enter a ${isAssignment ? "assignment" : "resource"} title before saving.` });
      return;
    }
    if (isAssignment) {
      if (draft.gradingMode === "RUBRIC") {
        const rubricCheck = validateActivityRubric(draft.rubric, publish);
        if (!rubricCheck.valid || rubricCheck.maximumPoints <= 0) {
          setDialog({ variant: "error", title: "Assignment rubric is incomplete",
            message: rubricCheck.valid ? "The rubric must award a positive total score." : rubricCheck.message });
          return;
        }
      } else {
        const points = Number(draft.maxScore);
        if (!Number.isFinite(points) || points <= 0 || points > 100000) {
          setDialog({ variant: "error", title: "Assignment could not be saved",
            message: "Enter a maximum score greater than zero and no more than 100,000 points." });
          return;
        }
      }
      if (draft.itemWeight.trim()) {
        const weight = Number(draft.itemWeight);
        if (!Number.isFinite(weight) || weight <= 0 || weight > 100) {
          setDialog({ variant: "error", title: "Assignment could not be saved",
            message: "The optional item weight must be greater than zero and no more than 100%." });
          return;
        }
      }
      if (publish && !draft.practice && !draft.categoryId) {
        setDialog({ variant: "error", title: "Assignment could not be published",
          message: "Choose the assessment category that will receive this assignment's score, or mark it as practice only." });
        return;
      }
    } else if (publish && !hasCanvasContent && !draft.materialUrl.trim() && !draft.attachments.length) {
      setDialog({ variant: "error", title: "Resource could not be published",
        message: "Add resource content, a link, or at least one attachment before publishing." });
      return;
    }

    const opensAt = toManilaDate(draft.opens);
    const dueAt = toManilaDate(isAssignment ? draft.due : "");
    if ((opensAt && !Number.isFinite(opensAt.getTime())) || (dueAt && !Number.isFinite(dueAt.getTime()))) {
      setDialog({ variant: "error", title: `${isAssignment ? "Assignment" : "Resource"} could not be saved`,
        message: "Check the opening date and deadline." });
      return;
    }
    if (opensAt && dueAt && opensAt.getTime() >= dueAt.getTime()) {
      setDialog({ variant: "error", title: "Assignment dates are invalid",
        message: "The assignment deadline must be later than its opening date." });
      return;
    }

    setSaving(true);
    setDialog(null);
    try {
      await onSave(draft, publish, contentImages);
      setContentImages([]);
      setDialog({
        variant: "success",
        title: publish ? `${isAssignment ? "Assignment" : "Resource"} published` : `${isAssignment ? "Assignment" : "Resource"} draft saved`,
        message: publish
          ? "The learning item has been published and is visible according to its availability settings."
          : "The draft is saved. You can return to this Studio to continue editing."
      });
    } catch (cause) {
      setDialog({ variant: "error", title: `${isAssignment ? "Assignment" : "Resource"} could not be saved`,
        message: cause instanceof Error ? cause.message : "Check the learning item and try again." });
    } finally {
      setSaving(false);
    }
  }

  async function closeStudio() {
    if (contentImages.length) {
      await Promise.allSettled(contentImages.map(image => fetch(
        "/api/lms/classes/" + encodeURIComponent(subjectId) + "/content-images",
        { method: "DELETE", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ id: image.id, purpose: "CLASS_ACTIVITY" }), cache: "no-store" }
      )));
      setContentImages([]);
    }
    onClose();
  }

  if (preview) {
    return (
      <LmsPortalLayer lockScroll>
        <div className={`${styles.workspace} ${styles.studioFullscreen}`}>
        <div className="lms-studio-shell">
          <div className="lms-studio-header">
            <div><p className="lms-eyebrow mb-1">STUDENT PREVIEW</p><h2 className="h5 mb-0">{draft.title || "Untitled"}</h2></div>
            <button type="button" className="btn btn-outline-secondary btn-sm" onClick={() => setPreview(false)}>← Back to editor</button>
          </div>
          <article className="lms-studio-card d-grid gap-3">
            <div><span className="badge text-bg-secondary">{isAssignment ? "Assignment" : "Resource"}</span>
              {isAssignment && <span className="small text-secondary ms-2">{draft.gradingMode === "RUBRIC"
              ? `${rubricMaximumPoints(draft.rubric)} rubric points` : `${draft.maxScore} points`}{draft.practice ? " · Practice" : ""}</span>}</div>
            {hasCanvasContent ? <iframe title="Student content preview" sandbox="allow-same-origin" referrerPolicy="no-referrer"
                srcDoc={previewDocument} style={{ width: "100%", minHeight: 320, border: "1px solid var(--bs-border-color, #dce3ed)", borderRadius: 9, background: "#fff" }} />
              : <p className="small text-secondary mb-0">No written instructions have been added.</p>}
            {safeExternalAttachmentUrl(draft.materialUrl) && <a href={safeExternalAttachmentUrl(draft.materialUrl)} target="_blank" rel="noopener noreferrer">Open learning material ↗</a>}
            {draft.attachments.map(file => <DocumentAttachmentViewer key={file.id} file={file} compact />)}
            {isAssignment && draft.gradingMode === "RUBRIC" && <RubricReadOnly rubric={draft.rubric} heading="Rubric preview" />}
            {isAssignment && draft.due && <p className="small text-secondary mb-0">Deadline: {draft.due} (Manila time)</p>}
          </article>
        </div>
        </div>
      </LmsPortalLayer>
    );
  }

  return (
    <LmsPortalLayer lockScroll>
      <div className={`${styles.workspace} ${styles.studioFullscreen}`}>
      <div className="lms-studio-shell">
        <div className="lms-studio-header">
          <div className="flex-grow-1 min-width-0">
            <p className="lms-eyebrow mb-1">{isEditing ? `EDIT ${label}` : `CREATE ${label}`}</p>
            <input type="text" className={styles.studioTitleInput} value={draft.title} maxLength={120}
              aria-label={`${isAssignment ? "Assignment" : "Resource"} title`}
              placeholder={`Enter ${isAssignment ? "assignment" : "resource"} title...`}
              onChange={event => onChange({ title: event.target.value })} />
            <small className="text-secondary d-block">{isAssignment ? "Collect and assess student submissions." : "Share a reading, reference, or downloadable course material."}</small>
          </div>
          <div className="d-flex flex-wrap gap-2">
            <button type="button" className="btn btn-outline-secondary btn-sm" onClick={() => void closeStudio()} disabled={saving}>Close editor</button>
            <button type="button" className="btn btn-outline-primary btn-sm" onClick={() => setPreview(true)} disabled={saving}>Preview student view →</button>
            <button type="button" className="btn btn-outline-primary btn-sm" onClick={() => void save(false)} disabled={saving || disabled}>Save draft</button>
            <button type="button" className="btn btn-primary btn-sm" onClick={() => void save(true)} disabled={saving || disabled || publishDisabled}>
              {saving ? "Saving…" : isAssignment ? "Publish assignment" : "Publish resource"}
            </button>
          </div>
        </div>

        <div className="lms-studio-grid">
          <section className="lms-studio-card d-grid gap-3">
            <div><p className="lms-eyebrow mb-1">CONTENT CANVAS</p><h2 className="h6 mb-0">{isAssignment ? "Assignment instructions" : "Resource description"}</h2></div>
            <ActivityRichEditor value={draft.instructions} onChange={instructions => onChange({ instructions })} disabled={saving || disabled}
              imageUpload={{ classId: subjectId, purpose: "CLASS_ACTIVITY", pendingImages: contentImages, onPendingImagesChange: setContentImages }} />
            <label className="form-label small fw-semibold mb-0">Learning material link (optional)
              <input type="url" className="form-control" maxLength={2048} value={draft.materialUrl}
                placeholder="https://drive.google.com/..." onChange={event => onChange({ materialUrl: event.target.value })} disabled={saving || disabled} />
              <small className="text-secondary">Use a link from Google Drive, OneDrive, Dropbox, or another supported file-storage service.</small>
            </label>
            <div className="border-top pt-3">
              <p className="form-label small fw-semibold mb-2">Multiple files and downloads</p>
              <LessonAttachmentUploader
                classId={subjectId}
                uploadScope="ACTIVITY"
                attachments={draft.attachments}
                onChange={attachments => onChange({ attachments })}
              />
            </div>
          </section>
          <aside className="lms-studio-card d-grid gap-3">
            <div><p className="lms-eyebrow mb-1">LEARNING DETAILS</p><h2 className="h6 mb-0">Publishing and access</h2></div>
            <label className="form-label small fw-semibold">Topic or module
              <input className="form-control" maxLength={100} value={draft.topic}
                onChange={event => onChange({ topic: event.target.value })} disabled={saving || disabled} />
            </label>
            <label className="form-label small fw-semibold">Opens (Manila time)
              <input type="datetime-local" className="form-control" value={draft.opens}
                onChange={event => onChange({ opens: event.target.value })} disabled={saving || disabled} />
              <small className="text-secondary">Leave blank for immediate access once published.</small>
            </label>
            {isAssignment && <>
              <label className="form-label small fw-semibold">Deadline (Manila time)
                <input type="datetime-local" className="form-control" value={draft.due}
                  onChange={event => onChange({ due: event.target.value })} disabled={saving || disabled} />
              </label>
              <hr className="my-0" />
              <div><p className="lms-eyebrow mb-1">GRADING</p><h3 className="h6 mb-0">Score configuration</h3></div>
              <label className="form-label small fw-semibold">Grading method
                <select className="form-select" value={draft.gradingMode}
                  onChange={event => onChange({ gradingMode: event.target.value as "POINTS" | "RUBRIC" })}
                  disabled={saving || disabled || draft.rubricLocked}>
                  <option value="POINTS">Points-based</option>
                  <option value="RUBRIC">Rubric-based</option>
                </select>
                <small className="text-secondary">Choose how this assignment will be assessed. Points-based grading remains the default.</small>
                {draft.rubricLocked && <small className="text-warning-emphasis">The rubric structure is locked because this assignment has already been published. Edit the title or instructions without changing the rubric.</small>}
              </label>
              <label className="form-check">
                <input type="checkbox" className="form-check-input" checked={draft.practice}
                  onChange={event => onChange({ practice: event.target.checked, ...(event.target.checked ? { categoryId: "", itemWeight: "" } : {}) })}
                  disabled={saving || disabled} />
                <span className="form-check-label fw-semibold">Practice only</span>
                <small className="d-block text-secondary">Practice assignments do not affect the official class grade.</small>
              </label>
              {!draft.practice && <>
                <label className="form-label small fw-semibold">Record scores in
                  <select className="form-select" value={draft.categoryId}
                    onChange={event => onChange({ categoryId: event.target.value })} disabled={saving || disabled}>
                    <option value="">Choose assessment category</option>
                    {categories.map(category => <option key={category.id} value={category.id}>{category.label}</option>)}
                  </select>
                </label>
                {!categories.length && <p className="small text-secondary mb-0">Create an assessment category in Grading setup before publishing a graded assignment.</p>}
                <label className="form-label small fw-semibold">Item weight (%) (optional)
                  <input type="number" className="form-control" min="0.01" max="100" step="0.01"
                    value={draft.itemWeight} onChange={event => onChange({ itemWeight: event.target.value })} disabled={saving || disabled} />
                </label>
              </>}
              {draft.gradingMode === "RUBRIC" ? <div className="rounded bg-body-tertiary p-3">
                <div className="d-flex justify-content-between align-items-center gap-2">
                  <strong>Rubric maximum score</strong>
                  <span className="fs-5 fw-bold">{rubricMaximumPoints(draft.rubric).toLocaleString()} points</span>
                </div>
                <small className="text-secondary">The gradebook maximum is calculated from the highest performance level in each criterion. Configure the rubric below.</small>
              </div> : <label className="form-label small fw-semibold">Maximum points
                <input type="number" className="form-control" min="0.01" max="100000" step="0.01"
                  value={draft.maxScore} onChange={event => onChange({ maxScore: event.target.value })} disabled={saving || disabled} />
              </label>}
            </>}
          </aside>
        </div>
        {isAssignment && draft.gradingMode === "RUBRIC" && <RubricBuilder rubric={draft.rubric}
          disabled={saving || disabled || draft.rubricLocked} onChange={rubric => onChange({ rubric })} />}
      </div>
      <FeedbackDialog open={Boolean(dialog)} variant={dialog?.variant ?? "error"}
        title={dialog?.title ?? ""} message={dialog?.message ?? ""} onClose={() => setDialog(null)} />
      </div>
    </LmsPortalLayer>
  );
}
