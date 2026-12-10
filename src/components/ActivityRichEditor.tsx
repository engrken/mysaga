"use client";

import { useEffect, useId, useMemo, useRef, useState } from "react";
import { EditorContent, useEditor } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import Link from "@tiptap/extension-link";
import styles from "./ActivityRichEditor.module.css";

type CanvasMode = "write" | "html" | "preview";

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

export function ActivityRichEditor({ value, onChange, disabled }: {
  value: string; onChange: (html: string) => void; disabled?: boolean;
}) {
  const controlId = useId().replace(/:/g, "");
  const [mode, setMode] = useState<CanvasMode>("write");
  const [sourceState, setSourceState] = useState(() => ({ value, html: initialHtml(value) }));
  if (sourceState.value !== value) setSourceState({ value, html: initialHtml(value) });
  const sourceHtml = sourceState.html;
  const visualDirtyRef = useRef(false);
  const [linkHref, setLinkHref] = useState("");
  const [linkError, setLinkError] = useState("");

  const extensions = useMemo(() => [
    StarterKit.configure({ heading: { levels: [1, 2, 3, 4] } }),
    Link.configure({
      openOnClick: false,
      autolink: true,
      linkOnPaste: true,
      HTMLAttributes: { target: "_blank", rel: "noopener noreferrer" }
    })
  ], []);

  const editor = useEditor({
    extensions,
    content: initialHtml(value),
    editable: !disabled,
    immediatelyRender: false,
    onUpdate: ({ editor: current }) => {
      visualDirtyRef.current = true;
      const html = current.getHTML();
      setSourceState({ value, html });
      onChange(html);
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

  const previewDocument = useMemo(() => {
    const policy = "default-src 'none'; img-src https: data:; media-src https:; style-src 'unsafe-inline'; font-src https: data:; object-src 'none'; frame-src 'none'; form-action 'none'; base-uri 'none'; navigate-to 'none'";
    const stylesText = "html{color-scheme:light}body{margin:0;padding:20px;font:16px/1.7 system-ui,-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;color:#243247;overflow-wrap:anywhere}h1,h2,h3,h4{line-height:1.3;margin:1.2em 0 .55em}p{margin:0 0 .85em}img,video{max-width:100%;height:auto}table{max-width:100%;border-collapse:collapse}th,td{padding:7px 9px;border:1px solid #d9e1ec}blockquote{margin:1em 0;padding:.25em 1em;border-left:3px solid #3567cc;color:#52637a}pre{padding:12px;overflow:auto;border-radius:8px;background:#f2f5fa}code{font-family:ui-monospace,SFMono-Regular,Menlo,monospace}a{color:#2457c5;text-underline-offset:2px}hr{border:0;border-top:1px solid #dbe2eb;margin:1.3em 0}";
    return "<!doctype html><html lang=\"en\"><head><meta charset=\"utf-8\"><meta http-equiv=\"Content-Security-Policy\" content=\"" +
      policy + "\"><meta name=\"viewport\" content=\"width=device-width,initial-scale=1\"><style>" +
      stylesText + "</style></head><body>" + sourceHtml + "</body></html>";
  }, [sourceHtml]);

  const currentText = mode === "write" ? editor?.getText() ?? "" : previewText(sourceHtml);
  const words = countWords(currentText);
  const characters = currentText.length;

  const changeMode = (next: CanvasMode) => {
    if (mode === "write" && editor) {
      if (visualDirtyRef.current) {
        const html = editor.getHTML();
        setSourceState({ value, html });
        onChange(html);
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
          {linkError && <p className={styles.inlineError} role="alert">{linkError}</p>}
          <div className={styles.editorFrame}>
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
              setSourceState({ value, html: event.target.value });
              onChange(event.target.value);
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
                sandbox=""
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
