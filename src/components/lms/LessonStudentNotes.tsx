"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { ActivityRichEditor } from "@/components/ActivityRichEditor";
import { LmsPortalLayer } from "./LmsPortalLayer";
import styles from "./lms-workspace.module.css";

export function LessonStudentNotes({ lessonId }: { lessonId: string }) {
  const [open, setOpen] = useState(false);
  const [content, setContent] = useState("");
  const [loading, setLoading] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState("");
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const closeRef = useRef<HTMLButtonElement | null>(null);
  const dialogRef = useRef<HTMLElement | null>(null);
  const loadedLessonIdRef = useRef<string | null>(null);

  const closeDialog = useCallback(() => {
    setOpen(false);
    window.requestAnimationFrame(() => triggerRef.current?.focus());
  }, []);

  useEffect(() => {
    if (!open || loadedLessonIdRef.current === lessonId) return;
    const controller = new AbortController();
    setLoading(true);
    setLoaded(false);
    setMessage("");

    fetch("/api/student/lms/lessons/" + encodeURIComponent(lessonId) + "/notes", {
      cache: "no-store", signal: controller.signal
    }).then(async response => {
      const data = await response.json().catch(() => null);
      if (!response.ok || !data) throw new Error(data?.error || "Notes could not be loaded.");
      const nextContent = typeof data.content === "string" ? data.content : "";
      setContent(nextContent);
      setDirty(false);
      setLoaded(true);
      loadedLessonIdRef.current = lessonId;
    }).catch(cause => {
      if (!controller.signal.aborted) {
        setMessage(cause instanceof Error ? cause.message : "Notes could not be loaded.");
      }
    }).finally(() => {
      if (!controller.signal.aborted) setLoading(false);
    });

    return () => controller.abort();
  }, [lessonId, open]);

  useEffect(() => {
    if (!open) return;
    // LmsPortalLayer creates its body portal in an effect; focus after that
    // second commit so the close button exists outside the inert app root.
    const focusFrame = window.requestAnimationFrame(() => closeRef.current?.focus());

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        closeDialog();
        return;
      }
      if (event.key !== "Tab") return;

      const focusable = dialogRef.current?.querySelectorAll<HTMLElement>(
        'button:not([disabled]), a[href], input:not([disabled]), textarea:not([disabled]), select:not([disabled]), [contenteditable="true"], [tabindex]:not([tabindex="-1"])'
      );
      if (!focusable?.length) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };

    document.addEventListener("keydown", onKeyDown);
    return () => {
      window.cancelAnimationFrame(focusFrame);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [closeDialog, open]);

  async function save() {
    if (saving || loading || !loaded) return;
    setSaving(true);
    setMessage("");
    try {
      const response = await fetch("/api/student/lms/lessons/" + encodeURIComponent(lessonId) + "/notes", {
        method: "PUT", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ content }), cache: "no-store"
      });
      const data = await response.json().catch(() => null);
      if (!response.ok || !data) throw new Error(data?.error || "Your notes could not be saved.");
      setDirty(false);
      setMessage("Your study notes have been saved privately.");
    } catch (cause) {
      setMessage(cause instanceof Error ? cause.message : "Your notes could not be saved.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        className="btn btn-sm btn-outline-secondary"
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label="Open my private study notes"
        onClick={() => setOpen(true)}
      >
        <span aria-hidden="true">✎</span> My study notes
        {dirty && <span className="ms-1" aria-label="Unsaved changes">•</span>}
      </button>

      {open && <LmsPortalLayer lockScroll>
        <div
          className={styles.notesOverlay}
          onMouseDown={event => {
            if (event.target === event.currentTarget) closeDialog();
          }}
        >
          <section
            ref={dialogRef}
            className={styles.notesDialog}
            role="dialog"
            aria-modal="true"
            aria-labelledby="lms-study-notes-title"
            aria-describedby="lms-study-notes-description"
          >
            <header className={styles.notesHeader}>
              <div className="min-width-0">
                <p className="lms-eyebrow mb-1">PERSONAL LEARNING TOOL</p>
                <h2 id="lms-study-notes-title" className="h5 mb-1">My study notes</h2>
                <p id="lms-study-notes-description" className="small text-secondary mb-0">
                  Private to your account and linked to this lesson. Notes are not part of the lesson or your submission.
                </p>
              </div>
              <button
                ref={closeRef}
                type="button"
                className="btn btn-sm btn-outline-secondary"
                aria-label="Close study notes"
                onClick={closeDialog}
              >
                ×
              </button>
            </header>

            <div className={styles.notesBody}>
              {loading
                ? <p className="small text-secondary mb-0" role="status">Loading your notes…</p>
                : loaded
                  ? <ActivityRichEditor value={content} onChange={value => { setContent(value); setDirty(true); }} />
                  : <p className="small text-secondary mb-0" role="alert">{message || "Your notes could not be loaded. Close and reopen this panel to try again."}</p>}
              {message && loaded && <p className="small mt-2 mb-0" role="status">{message}</p>}
            </div>

            <footer className={styles.notesFooter}>
              <span className="small text-secondary me-auto">
                {dirty ? "You have unsaved changes." : "Only you can see these notes."}
              </span>
              <button type="button" className="btn btn-outline-secondary" onClick={closeDialog}>
                Close
              </button>
              <button type="button" className="btn btn-primary" disabled={loading || !loaded || saving || !dirty}
                onClick={() => void save()}>
                {saving ? "Saving…" : "Save notes"}
              </button>
            </footer>
          </section>
        </div>
      </LmsPortalLayer>}
    </>
  );
}
