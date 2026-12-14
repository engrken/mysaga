"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import type { FormEvent } from "react";
import FeedbackDialog from "./FeedbackDialog";
import { ActivityRichEditor } from "@/components/ActivityRichEditor";
import { validExternalStorageLink } from "@/lib/drive-link";

type UploadStage = "idle" | "preparing" | "uploading" | "saving" | "success";
type UploadUrlResponse = {
  uploadUrl: string;
  fileKey: string;
  fileName: string;
  fileSize: number;
  mimeType: string;
  uploadHeaders: Record<string, string>;
};
type SubmissionAttachmentInput =
  | { storageProvider: "CLOUDFLARE_R2"; fileKey: string; fileName: string; fileSize: number; mimeType: string }
  | { storageProvider: "GOOGLE_DRIVE"; fileUrl: string; driveFileId: string; fileName: string; fileSize: number; mimeType: string }
  | { storageProvider: "EXTERNAL_LINK"; fileUrl: string; fileName: string; fileSize: number; mimeType: string };
type SelectedFile = { id: string; file: File };
type ExternalLink = { id: string; name: string; url: string };
type Props = {
  assignmentId: string;
  initialText?: string | null;
  hasExistingSubmission?: boolean;
  hasExistingAttachments?: boolean;
  disabled?: boolean;
  onSubmitted: () => void;
};

const MAX_R2_FILE_SIZE = 3 * 1024 * 1024;

async function postJson<T>(url: string, body: unknown): Promise<T> {
  const response = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    cache: "no-store"
  });
  const data = await response.json().catch(() => null) as (T & { error?: string }) | null;
  if (!response.ok || !data) throw new Error(data?.error || "The submission could not be saved.");
  return data;
}

function formatFileSize(bytes: number): string {
  if (bytes < 1024) return bytes + " B";
  if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + " KB";
  return (bytes / (1024 * 1024)).toFixed(2) + " MB";
}

function driveFileType(file: File): string {
  return file.type || "application/octet-stream";
}

