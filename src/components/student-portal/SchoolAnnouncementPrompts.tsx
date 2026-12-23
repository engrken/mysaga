"use client";

import { useEffect, useRef, useState } from "react";
import AnnouncementBody from "../AnnouncementBody";
import styles from "./SchoolAnnouncementPrompts.module.css";

type Announcement = {
  id: string;
  title: string;
  body: string;
  isPinned: boolean;
  isImportant: boolean;
  publishAt: string | null;
  createdAt: string;
  updatedAt: string;
  author: { id: string; fullName: string; isSchoolAdmin: boolean };
};

const POLL_INTERVAL_MS = 60_000;
const TOAST_DURATION_MS = 60_000;

function readSessionDismissals(studentId: string) {
  try {
    const value = JSON.parse(window.sessionStorage.getItem(`saga-school-announcement-session-dismissed:${studentId}`) || "[]");
    return new Set<string>(Array.isArray(value) ? value.filter((id): id is string => typeof id === "string") : []);
  } catch {
    return new Set<string>();
  }
}

function rememberSessionDismissals(studentId: string, announcements: Announcement[]) {
  try {
    const key = `saga-school-announcement-session-dismissed:${studentId}`;
    const previous = readSessionDismissals(studentId);
    announcements.forEach(item => previous.add(item.id));
    window.sessionStorage.setItem(key, JSON.stringify([...previous]));
  } catch {
    // If session storage is unavailable, server-side "Do Not Show Again" remains effective.
  }
}

function dateLabel(value: string | null, fallback: string) {
  const date = value ? new Date(value) : new Date(fallback);
  return Number.isFinite(date.getTime())
    ? new Intl.DateTimeFormat("en-PH", {
        dateStyle: "medium",
        timeStyle: "short",
        timeZone: "Asia/Manila"
      }).format(date)
    : "Date unavailable";
}

