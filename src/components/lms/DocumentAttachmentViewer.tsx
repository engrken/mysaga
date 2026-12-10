"use client";

import { useEffect, useRef, useState } from "react";
import type { LessonAttachment } from "@/lib/lms-workspace";
import { renderDocxPreview } from "@/lib/docx-preview";

const DOCX_MIME = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
const PPTX_MIME = "application/vnd.openxmlformats-officedocument.presentationml.presentation";
const MAX_PPTX_PREVIEW_BYTES = 40 * 1024 * 1024;
const MAX_PPTX_UNCOMPRESSED_BYTES = 192 * 1024 * 1024;
const MAX_PPTX_ENTRIES = 10000;

type PptxRendererInstance = import("pptx-browser").PptxRenderer;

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

function drivePreviewUrl(value: string) {
  const safe = safeExternalAttachmentUrl(value);
  if (!safe) return "";
  try {
    const url = new URL(safe);
    if (url.hostname !== "drive.google.com" && url.hostname !== "docs.google.com") return "";
    const id = url.pathname.match(/\/(?:file|document)\/d\/([^/]+)/)?.[1] ?? url.searchParams.get("id");
    return id ? "https://drive.google.com/file/d/" + encodeURIComponent(id) + "/preview" : "";
  } catch {
    return "";
  }
}

async function validatePptxArchive(buffer: ArrayBuffer) {
  const bytes = new Uint8Array(buffer);
  const view = new DataView(buffer);
  const minimum = Math.max(0, bytes.length - 65557);
  let endRecord = -1;

  for (let offset = bytes.length - 22; offset >= minimum; offset--) {
    if (view.getUint32(offset, true) === 0x06054b50) {
      endRecord = offset;
      break;
    }
  }
  if (endRecord < 0) throw new Error("This is not a valid PPTX presentation.");

  const entryCount = view.getUint16(endRecord + 10, true);
  const centralSize = view.getUint32(endRecord + 12, true);
  const centralOffset = view.getUint32(endRecord + 16, true);
  const commentLength = view.getUint16(endRecord + 20, true);

  if (endRecord + 22 + commentLength > bytes.length ||
      entryCount === 0xffff || centralSize === 0xffffffff || centralOffset === 0xffffffff) {
    throw new Error("This presentation uses an unsupported or invalid archive format.");
  }
  if (entryCount < 1 || entryCount > MAX_PPTX_ENTRIES ||
      centralOffset + centralSize > endRecord || centralOffset + centralSize > bytes.length) {
    throw new Error("This presentation contains too many or invalid file entries.");
  }

  let cursor = centralOffset;
  let uncompressedTotal = 0;
  for (let index = 0; index < entryCount; index++) {
    if (cursor + 46 > centralOffset + centralSize || view.getUint32(cursor, true) !== 0x02014b50) {
      throw new Error("This presentation contains an invalid file entry.");
    }
    const flags = view.getUint16(cursor + 8, true);
    const method = view.getUint16(cursor + 10, true);
    const compressedSize = view.getUint32(cursor + 20, true);
    const uncompressedSize = view.getUint32(cursor + 24, true);
    const nameLength = view.getUint16(cursor + 28, true);
    const extraLength = view.getUint16(cursor + 30, true);
    const entryCommentLength = view.getUint16(cursor + 32, true);
    const localOffset = view.getUint32(cursor + 42, true);
    const next = cursor + 46 + nameLength + extraLength + entryCommentLength;

    if (next > centralOffset + centralSize ||
        compressedSize === 0xffffffff || uncompressedSize === 0xffffffff ||
        localOffset === 0xffffffff || (flags & 1) !== 0 ||
        (method !== 0 && method !== 8)) {
      throw new Error("This presentation contains an unsupported or invalid file entry.");
    }

    uncompressedTotal += uncompressedSize;
    if (uncompressedTotal > MAX_PPTX_UNCOMPRESSED_BYTES) {
      throw new Error("This presentation expands beyond the safe preview limit. Download it to view in PowerPoint.");
    }

    if (localOffset + 30 > centralOffset || view.getUint32(localOffset, true) !== 0x04034b50) {
      throw new Error("This presentation contains an invalid local file entry.");
    }
    const localNameLength = view.getUint16(localOffset + 26, true);
    const localExtraLength = view.getUint16(localOffset + 28, true);
    const dataStart = localOffset + 30 + localNameLength + localExtraLength;
    const dataEnd = dataStart + compressedSize;
    if (dataEnd > centralOffset || dataEnd > bytes.length) {
      throw new Error("This presentation contains an invalid compressed file entry.");
    }

    const compressed = bytes.subarray(dataStart, dataEnd);
    if (method === 0) {
      if (compressedSize !== uncompressedSize) {
        throw new Error("This presentation contains an inconsistent file entry.");
      }
    } else {
      if (typeof DecompressionStream === "undefined") {
        throw new Error("This browser does not support the PowerPoint preview. Download the file to view it.");
      }
      let actualSize = 0;
      try {
        const stream = new Blob([compressed]).stream().pipeThrough(new DecompressionStream("deflate-raw"));
        const reader = stream.getReader();
        while (true) {
          const chunk = await reader.read();
          if (chunk.done) break;
          actualSize += chunk.value.byteLength;
          if (actualSize > uncompressedSize ||
              uncompressedTotal - uncompressedSize + actualSize > MAX_PPTX_UNCOMPRESSED_BYTES) {
            await reader.cancel();
            throw new Error("This presentation expands beyond the safe preview limit. Download it to view in PowerPoint.");
          }
        }
      } catch (cause) {
        if (cause instanceof Error && cause.message.includes("safe preview limit")) throw cause;
        throw new Error("This presentation contains a damaged or unsupported compressed file entry.");
      }
      if (actualSize !== uncompressedSize) {
        throw new Error("This presentation contains an inconsistent file entry.");
      }
    }
    cursor = next;
  }
  if (cursor !== centralOffset + centralSize) {
    throw new Error("This presentation contains an invalid file directory.");
  }
}

