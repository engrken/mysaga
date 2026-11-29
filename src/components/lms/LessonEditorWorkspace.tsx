"use client";

import { useMemo, useState } from "react";
import type { ChangeEvent } from "react";
import {
  createEmptyLesson,
  estimateReadMinutes,
  type LessonAttachment,
  type LessonCompletionTrigger,
  type LessonDocument,
  type LessonMediaConfig,
  type LessonVideoSource
} from "@/lib/lms-workspace";
import { ActivityRichEditor } from "@/components/ActivityRichEditor";
import { LessonStudentViewer } from "./LessonStudentViewer";
import { WorkspacePreviewNotice } from "./AddActivityModal";
import styles from "./lms-workspace.module.css";

type EditorTab = "CONTENT" | "MEDIA" | "ATTACHMENTS" | "ACCESS";

function safeVideoEmbed(media: LessonMediaConfig | null) {
  if (!media?.sourceUrl) return "";
  try {
    const url = new URL(media.sourceUrl);
    if (media.sourceType === "YOUTUBE") {
      const id = url.hostname.includes("youtu.be") ? url.pathname.slice(1) : url.searchParams.get("v") ?? url.pathname.split("/").filter(Boolean).pop();
      return id ? "https://www.youtube-nocookie.com/embed/" + id : "";
    }
    if (media.sourceType === "VIMEO") {
      const id = url.pathname.split("/").filter(Boolean).pop();
      return id && /^\d+$/.test(id) ? "https://player.vimeo.com/video/" + id : "";
    }
    return "";
  } catch {
    return "";
  }
}

export function LessonRichEditor({
  value,
  onChange
}: {
  value: string;
  onChange: (value: string) => void;
}) {
  return <div className="d-grid gap-2">
    <ActivityRichEditor value={value} onChange={onChange} />
    <small className="text-secondary">Use the formatting toolbar for headings, emphasis, lists, and links. Estimated reading time updates as you write.</small>
  </div>;
}

export function LessonMediaEmbedder({
  media,
  onChange
}: {
  media: LessonMediaConfig | null;
  onChange: (media: LessonMediaConfig | null) => void;
}) {
  const current = media ?? { sourceType: "YOUTUBE" as LessonVideoSource, sourceUrl: "", durationSeconds: null, posterUrl: "" };
  const embed = safeVideoEmbed(media);
  return (
    <section className="lms-studio-card d-grid gap-3">
      <div><p className="lms-eyebrow mb-1">LESSON MEDIA</p><h4 className="h6 mb-0">Video setup</h4></div>
      <label className="form-label small fw-semibold mb-0">Video source
        <select className="form-select" value={current.sourceType} onChange={event => onChange({ ...current, sourceType: event.target.value as LessonVideoSource })}>
          <option value="YOUTUBE">YouTube</option><option value="VIMEO">Vimeo</option>
          <option value="MP4_URL">MP4 video URL</option><option value="EMBED_CODE">Embed code (URL only in preview)</option>
        </select>
      </label>
      <label className="form-label small fw-semibold mb-0">Source URL
        <input className="form-control" type="url" value={current.sourceUrl} placeholder="https://…" maxLength={2048}
          onChange={event => onChange({ ...current, sourceUrl: event.target.value })} />
      </label>
      <div className="row g-2">
        <div className="col">
          <label className="form-label small fw-semibold">Duration (minutes)
            <input className="form-control" type="number" min="0" max="600" value={current.durationSeconds === null ? "" : Math.floor(current.durationSeconds / 60)}
              onChange={event => {
                const minutes = event.target.value ? Number(event.target.value) : 0;
                onChange({ ...current, durationSeconds: minutes * 60 + (current.durationSeconds ?? 0) % 60 });
              }} />
          </label>
        </div>
        <div className="col">
          <label className="form-label small fw-semibold">Duration (seconds)
            <input className="form-control" type="number" min="0" max="59" value={current.durationSeconds === null ? "" : current.durationSeconds % 60}
              onChange={event => {
                const seconds = event.target.value ? Number(event.target.value) : 0;
                onChange({ ...current, durationSeconds: Math.floor((current.durationSeconds ?? 0) / 60) * 60 + seconds });
              }} />
          </label>
        </div>
      </div>
      <label className="form-label small fw-semibold mb-0">Poster / thumbnail URL
        <input className="form-control" type="url" value={current.posterUrl} onChange={event => onChange({ ...current, posterUrl: event.target.value })} />
      </label>
      {current.sourceUrl && <div className="lms-builder-preview">
        <strong className="small d-block mb-2">Live preview</strong>
        {current.sourceType === "MP4_URL"
          ? <video className="w-100" controls poster={current.posterUrl || undefined}><source src={current.sourceUrl} /></video>
          : embed
            ? <iframe className="lms-video-frame" src={embed} title="Lesson video preview" allowFullScreen />
            : <p className="small mb-0">This source is stored as a URL. Raw embed HTML is intentionally not executed; use a supported YouTube, Vimeo, or MP4 URL to preview.</p>}
      </div>}
      <button type="button" className="btn btn-sm btn-outline-secondary align-self-start" onClick={() => onChange(null)}>Remove video</button>
    </section>
  );
}

