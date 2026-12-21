"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import type { ChangeEvent } from "react";
import {
  createEmptyLesson,
  estimateReadMinutes,
  validateLessonDraft,
  type LessonAttachment,
  type LessonCompletionTrigger,
  type LessonDocument,
  type LessonMediaConfig,
  type LessonVideoSource
} from "@/lib/lms-workspace";
import { ActivityRichEditor } from "@/components/ActivityRichEditor";
import type { ContentImageDraft } from "@/lib/content-images";
import FeedbackDialog from "@/components/FeedbackDialog";
import { LessonStudentViewer } from "./LessonStudentViewer";
import { WorkspacePreviewNotice } from "./AddActivityModal";
import styles from "./lms-workspace.module.css";
import { LmsPortalLayer } from "./LmsPortalLayer";

type EditorTab = "CONTENT" | "MEDIA" | "ATTACHMENTS" | "ACCESS";

const R2_MAX_LESSON_FILE_SIZE = 3 * 1024 * 1024;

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
  classId,
  value,
  onChange,
  pendingImages,
  onPendingImagesChange
}: {
  classId: string;
  value: string;
  onChange: (value: string) => void;
  pendingImages: ContentImageDraft[];
  onPendingImagesChange: (images: ContentImageDraft[]) => void;
}) {
  return <div className="d-grid gap-2">
    <ActivityRichEditor value={value} onChange={onChange} imageUpload={{
      classId, purpose: "LMS_LESSON", pendingImages, onPendingImagesChange
    }} />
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
  classId,
  attachments,
  onChange,
  uploadScope = "LESSON"
}: {
  classId: string;
  attachments: LessonAttachment[];
  onChange: (files: LessonAttachment[]) => void;
  uploadScope?: "LESSON" | "ACTIVITY";
}) {
  const [uploading, setUploading] = useState(false);
  const [dialog, setDialog] = useState<string | null>(null);
  const [driveConnection, setDriveConnection] = useState<{ connected: boolean; googleEmail?: string; updatedAt?: string } | null>(null);
  const [driveBusy, setDriveBusy] = useState(false);
  const [driveRequired, setDriveRequired] = useState(false);
  const popupRef = useRef<Window | null>(null);
  const drivePollRef = useRef<number | null>(null);

  useEffect(() => {
    const refreshConnection = async () => {
      try {
        const response = await fetch("/api/teacher/google-drive/connection", { cache: "no-store" });
        const data = await response.json().catch(() => null) as {
          connected?: boolean;
          connection?: { googleEmail?: string; updatedAt?: string } | null;
        } | null;
        if (response.ok && data) {
          setDriveConnection({
            connected: Boolean(data.connected),
            googleEmail: data.connection?.googleEmail,
            updatedAt: data.connection?.updatedAt
          });
          if (data.connected) setDriveRequired(false);
        }
      } catch {
        setDriveConnection({ connected: false });
      }
    };
    const onMessage = (event: MessageEvent) => {
      const expectedCallbackOrigin = process.env.NEXT_PUBLIC_GOOGLE_OAUTH_CALLBACK_ORIGIN
        ? new URL(process.env.NEXT_PUBLIC_GOOGLE_OAUTH_CALLBACK_ORIGIN).origin
        : window.location.origin;
      if (event.origin !== expectedCallbackOrigin || event.source !== popupRef.current || event.data?.type !== "SAGA_GOOGLE_DRIVE_OAUTH") return;
      popupRef.current = null;
      if (drivePollRef.current !== null) {
        window.clearInterval(drivePollRef.current);
        drivePollRef.current = null;
      }
      setDriveBusy(false);
      if (event.data.status === "connected") {
        void refreshConnection();
      } else {
        setDialog("Google Drive authorization was not completed. Check the Google account and try connecting again.");
      }
    };
    window.addEventListener("message", onMessage);
    void refreshConnection();
    return () => {
      window.removeEventListener("message", onMessage);
      if (drivePollRef.current !== null) window.clearInterval(drivePollRef.current);
      drivePollRef.current = null;
    };
  }, []);

  const connectDrive = () => {
    const connectUrl = new URL("/api/teacher/google-drive/connect", window.location.origin);
    connectUrl.searchParams.set("returnTo", window.location.pathname + window.location.search);
    const popup = window.open(
      connectUrl.toString(),
      "saga-google-drive-oauth",
      "popup,width=620,height=760"
    );
    if (!popup) {
      setDialog("Your browser blocked the Google authorization popup. Allow popups for SAGA Portal, then try again.");
      return;
    }
    popupRef.current = popup;
    setDriveBusy(true);
    if (drivePollRef.current !== null) window.clearInterval(drivePollRef.current);
    const pollingStartedAt = Date.now();
    const previousUpdatedAt = driveConnection?.updatedAt ?? null;
    let pollInFlight = false;
    drivePollRef.current = window.setInterval(async () => {
      if (pollInFlight) return;
      pollInFlight = true;
      try {
        const response = await fetch("/api/teacher/google-drive/connection", { cache: "no-store" });
        const data = await response.json().catch(() => null) as {
          connected?: boolean;
          connection?: { googleEmail?: string; updatedAt?: string } | null;
        } | null;
        if (response.ok && data?.connected && data.connection?.updatedAt &&
            data.connection.updatedAt !== previousUpdatedAt) {
          setDriveConnection({ connected: true, googleEmail: data.connection.googleEmail, updatedAt: data.connection.updatedAt });
          setDriveRequired(false);
          setDriveBusy(false);
          if (drivePollRef.current !== null) window.clearInterval(drivePollRef.current);
          drivePollRef.current = null;
          return;
        }
        if (popup.closed || Date.now() - pollingStartedAt > 120_000) {
          setDriveBusy(false);
          if (drivePollRef.current !== null) window.clearInterval(drivePollRef.current);
          drivePollRef.current = null;
        }
      } catch {
        if (popup.closed || Date.now() - pollingStartedAt > 120_000) {
          setDriveBusy(false);
          if (drivePollRef.current !== null) window.clearInterval(drivePollRef.current);
          drivePollRef.current = null;
        }
      } finally {
        pollInFlight = false;
      }
    }, 1500);
  };

  const disconnectDrive = async () => {
    if (!window.confirm("Disconnect Google Drive from SAGA? Files already uploaded and their Drive sharing permissions will remain in your Google Drive.")) return;
    setDriveBusy(true);
    try {
      const response = await fetch("/api/teacher/google-drive/connection", { method: "DELETE" });
      const data = await response.json().catch(() => null) as { error?: string } | null;
      if (!response.ok) throw new Error(data?.error || "Could not disconnect Google Drive.");
      setDriveConnection({ connected: false });
    } catch (cause) {
      setDialog(cause instanceof Error ? cause.message : "Could not disconnect Google Drive.");
    } finally {
      setDriveBusy(false);
    }
  };

  const addExternalLink = () => {
    if (attachments.length >= 40) {
      setDialog("A lesson can contain up to 40 attachments. Remove one before adding another link.");
      return;
    }
    onChange([...attachments, {
      id: crypto.randomUUID(),
      name: "External download",
      url: "",
      fileType: "application/octet-stream",
      sizeBytes: 0,
      extension: "link",
      storageProvider: "EXTERNAL_LINK"
    }]);
  };

  const addFiles = async (event: ChangeEvent<HTMLInputElement>) => {
    const selected = Array.from(event.currentTarget.files ?? []);
    event.currentTarget.value = "";
    if (!selected.length || uploading) return;
    if (attachments.length + selected.length > 40) {
      setDialog("A learning item can contain up to 40 attachments. Remove an attachment before adding more files.");
      return;
    }
    if (selected.some(file => file.size > R2_MAX_LESSON_FILE_SIZE) && !driveConnection?.connected) {
      setDriveRequired(true);
      setDialog("At least one selected file is larger than 3 MB. Connect your Google Drive account, then select the file again to upload it. Files up to 3 MB can still use private R2 storage.");
      return;
    }
    setDriveRequired(false);
    setUploading(true);
    const next: LessonAttachment[] = [];
    try {
      for (const file of selected) {
        const extension = file.name.split(".").pop()?.toLowerCase() ?? "";
        const fileType = file.type || "application/octet-stream";
        const base: LessonAttachment = {
          id: crypto.randomUUID(),
          name: file.name,
          url: "",
          fileType,
          sizeBytes: file.size,
          extension
        };

        if (file.size > R2_MAX_LESSON_FILE_SIZE) {
          if (!driveConnection?.connected) {
            throw new Error("Connect Google Drive below before uploading lesson files larger than 3 MB.");
          }
          const sessionResponse = await fetch(
            uploadScope === "ACTIVITY" ? "/api/teacher/activities/drive-upload-session" :
              "/api/lms/classes/" + encodeURIComponent(classId) + "/drive-upload-session",
            {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify(uploadScope === "ACTIVITY"
                ? { subjectId: classId, fileName: file.name, fileType, fileSize: file.size }
                : { fileName: file.name, fileType, fileSize: file.size }),
              cache: "no-store"
            }
          );
          const session = await sessionResponse.json().catch(() => null) as {
            uploadUrl?: string; fileName?: string; error?: string
          } | null;
          if (!sessionResponse.ok || !session?.uploadUrl) {
            throw new Error(session?.error || "Could not prepare the Google Drive upload.");
          }

          const uploaded = await fetch(session.uploadUrl, {
            method: "PUT",
            body: file
          });
          const uploadedFile = await uploaded.json().catch(() => null) as { id?: string } | null;
          if (!uploaded.ok || !uploadedFile?.id) {
            throw new Error("Google Drive did not complete the upload for " + file.name + ".");
          }

          const finalizeResponse = await fetch(
            uploadScope === "ACTIVITY" ? "/api/teacher/activities/drive-attachment" :
              "/api/lms/classes/" + encodeURIComponent(classId) + "/drive-attachment",
            {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify(uploadScope === "ACTIVITY"
                ? { subjectId: classId, fileId: uploadedFile.id }
                : { fileId: uploadedFile.id }),
              cache: "no-store"
            }
          );
          const finalized = await finalizeResponse.json().catch(() => null) as {
            id?: string; name?: string; url?: string; driveFileId?: string;
            fileType?: string; sizeBytes?: number; error?: string
          } | null;
          if (!finalizeResponse.ok || !finalized?.driveFileId || !finalized.url) {
            throw new Error(finalized?.error || "Google Drive uploaded the file, but SAGA could not verify and create its public share link.");
          }
          next.push({
            ...base,
            name: finalized.name ?? session.fileName ?? base.name,
            url: finalized.url,
            fileType: finalized.fileType ?? fileType,
            sizeBytes: finalized.sizeBytes ?? file.size,
            driveFileId: finalized.driveFileId,
            storageProvider: "GOOGLE_DRIVE"
          });
          continue;
        }

        const response = await fetch(uploadScope === "ACTIVITY" ? "/api/teacher/activities/attachment-upload-url" :
          "/api/lms/classes/" + encodeURIComponent(classId) + "/lesson-upload-url", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(uploadScope === "ACTIVITY"
            ? { subjectId: classId, fileName: file.name, fileType, fileSize: file.size }
            : { fileName: file.name, fileType, fileSize: file.size }),
          cache: "no-store"
        });
        const data = await response.json().catch(() => null) as {
          uploadUrl?: string; uploadHeaders?: Record<string, string>; fileKey?: string;
          fileName?: string; fileSize?: number; mimeType?: string; error?: string
        } | null;
        if (!response.ok || !data?.uploadUrl || !data.fileKey || !data.uploadHeaders) {
          throw new Error(data?.error || "Could not prepare the private lesson-file upload.");
        }
        const uploaded = await fetch(data.uploadUrl, {
          method: "PUT",
          headers: data.uploadHeaders,
          body: file
        });
        if (!uploaded.ok) throw new Error("Private storage could not receive " + file.name + ".");
        next.push({
          ...base,
          name: data.fileName ?? base.name,
          fileKey: data.fileKey,
          storageProvider: "CLOUDFLARE_R2"
        });
      }
      onChange([...attachments, ...next]);
    } catch (cause) {
      setDialog(cause instanceof Error ? cause.message : "One or more lesson files could not be uploaded.");
      if (next.length) onChange([...attachments, ...next]);
    } finally {
      setUploading(false);
    }
  };

  return (
    <section className="lms-studio-card d-grid gap-3">
      <div>
        <p className="lms-eyebrow mb-1">SUPPLEMENTARY MATERIAL</p>
        <h4 className="h6 mb-0">Attachments and downloads</h4>
        <small className="text-secondary">
          Files up to 3 MB use private R2 storage. Larger files of any file type upload to your connected Google Drive (subject to Google&apos;s 5 TB per-file limit and account quotas).
        </small>
      </div>
      <div className="d-flex flex-wrap align-items-center gap-2">
        {driveConnection?.connected
          ? <>
              <span className="small">Google Drive connected as <strong>{driveConnection.googleEmail || "Google account"}</strong></span>
              <button type="button" className="btn btn-outline-secondary btn-sm" onClick={connectDrive} disabled={driveBusy || uploading}>Reconnect Drive</button>
              <button type="button" className="btn btn-outline-danger btn-sm" onClick={() => void disconnectDrive()} disabled={driveBusy || uploading}>Disconnect Drive</button>
            </>
          : <>
              <button type="button" className="btn btn-outline-primary btn-sm" onClick={connectDrive} disabled={driveBusy || uploading}>
                {driveBusy ? "Waiting for Google…" : "Connect Google Drive"}
              </button>
              <span className="small text-secondary">Files larger than 3 MB require this separate Drive connection. Google Chat remains independently connected.</span>
            </>}
      </div>
      {driveRequired && <div className="alert alert-warning mb-0" role="status">
        <strong>Google Drive is required for this file.</strong> Connect your Google Drive account above, then select the file again. Files up to 3 MB can use R2 without connecting Drive.
      </div>}
      <label className="border rounded p-4 text-center bg-light">
        <span className="d-block fw-semibold mb-1">{uploading ? "Uploading lesson attachments…" : "Select files to add"}</span>
        <span className="d-block small text-secondary mb-2">Files up to 3 MB use R2. Larger files upload to Drive after you connect your account.</span>
        <input className="form-control" type="file" multiple onChange={event => void addFiles(event)} disabled={uploading} />
      </label>
      <div className="d-flex flex-wrap align-items-center gap-2">
        <button type="button" className="btn btn-outline-secondary btn-sm"
          onClick={addExternalLink} disabled={uploading || attachments.length >= 40}>
          <span aria-hidden="true">＋</span> Add external download link
        </button>
        <small className="text-secondary">Have a file already stored online? Add its HTTPS share/download URL without uploading a local copy. Make sure enrolled students can open it.</small>
      </div>
      {uploading && <p className="small text-secondary mb-0" role="status">Uploading directly to the selected storage provider. Keep this window open until the upload finishes.</p>}
      <div className="d-grid gap-2">
        {attachments.map(file => <div className="lms-attachment-row" key={file.id}>
          <div className="min-width-0">
            {file.storageProvider === "EXTERNAL_LINK" && !file.fileKey && !file.driveFileId
              ? <input className="form-control form-control-sm fw-semibold" type="text" maxLength={255}
                  value={file.name} aria-label="External attachment display name"
                  onChange={event => onChange(attachments.map(item => item.id === file.id
                    ? { ...item, name: event.target.value } : item))} />
              : <strong className="d-block text-truncate">{file.name}</strong>}
            <small className="text-secondary">
              {file.sizeBytes > 0 ? ((file.extension || "").toUpperCase() || "FILE") + " · " + Math.max(1, Math.round(file.sizeBytes / 1024)) + " KB" : "External link · no local upload"}
              {file.fileKey ? " · Private R2 upload complete" : file.driveFileId ? " · Google Drive upload · Anyone with link" : file.storageProvider === "GOOGLE_DRIVE" ? " · Google Drive share link" : ""}
            </small>
            <label className="form-label small text-secondary mt-2 mb-1">
              Google Drive Link / external download link
            </label>
            <input className="form-control form-control-sm" type="url"
              placeholder="Shared link (Google Drive, OneDrive, Dropbox, Box, MEGA, etc.)"
              value={file.url} aria-label={"Shared download link for " + file.name}
              onChange={event => onChange(attachments.map(item => item.id === file.id
                ? {
                    ...item,
                    url: event.target.value,
                    fileKey: null,
                    driveFileId: null,
                    storageProvider: "EXTERNAL_LINK"
                  } : item))} />
            {file.driveFileId && <small className="text-success d-block mt-1">
              Google Drive access is restricted to the verified Google accounts enrolled in this class.
            </small>}
          </div>
          <button type="button" className="btn btn-sm btn-outline-danger"
            disabled={uploading} onClick={() => onChange(attachments.filter(item => item.id !== file.id))}>Remove</button>
        </div>)}
      </div>
      {!attachments.length && <p className="small text-secondary mb-0">No supplementary files selected yet.</p>}
      <FeedbackDialog open={Boolean(dialog)} variant="error" title="Lesson attachment upload failed"
        message={dialog ?? ""} onClose={() => setDialog(null)} />
    </section>
  );
}