export function StudentR2Uploader({
  assignmentId, initialText, hasExistingSubmission = false, hasExistingAttachments = false,
  disabled = false, onSubmitted
}: Props) {
  const [files, setFiles] = useState<SelectedFile[]>([]);
  const [externalLinks, setExternalLinks] = useState<ExternalLink[]>([]);
  const [text, setText] = useState(initialText ?? "");
  const [preserveExistingAttachments, setPreserveExistingAttachments] = useState(hasExistingAttachments);
  const [stage, setStage] = useState<UploadStage>("idle");
  const [statusText, setStatusText] = useState("");
  const [error, setError] = useState("");
  const [success, setSuccess] = useState(false);
  const [driveConnection, setDriveConnection] = useState<{ connected: boolean; googleEmail?: string; updatedAt?: string } | null>(null);
  const [driveBusy, setDriveBusy] = useState(false);
  const [driveRequired, setDriveRequired] = useState(false);
  const popupRef = useRef<Window | null>(null);
  const drivePollRef = useRef<number | null>(null);
  const nextFileId = useRef(0);

  const largeFiles = useMemo(
    () => files.filter(item => item.file.size > MAX_R2_FILE_SIZE),
    [files]
  );
  const smallFiles = useMemo(
    () => files.filter(item => item.file.size <= MAX_R2_FILE_SIZE),
    [files]
  );

  useEffect(() => {
    const refreshConnection = async () => {
      try {
        const response = await fetch("/api/student/google-drive/connection", { cache: "no-store" });
        const data = await response.json().catch(() => null) as {
          connected?: boolean; connection?: { googleEmail?: string; updatedAt?: string } | null;
        } | null;
        if (response.ok && data) {
          setDriveConnection({ connected: Boolean(data.connected), googleEmail: data.connection?.googleEmail, updatedAt: data.connection?.updatedAt });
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
      if (event.origin !== expectedCallbackOrigin || event.source !== popupRef.current || event.data?.type !== "SAGA_STUDENT_GOOGLE_DRIVE_OAUTH") return;
      popupRef.current = null;
      if (drivePollRef.current !== null) {
        window.clearInterval(drivePollRef.current);
        drivePollRef.current = null;
      }
      setDriveBusy(false);
      if (event.data.status === "connected") {
        void refreshConnection();
      } else {
        setError("Google Drive authorization was not completed. Check the Google account and try again.");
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

  function connectDrive() {
    const connectUrl = new URL("/api/student/google-drive/connect", window.location.origin);
    connectUrl.searchParams.set("returnTo", window.location.pathname + window.location.search);
    const popup = window.open(
      connectUrl.toString(),
      "saga-student-google-drive-oauth",
      "popup,width=620,height=760"
    );
    if (!popup) {
      setError("Your browser blocked the Google authorization popup. Allow popups for SAGA Portal, then try again.");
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
        const response = await fetch("/api/student/google-drive/connection", { cache: "no-store" });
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
  }

  async function disconnectDrive() {
    if (!window.confirm("Disconnect your Google Drive account from SAGA? Files already submitted and their sharing permissions will remain in your Google Drive.")) return;
    setDriveBusy(true);
    try {
      const response = await fetch("/api/student/google-drive/connection", { method: "DELETE" });
      const data = await response.json().catch(() => null) as { error?: string } | null;
      if (!response.ok) throw new Error(data?.error || "Could not disconnect Google Drive.");
      setDriveConnection({ connected: false });
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not disconnect Google Drive.");
    } finally {
      setDriveBusy(false);
    }
  }

  function selectFiles(selected: FileList | null) {
    if (!selected?.length) return;
    const additions = Array.from(selected).map(file => ({
      id: "selected-" + nextFileId.current++,
      file
    }));
    const next = [...files, ...additions];
    if (next.length + externalLinks.length > 40) {
      setError("A submission can contain up to 40 files or external links. Remove an item before adding more.");
      return;
    }
    setFiles(next);
    if (next.some(item => item.file.size > MAX_R2_FILE_SIZE) && !driveConnection?.connected) setDriveRequired(true);
    setStage("idle");
    setStatusText("");
    setError("");
    setSuccess(false);
  }

  function removeFile(id: string) {
    const next = files.filter(item => item.id !== id);
    setFiles(next);
    setDriveRequired(next.some(item => item.file.size > MAX_R2_FILE_SIZE) && !driveConnection?.connected);
    setStage("idle");
    setStatusText("");
    setError("");
    setSuccess(false);
  }

  function addExternalLink() {
    if (files.length + externalLinks.length >= 40) {
      setError("A submission can contain up to 40 files or external links. Remove an item before adding more.");
      return;
    }
    setExternalLinks(current => [...current, {
      id: "external-" + nextFileId.current++,
      name: "External download",
      url: ""
    }]);
    setStage("idle");
    setError("");
    setSuccess(false);
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (disabled || stage !== "idle") return;
    const responseText = text.trim();
    const keepingStoredAttachments = hasExistingSubmission && hasExistingAttachments && preserveExistingAttachments;
    const hasSubmissionContent = files.length > 0 || externalLinks.length > 0 || !!responseText || keepingStoredAttachments;
    const hasChanges = responseText !== (initialText ?? "").trim() || files.length > 0 || externalLinks.length > 0 ||
      (hasExistingSubmission && !preserveExistingAttachments);
    if (!hasSubmissionContent) {
      setError("Write a response, choose at least one attachment, or keep an existing attachment.");
      return;
    }
    if (hasExistingSubmission && !hasChanges) {
      setError("Make a change to your response or attachments before resubmitting.");
      return;
    }
    if (largeFiles.length && !driveConnection?.connected) {
      setDriveRequired(true);
      setError("Connect your Google Drive account before submitting files larger than 3 MB.");
      return;
    }
    const invalidExternal = externalLinks.find(item => !item.name.trim() || !validExternalStorageLink(item.url));
    if (invalidExternal) {
      setError("Give each external attachment a name and a valid HTTPS share/download link from a supported file-storage provider.");
      return;
    }

    setError("");
    setSuccess(false);
    const attachments: SubmissionAttachmentInput[] = externalLinks.map(item => ({
      storageProvider: "EXTERNAL_LINK",
      fileUrl: item.url.trim(),
      fileName: item.name.trim(),
      fileSize: 0,
      mimeType: "application/octet-stream"
    }));

    try {
      setStage("preparing");
      for (let index = 0; index < files.length; index++) {
        const { file } = files[index];
        const fileType = driveFileType(file);
        if (file.size > MAX_R2_FILE_SIZE) {
          setStatusText("Preparing Google Drive upload for file " + (index + 1) + " of " + files.length + "…");
          const session = await postJson<{
            uploadUrl: string; fileName: string; fileSize: number; mimeType: string;
          }>("/api/submissions/drive-upload-session", {
            assignmentId, fileName: file.name, fileType, fileSize: file.size
          });
          setStage("uploading");
          setStatusText("Uploading file " + (index + 1) + " of " + files.length + " directly to Google Drive…");
          const uploaded = await fetch(session.uploadUrl, { method: "PUT", body: file });
          const uploadedFile = await uploaded.json().catch(() => null) as { id?: string } | null;
          if (!uploaded.ok || !uploadedFile?.id) {
            throw new Error("Google Drive did not complete the upload for " + file.name + ".");
          }
          const finalized = await postJson<{
            fileUrl: string; driveFileId: string; name: string; fileSize: number; mimeType: string;
          }>("/api/submissions/drive-attachment", { assignmentId, fileId: uploadedFile.id });
          attachments.push({
            storageProvider: "GOOGLE_DRIVE",
            fileUrl: finalized.fileUrl,
            driveFileId: finalized.driveFileId,
            fileName: finalized.name || session.fileName || file.name,
            fileSize: finalized.fileSize || file.size,
            mimeType: finalized.mimeType || fileType
          });
          continue;
        }

        setStatusText("Preparing file " + (index + 1) + " of " + files.length + " for private R2 upload…");
        const presigned = await postJson<UploadUrlResponse>("/api/submissions/upload-url", {
          assignmentId,
          fileName: file.name,
          fileType,
          fileSize: file.size
        });
        setStage("uploading");
        setStatusText("Uploading file " + (index + 1) + " of " + files.length + " directly to private storage…");
        const uploaded = await fetch(presigned.uploadUrl, {
          method: "PUT",
          headers: presigned.uploadHeaders,
          body: file
        });
        if (!uploaded.ok) {
          throw new Error("R2 could not receive " + file.name + ". Check the bucket CORS settings and try again.");
        }
        attachments.push({
          storageProvider: "CLOUDFLARE_R2",
          fileKey: presigned.fileKey,
          fileName: presigned.fileName,
          fileSize: presigned.fileSize,
          mimeType: presigned.mimeType
        });
      }

      setStage("saving");
      setStatusText("Saving your submission and " + attachments.length + " attachment(s)…");
      const saved = await postJson<{
        ok: true;
        submissionId: string;
        fileAccessPending?: boolean;
        fileAccessMessage?: string | null;
      }>("/api/submissions", {
        assignmentId,
        text: responseText,
        attachments,
        preserveExistingAttachments: hasExistingSubmission && preserveExistingAttachments
      });
      setStage("success");
      setStatusText(saved.fileAccessPending
        ? (saved.fileAccessMessage || "Your submission is saved, but private Google Drive access for your teacher is still pending. Ask your teacher to sign in with Google or reconnect Drive, then submit the file again.")
        : hasExistingSubmission
          ? "Your assignment submission has been updated successfully."
          : "Your assignment has been submitted successfully.");
      setSuccess(true);
      window.dispatchEvent(new Event("saga:activity-badges-refresh"));
      onSubmitted();
    } catch (cause) {
      setStage("idle");
      setStatusText("");
      setError(cause instanceof Error ? cause.message : "The assignment could not be submitted.");
    }
  }

  const busy = stage !== "idle" && stage !== "success";
  return <form className="d-grid gap-3" onSubmit={submit}>
    <div>
      <label className="form-label">Canvas response (optional)</label>
      <ActivityRichEditor value={text} onChange={value => {
        setText(value);
        setStage("idle");
        setStatusText("");
        setSuccess(false);
        setError("");
      }} disabled={disabled || busy}/>
      <small className="text-secondary">Format your answer with headings, lists, links, tables, and callouts. Your response is submitted when you select Submit assignment.</small>
    </div>

    {hasExistingAttachments && <div className="border rounded p-3">
      <label className="form-check d-flex align-items-start gap-2 mb-1">
        <input className="form-check-input mt-1" type="checkbox" checked={preserveExistingAttachments}
          onChange={event => setPreserveExistingAttachments(event.target.checked)} disabled={disabled || busy}/>
        <span className="form-check-label fw-semibold">Keep my existing attachments</span>
      </label>
      <small className="text-secondary">New files and links will be added to your current files. Uncheck this to replace them with the files selected below.</small>
    </div>}

    <section className="border rounded p-3 d-grid gap-2">
      <div className="d-flex flex-wrap align-items-center justify-content-between gap-2">
        <strong>Google Drive for large attachments</strong>
        {driveConnection?.connected
          ? <>
              <span className="small text-success">Connected as {driveConnection.googleEmail || "Google account"}</span>
              <button type="button" className="btn btn-sm btn-outline-secondary" onClick={connectDrive} disabled={disabled || busy || driveBusy}>Reconnect</button>
              <button type="button" className="btn btn-sm btn-outline-danger" onClick={() => void disconnectDrive()} disabled={disabled || busy || driveBusy}>Disconnect</button>
            </>
          : <button type="button" className="btn btn-sm btn-outline-primary" onClick={connectDrive} disabled={disabled || busy || driveBusy}>
              {driveBusy ? "Waiting for Google…" : "Connect Google Drive"}
            </button>}
      </div>
      <small className="text-secondary">
        Files up to 3 MB upload privately to SAGA storage. Larger files upload to your connected Google Drive and are shared only with your teacher&apos;s verified Google account.
      </small>
      {driveRequired && <div className="alert alert-warning mb-0" role="status">
        At least one selected file is larger than 3 MB. Connect your Google Drive account, then submit again.
      </div>}
    </section>

    <div>
      <label htmlFor={"assignment-files-" + assignmentId} className="form-label">Attach multiple files</label>
      <input id={"assignment-files-" + assignmentId} className="form-control" type="file" multiple
        onChange={event => {
          selectFiles(event.currentTarget.files);
          event.currentTarget.value = "";
        }} disabled={disabled || busy}/>
      <p className="small text-secondary mt-2 mb-0">
        Select several files at once or add more in separate batches. Any file type is accepted, subject to Google Drive limits for large files.
      </p>
    </div>

    {files.length > 0 && <div className="border rounded p-3 d-grid gap-3">
      <strong>Selected files ({files.length})</strong>
      {files.map(({ file, id }) => {
        const large = file.size > MAX_R2_FILE_SIZE;
        return <div className="border-top pt-3" key={id}>
          <div className="d-flex flex-wrap justify-content-between align-items-start gap-2">
            <div className="flex-grow-1">
              <span className="text-break fw-semibold">{file.name}</span>
              <small className="d-block text-secondary">{formatFileSize(file.size)}</small>
              <small className="d-block text-secondary">{large ? "Google Drive upload · restricted to your teacher" : "Private R2 upload"}</small>
            </div>
            <button type="button" className="btn btn-sm btn-outline-secondary"
              onClick={() => removeFile(id)} disabled={disabled || busy}
              aria-label={"Remove " + file.name}>Remove</button>
          </div>
        </div>;
      })}
      <div className="small text-secondary">
        {smallFiles.length} file(s) use private R2 · {largeFiles.length} file(s) use Google Drive. The 3 MB limit applies to each R2 file individually.
      </div>
    </div>}

    <div className="border-top pt-3">
      <div className="d-flex flex-wrap align-items-center justify-content-between gap-2 mb-2">
        <strong>External download links (optional)</strong>
        <button type="button" className="btn btn-sm btn-outline-secondary" onClick={addExternalLink} disabled={disabled || busy}>
          + Add external download link
        </button>
      </div>
      <small className="text-secondary d-block mb-2">You can attach an existing file without uploading a local copy by pasting its HTTPS link. Make sure your teacher can open it.</small>
      {externalLinks.map(item => <div className="border rounded p-3 mb-2 d-grid gap-2" key={item.id}>
        <input className="form-control" type="text" maxLength={180} value={item.name}
          aria-label="External attachment name"
          onChange={event => setExternalLinks(current => current.map(link => link.id === item.id ? { ...link, name: event.target.value } : link))}
          placeholder="File name shown to your teacher" disabled={disabled || busy}/>
        <input className="form-control" type="url" inputMode="url" value={item.url}
          aria-label="External file share URL"
          onChange={event => setExternalLinks(current => current.map(link => link.id === item.id ? { ...link, url: event.target.value } : link))}
          placeholder="Google Drive, OneDrive, Dropbox, Box, MEGA, etc." disabled={disabled || busy}/>
        {item.url.trim() && !validExternalStorageLink(item.url) && <small className="text-danger">Use an HTTPS link from a supported file-storage provider.</small>}
        <div><button type="button" className="btn btn-sm btn-outline-danger" onClick={() => setExternalLinks(current => current.filter(link => link.id !== item.id))} disabled={disabled || busy}>Remove link</button></div>
      </div>)}
    </div>

    {busy && <div className="d-grid gap-1" role="status" aria-live="polite">
      <progress className="w-100"/>
      <small className="text-secondary">{statusText}</small>
      <small className="text-secondary">Files upload from your browser directly to their selected storage provider. SAGA stores file metadata and applies access checks to private R2 downloads.</small>
    </div>}
    <FeedbackDialog open={Boolean(success || error)} variant={error ? "error" : "success"}
      title={error ? "Submission could not be completed" : hasExistingSubmission ? "Submission updated" : "Assignment submitted"}
      message={error || statusText}
      onClose={() => { setError(""); setSuccess(false); }}/>
    <button className="btn btn-primary" type="submit" disabled={disabled || busy}>
      {stage === "preparing" ? "Preparing uploads…" : stage === "uploading" ? "Uploading attachments…"
        : stage === "saving" ? "Saving submission…" : hasExistingSubmission ? "Save changes & resubmit" : "Submit assignment"}
    </button>
  </form>;
}
