"use client";

import { useEffect, useId, useMemo, useRef, useState } from "react";
import type { ClipboardEvent, DragEvent } from "react";
import { extractContentImageIds, type ContentImageDraft, type ContentImagePurpose } from "@/lib/content-images";
import { EditorContent, useEditor } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import Link from "@tiptap/extension-link";
import { ContentCallout, ContentColumn, ContentColumns, ContentImage, ContentTable, ContentTableCell, ContentTableRow } from "./lms/content-canvas-nodes";
import styles from "./ActivityRichEditor.module.css";

type CanvasMode = "write" | "html" | "preview";

type ContentImageUploadContext = {
  classId: string;
  purpose: ContentImagePurpose;
  pendingImages: ContentImageDraft[];
  onPendingImagesChange: (images: ContentImageDraft[]) => void;
};

const initialHtml = (value: string) => value || "<p></p>";

function safeLink(value: string) {
  const href = value.trim();
  if (!href) return null;
  if (/^(?:\/|\.\.?\/)/.test(href) && !href.startsWith("//")) return href;
  try {
    const parsed = new URL(href);
    return ["https:", "http:", "mailto:"].includes(parsed.protocol) ? href : null;
  } catch {
    return null;
  }
}

function safeImageUrl(value: string) {
  const src = value.trim();
  if (/^\/(?!\/)/.test(src)) return src;
  try {
    return new URL(src).protocol === "https:" ? src : null;
  } catch {
    return null;
  }
}

async function optimizeCanvasImage(file: File): Promise<File> {
  if (file.type === "image/gif") return file;
  if (!["image/jpeg", "image/png", "image/webp"].includes(file.type.toLowerCase())) return file;

  let bitmap: ImageBitmap | null = null;
  try {
    bitmap = await createImageBitmap(file);
    const maximumDimension = 2560;
    const scale = Math.min(1, maximumDimension / Math.max(bitmap.width, bitmap.height));
    const width = Math.max(1, Math.round(bitmap.width * scale));
    const height = Math.max(1, Math.round(bitmap.height * scale));
    const resized = width !== bitmap.width || height !== bitmap.height;
    const convertJpeg = file.type.toLowerCase() === "image/jpeg";
    if (!resized && !convertJpeg) return file;

    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext("2d");
    if (!context) return file;
    context.drawImage(bitmap, 0, 0, width, height);

    const outputType = convertJpeg ? "image/webp" : file.type.toLowerCase();
    const blob = await new Promise<Blob | null>(resolve =>
      canvas.toBlob(resolve, outputType, outputType === "image/webp" ? 0.86 : undefined)
    );
    if (!blob) return file;
    if (!resized && blob.size >= file.size) return file;

    const baseName = file.name.replace(/\.[^.]+$/, "") || "content-image";
    const extension = blob.type === "image/webp" ? ".webp" : file.name.match(/\.[^.]+$/)?.[0] ?? ".png";
    return new File([blob], baseName + extension, { type: blob.type, lastModified: file.lastModified });
  } catch {
    return file;
  } finally {
    bitmap?.close();
  }
}

function countWords(value: string) {
  return value.trim() ? value.trim().split(/\s+/).length : 0;
}

