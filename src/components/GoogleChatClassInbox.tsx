"use client";

import { createPortal } from "react-dom";
import { useCallback, useEffect, useRef, useState } from "react";
import { isSameAcademicPeriod } from "@/lib/academic-period";
import FeedbackDialog, { type FeedbackVariant } from "./FeedbackDialog";
import GoogleChatControls from "./GoogleChatControls";
import GoogleChatMessages from "./GoogleChatMessages";

type ChatClass = {
  subjectId: string;
  classId: string | null;
  code: string;
  title: string;
  term: string;
  academicYear: string;
  displayName: string;
  spaceUri: string | null;
  spaceLinked: boolean;
  externalUserAllowed: boolean;
  rosterCount: number;
  membershipCounts?: Record<string, number>;
  membershipStatus?: string | null;
  lastMessageName?: string | null;
  lastMessagePreview?: string | null;
  lastMessageSender?: string | null;
  lastMessageAt?: string | null;
  unreadCount?: number;
};

type LiveCursor = { since: string; endTime?: string; pageToken?: string };
type LiveUpdate = {
  subjectId: string;
  events: Array<{
    type: "created" | "updated" | "deleted";
    name: string;
    eventTime: string | null;
    text: string;
    senderName: string;
    senderDisplayName: string;
    createTime: string | null;
  }>;
  checkedAt: string;
  nextPageToken?: string | null;
  cursorTime?: string;
  currentGoogleUser?: string;
  membershipRequired?: boolean;
  membershipState?: string;
  cursorExpired?: boolean;
  error?: string;
};

type HubResponse = {
  role: "TEACHER" | "STUDENT";
  classes: ChatClass[];
  error?: string;
};

type Props = {
  role: "TEACHER" | "STUDENT";
  academicYear: string;
  term: string;
  periodReady: boolean;
};

function ChatIcon({ name, size = 18 }: { name: "search" | "back" | "users" | "external" | "chat" | "close" | "info"; size?: number }) {
  const common = {
    width: size, height: size, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor",
    strokeWidth: 1.8, strokeLinecap: "round" as const, strokeLinejoin: "round" as const,
    "aria-hidden": true as const
  };
  switch (name) {
    case "search": return <svg {...common}><circle cx="11" cy="11" r="7"/><path d="m20 20-4-4"/></svg>;
    case "back": return <svg {...common}><path d="m15 18-6-6 6-6"/><path d="M9 12h12"/></svg>;
    case "users": return <svg {...common}><path d="M16 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"/><circle cx="10" cy="7" r="4"/><path d="M20 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75"/></svg>;
    case "external": return <svg {...common}><path d="M14 4h6v6"/><path d="M20 4 10 14"/><path d="M18 13v6a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h6"/></svg>;
    case "chat": return <svg {...common}><path d="M21 11.5a8.4 8.4 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.4 8.4 0 0 1-3.8-.9L3 21l1.9-5.7a8.4 8.4 0 0 1-.9-3.8A8.5 8.5 0 0 1 8.7 3.9a8.4 8.4 0 0 1 3.8-.9h.5a8.5 8.5 0 0 1 8 8z"/></svg>;
    case "close": return <svg {...common}><path d="m18 6-12 12M6 6l12 12"/></svg>;
    case "info": return <svg {...common}><circle cx="12" cy="12" r="9"/><path d="M12 11v5M12 8h.01"/></svg>;
  }
}