export function LessonEditorWorkspace({
  classId,
  title,
  initialLesson,
  isEditing = false,
  initialPreview = false,
  previewOnly = false,
  onClose,
  onSave
}: {
  classId: string;
  title: string;
  initialLesson?: LessonDocument;
  isEditing?: boolean;
  initialPreview?: boolean;
  previewOnly?: boolean;
  onClose: () => void;
  onSave: (lesson: LessonDocument, publish: boolean, contentImages: ContentImageDraft[]) => Promise<void>;
}) {
  const [tab, setTab] = useState<EditorTab>("CONTENT");
  const [preview, setPreview] = useState(initialPreview);
  const [saving, setSaving] = useState(false);
  const [contentImages, setContentImages] = useState<ContentImageDraft[]>([]);
  const [dialog, setDialog] = useState<{ variant: "success" | "error"; title: string; message: string } | null>(null);
  const [lesson, setLesson] = useState<LessonDocument>(() => initialLesson ?? ({
    ...createEmptyLesson(),
    title: title || "New lesson",
    slug: (title || "new-lesson").toLowerCase().trim().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "")
  }));
  const readMinutes = useMemo(() => estimateReadMinutes(lesson.body), [lesson.body]);
  const update = (patch: Partial<LessonDocument>) => setLesson(current => ({ ...current, ...patch }));

  async function save(publish: boolean) {
    if (saving) return;
    const validationError = validateLessonDraft(
      lesson.title,
      lesson.body,
      lesson.attachments,
      Boolean(lesson.media?.sourceUrl.trim())
    );
    if (validationError) {
      setDialog({
        variant: "error",
        title: "Lesson could not be saved",
        message: validationError
      });
      return;
    }
    if (lesson.attachments.some(file => !file.fileKey && !file.url.trim())) {
      setDialog({
        variant: "error",
        title: "Lesson attachment link is missing",
        message: "Complete the upload or provide an HTTPS download link from Google Drive or another supported file-storage service before saving the lesson."
      });
      return;
    }
    setSaving(true);
    setDialog(null);
    try {
      await onSave({ ...lesson, estimatedReadMinutes: readMinutes }, publish, contentImages);
      setContentImages([]);
      setDialog({
        variant: "success",
        title: publish ? "Lesson published" : "Lesson draft saved",
        message: publish
          ? "The lesson content, media settings, attachments, access rules, and completion settings are saved."
          : "The lesson draft and its settings are saved. You can return to the course workspace to continue editing."
      });
    } catch (cause) {
      setDialog({
        variant: "error",
        title: "Lesson could not be saved",
        message: cause instanceof Error ? cause.message : "Check the lesson and try again."
      });
    } finally {
      setSaving(false);
    }
  }
  async function closeEditor() {
    if (contentImages.length) {
      await Promise.allSettled(contentImages.map(image => fetch(
        "/api/lms/classes/" + encodeURIComponent(classId) + "/content-images",
        { method: "DELETE", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ id: image.id, purpose: "LMS_LESSON" }), cache: "no-store" }
      )));
      setContentImages([]);
    }
    onClose();
  }

  const tabs: { value: EditorTab; label: string }[] = [
    { value: "CONTENT", label: "General content" },
    { value: "MEDIA", label: "Media & video" },
    { value: "ATTACHMENTS", label: "Attachments" },
    { value: "ACCESS", label: "Access & settings" }
  ];

  if (preview) return <LmsPortalLayer lockScroll>
    <div className={`${styles.workspace} ${styles.studioFullscreen}`}>
    <div className="d-flex justify-content-between align-items-center gap-2 mb-3">
      <div><p className="lms-eyebrow mb-1">STUDENT VIEW PREVIEW</p><h3 className="h5 mb-0">{lesson.title}</h3></div>
      <button type="button" className="btn btn-outline-secondary btn-sm" onClick={() => previewOnly ? onClose() : setPreview(false)}>
        {previewOnly ? "Close preview" : "← Back to editor"}
      </button>
    </div>
    <LessonStudentViewer lesson={{ ...lesson, estimatedReadMinutes: readMinutes }} onExit={() => setPreview(false)} showStudyNotes previewStudyNotes />
    </div>
  </LmsPortalLayer>;

  return (
    <LmsPortalLayer lockScroll>
      <div className={`${styles.workspace} ${styles.studioFullscreen}`}>
      <div className="lms-studio-shell">
        <div className="lms-studio-header">
          <div className="flex-grow-1">
            <p className="lms-eyebrow mb-1">{isEditing ? "EDIT LESSON" : "CREATE LESSON"}</p>
            <div className="d-flex flex-wrap align-items-center gap-2">
              <h3 className="h5 mb-0">{lesson.title || (isEditing ? "Edit Lesson" : "Create Lesson")}</h3>
              <span className="badge text-bg-secondary">Draft</span>
            </div>
            <small className="text-secondary">Student reading estimate: {readMinutes} minute(s)</small>
          </div>
          <div className="d-flex flex-wrap gap-2">
            <button type="button" className="btn btn-outline-secondary btn-sm" onClick={() => void closeEditor()} disabled={saving}>Close editor</button>
            <button type="button" className="btn btn-outline-primary btn-sm" onClick={() => setPreview(true)} disabled={saving}>Preview student view →</button>
            <button type="button" className="btn btn-outline-primary btn-sm" onClick={() => void save(false)} disabled={saving || !lesson.title.trim()}>{saving ? "Saving…" : "Save draft"}</button>
            <button type="button" className="btn btn-primary btn-sm" onClick={() => void save(true)} disabled={saving || !lesson.title.trim()}>{saving ? "Saving…" : "Publish lesson"}</button>
          </div>
        </div>
        <WorkspacePreviewNotice>
          Lesson content, supported video metadata, private R2 or Google Drive attachments, visibility, prerequisite and completion settings are saved to the LMS database. The student reader also records lesson progress.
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
            <LessonRichEditor classId={classId} value={lesson.body}
              onChange={body => update({ body, estimatedReadMinutes: estimateReadMinutes(body) })}
              pendingImages={contentImages} onPendingImagesChange={setContentImages} />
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
        {tab === "ATTACHMENTS" && <LessonAttachmentUploader classId={classId} attachments={lesson.attachments} onChange={attachments => update({ attachments })} />}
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
      <FeedbackDialog open={Boolean(dialog)} variant={dialog?.variant ?? "error"}
        title={dialog?.title ?? ""} message={dialog?.message ?? ""}
        onClose={() => setDialog(null)} />
      </div>
    </LmsPortalLayer>
  );
}