function previewText(value: string) {
  return value
    .replace(/<(script|style|iframe|object|svg)[\s\S]*?<\/\1>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;|&#160;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'");
}

export function ActivityRichEditor({ value, onChange, disabled, imageUpload }: {
  value: string; onChange: (html: string) => void; disabled?: boolean;
  imageUpload?: ContentImageUploadContext;
}) {
  const controlId = useId().replace(/:/g, "");
  const [mode, setMode] = useState<CanvasMode>("write");
  const [sourceState, setSourceState] = useState(() => ({ value, html: initialHtml(value) }));
  if (sourceState.value !== value) setSourceState({ value, html: initialHtml(value) });
  const sourceHtml = sourceState.html;
  const visualDirtyRef = useRef(false);
  const [linkHref, setLinkHref] = useState("");
  const [linkError, setLinkError] = useState("");
  const [imageUrl, setImageUrl] = useState("");
  const [imageAlt, setImageAlt] = useState("");
  const [imageWidth, setImageWidth] = useState("100%");
  const [imageAlignment, setImageAlignment] = useState("center");
  const [imageError, setImageError] = useState("");
  const [uploadingImages, setUploadingImages] = useState(false);
  const [imageDragActive, setImageDragActive] = useState(false);
  const imageUploadRef = useRef(imageUpload);
  useEffect(() => {
    imageUploadRef.current = imageUpload;
  }, [imageUpload]);
  const [tableRows, setTableRows] = useState("3");
  const [tableColumns, setTableColumns] = useState("3");

  const extensions = useMemo(() => [
    StarterKit.configure({ heading: { levels: [1, 2, 3, 4] } }),
    Link.configure({
      openOnClick: false,
      autolink: true,
      linkOnPaste: true,
      HTMLAttributes: { target: "_blank", rel: "noopener noreferrer" }
    }),
    ContentImage,
    ContentCallout,
    ContentTable,
    ContentTableRow,
    ContentTableCell,
    ContentColumns,
    ContentColumn
  ], []);

  const notifyContentChange = (html: string) => {
    setSourceState({ value, html });
    onChange(html);
    const uploadContext = imageUploadRef.current;
    if (!uploadContext) return;
    const usedIds = new Set(extractContentImageIds(html));
    const removed = uploadContext.pendingImages.filter(image => !usedIds.has(image.id));
    if (removed.length) {
      const retained = uploadContext.pendingImages.filter(image => usedIds.has(image.id));
      uploadContext.onPendingImagesChange(retained);
      for (const image of removed) {
        void fetch("/api/lms/classes/" + encodeURIComponent(uploadContext.classId) + "/content-images", {
          method: "DELETE", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ id: image.id, purpose: uploadContext.purpose }), cache: "no-store"
        }).catch(() => undefined);
      }
    }
  };

  const editor = useEditor({
    extensions,
    content: initialHtml(value),
    editable: !disabled,
    immediatelyRender: false,
    onUpdate: ({ editor: current }) => {
      visualDirtyRef.current = true;
      const html = current.getHTML();
      notifyContentChange(html);
    }
  });

  useEffect(() => {
    const next = initialHtml(value);
    if (editor && editor.getHTML() !== next) {
      editor.commands.setContent(next, { emitUpdate: false });
    }

  }, [editor, value]);

  useEffect(() => {
    if (editor) editor.setEditable(!disabled);
  }, [disabled, editor]);

  useEffect(() => {
    if (!editor) return;
    const syncSelectedImage = () => {
      const attrs = editor.getAttributes("contentImage");
      if (typeof attrs.src !== "string") return;
      setImageAlt(String(attrs.alt ?? ""));
      setImageWidth(["25%", "50%", "75%", "100%"].includes(attrs.width) ? attrs.width : "100%");
      setImageAlignment(["left", "center", "right"].includes(attrs.align) ? attrs.align : "center");
    };
    editor.on("selectionUpdate", syncSelectedImage);
    return () => { editor.off("selectionUpdate", syncSelectedImage); };
  }, [editor]);

  const previewDocument = useMemo(() => {
    const policy = "default-src 'none'; img-src 'self' https: data:; media-src https:; style-src 'unsafe-inline'; font-src https: data:; object-src 'none'; frame-src 'none'; form-action 'none'; base-uri 'none'; navigate-to 'none'";
    const stylesText = "html{color-scheme:light}body{margin:0;padding:20px;font:16px/1.7 system-ui,-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;color:#243247;overflow-wrap:anywhere}h1,h2,h3,h4{line-height:1.3;margin:1.2em 0 .55em}p{margin:0 0 .85em}img,video{max-width:100%;height:auto}table{max-width:100%;border-collapse:collapse}th,td{padding:7px 9px;border:1px solid #d9e1ec}blockquote{margin:1em 0;padding:.25em 1em;border-left:3px solid #3567cc;color:#52637a}pre{padding:12px;overflow:auto;border-radius:8px;background:#f2f5fa}code{font-family:ui-monospace,SFMono-Regular,Menlo,monospace}a{color:#2457c5;text-underline-offset:2px}hr{border:0;border-top:1px solid #dbe2eb;margin:1.3em 0}.saga-content-image{display:block;max-width:100%;height:auto;margin:1rem auto}.saga-content-image[data-width='25%']{width:25%}.saga-content-image[data-width='50%']{width:50%}.saga-content-image[data-width='75%']{width:75%}.saga-content-image[data-width='100%']{width:100%}.saga-content-image[data-align='left']{margin-left:0;margin-right:auto}.saga-content-image[data-align='right']{margin-left:auto;margin-right:0}.saga-content-callout{margin:1rem 0;padding:1rem 1.15rem;border:1px solid #cbd8ee;border-left:4px solid #3567cc;border-radius:10px;background:#f3f7ff}.saga-callout-tip{border-color:#b7dfc7;border-left-color:#218653;background:#f2fbf6}.saga-callout-warning{border-color:#f0d39c;border-left-color:#b7791f;background:#fff9ec}.saga-content-columns{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:16px;margin:1rem 0}.saga-content-column{min-width:0;padding:12px;border:1px solid #dbe3ed;border-radius:10px}.saga-content-table-wrap{max-width:100%;overflow-x:auto;margin:1rem 0}.saga-content-table{width:100%;border-collapse:collapse}.saga-content-table th,.saga-content-table td{padding:8px 10px;border:1px solid #d6deea;vertical-align:top}.saga-content-table th{background:#f1f5fb;font-weight:700}@media(max-width:620px){.saga-content-columns{grid-template-columns:1fr}}";
    return "<!doctype html><html lang=\"en\"><head><meta charset=\"utf-8\"><meta http-equiv=\"Content-Security-Policy\" content=\"" +
      policy + "\"><meta name=\"referrer\" content=\"no-referrer\"><meta name=\"viewport\" content=\"width=device-width,initial-scale=1\"><style>" +
      stylesText + "</style></head><body>" + sourceHtml + "</body></html>";
  }, [sourceHtml]);

  const currentText = mode === "write" ? editor?.getText() ?? "" : previewText(sourceHtml);
  const words = countWords(currentText);
  const characters = currentText.length;

  const changeMode = (next: CanvasMode) => {
    if (mode === "write" && editor) {
      if (visualDirtyRef.current) {
        const html = editor.getHTML();
        notifyContentChange(html);
      }
      visualDirtyRef.current = false;
    } else if (mode === "html" && next === "write" && editor) {
      // Tiptap displays the supported subset, but preserve original HTML until
      // the user actually edits in Write mode so unknown markup is not lost.
      editor.commands.setContent(initialHtml(sourceHtml), { emitUpdate: false });
      visualDirtyRef.current = false;
    }
    setMode(next);
  };

  const addLink = () => {
    const href = safeLink(linkHref);
    if (!href) {
      setLinkError("Enter a valid HTTP, HTTPS, mailto, or relative link.");
      return;
    }
    editor?.chain().focus().extendMarkRange("link").setLink({ href }).run();
    setLinkError("");
    setLinkHref("");
  };

  const addImageFiles = async (files: File[], dropPosition?: number) => {
    const sourceFiles = files.filter(file => file.type.startsWith("image/"));
    if (!sourceFiles.length || uploadingImages) return;
    if (!imageUpload) {
      setImageError("Image upload is not configured for this editor. Use the lesson or class Content Canvas.");
      return;
    }
    if (sourceFiles.some(file => !["image/jpeg", "image/png", "image/webp", "image/gif"].includes(file.type.toLowerCase()))) {
      setImageError("Use JPEG, PNG, WebP, or GIF images. SVG and other file types are not accepted.");
      return;
    }
    const existingImageCount = extractContentImageIds(editor?.getHTML() ?? value).length;
    if (existingImageCount + sourceFiles.length > 40) {
      setImageError("A lesson or activity can contain up to 40 inline Canvas images. Remove some images before adding more.");
      return;
    }

    setUploadingImages(true);
    setImageError("");
    const uploadedImages: ContentImageDraft[] = [];
    const selectedFiles: File[] = [];
    try {
      for (const sourceFile of sourceFiles) {
        const file = await optimizeCanvasImage(sourceFile);
        if (file.size > 5 * 1024 * 1024) {
          throw new Error(sourceFile.name + " is still larger than 5 MB after image optimization.");
        }
        selectedFiles.push(file);
        const id = crypto.randomUUID();
        const response = await fetch("/api/lms/classes/" + encodeURIComponent(imageUpload.classId) + "/content-images", {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            id, purpose: imageUpload.purpose, fileName: file.name,
            fileType: file.type.toLowerCase(), fileSize: file.size
          }), cache: "no-store"
        });
        const prepared = await response.json().catch(() => null) as {
          uploadUrl?: string; uploadHeaders?: Record<string, string>; fileKey?: string;
          fileName?: string; fileType?: string; fileSize?: number; error?: string
        } | null;
        if (!response.ok || !prepared?.uploadUrl || !prepared.fileKey || !prepared.uploadHeaders) {
          throw new Error(prepared?.error || "Could not prepare a private R2 image upload.");
        }
        const imageDraft: ContentImageDraft = {
          id, fileKey: prepared.fileKey, name: prepared.fileName ?? file.name,
          fileType: (prepared.fileType ?? file.type) as ContentImageDraft["fileType"],
          sizeBytes: prepared.fileSize ?? file.size
        };
        uploadedImages.push(imageDraft);
        const uploaded = await fetch(prepared.uploadUrl, {
          method: "PUT", headers: prepared.uploadHeaders, body: file
        });
        if (!uploaded.ok) throw new Error("Private R2 storage could not receive " + file.name + ".");
      }
      const nodes = uploadedImages.map((image, index) => ({
        type: "contentImage",
        attrs: {
          src: "/api/content-images/" + encodeURIComponent(image.id) +
            "?classId=" + encodeURIComponent(imageUpload.classId) +
            "&purpose=" + encodeURIComponent(imageUpload.purpose),
          alt: selectedFiles[index]?.name ?? image.name,
          width: "100%",
          align: "center"
        }
      }));
      if (!editor) throw new Error("The Content Canvas is not ready. Try again.");
      const chain = editor.chain().focus();
      if (dropPosition !== undefined) chain.setTextSelection(dropPosition);
      if (!chain.insertContent(nodes).run()) {
        throw new Error("The image was uploaded, but it could not be inserted into the Canvas. Try again.");
      }
      imageUpload.onPendingImagesChange([...imageUpload.pendingImages, ...uploadedImages]);
    } catch (cause) {
      if (imageUpload && uploadedImages.length) {
        await Promise.allSettled(uploadedImages.map(image => fetch(
          "/api/lms/classes/" + encodeURIComponent(imageUpload.classId) + "/content-images",
          { method: "DELETE", headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ id: image.id, purpose: imageUpload.purpose }), cache: "no-store" }
        )));
      }
      setImageError(cause instanceof Error ? cause.message : "One or more images could not be uploaded.");
    } finally {
      setUploadingImages(false);
    }
  };

  const handlePasteCapture = (event: ClipboardEvent<HTMLDivElement>) => {
    const files = Array.from(event.clipboardData.items)
      .filter(item => item.kind === "file" && item.type.toLowerCase().startsWith("image/"))
      .map(item => item.getAsFile()).filter((file): file is File => !!file);
    if (!files.length) return;
    event.preventDefault();
    event.stopPropagation();
    void addImageFiles(files);
  };

  const handleDragOverCapture = (event: DragEvent<HTMLDivElement>) => {
    if (!Array.from(event.dataTransfer.items).some(item => item.kind === "file" && item.type.toLowerCase().startsWith("image/"))) return;
    event.preventDefault();
    setImageDragActive(true);
  };

  const handleDragLeaveCapture = (event: DragEvent<HTMLDivElement>) => {
    if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setImageDragActive(false);
  };

  const handleDropCapture = (event: DragEvent<HTMLDivElement>) => {
    const files = Array.from(event.dataTransfer.files).filter(file => file.type.toLowerCase().startsWith("image/"));
    setImageDragActive(false);
    if (!files.length) return;
    event.preventDefault();
    event.stopPropagation();
    const position = editor?.view.posAtCoords({ left: event.clientX, top: event.clientY })?.pos;
    void addImageFiles(files, position);
  };

  const updateSelectedImage = () => {
    editor?.chain().focus().updateAttributes("contentImage", {
      alt: imageAlt.trim(), width: imageWidth, align: imageAlignment
    }).run();
  };

  const addImage = () => {
    const src = safeImageUrl(imageUrl);
    if (!src) {
      setImageError("Use an HTTPS image URL or a same-site image path.");
      return;
    }
    editor?.chain().focus().insertContent({
      type: "contentImage",
      attrs: { src, alt: imageAlt.trim(), width: imageWidth, align: imageAlignment }
    }).run();
    setImageError("");
    setImageUrl("");
    setImageAlt("");
  };

  const insertTable = () => {
    const rows = Math.min(8, Math.max(1, Number.parseInt(tableRows, 10) || 3));
    const columns = Math.min(8, Math.max(1, Number.parseInt(tableColumns, 10) || 3));
    editor?.chain().focus().insertContent({
      type: "contentTable",
      content: Array.from({ length: rows }, (_, row) => ({
        type: "contentTableRow",
        content: Array.from({ length: columns }, () => ({
          type: "contentTableCell",
          attrs: { isHeader: row === 0 },
          content: [{ type: "paragraph" }]
        }))
      }))
    }).run();
  };

  const insertCallout = (tone: "info" | "tip" | "warning") => {
    editor?.chain().focus().insertContent({
      type: "contentCallout",
      attrs: { tone },
      content: [{ type: "paragraph" }]
    }).run();
  };

  const insertColumns = () => {
    editor?.chain().focus().insertContent({
      type: "contentColumns",
      content: [
        { type: "contentColumn", content: [{ type: "paragraph" }] },
        { type: "contentColumn", content: [{ type: "paragraph" }] }
      ]
    }).run();
  };

  const tool = (label: string, action: () => void, active = false, title = label) => (
    <button
      key={label}
      type="button"
      className={styles.toolButton + (active ? " " + styles.activeTool : "")}
      disabled={!editor || disabled}
      aria-label={title}
      aria-pressed={active}
      title={title}
      onClick={action}
    >
      {label}
    </button>
  );

  return (
    <section className={styles.canvas} aria-label="Content Canvas">
      <div className={styles.modeBar} role="tablist" aria-label="Content editing mode">
        {([
          ["write", "Write"],
          ["html", "HTML"],
          ["preview", "Preview"]
        ] as const).map(([key, label]) => (
          <button
            key={key}
            type="button"
            role="tab"
            aria-selected={mode === key}
            className={styles.modeButton + (mode === key ? " " + styles.modeButtonActive : "")}
            onClick={() => changeMode(key)}
          >
            {label}
          </button>
        ))}
        <span className={styles.modeHelp}>
          {mode === "write" ? "Formatted content" : mode === "html" ? "Edit the HTML source" : "Isolated browser preview"}
        </span>
      </div>

      {mode === "write" && (
        <>
          <div className={styles.toolbar} aria-label="Formatting tools">
            <div className={styles.toolbarGroup}>
              <label className={styles.visuallyHidden} htmlFor={controlId + "-block-style"}>Block style</label>
              <select
                id={controlId + "-block-style"}
                className={styles.blockStyle}
                disabled={!editor || disabled}
                value={editor?.isActive("heading", { level: 1 }) ? "h1"
                  : editor?.isActive("heading", { level: 2 }) ? "h2"
                    : editor?.isActive("heading", { level: 3 }) ? "h3"
                      : editor?.isActive("heading", { level: 4 }) ? "h4" : "p"}
                onChange={event => {
                  if (!editor) return;
                  const value = event.target.value;
                  if (value === "p") editor.chain().focus().setParagraph().run();
                  else editor.chain().focus().setHeading({ level: Number(value.slice(1)) as 1 | 2 | 3 | 4 }).run();
                }}
              >
                <option value="p">Paragraph</option>
                <option value="h1">Heading 1</option>
                <option value="h2">Heading 2</option>
                <option value="h3">Heading 3</option>
                <option value="h4">Heading 4</option>
              </select>
            </div>

            <div className={styles.toolbarGroup}>
              {tool("B", () => editor?.chain().focus().toggleBold().run(), !!editor?.isActive("bold"), "Bold")}
              {tool("I", () => editor?.chain().focus().toggleItalic().run(), !!editor?.isActive("italic"), "Italic")}
              {tool("S", () => editor?.chain().focus().toggleStrike().run(), !!editor?.isActive("strike"), "Strikethrough")}
              {tool("</>", () => editor?.chain().focus().toggleCode().run(), !!editor?.isActive("code"), "Inline code")}
            </div>

            <div className={styles.toolbarGroup}>
              {tool("• List", () => editor?.chain().focus().toggleBulletList().run(), !!editor?.isActive("bulletList"), "Bulleted list")}
              {tool("1. List", () => editor?.chain().focus().toggleOrderedList().run(), !!editor?.isActive("orderedList"), "Numbered list")}
              {tool("Quote", () => editor?.chain().focus().toggleBlockquote().run(), !!editor?.isActive("blockquote"), "Block quote")}
              {tool("Code", () => editor?.chain().focus().toggleCodeBlock().run(), !!editor?.isActive("codeBlock"), "Code block")}
              {tool("Rule", () => editor?.chain().focus().setHorizontalRule().run(), false, "Insert divider")}
            </div>

            <div className={styles.toolbarGroup}>
              <label className={styles.visuallyHidden} htmlFor={controlId + "-table-rows"}>Table rows</label>
              <input id={controlId + "-table-rows"} className={styles.tableDimension} type="number" min="1" max="8" aria-label="Table rows"
                value={tableRows} disabled={!editor || disabled} onChange={event => setTableRows(event.target.value)} />
              <label className={styles.visuallyHidden} htmlFor={controlId + "-table-columns"}>Table columns</label>
              <input id={controlId + "-table-columns"} className={styles.tableDimension} type="number" min="1" max="8" aria-label="Table columns"
                value={tableColumns} disabled={!editor || disabled} onChange={event => setTableColumns(event.target.value)} />
              {tool("Insert table", insertTable, !!editor?.isActive("contentTable"), "Insert editable table")}
              {tool("2 columns", insertColumns, !!editor?.isActive("contentColumns"), "Insert two-column layout")}
              {tool("Info", () => insertCallout("info"), !!editor?.isActive("contentCallout", { tone: "info" }), "Insert information callout")}
              {tool("Tip", () => insertCallout("tip"), !!editor?.isActive("contentCallout", { tone: "tip" }), "Insert tip callout")}
              {tool("Warning", () => insertCallout("warning"), !!editor?.isActive("contentCallout", { tone: "warning" }), "Insert warning callout")}
            </div>

            <div className={styles.toolbarGroup}>
              {tool("Undo", () => editor?.chain().focus().undo().run(), false, "Undo")}
              {tool("Redo", () => editor?.chain().focus().redo().run(), false, "Redo")}
              {tool("Clear", () => editor?.chain().focus().clearNodes().unsetAllMarks().run(), false, "Clear formatting")}
            </div>
          </div>

          <div className={styles.linkBar}>
            <label className={styles.visuallyHidden} htmlFor={controlId + "-link"}>Link address</label>
            <input
              id={controlId + "-link"}
              type="text"
              className={styles.linkInput}
              placeholder="Paste a link (https://… or mailto:)"
              value={linkHref}
              disabled={!editor || disabled}
              onChange={event => { setLinkHref(event.target.value); setLinkError(""); }}
              onKeyDown={event => { if (event.key === "Enter") { event.preventDefault(); addLink(); } }}
            />
            <button type="button" className={styles.linkAction} disabled={!editor || disabled || !linkHref.trim()} onClick={addLink}>Add link</button>
            <button type="button" className={styles.linkAction} disabled={!editor || disabled || !editor.isActive("link")} onClick={() => editor?.chain().focus().unsetLink().run()}>Remove link</button>
          </div>
          <div className={styles.linkBar}>
            <label className={styles.visuallyHidden} htmlFor={controlId + "-image-url"}>Image URL</label>
            <input id={controlId + "-image-url"} type="url" className={styles.linkInput} placeholder="HTTPS image URL" value={imageUrl}
              disabled={!editor || disabled} onChange={event => { setImageUrl(event.target.value); setImageError(""); }} />
            <label className={styles.visuallyHidden} htmlFor={controlId + "-image-alt"}>Image description</label>
            <input id={controlId + "-image-alt"} type="text" className={styles.linkInput} placeholder="Alt text / image description" value={imageAlt}
              maxLength={300} disabled={!editor || disabled} onChange={event => setImageAlt(event.target.value)} />
            <label className={styles.visuallyHidden} htmlFor={controlId + "-image-width"}>Image width</label>
            <select id={controlId + "-image-width"} className={styles.blockStyle} value={imageWidth} disabled={!editor || disabled}
              onChange={event => setImageWidth(event.target.value)}>
              <option value="100%">Full width</option><option value="75%">75%</option><option value="50%">50%</option>
            </select>
            <label className="visually-hidden" htmlFor={controlId + "-image-align"}>Image alignment</label>
            <select id={controlId + "-image-align"} className={styles.blockStyle} value={imageAlignment} disabled={!editor || disabled}
              onChange={event => setImageAlignment(event.target.value)}>
              <option value="left">Align left</option><option value="center">Center</option><option value="right">Align right</option>
            </select>
            <button type="button" className={styles.linkAction} disabled={!editor || disabled || !imageUrl.trim()} onClick={addImage}>Insert image URL</button>
            <button type="button" className={styles.linkAction} disabled={!editor || disabled || !editor.isActive("contentImage")} onClick={updateSelectedImage}>Update selected image</button>
            <button type="button" className={styles.linkAction} disabled={!editor || disabled || !editor.isActive("contentImage")} onClick={() => editor?.chain().focus().deleteSelection().run()}>Remove image</button>
          </div>
          <p className={styles.modeDescription}>Paste an image with Ctrl + V or drag it into the writing area. Uploaded images are stored privately in SAGA&apos;s R2 storage (JPEG, PNG, WebP, GIF · up to 5 MB each).</p>
          {uploadingImages && <p className={styles.modeDescription} role="status">Uploading image(s) to private storage…</p>}
          {linkError && <p className={styles.inlineError} role="alert">{linkError}</p>}
          {imageError && <p className={styles.inlineError} role="alert">{imageError}</p>}
          <div className={styles.editorFrame + (imageDragActive ? " " + styles.dropActive : "")}
            onPasteCapture={handlePasteCapture} onDragOverCapture={handleDragOverCapture}
            onDragLeaveCapture={handleDragLeaveCapture} onDropCapture={handleDropCapture}>
            <EditorContent editor={editor} className={styles.richEditor} />
          </div>
        </>
      )}

      {mode === "html" && (
        <div className={styles.sourcePanel}>
          <p className={styles.modeDescription}>Paste or edit HTML directly, then switch to Preview. Preview runs in a sandboxed frame; scripts, embedded frames, and active content are blocked. Some custom styling or embeds may differ after saving because SAGA sanitizes HTML before student delivery.</p>
          <textarea
            className={styles.sourceEditor}
            value={sourceHtml}
            disabled={disabled}
            spellCheck={false}
            autoCapitalize="off"
            autoComplete="off"
            aria-label="HTML source editor"
            onChange={event => {
              notifyContentChange(event.target.value);
            }}
          />
        </div>
      )}

      {mode === "preview" && (
        <div className={styles.previewPanel}>
          <div className={styles.previewLabel}>Preview · Check the layout before saving</div>
          {words === 0
            ? <p className={styles.emptyPreview}>Your content preview will appear here.</p>
            : <iframe
                className={styles.previewFrame}
                title="Sandboxed HTML content preview"
                sandbox="allow-same-origin"
                referrerPolicy="no-referrer"
                srcDoc={previewDocument}
              />}
        </div>
      )}

      <footer className={styles.statusBar}>
        <span>{words.toLocaleString()} words</span>
        <span>{characters.toLocaleString()} characters</span>
        <span className={styles.statusHint}>Changes are included in the learning item draft when you save.</span>
      </footer>
    </section>
  );
}