export default function SchoolAnnouncementPrompts({ schoolName, studentId, enabled = true }: { schoolName: string; studentId: string; enabled?: boolean }) {
  const [loginAnnouncements, setLoginAnnouncements] = useState<Announcement[]>([]);
  const [loginIndex, setLoginIndex] = useState(0);
  const [loginDialogOpen, setLoginDialogOpen] = useState(false);
  const [detailAnnouncement, setDetailAnnouncement] = useState<Announcement | null>(null);
  const [toastQueue, setToastQueue] = useState<Announcement[]>([]);
  const [suppressedIds, setSuppressedIds] = useState<Set<string>>(() => new Set());
  const [savingPreferenceId, setSavingPreferenceId] = useState<string | null>(null);
  const [preferenceError, setPreferenceError] = useState("");
  const lastCheckedAtRef = useRef("");
  const seenAnnouncementUpdatesRef = useRef(new Map<string, string>());
  const pollingRef = useRef(false);

  const toast = toastQueue[0] ?? null;
  const activeAnnouncement = loginDialogOpen
    ? loginAnnouncements[loginIndex] ?? null
    : detailAnnouncement;

  useEffect(() => {
    if (!enabled) return;
    let active = true;

    async function loadInitialAnnouncements() {
      try {
        const response = await fetch("/api/student/school-announcements/prompts", {
          cache: "no-store",
          credentials: "same-origin"
        });
        const data = await response.json();
        if (!response.ok) throw new Error(data.error || "Could not load school announcements.");
        if (!active) return;

        const items = Array.isArray(data.announcements) ? data.announcements as Announcement[] : [];
        items.forEach(item => seenAnnouncementUpdatesRef.current.set(item.id, item.updatedAt));
        const alreadyDismissedThisSession = readSessionDismissals(studentId);
        const promptsForThisSession = items.filter(item => !alreadyDismissedThisSession.has(item.id));
        setLoginAnnouncements(promptsForThisSession);
        setLoginIndex(0);
        setLoginDialogOpen(promptsForThisSession.length > 0);
        lastCheckedAtRef.current = typeof data.serverNow === "string" ? data.serverNow : new Date().toISOString();
      } catch {
        // The announcements board remains available if the prompt endpoint is temporarily unavailable.
        if (active && !lastCheckedAtRef.current) lastCheckedAtRef.current = new Date().toISOString();
      }
    }

    async function pollForNewAnnouncements() {
      if (!active || pollingRef.current || document.visibilityState !== "visible" || !lastCheckedAtRef.current) return;
      pollingRef.current = true;
      const since = lastCheckedAtRef.current;
      try {
        const response = await fetch(
          "/api/student/school-announcements/prompts?since=" + encodeURIComponent(since),
          { cache: "no-store", credentials: "same-origin" }
        );
        const data = await response.json();
        if (!response.ok) throw new Error(data.error || "Could not refresh school announcements.");
        if (!active) return;
        lastCheckedAtRef.current = typeof data.serverNow === "string" ? data.serverNow : new Date().toISOString();

        const fresh = (Array.isArray(data.announcements) ? data.announcements as Announcement[] : [])
          .filter(item => {
            const previousUpdate = seenAnnouncementUpdatesRef.current.get(item.id);
            return !previousUpdate || new Date(item.updatedAt).getTime() > new Date(previousUpdate).getTime();
          });
        fresh.forEach(item => seenAnnouncementUpdatesRef.current.set(item.id, item.updatedAt));
        if (fresh.length) setToastQueue(current => [
          ...current.filter(queued => !fresh.some(item => item.id === queued.id)),
          ...fresh
        ]);
      } catch {
        // A later poll retries; do not interrupt class work for a transient notification failure.
      } finally {
        pollingRef.current = false;
      }
    }

    void loadInitialAnnouncements();
    const interval = window.setInterval(() => { void pollForNewAnnouncements(); }, POLL_INTERVAL_MS);
    return () => {
      active = false;
      window.clearInterval(interval);
    };
  }, [enabled, studentId]);

  useEffect(() => {
    if (!toast || loginDialogOpen || detailAnnouncement) return;
    const removeTimer = window.setTimeout(() => {
      setToastQueue(current => current.filter(item => item.id !== toast.id));
    }, TOAST_DURATION_MS);
    return () => window.clearTimeout(removeTimer);
  }, [toast?.id, loginDialogOpen, detailAnnouncement?.id]);

  useEffect(() => {
    if (!activeAnnouncement) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        if (loginDialogOpen) rememberSessionDismissals(studentId, loginAnnouncements);
        setLoginDialogOpen(false);
        setDetailAnnouncement(null);
        setPreferenceError("");
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [activeAnnouncement?.id, loginDialogOpen, loginAnnouncements, studentId]);

  async function setDoNotShowAgain(announcement: Announcement, checked: boolean) {
    setSavingPreferenceId(announcement.id);
    setPreferenceError("");
    try {
      const response = await fetch("/api/student/school-announcements/prompts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify({ announcementId: announcement.id, doNotShowAgain: checked })
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Could not save this announcement preference.");
      setSuppressedIds(current => {
        const next = new Set(current);
        if (checked) next.add(announcement.id);
        else next.delete(announcement.id);
        return next;
      });
    } catch (error) {
      setPreferenceError(error instanceof Error ? error.message : "Could not save this announcement preference.");
    } finally {
      setSavingPreferenceId(null);
    }
  }

  function closeDialog() {
    if (loginDialogOpen) rememberSessionDismissals(studentId, loginAnnouncements);
    setLoginDialogOpen(false);
    setDetailAnnouncement(null);
    setPreferenceError("");
  }

  function openToastAnnouncement() {
    if (!toast) return;
    setDetailAnnouncement(toast);
    setToastQueue(current => current.filter(item => item.id !== toast.id));
    setPreferenceError("");
  }

  return (
    <>
      {toast && !loginDialogOpen && !detailAnnouncement && (
        <div className={styles.toastHost}>
          <button
            type="button"
            className={styles.toastButton + (toast.isImportant ? " " + styles.importantToast : "")}
            onClick={openToastAnnouncement}
            aria-label={`Open school announcement: ${toast.title}`}
            role={toast.isImportant ? "alert" : "status"}
          >
            <span className={styles.toastEyebrow}>{toast.isImportant ? "IMPORTANT SCHOOL ANNOUNCEMENT" : "NEW SCHOOL ANNOUNCEMENT"}</span>
            <strong>{toast.title}</strong>
            <span className={styles.toastHint}>Click to read the full announcement</span>
            <span className={styles.toastTimer} aria-hidden="true"/>
          </button>
        </div>
      )}

      {activeAnnouncement && (
        <div className={styles.backdrop} role="presentation" onMouseDown={event => {
          if (event.target === event.currentTarget) closeDialog();
        }}>
          <section className={styles.dialog} role="dialog" aria-modal="true" aria-labelledby="school-announcement-prompt-title">
            <header className={styles.dialogHeader}>
              <div>
                <span className={styles.eyebrow}>SCHOOL-WIDE ANNOUNCEMENT</span>
                <div className={styles.badges}>
                  {activeAnnouncement.isImportant && <span className={styles.importantBadge}>Important</span>}
                  {activeAnnouncement.isPinned && <span className={styles.pinnedBadge}>Pinned</span>}
                </div>
              </div>
              <button type="button" className={styles.closeButton} onClick={closeDialog} aria-label="Close announcement">×</button>
            </header>

            <div className={styles.dialogContent}>
              <p className={styles.schoolName}>{schoolName}</p>
              <h2 id="school-announcement-prompt-title">{activeAnnouncement.title}</h2>
              <p className={styles.meta}>
                {activeAnnouncement.author.fullName}
                {" · "}
                {dateLabel(activeAnnouncement.publishAt, activeAnnouncement.createdAt)}
              </p>
              <div className={styles.announcementBody}>
                <AnnouncementBody body={activeAnnouncement.body}/>
              </div>
            </div>

            <footer className={styles.dialogFooter}>
              {preferenceError && <p className={styles.preferenceError} role="alert">{preferenceError}</p>}
              <label className={styles.preference}>
                <input
                  type="checkbox"
                  checked={suppressedIds.has(activeAnnouncement.id)}
                  disabled={savingPreferenceId === activeAnnouncement.id}
                  onChange={event => void setDoNotShowAgain(activeAnnouncement, event.target.checked)}
                />
                <span>Do Not Show This Announcement Again</span>
              </label>
              <div className={styles.dialogActions}>
                {loginDialogOpen && loginAnnouncements.length > 1 && (
                  <div className={styles.paging}>
                    <button type="button" className={styles.secondaryButton} onClick={() => setLoginIndex(index => Math.max(0, index - 1))} disabled={loginIndex === 0}>Previous</button>
                    <span>{loginIndex + 1} of {loginAnnouncements.length}</span>
                    <button type="button" className={styles.secondaryButton} onClick={() => setLoginIndex(index => Math.min(loginAnnouncements.length - 1, index + 1))} disabled={loginIndex >= loginAnnouncements.length - 1}>Next</button>
                  </div>
                )}
                <button type="button" className={styles.primaryButton} onClick={closeDialog}>Close</button>
              </div>
            </footer>
          </section>
        </div>
      )}
    </>
  );
}