export function DocumentAttachmentViewer({ file, compact = false }: {
  file: LessonAttachment;
  compact?: boolean;
}) {
  const [expanded, setExpanded] = useState(false);
  const [docxHtml, setDocxHtml] = useState("");
  const [docxError, setDocxError] = useState("");
  const [pptxError, setPptxError] = useState("");
  const [pptxLoading, setPptxLoading] = useState(false);
  const [pptxLoadingMessage, setPptxLoadingMessage] = useState("Preparing the PowerPoint preview…");
  const [pptxSlideCount, setPptxSlideCount] = useState(0);
  const [pptxCurrentSlide, setPptxCurrentSlide] = useState(0);
  const pptxCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const pptxRendererRef = useRef<PptxRendererInstance | null>(null);

  const extension = (file.extension || file.name.split(".").pop() || "").toLowerCase();
  const fileType = file.fileType.toLowerCase();
  const isPdf = extension === "pdf" || fileType === "application/pdf";
  const isDocx = extension === "docx" || fileType === DOCX_MIME;
  const isPptx = extension === "pptx" || fileType === PPTX_MIME;
  const isLegacyPpt = extension === "ppt" || fileType === "application/vnd.ms-powerpoint";
  const internalPreviewUrl = inlineUrl(file.url);
  const safeUrl = isInternalAttachmentUrl(file.url) ? file.url : safeExternalAttachmentUrl(file.url);
  const drivePreview = drivePreviewUrl(file.url);
  const pdfSource = isPdf ? (drivePreview || internalPreviewUrl || safeUrl) : "";
  const canPreview = Boolean(file.url && (
    (isPdf && pdfSource) ||
    (isDocx && (internalPreviewUrl || drivePreview)) ||
    ((isPptx || isLegacyPpt) && (drivePreview || (isPptx && internalPreviewUrl)))
  ));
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

  useEffect(() => {
    if (!expanded || !isPptx || !internalPreviewUrl) return;
    let cancelled = false;
    let renderer: PptxRendererInstance | null = null;
    const controller = new AbortController();

    async function loadPresentation() {
      setPptxLoading(true);
      setPptxError("");
      setPptxSlideCount(0);
      setPptxCurrentSlide(0);
      setPptxLoadingMessage("Retrieving the PowerPoint file…");
      try {
        if (file.sizeBytes > MAX_PPTX_PREVIEW_BYTES) {
          throw new Error("This presentation is larger than the 40 MB inline-preview limit. Download it to view in PowerPoint.");
        }
        const response = await fetch(internalPreviewUrl, {
          credentials: "same-origin",
          cache: "no-store",
          signal: controller.signal
        });
        if (!response.ok) {
          throw new Error(response.status === 403
            ? "This file is not available under the current class or lesson access rules."
            : "The PowerPoint file could not be retrieved. Download the original file instead.");
        }
        const buffer = await response.arrayBuffer();
        if (buffer.byteLength > MAX_PPTX_PREVIEW_BYTES) {
          throw new Error("This presentation is larger than the 40 MB inline-preview limit. Download it to view in PowerPoint.");
        }
        await validatePptxArchive(buffer);
        setPptxLoadingMessage("Loading the presentation renderer…");
        const { PptxRenderer } = await import("pptx-browser");
        if (cancelled) return;
        renderer = new PptxRenderer();
        pptxRendererRef.current = renderer;
        await renderer.load(buffer, (progress, message) => {
          if (!cancelled) {
            setPptxLoadingMessage(message || "Preparing slides " + Math.round(progress * 100) + "%…");
          }
        });
        if (cancelled) return;
        if (renderer.slideCount < 1) throw new Error("This presentation does not contain any viewable slides.");
        const canvas = pptxCanvasRef.current;
        if (!canvas) throw new Error("The presentation viewer could not be initialized.");
        setPptxSlideCount(renderer.slideCount);
        await renderer.renderSlide(0, canvas, 1280);
        if (!cancelled) setPptxCurrentSlide(0);
      } catch (cause) {
        if (!cancelled && !controller.signal.aborted) {
          setPptxError(cause instanceof Error
            ? cause.message
            : "The PowerPoint preview could not be created. Download the original file instead.");
        }
      } finally {
        if (!cancelled) setPptxLoading(false);
      }
    }

    void loadPresentation();
    return () => {
      cancelled = true;
      controller.abort();
      renderer?.destroy();
      if (pptxRendererRef.current === renderer) pptxRendererRef.current = null;
    };
  }, [expanded, file.id, file.sizeBytes, internalPreviewUrl, isPptx]);

  async function showPptxSlide(index: number) {
    const renderer = pptxRendererRef.current;
    const canvas = pptxCanvasRef.current;
    if (!renderer || !canvas || index < 0 || index >= pptxSlideCount || index === pptxCurrentSlide) return;
    setPptxLoading(true);
    setPptxError("");
    try {
      await renderer.renderSlide(index, canvas, 1280);
      setPptxCurrentSlide(index);
    } catch {
      setPptxError("This slide could not be rendered. Download the original presentation to view it.");
    } finally {
      setPptxLoading(false);
    }
  }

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
                target="_blank" rel="noopener noreferrer">{isInternalAttachmentUrl(file.url) ? "Download" : "Open file"} ↗</a>
            : <span className="small text-secondary align-self-center">Save the lesson to activate this file.</span>}
        </div>
      </div>
      {expanded && isPdf && <iframe className="w-100 border rounded"
        title={"PDF preview: " + file.name} src={pdfSource}
        style={{ height: compact ? "420px" : "min(72vh, 760px)" }} referrerPolicy="no-referrer" />}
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
      {expanded && (isPptx || isLegacyPpt) && useDrivePreview && <iframe className="w-100 border rounded"
        title={"PowerPoint preview: " + file.name} src={drivePreview}
        style={{ height: compact ? "420px" : "min(72vh, 760px)" }} referrerPolicy="no-referrer" />}
      {expanded && isPptx && internalPreviewUrl && <>
        {pptxLoading && <p className="small text-secondary mb-0" role="status">{pptxLoadingMessage}</p>}
        {pptxError && <p className="alert alert-warning mb-0" role="status">{pptxError}</p>}
        <div className="d-flex align-items-center justify-content-between gap-2">
          <button type="button" className="btn btn-sm btn-outline-secondary"
            disabled={pptxLoading || pptxCurrentSlide <= 0}
            onClick={() => void showPptxSlide(pptxCurrentSlide - 1)}>← Previous</button>
          <small className="text-secondary" aria-live="polite">
            {pptxSlideCount ? "Slide " + (pptxCurrentSlide + 1) + " of " + pptxSlideCount : "PowerPoint preview"}
          </small>
          <button type="button" className="btn btn-sm btn-outline-secondary"
            disabled={pptxLoading || pptxCurrentSlide >= pptxSlideCount - 1 || pptxSlideCount === 0}
            onClick={() => void showPptxSlide(pptxCurrentSlide + 1)}>Next →</button>
        </div>
        <div className="border rounded bg-white p-2 text-center overflow-auto">
          <canvas ref={pptxCanvasRef} className="w-100 h-auto"
            aria-label={"PowerPoint slide " + (pptxCurrentSlide + 1)} />
        </div>
        <small className="text-secondary">Read-only browser preview. Some advanced PowerPoint effects, animations, charts, and SmartArt may be simplified. The original file remains available to download.</small>
      </>}
      {isLegacyPpt && !useDrivePreview &&
        <p className="alert alert-info mb-0">This is a legacy PowerPoint .ppt file. Convert it to .pptx to use the private in-browser preview, or download it to open in PowerPoint.</p>}
      {expanded && isPptx && !internalPreviewUrl && !useDrivePreview &&
        <p className="small text-secondary mb-0">This file host does not provide a secure embedded PowerPoint preview. Open the original file to view it.</p>}
    </div>
  );
}
