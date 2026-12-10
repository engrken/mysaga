"use client";

import { useEffect, useRef, useState } from "react";
import type { LessonAttachment } from "@/lib/lms-workspace";
import { renderDocxPreview } from "@/lib/docx-preview";

const DOCX_MIME = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
const PPT_MIME = "application/vnd.ms-powerpoint";
const PPTX_MIME = "application/vnd.openxmlformats-officedocument.presentationml.presentation";
const MAX_POWERPOINT_PREVIEW_BYTES = 40 * 1024 * 1024;
type PowerPointPresentation = import("@web-ppt/core").Presentation;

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

function blobToDataUrl(blob: Blob) {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === "string") resolve(reader.result);
      else reject(new Error("An embedded PowerPoint asset could not be prepared."));
    };
    reader.onerror = () => reject(reader.error ?? new Error("An embedded PowerPoint asset could not be read."));
    reader.readAsDataURL(blob);
  });
}

/**
 * Keep PowerPoint previews self-contained. Embedded blob assets are converted
 * to data URLs; linked pictures and remote font URLs are deliberately blocked.
 */
async function makePptxSvgSafe(markup: string) {
  const document = new DOMParser().parseFromString(markup, "image/svg+xml");
  if (document.documentElement.localName !== "svg" || document.getElementsByTagName("parsererror").length) {
    throw new Error("The presentation renderer returned an invalid slide.");
  }

  const elements = [document.documentElement, ...Array.from(document.documentElement.getElementsByTagName("*"))];
  const blobUrls = new Set<string>();
  const collectBlobUrls = (value: string) => {
    for (const match of value.matchAll(/blob:[^"'()\s;]+/g)) blobUrls.add(match[0]);
  };

  for (const element of elements) {
    for (const attribute of Array.from(element.attributes)) collectBlobUrls(attribute.value);
    if (element.localName === "style" && element.textContent) collectBlobUrls(element.textContent);
  }

  const replacements = new Map<string, string>();
  for (const url of blobUrls) {
    const response = await fetch(url, { credentials: "same-origin", cache: "force-cache" });
    if (!response.ok) throw new Error("An embedded image or font in this presentation could not be loaded.");
    replacements.set(url, await blobToDataUrl(await response.blob()));
  }

  const replaceAssets = (value: string) => {
    let safe = value;
    for (const [url, dataUrl] of replacements) safe = safe.split(url).join(dataUrl);
    return safe.replace(/url\(\s*(['"]?)https?:\/\/[^)'"]+\1\s*\)/gi, "none");
  };

  for (const element of elements) {
    if (element.localName === "script" || element.localName === "foreignObject") {
      element.remove();
      continue;
    }

    const href = Array.from(element.attributes).find(attribute => attribute.localName === "href")?.value ?? "";
    if (href && /^https?:\/\//i.test(href) && element.localName !== "a") {
      element.remove();
      continue;
    }

    for (const attribute of Array.from(element.attributes)) {
      if (/^on/i.test(attribute.name)) {
        element.removeAttribute(attribute.name);
      } else {
        attribute.value = replaceAssets(attribute.value);
      }
    }
    if (element.localName === "style" && element.textContent) {
      element.textContent = replaceAssets(element.textContent);
    }
  }

  return new XMLSerializer().serializeToString(document.documentElement);
}

async function renderPowerPointSlide(presentation: PowerPointPresentation, index: number) {
  const { renderSlideToSvg } = await import("@web-ppt/core");
  const slide = presentation.slides[index];
  if (!slide) throw new Error("The requested slide is not available.");
  const markup = renderSlideToSvg(presentation, slide, { textMode: "svg", media: "badge" });
  return makePptxSvgSafe(markup);
}

export function DocumentAttachmentViewer({ file, compact = false }: {
  file: LessonAttachment;
  compact?: boolean;
}) {
  const [expanded, setExpanded] = useState(false);
  const [docxHtml, setDocxHtml] = useState("");
  const [docxError, setDocxError] = useState("");
  const [powerPointError, setPowerPointError] = useState("");
  const [powerPointLoading, setPowerPointLoading] = useState(false);
  const [powerPointLoadingMessage, setPowerPointLoadingMessage] = useState("Preparing the PowerPoint preview…");
  const [powerPointSlideCount, setPowerPointSlideCount] = useState(0);
  const [powerPointCurrentSlide, setPowerPointCurrentSlide] = useState(0);
  const [powerPointSlideUrl, setPowerPointSlideUrl] = useState("");
  const powerPointPresentationRef = useRef<PowerPointPresentation | null>(null);
  const powerPointSlideUrlRef = useRef("");

  const extension = (file.extension || file.name.split(".").pop() || "").toLowerCase();
  const fileType = file.fileType.toLowerCase();
  const isPdf = extension === "pdf" || fileType === "application/pdf";
  const isDocx = extension === "docx" || fileType === DOCX_MIME;
  const isPptx = extension === "pptx" || fileType === PPTX_MIME;
  const isLegacyPpt = extension === "ppt" || fileType === PPT_MIME;
  const isPowerPoint = isPptx || isLegacyPpt;
  const internalPreviewUrl = inlineUrl(file.url);
  const safeUrl = isInternalAttachmentUrl(file.url) ? file.url : safeExternalAttachmentUrl(file.url);
  const drivePreview = drivePreviewUrl(file.url);
  const pdfSource = isPdf ? (drivePreview || internalPreviewUrl || safeUrl) : "";
  const canPreview = Boolean(file.url && (
    (isPdf && pdfSource) ||
    (isDocx && (internalPreviewUrl || drivePreview)) ||
    (isPowerPoint && (drivePreview || internalPreviewUrl))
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
    if (!expanded || !isPowerPoint || !internalPreviewUrl) return;
    let cancelled = false;
    let presentation: PowerPointPresentation | null = null;
    const controller = new AbortController();

    async function loadPresentation() {
      setPowerPointLoading(true);
      setPowerPointError("");
      setPowerPointSlideCount(0);
      setPowerPointCurrentSlide(0);
      setPowerPointSlideUrl("");
      setPowerPointLoadingMessage("Retrieving the PowerPoint file…");
      if (powerPointSlideUrlRef.current) {
        URL.revokeObjectURL(powerPointSlideUrlRef.current);
        powerPointSlideUrlRef.current = "";
      }

      try {
        if (file.sizeBytes > MAX_POWERPOINT_PREVIEW_BYTES) {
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
        if (buffer.byteLength > MAX_POWERPOINT_PREVIEW_BYTES) {
          throw new Error("This presentation is larger than the 40 MB inline-preview limit. Download it to view in PowerPoint.");
        }

        setPowerPointLoadingMessage("Parsing the presentation locally…");
        const { parse } = await import("@web-ppt/core");
        const parsed = await parse(buffer, {
          zip: {
            maxEntries: 4096,
            maxEntryBytes: 128 * 1024 * 1024,
            maxTotalBytes: 192 * 1024 * 1024,
            maxCompressionRatio: 1000
          }
        });
        if (cancelled) {
          parsed.dispose?.();
          return;
        }
        presentation = parsed;
        powerPointPresentationRef.current = parsed;
        if (parsed.slides.length < 1) throw new Error("This presentation does not contain any viewable slides.");

        setPowerPointSlideCount(parsed.slides.length);
        setPowerPointLoadingMessage("Rendering slide 1…");
        const svg = await renderPowerPointSlide(parsed, 0);
        if (cancelled) return;
        const url = URL.createObjectURL(new Blob([svg], { type: "image/svg+xml" }));
        powerPointSlideUrlRef.current = url;
        setPowerPointSlideUrl(url);
        setPowerPointCurrentSlide(0);
      } catch (cause) {
        if (!cancelled) {
          setPowerPointError(cause instanceof Error
            ? cause.message
            : "The PowerPoint preview could not be created. Download the original file instead.");
        }
      } finally {
        if (!cancelled) setPowerPointLoading(false);
      }
    }

    void loadPresentation();
    return () => {
      cancelled = true;
      controller.abort();
      presentation?.dispose?.();
      if (powerPointPresentationRef.current === presentation) powerPointPresentationRef.current = null;
      if (powerPointSlideUrlRef.current) {
        URL.revokeObjectURL(powerPointSlideUrlRef.current);
        powerPointSlideUrlRef.current = "";
      }
    };
  }, [expanded, file.id, file.sizeBytes, internalPreviewUrl, isPowerPoint]);

  async function showPowerPointSlide(index: number) {
    const presentation = powerPointPresentationRef.current;
    if (!presentation || index < 0 || index >= powerPointSlideCount || index === powerPointCurrentSlide) return;
    setPowerPointLoading(true);
    setPowerPointError("");
    setPowerPointLoadingMessage("Rendering slide " + (index + 1) + "…");
    try {
      const svg = await renderPowerPointSlide(presentation, index);
      if (powerPointPresentationRef.current !== presentation) return;
      const url = URL.createObjectURL(new Blob([svg], { type: "image/svg+xml" }));
      if (powerPointSlideUrlRef.current) URL.revokeObjectURL(powerPointSlideUrlRef.current);
      powerPointSlideUrlRef.current = url;
      setPowerPointSlideUrl(url);
      setPowerPointCurrentSlide(index);
    } catch (cause) {
      setPowerPointError(cause instanceof Error
        ? cause.message
        : "This slide could not be rendered. Download the original presentation to view it.");
    } finally {
      setPowerPointLoading(false);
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
      {expanded && isPowerPoint && useDrivePreview && <iframe className="w-100 border rounded"
        title={"PowerPoint preview: " + file.name} src={drivePreview}
        style={{ height: compact ? "420px" : "min(72vh, 760px)" }} referrerPolicy="no-referrer" />}
      {expanded && isPowerPoint && internalPreviewUrl && <>
        {powerPointLoading && <p className="small text-secondary mb-0" role="status">{powerPointLoadingMessage}</p>}
        {powerPointError && <p className="alert alert-warning mb-0" role="status">{powerPointError}</p>}
        <div className="d-flex align-items-center justify-content-between gap-2">
          <button type="button" className="btn btn-sm btn-outline-secondary"
            disabled={powerPointLoading || powerPointCurrentSlide <= 0}
            onClick={() => void showPowerPointSlide(powerPointCurrentSlide - 1)}>← Previous</button>
          <small className="text-secondary" aria-live="polite">
            {powerPointSlideCount ? "Slide " + (powerPointCurrentSlide + 1) + " of " + powerPointSlideCount : "PowerPoint preview"}
          </small>
          <button type="button" className="btn btn-sm btn-outline-secondary"
            disabled={powerPointLoading || powerPointCurrentSlide >= powerPointSlideCount - 1 || powerPointSlideCount === 0}
            onClick={() => void showPowerPointSlide(powerPointCurrentSlide + 1)}>Next →</button>
        </div>
        {powerPointSlideUrl && <div className="border rounded bg-white p-2 text-center overflow-auto">
          <img src={powerPointSlideUrl} className="w-100 h-auto"
            alt={"PowerPoint slide " + (powerPointCurrentSlide + 1)} />
        </div>}
        <small className="text-secondary">Read-only browser preview. Slides are rendered locally; external linked pictures are blocked. Some advanced PowerPoint effects may vary from desktop PowerPoint. The original file remains available to download.</small>
      </>}
      {expanded && isPowerPoint && !internalPreviewUrl && !useDrivePreview &&
        <p className="small text-secondary mb-0">This file host does not provide a secure embedded PowerPoint preview. Open the original file to view it.</p>}
    </div>
  );
}