export default function GoogleChatClassInbox({ role, academicYear, term, periodReady }: Props) {
  const [classes, setClasses] = useState<ChatClass[]>([]);
  const [activeSubjectId, setActiveSubjectId] = useState("");
  const [search, setSearch] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [feedback, setFeedback] = useState<{ variant: FeedbackVariant; title: string; message: string } | null>(null);
  const [mobileThreadOpen, setMobileThreadOpen] = useState(false);
  const [spaceToolsOpen, setSpaceToolsOpen] = useState(false);
  const spaceToolsDialogRef = useRef<HTMLElement | null>(null);
  const spaceToolsCloseButtonRef = useRef<HTMLButtonElement | null>(null);
  const activeSubjectIdRef = useRef("");
  const classesRef = useRef<ChatClass[]>([]);
  const liveCursorsRef = useRef<Record<string, LiveCursor>>({});
  const livePollInFlightRef = useRef(false);
  const [liveSyncState, setLiveSyncState] = useState<"connecting" | "live" | "reconnecting">("connecting");
  classesRef.current = classes;

  const activeClass = classes.find(item => item.subjectId === activeSubjectId) ?? null;
  const visibleClasses = classes.filter(item =>
    [item.classId, item.code, item.title, item.displayName].filter(Boolean).join(" ").toLowerCase().includes(search.trim().toLowerCase())
  );

  const loadClasses = useCallback(async (signal?: AbortSignal, showLoading = false) => {
    if (showLoading) setLoading(true);
    const response = await fetch("/api/class-chats", { cache: "no-store", signal });
    const data = await response.json() as HubResponse;
    if (signal?.aborted) return;
    if (!response.ok) throw new Error(data.error || "Could not load your class Google Chat Spaces.");
    const items = (Array.isArray(data.classes) ? data.classes : [])
      .filter(item => isSameAcademicPeriod(item, academicYear, term));
    setClasses(current => items.map(item => {
      const previous = current.find(existing => existing.subjectId === item.subjectId);
      return {
        ...item,
        lastMessageName: previous?.lastMessageName ?? null,
        lastMessagePreview: previous?.lastMessagePreview ?? null,
        lastMessageSender: previous?.lastMessageSender ?? null,
        lastMessageAt: previous?.lastMessageAt ?? null,
        unreadCount: previous?.unreadCount ?? 0
      };
    }));
    const nextId = items.some(item => item.subjectId === activeSubjectIdRef.current)
      ? activeSubjectIdRef.current
      : items[0]?.subjectId ?? "";
    activeSubjectIdRef.current = nextId;
    setActiveSubjectId(nextId);
    setError("");
  }, [academicYear, term]);

  useEffect(() => {
    if (!periodReady) return;
    const controller = new AbortController();
    const start = window.setTimeout(() => {
      void loadClasses(controller.signal, true).catch(reason => {
        if (!controller.signal.aborted) {
          const message = reason instanceof Error ? reason.message : "Could not load your class Google Chat Spaces.";
          setError(message);
          setFeedback({ variant: "error", title: "Could not load Class Chats", message });
        }
      }).finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    }, 0);
    return () => {
      window.clearTimeout(start);
      controller.abort();
    };
  }, [loadClasses, periodReady]);

  useEffect(() => {
    if (!periodReady) return;
    let active = true;
    let timer: number | null = null;
    const refresh = async () => {
      if (!active) return;
      if (document.visibilityState !== "visible") {
        timer = window.setTimeout(() => void refresh(), 20_000);
        return;
      }
      try {
        await loadClasses();
      } catch {
        // Keep the currently selected Space visible when the class list refresh is temporarily unavailable.
      }
      if (active) timer = window.setTimeout(() => void refresh(), 30_000);
    };
    const handleVisibility = () => {
      if (document.visibilityState === "visible") {
        if (timer !== null) window.clearTimeout(timer);
        void refresh();
      }
    };
    timer = window.setTimeout(() => void refresh(), 30_000);
    document.addEventListener("visibilitychange", handleVisibility);
    return () => {
      active = false;
      if (timer !== null) window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", handleVisibility);
    };
  }, [loadClasses, periodReady]);

  useEffect(() => {
    if (!periodReady) return;
    let active = true;
    let timer: number | null = null;

    const schedule = (delay: number) => {
      if (timer !== null) window.clearTimeout(timer);
      timer = window.setTimeout(() => void synchronizeUnselectedSpaces(), delay);
    };

    const synchronizeUnselectedSpaces = async () => {
      if (!active || livePollInFlightRef.current) {
        if (active) schedule(1000);
        return;
      }
      if (document.visibilityState !== "visible") {
        schedule(15_000);
        return;
      }

      const targets = classesRef.current.filter(item =>
        item.spaceLinked && item.subjectId !== activeSubjectIdRef.current
      );
      if (!targets.length) {
        setLiveSyncState("live");
        schedule(5000);
        return;
      }

      livePollInFlightRef.current = true;
      let hasSyncErrors = false;
      try {
        for (let offset = 0; offset < targets.length; offset += 50) {
          if (!active) return;
          const batch = targets.slice(offset, offset + 50);
          const cursors = Object.fromEntries(batch.map(item => {
            const existing = liveCursorsRef.current[item.subjectId];
            return [item.subjectId, existing ?? {
              since: new Date(Date.now() - 30_000).toISOString()
            }];
          }));
          const response = await fetch("/api/class-chats/live-updates", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              subjectIds: batch.map(item => item.subjectId),
              cursors
            }),
            cache: "no-store"
          });
          const data = await response.json().catch(() => ({}));
          if (!response.ok) throw new Error(data.error || "Class Chat updates are temporarily unavailable.");

          const updates = Array.isArray(data.updates) ? data.updates as LiveUpdate[] : [];
          if (updates.some(item => Boolean(item.error))) hasSyncErrors = true;
          const updateMap = new Map(updates.map(item => [item.subjectId, item]));
          setClasses(current => current.map(item => {
            const update = updateMap.get(item.subjectId);
            if (!update) return item;

            if (update.membershipRequired) {
              return {
                ...item,
                lastMessageName: null,
                lastMessagePreview: null,
                lastMessageSender: null,
                lastMessageAt: null,
                unreadCount: 0,
                membershipStatus: update.membershipState ?? "NOT_A_MEMBER"
              };
            }
            if (update.error) return item;

            let lastMessageName = item.lastMessageName ?? null;
            let lastMessagePreview = item.lastMessagePreview ?? null;
            let lastMessageSender = item.lastMessageSender ?? null;
            let lastMessageAt = item.lastMessageAt ?? null;
            let unreadCount = item.unreadCount ?? 0;

            for (const event of update.events ?? []) {
              if (event.type === "deleted") {
                if (event.name === lastMessageName) {
                  lastMessagePreview = "Message deleted";
                  lastMessageSender = null;
                  lastMessageAt = event.eventTime ?? lastMessageAt;
                }
                continue;
              }

              lastMessageName = event.name;
              lastMessagePreview = event.text?.trim() || "Attachment or card";
              lastMessageSender = event.senderDisplayName || "Google Chat member";
              lastMessageAt = event.createTime ?? event.eventTime ?? lastMessageAt;
              if (
                event.type === "created" &&
                event.senderName &&
                event.senderName !== update.currentGoogleUser &&
                item.subjectId !== activeSubjectIdRef.current
              ) {
                unreadCount += 1;
              }
            }

            return {
              ...item,
              lastMessageName,
              lastMessagePreview,
              lastMessageSender,
              lastMessageAt,
              unreadCount
            };
          }));

          for (const update of updates) {
            if (update.cursorExpired) {
              delete liveCursorsRef.current[update.subjectId];
            } else if (update.nextPageToken) {
              const previous = liveCursorsRef.current[update.subjectId];
              liveCursorsRef.current[update.subjectId] = {
                since: previous?.since ?? new Date(Date.now() - 30_000).toISOString(),
                endTime: update.cursorTime,
                pageToken: update.nextPageToken
              };
            } else if (!update.error && (update.cursorTime || update.checkedAt)) {
              liveCursorsRef.current[update.subjectId] = { since: update.cursorTime ?? update.checkedAt };
            }
          }
        }
        setLiveSyncState(hasSyncErrors ? "reconnecting" : "live");
      } catch {
        setLiveSyncState("reconnecting");
      } finally {
        livePollInFlightRef.current = false;
        if (active) schedule(5000);
      }
    };

    const handleVisibility = () => {
      if (document.visibilityState === "visible") {
        if (timer !== null) window.clearTimeout(timer);
        void synchronizeUnselectedSpaces();
      }
    };

    schedule(1000);
    document.addEventListener("visibilitychange", handleVisibility);
    return () => {
      active = false;
      if (timer !== null) window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", handleVisibility);
    };
  }, [periodReady, role]);

  useEffect(() => {
    if (!spaceToolsOpen) return;
    const previousBodyOverflow = document.body.style.overflow;
    const returnFocusTarget = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    document.body.style.overflow = "hidden";
    spaceToolsCloseButtonRef.current?.focus();

    const handleDialogKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        setSpaceToolsOpen(false);
        return;
      }
      if (event.key !== "Tab") return;
      const dialog = spaceToolsDialogRef.current;
      if (!dialog) return;
      const focusable = Array.from(dialog.querySelectorAll<HTMLElement>(
        'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
      ));
      if (!focusable.length) {
        event.preventDefault();
        return;
      }
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (event.shiftKey && (document.activeElement === first || !dialog.contains(document.activeElement))) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && (document.activeElement === last || !dialog.contains(document.activeElement))) {
        event.preventDefault();
        first.focus();
      }
    };
    document.addEventListener("keydown", handleDialogKeyDown);
    return () => {
      document.removeEventListener("keydown", handleDialogKeyDown);
      document.body.style.overflow = previousBodyOverflow;
      returnFocusTarget?.focus();
    };
  }, [spaceToolsOpen]);

  function selectClass(item: ChatClass) {
    activeSubjectIdRef.current = item.subjectId;
    liveCursorsRef.current[item.subjectId] = { since: new Date().toISOString() };
    setClasses(current => current.map(existing =>
      existing.subjectId === item.subjectId ? { ...existing, unreadCount: 0 } : existing
    ));
    setActiveSubjectId(item.subjectId);
    setSpaceToolsOpen(false);
    setMobileThreadOpen(true);
  }

  return <div className="class-chats-messenger google-chat-only-inbox">
    <aside className={"class-chat-sidebar" + (mobileThreadOpen ? " mobile-hidden" : "")} aria-label="Class Google Chat inbox">
      <div className="class-chat-sidebar-top">
        <div className="class-chat-sidebar-title">
          <div>
            <span className="eyebrow">CLASS MESSENGER</span>
            <h3>Google Chat Spaces</h3>
          </div>
          <span className="class-chat-count" aria-label={classes.length + " classes"}>{classes.length}</span>
        </div>
        <label className="class-chat-search">
          <ChatIcon name="search" size={16}/>
          <input value={search} onChange={event => setSearch(event.target.value)} placeholder="Search classes…" aria-label="Search class Spaces"/>
        </label>
      </div>
      <div className="class-chat-list-label">YOUR CLASSES <span>{visibleClasses.length}</span></div>
      {loading && classes.length === 0 && <div className="class-chat-list-empty">Loading your class Spaces…</div>}
      {!loading && classes.length === 0 && <div className="class-chat-list-empty">
        No classes found for {academicYear} · {term}.
      </div>}
      {error && <div className="google-chat-inbox-error" role="alert">{error}</div>}
      <nav className="class-chat-space-list" aria-label="Select a class Space">
        {visibleClasses.map(item => <button
          type="button"
          key={item.subjectId}
          className={"class-chat-space" + (item.subjectId === activeSubjectId ? " active" : "")}
          onClick={() => selectClass(item)}
          aria-current={item.subjectId === activeSubjectId ? "page" : undefined}
        >
          <div className="class-chat-space-main">
            <span className="class-chat-space-code">{item.classId ? item.classId + " · " : ""}{item.code}</span>
            <span className={"google-chat-space-state" + (item.spaceLinked ? " is-linked" : "")}>{item.spaceLinked ? "LINKED" : "SETUP"}</span>
            {(item.unreadCount ?? 0) > 0 && <span className="class-chat-unread">{item.unreadCount! > 99 ? "99+" : item.unreadCount + " new"}</span>}
          </div>
          <strong>{item.title}</strong>
          <div className="class-chat-space-foot">
            <span className="class-chat-space-preview" title={item.lastMessagePreview ?? item.displayName}>
              {item.lastMessagePreview
                ? (item.lastMessageSender ? item.lastMessageSender + ": " : "") + item.lastMessagePreview
                : item.spaceLinked ? item.displayName : "Google Chat Space not linked"}
            </span>
            <span className="google-chat-inbox-count">{item.rosterCount} members</span>
          </div>
        </button>)}
      </nav>
      <footer className="class-chat-sidebar-footer">
        <span className={"google-chat-live-indicator" + (liveSyncState === "live" ? " is-live" : liveSyncState === "reconnecting" ? " is-reconnecting" : "")} aria-hidden="true"/>
        {liveSyncState === "live"
          ? "Live · monitoring " + classes.filter(item => item.spaceLinked).length + " linked class Spaces"
          : liveSyncState === "reconnecting" ? "Reconnecting class Space updates…" : "Connecting class Space updates…"}
      </footer>
    </aside>

    <main className={"class-chat-conversation" + (!mobileThreadOpen ? " mobile-hidden" : "")} aria-label="Google Chat conversation">
      {activeClass ? <GoogleChatMessages
        key={activeClass.subjectId + ":" + (activeClass.spaceUri ?? "no-space")}
        subjectId={activeClass.subjectId}
        role={role}
        spaceLinked={Boolean(activeClass.spaceLinked)}
        spaceUri={activeClass.spaceUri}
        spaceName={activeClass.displayName}
        classCode={activeClass.code}
        classTitle={activeClass.title}
        rosterCount={activeClass.rosterCount}
        membershipStatus={activeClass.membershipStatus ?? null}
        onManageSpace={role === "TEACHER" ? () => setSpaceToolsOpen(true) : undefined}
        onBack={() => setMobileThreadOpen(false)}
      /> : <div className="class-chat-empty-selection">
        <div className="class-chat-thread-icon"><ChatIcon name="chat" size={23}/></div>
        <strong>Select a class to open its Google Chat Space</strong>
        <span>Your class conversations will appear here when a Space is linked.</span>
      </div>}

      {role === "TEACHER" && spaceToolsOpen && activeClass && typeof document !== "undefined" && createPortal(
        <div className="class-chat-tools-backdrop" onClick={event => { if (event.target === event.currentTarget) setSpaceToolsOpen(false); }}>
          <section
            className="class-chat-tools-dialog"
            id="class-chat-space-tools"
            ref={spaceToolsDialogRef}
            role="dialog"
            aria-modal="true"
            aria-labelledby="class-chat-tools-dialog-title"
            aria-describedby="class-chat-tools-dialog-description"
          >
            <header className="class-chat-tools-dialog-heading">
              <div>
                <span className="eyebrow">CLASS INTEGRATION</span>
                <h2 id="class-chat-tools-dialog-title">Google Chat Space settings</h2>
                <p id="class-chat-tools-dialog-description">{activeClass.code} · {activeClass.title}</p>
              </div>
              <button ref={spaceToolsCloseButtonRef} type="button" className="class-chat-tools-dialog-close" onClick={() => setSpaceToolsOpen(false)} aria-label="Close Google Chat Space settings">
                <ChatIcon name="close" size={19}/>
              </button>
            </header>
            <div className="class-chat-tools-dialog-content">
              <GoogleChatControls key={activeClass.subjectId} subjectId={activeClass.subjectId} onSpaceChanged={() => {
                void loadClasses().catch(reason => {
                  const message = reason instanceof Error ? reason.message : "Could not refresh class Spaces.";
                  setError(message);
                  setFeedback({ variant: "error", title: "Could not refresh Class Chats", message });
                });
              }}/>
            </div>
          </section>
        </div>,
        document.body
      )}
    </main>
    <FeedbackDialog
      open={Boolean(feedback)}
      variant={feedback?.variant ?? "error"}
      title={feedback?.title ?? "Class Chats"}
      message={feedback?.message ?? ""}
      onClose={() => setFeedback(null)}
    />
  </div>;
}
