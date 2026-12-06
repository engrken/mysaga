"use client";
import FeedbackDialog from "./FeedbackDialog";

import { useCallback, useEffect, useRef, useState, type KeyboardEvent } from "react";
import { DemoClassChatsHub } from "./DemoClassChats";
import GoogleChatControls from "./GoogleChatControls";
import { isSameAcademicPeriod } from "@/lib/academic-period";

type ChatClass = {
  subjectId: string;
  classId: string | null;
  code: string;
  title: string;
  term: string;
  academicYear: string;
  displayName: string;
  spaceUri: string | null;
  spaceLinked?: boolean;
  externalUserAllowed: boolean;
  rosterCount?: number;
  unreadCount?: number;
  lastMessage?: string;
  lastMessageAt?: string | null;
};
type HubResponse = { role: "TEACHER" | "STUDENT"; classes: ChatClass[]; error?: string };

type ClassChatsPeriodProps = { academicYear: string; term: string; periodReady: boolean };

export default function ClassChatsHub({ role, isDemo = false, academicYear, term, periodReady }: { role: "TEACHER" | "STUDENT"; isDemo?: boolean } & ClassChatsPeriodProps) {
  return isDemo ? <DemoClassChatsHub role={role} academicYear={academicYear} term={term} periodReady={periodReady} />
    : <LiveClassChatsHub role={role} academicYear={academicYear} term={term} periodReady={periodReady} />;
}

function ChatIcon({ name, size = 18 }: { name: "search" | "refresh" | "external" | "paperclip" | "send" | "back" | "file" | "close" | "users" | "chat"; size?: number }) {
  const common = { width: size, height: size, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: 1.8, strokeLinecap: "round" as const, strokeLinejoin: "round" as const, "aria-hidden": true as const };
  switch (name) {
    case "search": return <svg {...common}><circle cx="11" cy="11" r="7"/><path d="m20 20-4-4"/></svg>;
    case "refresh": return <svg {...common}><path d="M20 7v5h-5"/><path d="M4.8 9a7.5 7.5 0 0 1 12.5-2L20 12M4 17v-5h5"/><path d="M19.2 15a7.5 7.5 0 0 1-12.5 2L4 12"/></svg>;
    case "external": return <svg {...common}><path d="M14 4h6v6"/><path d="M20 4 10 14"/><path d="M18 13v6a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h6"/></svg>;
    case "paperclip": return <svg {...common}><path d="m21.4 11.1-8.9 8.9a6 6 0 0 1-8.5-8.5l9.2-9.2a4 4 0 0 1 5.7 5.7l-9.2 9.2a2 2 0 0 1-2.8-2.8l8.5-8.5"/></svg>;
    case "send": return <svg {...common}><path d="m22 2-7 20-4-9-9-4Z"/><path d="M22 2 11 13"/></svg>;
    case "back": return <svg {...common}><path d="m15 18-6-6 6-6"/><path d="M9 12h12"/></svg>;
    case "file": return <svg {...common}><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8Z"/><path d="M14 2v6h6M8 13h8M8 17h8"/></svg>;
    case "close": return <svg {...common}><path d="m18 6-12 12M6 6l12 12"/></svg>;
    case "users": return <svg {...common}><path d="M16 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"/><circle cx="10" cy="7" r="4"/><path d="M20 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75"/></svg>;
    case "chat": return <svg {...common}><path d="M21 11.5a8.4 8.4 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.4 8.4 0 0 1-3.8-.9L3 21l1.9-5.7a8.4 8.4 0 0 1-.9-3.8A8.5 8.5 0 0 1 8.7 3.9a8.4 8.4 0 0 1 3.8-.9h.5a8.5 8.5 0 0 1 8 8z"/></svg>;
  }
}

type ChatMessage = {
  id: string;
  text: string;
  createdAt: string;
  author: { id: string; fullName: string; role: "TEACHER" | "STUDENT" };
  attachment: { fileName: string; fileSize: number | null; mimeType: string | null } | null;
  optimistic?: boolean;
};
type ChatCurrentUser = { id: string; role: "TEACHER" | "STUDENT"; fullName: string };

function chatTime(value: string | null | undefined) {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  const today = new Date();
  const sameDay = date.getFullYear() === today.getFullYear() &&
    date.getMonth() === today.getMonth() && date.getDate() === today.getDate();
  return sameDay
    ? date.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })
    : date.toLocaleDateString([], { month: "short", day: "numeric" });
}
function chatFileSize(value: number | null | undefined) {
  if (!value) return "File";
  return value < 1024 * 1024 ? Math.max(1, Math.round(value / 1024)) + " KB" : (value / (1024 * 1024)).toFixed(1) + " MB";
}