export function LessonAttachmentUploader({
  attachments,
  onChange
}: {
  attachments: LessonAttachment[];
  onChange: (files: LessonAttachment[]) => void;
}) {
  const addFiles = (event: ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(event.target.files ?? []);
    const next = files.map((file, index) => {
      const extension = file.name.split(".").pop()?.toLowerCase() ?? "";
      return {
        id: "attachment-" + Date.now() + "-" + index,
        name: file.name,
        url: "",
        fileType: file.type || "application/octet-stream",
        sizeBytes: file.size,
        extension
      };
    });
    onChange([...attachments, ...next]);
    event.target.value = "";
  };
  return (
    <section className="lms-studio-card d-grid gap-3">
      <div><p className="lms-eyebrow mb-1">SUPPLEMENTARY MATERIAL</p><h4 className="h6 mb-0">Attachments and downloads</h4></div>
      <label className="border rounded p-4 text-center bg-light">
        <span className="d-block fw-semibold mb-1">Select files to add</span>
        <span className="d-block small text-secondary mb-2">PDF, Office documents, images, ZIP, and other course files</span>
        <input className="form-control" type="file" multiple onChange={addFiles} />
      </label>
      <div className="d-grid gap-2">
        {attachments.map(file => <div className="lms-attachment-row" key={file.id}>
          <div className="min-width-0">
            <strong className="d-block text-truncate">{file.name}</strong>
            <small className="text-secondary">{file.extension.toUpperCase() || "FILE"} · {Math.max(1, Math.round(file.sizeBytes / 1024))} KB</small>
            <input className="form-control form-control-sm mt-2" type="url" placeholder="Public or signed download URL (when uploaded)"
              value={file.url} aria-label={"Download URL for " + file.name}
              onChange={event => onChange(attachments.map(item => item.id === file.id ? { ...item, url: event.target.value } : item))} />
          </div>
          <button type="button" className="btn btn-sm btn-outline-danger" onClick={() => onChange(attachments.filter(item => item.id !== file.id))}>Remove</button>
        </div>)}
      </div>
      {!attachments.length && <p className="small text-secondary mb-0">No supplementary files selected yet.</p>}
    </section>
  );
}

