"use client";

import { useEffect, useState } from "react";
import type { LessonAttachment } from "@/lib/lms-workspace";
import { renderDocxPreview } from "@/lib/docx-preview";
import { getGoogleDrivePreviewUrl } from "@/lib/drive-preview";
import { resolveEngineeringFileExperience, type EngineeringViewerRole } from "@/lib/engineering-file-viewer";

const DOCX_MIME = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";

export function safeExternalAttachmentUrl(value: string | null | undefined) {
  if (!value) return "";
  try {
    const url = new URL(value);
    return url.protocol === "https:" && !url.username && !url.password ? url.toString() : "";
  } catch {
    return "";
  }
}

function isInternalAttachmentUrl(value: string) {
  return value.startsWith("/api/lms/lesson-attachments/") ||
    value.startsWith("/api/activities/materials/download?");
}

function inlineUrl(value: string) {
  if (!isInternalAttachmentUrl(value)) return "";
  return value + (value.includes("?") ? "&" : "?") + "inline=1";
}

function isGoogleDriveHost(value: string) {
  try {
    const url = new URL(value);
    return url.protocol === "https:" && (url.hostname === "drive.google.com" || url.hostname === "docs.google.com");
  } catch {
    return false;
  }
}

export function DocumentAttachmentViewer({ file, compact = false, engineeringPreviewEnabled = false, viewerRole }: {
  file: LessonAttachment;
  compact?: boolean;
  /** Server-provided, tenant-specific entitlement. Defaults closed until wired to an approved tenant setting. */
  engineeringPreviewEnabled?: boolean;
  /** Server-resolved SAGA role; absence keeps the capability disabled. */
  viewerRole?: EngineeringViewerRole;
}) {
  const [expanded, setExpanded] = useState(false);
  const [docxHtml, setDocxHtml] = useState("");
  const [docxError, setDocxError] = useState("");
  const extension = (file.extension || file.name.split(".").pop() || "").toLowerCase();
  const engineeringExperience = resolveEngineeringFileExperience({
    fileName: file.name,
    mimeType: file.fileType,
    storageProvider: file.storageProvider,
    tenantPreviewEnabled: engineeringPreviewEnabled,
    role: viewerRole
  });
  const isPdf = extension === "pdf" || file.fileType.toLowerCase() === "application/pdf";
  const isDocx = extension === "docx" || file.fileType.toLowerCase() === DOCX_MIME;
  const internalPreviewUrl = inlineUrl(file.url);
  const safeUrl = isInternalAttachmentUrl(file.url) ? file.url : safeExternalAttachmentUrl(file.url);
  const drivePreview = getGoogleDrivePreviewUrl(file.url);
  const isDriveHostLink = !internalPreviewUrl && isGoogleDriveHost(file.url);
  const pdfSource = isPdf ? (drivePreview || internalPreviewUrl || (isDriveHostLink ? "" : safeUrl)) : "";
  const canPreview = Boolean(file.url && ((isPdf && pdfSource) || (isDocx && (internalPreviewUrl || drivePreview))));
  const useDrivePreview = Boolean(drivePreview && !internalPreviewUrl);

  useEffect(() => {
    if (!expanded || !isDocx || !internalPreviewUrl) return;
    const controller = new AbortController();
    void fetch(internalPreviewUrl, {
      credentials: "same-origin",
      cache: "no-store",
      signal: controller.signal
    }).then(async response => {
      if (!response.ok) throw new Error(response.status === 403
        ? "This file is not available under the current lesson access rules."
        : "The document could not be retrieved. Open or download the original file instead.");
      return renderDocxPreview(await response.arrayBuffer());
    }).then(html => {
      if (!controller.signal.aborted) setDocxHtml(html);
    }).catch(cause => {
      if (!controller.signal.aborted) setDocxError(cause instanceof Error ? cause.message : "The document preview could not be created.");
    });
    return () => controller.abort();
  }, [expanded, file.id, internalPreviewUrl, isDocx]);

  const downloadHref = safeUrl || drivePreview;
  return (
    <div className="border rounded p-3 d-grid gap-2">
      <div className="d-flex flex-wrap align-items-center justify-content-between gap-2">
        <div className="min-width-0">
          <strong className="d-block text-break">{file.name}</strong>
          <small className="text-secondary">
            {(extension || "FILE").toUpperCase()}
            {file.sizeBytes > 0 ? " · " + Math.max(1, Math.round(file.sizeBytes / 1024)) + " KB" : " · External link"}
          </small>
        </div>
        <div className="d-flex flex-wrap gap-2">
          {canPreview && <button type="button" className="btn btn-sm btn-outline-primary"
            aria-expanded={expanded} onClick={() => setExpanded(value => !value)}>
            {expanded ? "Close preview" : "Preview"}
          </button>}
          {downloadHref
            ? <a className="btn btn-sm btn-outline-secondary" href={downloadHref}
                target="_blank" rel="noopener noreferrer">{isInternalAttachmentUrl(file.url) ? "Download" : file.storageProvider === "EXTERNAL_LINK" ? "Open shared link" : "Open file"} ↗</a>
            : <span className="small text-secondary align-self-center">Save the lesson to activate this file.</span>}
        </div>
      </div>
      {engineeringExperience.status !== "disabled" && engineeringExperience.status !== "existing-preview" &&
        <div className="alert alert-light py-2 small mb-0" role="status">{engineeringExperience.message}</div>}
      {file.storageProvider === "EXTERNAL_LINK" &&
        <small className="text-secondary">
          This link opens outside SAGA. The file provider controls access; SAGA cannot verify whether the intended recipients can open it. Ask the file owner to grant access if you see a permission error.
        </small>}
      {expanded && isPdf && <>
        <iframe className="w-100 border rounded"
          title={"PDF preview: " + file.name} src={pdfSource}
          style={{ height: compact ? "min(68dvh, 640px)" : "min(72dvh, 760px)", minHeight: "320px" }}
          referrerPolicy="no-referrer" />
        <div className="d-flex flex-wrap align-items-center gap-2" role="group" aria-label="PDF preview options">
          <a className="btn btn-sm btn-outline-primary" href={pdfSource} target="_blank" rel="noopener noreferrer" referrerPolicy="no-referrer">
            Open PDF in browser tab ↗
          </a>
          <small className="text-secondary">On phones and tablets, use this option when the embedded preview is blank or unavailable.</small>
        </div>
      </>}
      {expanded && isDocx && useDrivePreview && <iframe className="w-100 border rounded"
        title={"Word document preview: " + file.name} src={drivePreview}
        style={{ height: compact ? "420px" : "min(72vh, 760px)" }} referrerPolicy="no-referrer" />}
      {expanded && isDocx && internalPreviewUrl && <>
        {!docxHtml && !docxError && <p className="small text-secondary mb-0" role="status">Preparing the Word document preview…</p>}
        {docxError && <p className="alert alert-warning mb-0" role="status">{docxError}</p>}
        {docxHtml && <div className="border rounded p-3 overflow-auto bg-white"
          style={{ maxHeight: compact ? "420px" : "72vh" }}>
          <div className="lms-docx-preview" dangerouslySetInnerHTML={{ __html: docxHtml }} />
        </div>}
        <small className="text-secondary">This is a read-only preview. Complex Word page layouts, embedded objects, and some image positioning may differ from Microsoft Word.</small>
      </>}
      {expanded && isDocx && !internalPreviewUrl && !useDrivePreview &&
        <p className="small text-secondary mb-0">This file host does not provide a secure embedded Word preview. Open the original file to view it.</p>}
    </div>
  );
}