function LiveClassChatsHub({ role, academicYear, term, periodReady }: { role: "TEACHER" | "STUDENT" } & ClassChatsPeriodProps) {
  const [classes, setClasses] = useState<ChatClass[]>([]);
  const [loading, setLoading] = useState(true);
  const [threadLoading, setThreadLoading] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [sending, setSending] = useState(false);
  const [activeSubjectId, setActiveSubjectId] = useState("");
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [currentUser, setCurrentUser] = useState<ChatCurrentUser | null>(null);
  const [search, setSearch] = useState("");
  const [draft, setDraft] = useState("");
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [mobileThreadOpen, setMobileThreadOpen] = useState(false);
  const [spaceToolsOpen, setSpaceToolsOpen] = useState(false);
  const [error, setError] = useState("");
  const messagesEndRef = useRef<HTMLDivElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const activeClass = classes.find(item => item.subjectId === activeSubjectId) ?? null;
  const visibleClasses = classes.filter(item => [item.classId, item.code, item.title, item.displayName]
    .filter(Boolean).join(" ").toLowerCase().includes(search.trim().toLowerCase()));

  const loadClasses = useCallback(async (signal?: AbortSignal, showLoading = false) => {
    if (showLoading) setLoading(true);
    const response = await fetch("/api/class-chats", { cache: "no-store", signal });
    const data = await response.json() as HubResponse;
    if (!response.ok) throw new Error(data.error || "Could not load your class conversations.");
    const items = (Array.isArray(data.classes) ? data.classes : [])
      .filter(item => isSameAcademicPeriod(item, academicYear, term)) as ChatClass[];
    setClasses(items);
    if (items.length === 0) setMessages([]);
    setActiveSubjectId(current => items.some(item => item.subjectId === current) ? current : items[0]?.subjectId ?? "");
  }, [academicYear, term]);

  const loadThread = useCallback(async (subjectId: string, signal?: AbortSignal, showLoading = false) => {
    if (showLoading) {
      setThreadLoading(true);
      setMessages([]);
    }
    const response = await fetch(`/api/class-chats/${encodeURIComponent(subjectId)}/messages`, { cache: "no-store", signal });
    const data = await response.json() as { error?: string; messages?: ChatMessage[]; currentUser?: ChatCurrentUser };
    if (!response.ok) throw new Error(data.error || "Could not load this class conversation.");
    setMessages(Array.isArray(data.messages) ? data.messages : []);
    if (data.currentUser) setCurrentUser(data.currentUser);
  }, []);

  const refreshClassSpaces = useCallback(() => {
    void loadClasses().catch(reason => setError(reason instanceof Error ? reason.message : "Could not refresh your class spaces."));
  }, [loadClasses]);

  const loadClassesForEffect = useCallback(async (signal: AbortSignal) => {
    try {
      await loadClasses(signal, true);
    } catch (reason) {
      if (!signal.aborted) setError(reason instanceof Error ? reason.message : "Could not load your class conversations.");
    } finally {
      if (!signal.aborted) setLoading(false);
    }
  }, [loadClasses]);

  const loadThreadForEffect = useCallback(async (subjectId: string, signal: AbortSignal) => {
    try {
      await loadThread(subjectId, signal, true);
      await loadClasses(signal);
    } catch (reason) {
      if (!signal.aborted) setError(reason instanceof Error ? reason.message : "Could not load this class conversation.");
    } finally {
      if (!signal.aborted) setThreadLoading(false);
    }
  }, [loadClasses, loadThread]);

  useEffect(() => {
    if (!periodReady) return;
    const controller = new AbortController();
    // This effect starts an abortable request; the loader updates request state and handles its async result.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void loadClassesForEffect(controller.signal);
    return () => controller.abort();
  }, [loadClassesForEffect, periodReady]);

  useEffect(() => {
    if (!activeSubjectId || !periodReady) return;
    const controller = new AbortController();
    // This effect starts an abortable request for the selected class; the loader owns its async state updates.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void loadThreadForEffect(activeSubjectId, controller.signal);
    return () => controller.abort();
  }, [activeSubjectId, periodReady, loadThreadForEffect]);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [messages, activeSubjectId]);

  async function syncActiveThread() {
    if (!activeSubjectId) return;
    setSyncing(true);
    try {
      await Promise.all([loadThread(activeSubjectId), loadClasses()]);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not sync this conversation.");
    } finally {
      setSyncing(false);
    }
  }

  function chooseFile(file?: File) {
    if (!file) return;
    if (file.size > 5 * 1024 * 1024) {
      setError("Attachments must be 5 MB or smaller.");
      if (fileInputRef.current) fileInputRef.current.value = "";
      return;
    }
    setSelectedFile(file);
  }

  async function sendMessage() {
    const text = draft.trim();
    const file = selectedFile;
    if ((!text && !file) || sending || !activeClass) return;

    const optimisticId = `local-${Date.now()}`;
    const author = currentUser ?? {
      id: "current-user",
      role,
      fullName: role === "TEACHER" ? "Instructor" : "Student"
    };
    const optimistic: ChatMessage = {
      id: optimisticId,
      text,
      createdAt: new Date().toISOString(),
      author,
      attachment: file ? { fileName: file.name, fileSize: file.size, mimeType: file.type || null } : null,
      optimistic: true
    };
    setMessages(current => [...current, optimistic]);
    setSending(true);
    setDraft("");
    setSelectedFile(null);

    try {
      let attachment: { fileKey: string; fileName: string; fileSize: number; mimeType: string } | undefined;
      if (file) {
        const uploadResponse = await fetch(`/api/class-chats/${encodeURIComponent(activeClass.subjectId)}/attachments/upload-url`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ fileName: file.name, fileType: file.type || "application/octet-stream", fileSize: file.size })
        });
        const uploadData = await uploadResponse.json() as {
          error?: string; uploadUrl?: string; uploadHeaders?: Record<string, string>;
          attachment?: { fileKey: string; fileName: string; fileSize: number; mimeType: string };
        };
        if (!uploadResponse.ok || !uploadData.uploadUrl || !uploadData.attachment) {
          throw new Error(uploadData.error || "Could not prepare this attachment.");
        }
        const upload = await fetch(uploadData.uploadUrl, {
          method: "PUT",
          headers: uploadData.uploadHeaders,
          body: file
        });
        if (!upload.ok) throw new Error("The attachment upload failed. Please try again.");
        attachment = uploadData.attachment;
      }

      const response = await fetch(`/api/class-chats/${encodeURIComponent(activeClass.subjectId)}/messages`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text, ...(attachment ? { attachment } : {}) })
      });
      const data = await response.json() as { error?: string; message?: ChatMessage };
      if (!response.ok || !data.message) throw new Error(data.error || "Your message could not be sent.");
      setMessages(current => current.map(item => item.id === optimisticId ? data.message! : item));
      try { await loadClasses(); } catch { setError("Your message was sent, but the class list could not refresh. Select Sync Messages to update it."); }
    } catch (reason) {
      setMessages(current => current.filter(item => item.id !== optimisticId));
      setDraft(text);
      if (file) setSelectedFile(file);
      setError(reason instanceof Error ? reason.message : "Your message could not be sent.");
    } finally {
      setSending(false);
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  }

  function handleComposerKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      void sendMessage();
    }
  }

  return <section className="section-block class-chats-page class-chats-messenger-page">
    <div className="class-chats-page-heading">
      <div>
        <span className="eyebrow">CLASS COMMUNICATION</span>
        <h2>Class Chats</h2>
        <p className="muted">A shared conversation space for your classes in {term} · {academicYear}.</p>
      </div>
      <span className="class-chat-period-pill">{classes.length} class{classes.length === 1 ? "" : "es"}</span>
    </div>

    {(loading || !periodReady) && <div className="inline-empty" role="status"><span className="spinner-border spinner-border-sm me-2" aria-hidden="true"/>Loading your class conversations…</div>}
    <FeedbackDialog open={Boolean(error)} variant="error" title="Class Chats" message={error} onClose={() => setError("")} />

    {!loading && periodReady && classes.length === 0 && <div className="empty-state class-chat-no-spaces">
      <div className="empty-icon"><ChatIcon name="chat" size={22}/></div>
      <h3>{role === "TEACHER" ? "No classes assigned yet" : "No enrolled classes available"}</h3>
      <p>{role === "TEACHER"
        ? "Create or open a class from My Classes first. Its conversation will appear here even before you link a Google Chat Space."
        : "Your enrolled classes will appear here when your instructor has added you to the class roster."}</p>
    </div>}

    {!loading && periodReady && classes.length > 0 && <div className={`class-chats-messenger ${mobileThreadOpen ? "mobile-thread-open" : ""}`}>
      <aside className="class-chat-sidebar" aria-label="Class conversations">
        <div className="class-chat-sidebar-top">
          <div className="class-chat-sidebar-title">
            <div><span className="eyebrow">YOUR WORKSPACE</span><h3>Class conversations</h3></div>
            <span className="class-chat-count">{classes.length}</span>
          </div>
          <label className="class-chat-search">
            <ChatIcon name="search" size={17}/>
            <input type="search" value={search} onChange={event => setSearch(event.target.value)} placeholder="Search classes…" aria-label="Search class spaces"/>
          </label>
        </div>
        <div className="class-chat-list-label">ACTIVE CLASSES <span>{visibleClasses.length}</span></div>
        <nav className="class-chat-space-list">
          {visibleClasses.map(item => <button
            type="button"
            key={item.subjectId}
            className={`class-chat-space ${item.subjectId === activeSubjectId ? "active" : ""}`}
            onClick={() => { setMessages([]); setSpaceToolsOpen(false); setActiveSubjectId(item.subjectId); setMobileThreadOpen(true); }}
            aria-current={item.subjectId === activeSubjectId ? "page" : undefined}
          >
            <div className="class-chat-space-main">
              <span className="class-chat-space-code">{item.classId ? item.classId + " · " : ""}{item.code}</span>
              <span className="class-chat-space-time">{chatTime(item.lastMessageAt)}</span>
            </div>
            <strong>{item.title}</strong>
            <div className="class-chat-space-foot">
              <span>{item.lastMessage || "No messages yet"}</span>
              {Boolean(item.unreadCount) && <b className="class-chat-unread">{item.unreadCount! > 99 ? "99+" : item.unreadCount}</b>}
            </div>
          </button>)}
          {visibleClasses.length === 0 && <div className="class-chat-list-empty">No class spaces match your search.</div>}
        </nav>
        <div className="class-chat-sidebar-footer"><span className="class-chat-online-dot"/>SAGA class messenger</div>
      </aside>

      <main className="class-chat-conversation" aria-label="Selected class conversation">
        {activeClass ? <>
          <header className="class-chat-conversation-header">
            <button type="button" className="class-chat-mobile-back" onClick={() => setMobileThreadOpen(false)} aria-label="Back to class spaces"><ChatIcon name="back"/></button>
            <div className="class-chat-conversation-title">
              <span className="class-chat-subject-code">{activeClass.classId ? activeClass.classId + " · " : ""}{activeClass.code}</span>
              <h3>{activeClass.title}</h3>
              <span className="class-chat-roster"><ChatIcon name="users" size={14}/>{activeClass.rosterCount ?? 0} enrolled students</span>
            </div>
            <div className="class-chat-header-actions">
              <button type="button" className="btn btn-outline-secondary btn-sm class-chat-sync" onClick={() => void syncActiveThread()} disabled={syncing || threadLoading} title="Refresh SAGA messages. Google Chat message history is not imported.">
                <ChatIcon name="refresh" size={15}/><span>{syncing ? "Syncing…" : "Sync Messages"}</span>
              </button>
              {role === "TEACHER" && <button
                type="button"
                className={`btn btn-outline-primary btn-sm class-chat-manage-space ${spaceToolsOpen ? "active" : ""}`}
                onClick={() => setSpaceToolsOpen(open => !open)}
                aria-expanded={spaceToolsOpen}
                aria-controls="class-chat-space-tools"
              >{spaceToolsOpen ? "Close Space settings" : "Manage Space"}</button>}
              {activeClass.spaceUri
                ? <a className="btn btn-primary btn-sm class-chat-open-google" href={activeClass.spaceUri} target="_blank" rel="noopener noreferrer">Open in Google Chat <ChatIcon name="external" size={14}/></a>
                : <span className="class-chat-google-status">{activeClass.spaceLinked ? "Space link unavailable" : "No Google Space linked"}</span>}
            </div>
          </header>

          {role === "TEACHER" && spaceToolsOpen && <div className="class-chat-tools-panel" id="class-chat-space-tools">
            <div className="class-chat-tools-panel-heading">
              <div><strong>Google Chat Space management</strong><span>Manage the external Space and synchronize this class roster</span></div>
              <button type="button" className="btn btn-outline-secondary btn-sm" onClick={() => setSpaceToolsOpen(false)}>Close</button>
            </div>
            <GoogleChatControls key={activeClass.subjectId} subjectId={activeClass.subjectId} onSpaceChanged={refreshClassSpaces}/>
          </div>}

          <div className="class-chat-thread" aria-live="polite" aria-busy={threadLoading}>
            <div className="class-chat-thread-intro">
              <span className="class-chat-thread-icon"><ChatIcon name="chat" size={19}/></span>
              <strong>{activeClass.code} conversation</strong>
              <span>Messages are visible to members of this class</span>
              <small>{activeClass.term} · {activeClass.academicYear}</small>
            </div>
            {threadLoading && messages.length === 0 && <div className="class-chat-thread-loading"><span className="spinner-border spinner-border-sm me-2" aria-hidden="true"/>Loading messages…</div>}
            {!threadLoading && messages.length === 0 && <div className="class-chat-thread-empty">
              <div><ChatIcon name="chat" size={24}/></div>
              <strong>Start the conversation</strong>
              <span>Share a class update, ask a question, or attach a file.</span>
            </div>}
            {messages.map(message => {
              const instructor = message.author.role === "TEACHER";
              return <article key={message.id} className={`class-chat-message-row ${instructor ? "instructor" : "student"} ${message.optimistic ? "optimistic" : ""}`}>
                <div className="class-chat-message-stack">
                  <div className="class-chat-message-meta">
                    <strong>{message.author.fullName}</strong>
                    <span>{instructor ? "Instructor" : "Student"}</span>
                  </div>
                  <div className="class-chat-message-bubble">
                    {message.text && <p>{message.text}</p>}
                    {message.attachment && <a
                      className="class-chat-attachment"
                      href={message.optimistic ? undefined : `/api/class-chats/${encodeURIComponent(activeClass.subjectId)}/messages/${encodeURIComponent(message.id)}/attachment`}
                      onClick={event => { if (message.optimistic) event.preventDefault(); }}
                      target={message.optimistic ? undefined : "_blank"}
                      rel="noopener noreferrer"
                    >
                      <span className="class-chat-attachment-icon"><ChatIcon name="file" size={18}/></span>
                      <span><strong>{message.attachment.fileName}</strong><small>{chatFileSize(message.attachment.fileSize)}{message.attachment.mimeType ? " · " + message.attachment.mimeType : ""}</small></span>
                      <ChatIcon name="external" size={14}/>
                    </a>}
                  </div>
                  <div className="class-chat-message-time">{chatTime(message.createdAt)}{message.optimistic ? " · Sending…" : ""}</div>
                </div>
              </article>;
            })}
            <div ref={messagesEndRef}/>
          </div>

          <form className="class-chat-composer" onSubmit={event => { event.preventDefault(); void sendMessage(); }}>
            {selectedFile && <div className="class-chat-selected-file">
              <ChatIcon name="paperclip" size={14}/><span>{selectedFile.name}</span><small>{chatFileSize(selectedFile.size)}</small>
              <button type="button" onClick={() => { setSelectedFile(null); if (fileInputRef.current) fileInputRef.current.value = ""; }} aria-label="Remove attachment"><ChatIcon name="close" size={14}/></button>
            </div>}
            <div className="class-chat-composer-row">
              <input ref={fileInputRef} className="class-chat-file-input" type="file" onChange={event => chooseFile(event.target.files?.[0])} aria-label="Attach a file"/>
              <button type="button" className="class-chat-attach-button" onClick={() => fileInputRef.current?.click()} disabled={sending} aria-label="Attach file" title="Attach a file (up to 5 MB)"><ChatIcon name="paperclip" size={20}/></button>
              <input
                type="text"
                className="class-chat-message-input"
                placeholder={role === "TEACHER" ? "Message your class…" : "Write a message…"}
                value={draft}
                onChange={event => setDraft(event.target.value)}
                onKeyDown={handleComposerKeyDown}
                maxLength={4000}
                disabled={sending}
                aria-label="Message"
              />
              <button type="submit" className="class-chat-send-button" disabled={sending || (!draft.trim() && !selectedFile)} aria-label="Send message" title="Send message">
                {sending ? <span className="spinner-border spinner-border-sm" aria-hidden="true"/> : <ChatIcon name="send" size={17}/>}
                <span>{sending ? "Sending" : "Send"}</span>
              </button>
            </div>
            <div className="class-chat-composer-hint">Press Enter to send · Attachments up to 5 MB</div>
          </form>
        </> : <div className="class-chat-select-prompt">Select a class space to view its conversation.</div>}
      </main>
    </div>}
  </section>;
}