export function LessonEditorWorkspace({
  title,
  onClose,
  onApply
}: {
  title: string;
  onClose: () => void;
  onApply?: (lesson: LessonDocument) => void;
}) {
  const [tab, setTab] = useState<EditorTab>("CONTENT");
  const [preview, setPreview] = useState(false);
  const [lesson, setLesson] = useState<LessonDocument>(() => ({
    ...createEmptyLesson(),
    title: title || "New lesson",
    slug: (title || "new-lesson").toLowerCase().trim().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "")
  }));
  const readMinutes = useMemo(() => estimateReadMinutes(lesson.body), [lesson.body]);
  const update = (patch: Partial<LessonDocument>) => setLesson(current => ({ ...current, ...patch }));
  const tabs: { value: EditorTab; label: string }[] = [
    { value: "CONTENT", label: "General content" },
    { value: "MEDIA", label: "Media & video" },
    { value: "ATTACHMENTS", label: "Attachments" },
    { value: "ACCESS", label: "Access & settings" }
  ];

  if (preview) return <div className={styles.workspace}>
    <div className="d-flex justify-content-between align-items-center gap-2 mb-3">
      <div><p className="lms-eyebrow mb-1">STUDENT VIEW PREVIEW</p><h3 className="h5 mb-0">{lesson.title}</h3></div>
      <button type="button" className="btn btn-outline-secondary btn-sm" onClick={() => setPreview(false)}>← Back to editor</button>
    </div>
    <LessonStudentViewer lesson={{ ...lesson, estimatedReadMinutes: readMinutes }} onExit={() => setPreview(false)} />
  </div>;

  return (
    <div className={styles.workspace}>
      <div className="lms-studio-shell">
        <div className="lms-studio-header">
          <div className="flex-grow-1">
            <p className="lms-eyebrow mb-1">LESSON STUDIO · CREATOR</p>
            <div className="d-flex flex-wrap align-items-center gap-2">
              <h3 className="h5 mb-0">Lesson editor</h3>
              <span className="badge text-bg-secondary">Draft</span>
            </div>
            <small className="text-secondary">Student reading estimate: {readMinutes} minute(s)</small>
          </div>
          <div className="d-flex flex-wrap gap-2">
            <button type="button" className="btn btn-outline-secondary btn-sm" onClick={onClose}>Close studio</button>
            <button type="button" className="btn btn-outline-primary btn-sm" onClick={() => setPreview(true)}>Preview student view →</button>
            {onApply && <button type="button" className="btn btn-primary btn-sm" onClick={() => onApply({ ...lesson, estimatedReadMinutes: readMinutes })}>Apply lesson content</button>}
          </div>
        </div>
        <WorkspacePreviewNotice>
          The lesson creator and reader are interactive previews. In this phase, the lesson body can be applied to SAGA’s existing lesson-page draft, but video metadata, attachments, course modules, access rules, and completion settings remain local to this studio and are not yet persisted to the API.
        </WorkspacePreviewNotice>
        <label className="form-label fw-semibold">Lesson title
          <input className="form-control form-control-lg" value={lesson.title} maxLength={120}
            onChange={event => update({ title: event.target.value, slug: event.target.value.toLowerCase().trim().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") })} />
        </label>
        <div className="lms-studio-tabs" role="tablist" aria-label="Lesson editor sections">
          {tabs.map(item => <button type="button" role="tab" key={item.value}
            aria-selected={tab === item.value} onClick={() => setTab(item.value)}>{item.label}</button>)}
        </div>
        {tab === "CONTENT" && <div className="lms-studio-grid">
          <section className="lms-studio-card d-grid gap-3">
            <div><p className="lms-eyebrow mb-1">CONTENT CANVAS</p><h4 className="h6 mb-0">Lesson body</h4></div>
            <LessonRichEditor value={lesson.body} onChange={body => update({ body, estimatedReadMinutes: estimateReadMinutes(body) })} />
          </section>
          <aside className="lms-studio-card d-grid gap-2">
            <p className="lms-eyebrow mb-0">LESSON DETAILS</p>
            <label className="form-label small fw-semibold">URL slug
              <input className="form-control" value={lesson.slug} onChange={event => update({ slug: event.target.value })} />
            </label>
            <label className="form-label small fw-semibold">Module ID
              <input className="form-control" value={lesson.moduleId ?? ""} onChange={event => update({ moduleId: event.target.value || null })} placeholder="Optional module ID" />
            </label>
            <div className="small text-secondary">Order index: {lesson.orderIndex + 1}</div>
            <div className="border rounded p-3 bg-light">
              <strong className="d-block">{readMinutes} min read</strong>
              <small className="text-secondary">Calculated from approximately 220 words per minute.</small>
            </div>
          </aside>
        </div>}
        {tab === "MEDIA" && <LessonMediaEmbedder media={lesson.media} onChange={media => update({ media })} />}
        {tab === "ATTACHMENTS" && <LessonAttachmentUploader attachments={lesson.attachments} onChange={attachments => update({ attachments })} />}
        {tab === "ACCESS" && <div className="lms-studio-grid">
          <section className="lms-studio-card d-grid gap-3">
            <div><p className="lms-eyebrow mb-1">VISIBILITY</p><h4 className="h6 mb-0">Access controls</h4></div>
            <label className="form-check form-switch">
              <input className="form-check-input" type="checkbox" checked={lesson.isPreview} onChange={event => update({ isPreview: event.target.checked })} />
              <span className="form-check-label fw-semibold">Enable course preview</span>
              <small className="d-block text-secondary">Allow non-enrolled visitors to view this lesson when the course access policy permits it.</small>
            </label>
            <label className="form-check form-switch">
              <input className="form-check-input" type="checkbox" checked={lesson.isLocked} onChange={event => update({ isLocked: event.target.checked })} />
              <span className="form-check-label fw-semibold">Lock lesson</span>
              <small className="d-block text-secondary">Treat this lesson as drip content or require a prerequisite.</small>
            </label>
            <label className="form-label small fw-semibold">Prerequisite lesson ID
              <input className="form-control" value={lesson.prerequisiteLessonId ?? ""}
                onChange={event => update({ prerequisiteLessonId: event.target.value || null })} placeholder="Optional completed lesson ID" />
            </label>
          </section>
          <section className="lms-studio-card d-grid gap-3">
            <div><p className="lms-eyebrow mb-1">COMPLETION</p><h4 className="h6 mb-0">Completion trigger</h4></div>
            <label className="form-label small fw-semibold">Mark lesson complete when
              <select className="form-select" value={lesson.completionTrigger}
                onChange={event => update({ completionTrigger: event.target.value as LessonCompletionTrigger })}>
                <option value="MANUAL">Student clicks Mark as Complete</option>
                <option value="SCROLL_90">Student reaches 90% scroll depth</option>
                <option value="VIDEO_COMPLETE">Video playback completes</option>
              </select>
            </label>
            {lesson.completionTrigger === "VIDEO_COMPLETE" && lesson.media?.sourceType !== "MP4_URL" &&
              <div className="alert alert-warning small mb-0">Reliable playback-complete tracking is currently supported in this preview for native MP4 video only. YouTube/Vimeo player event integration is a follow-on task.</div>}
          </section>
        </div>}
      </div>
    </div>
  );
}
