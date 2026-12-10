"use client";

import { useEffect, useMemo, useState } from "react";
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

export function ActivityRichEditor({ value, onChange, disabled }: {
  value: string; onChange: (html: string) => void; disabled?: boolean;
}) {
  const [mode, setMode] = useState<CanvasMode>("write");
  const [sourceHtml, setSourceHtml] = useState(initialHtml(value));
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
      const html = current.getHTML();
      setSourceHtml(html);
      onChange(html);
    }
  });

  const previewEditor = useEditor({
    extensions,
    content: initialHtml(value),
    editable: false,
    immediatelyRender: false
  });

  useEffect(() => {
    const next = initialHtml(value);
    if (editor && editor.getHTML() !== next) {
      editor.commands.setContent(next, { emitUpdate: false });
    }
    setSourceHtml(next);
  }, [editor, value]);

  useEffect(() => {
    if (editor) editor.setEditable(!disabled);
  }, [disabled, editor]);

  useEffect(() => {
    if (previewEditor && previewEditor.getHTML() !== sourceHtml) {
      previewEditor.commands.setContent(initialHtml(sourceHtml), { emitUpdate: false });
    }
  }, [previewEditor, sourceHtml]);

  const changeMode = (next: CanvasMode) => {
    if (mode === "write" && editor) {
      const html = editor.getHTML();
      setSourceHtml(html);
      onChange(html);
    } else if (mode === "html" && next === "write" && editor) {
      editor.commands.setContent(initialHtml(sourceHtml), { emitUpdate: false });
      const html = editor.getHTML();
      setSourceHtml(html);
      onChange(html);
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

  const currentText = mode === "write" ? editor?.getText() ?? "" : previewEditor?.getText() ?? "";
  const words = countWords(currentText);
  const characters = currentText.length;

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
          {mode === "write" ? "Formatted content" : mode === "html" ? "Edit the HTML source" : "Student-view rendering"}
        </span>
      </div>

      {mode === "write" && (
        <>
          <div className={styles.toolbar} aria-label="Formatting tools">
            <div className={styles.toolbarGroup}>
              <label className={styles.visuallyHidden} htmlFor="content-canvas-block-style">Block style</label>
              <select
                id="content-canvas-block-style"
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
            <label className={styles.visuallyHidden} htmlFor="content-canvas-link">Link address</label>
            <input
              id="content-canvas-link"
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
          <p className={styles.modeDescription}>Paste or edit HTML directly. Switch to Preview to check the result. Unsupported elements, scripts, and unsafe attributes are not rendered and are removed when saved.</p>
          <textarea
            className={styles.sourceEditor}
            value={sourceHtml}
            disabled={disabled}
            spellCheck={false}
            autoCapitalize="off"
            autoComplete="off"
            aria-label="HTML source editor"
            onChange={event => {
              setSourceHtml(event.target.value);
              onChange(event.target.value);
            }}
          />
        </div>
      )}

      {mode === "preview" && (
        <div className={styles.previewPanel}>
          <div className={styles.previewLabel}>Preview · How the formatted content will appear to students</div>
          {words === 0
            ? <p className={styles.emptyPreview}>Your content preview will appear here.</p>
            : <EditorContent editor={previewEditor} className={styles.previewEditor} />}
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
