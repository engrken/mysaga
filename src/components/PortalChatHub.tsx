"use client";

import FeedbackDialog from "./FeedbackDialog";
import Image from "next/image";
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";

type ClassItem = {
  subjectId: string;
  classId: string | null;
  code: string;
  title: string;
  term: string;
  academicYear: string;
  teacherName: string;
  rosterCount: number;
  hasUnread: boolean;
  lastMessage: null | { text: string; authorId: string; authorName: string; authorRole: string; createdAt: string };
};
type Message = {
  id: string;
  text: string;
  createdAt: string;
  author: { id: string; fullName: string; role: "TEACHER" | "STUDENT" };
  attachment: null | { fileName: string; fileSize: number | null; mimeType: string | null };
};
type MessageResponse = {
  messages: Message[];
  currentUser: { id: string; role: string; fullName: string };
  hasMore: boolean;
  nextCursor: string | null;
  error?: string;
};
type AttachmentMeta = { fileKey: string; fileName: string; fileSize: number; mimeType: string };
type Props = { role: "TEACHER" | "STUDENT"; academicYear: string; term: string; periodReady: boolean; isDemo?: boolean };

function timeLabel(value: string) {
  const date = new Date(value);
  return Number.isFinite(date.getTime())
    ? new Intl.DateTimeFormat("en-PH", { hour: "numeric", minute: "2-digit", timeZone: "Asia/Manila" }).format(date)
    : "";
}
function dateLabel(value: string) {
  const date = new Date(value);
  return Number.isFinite(date.getTime())
    ? new Intl.DateTimeFormat("en-PH", { month: "short", day: "numeric", timeZone: "Asia/Manila" }).format(date)
    : "";
}
function fileSize(value: number | null) {
  if (!value) return "";
  return value >= 1024 * 1024 ? (value / (1024 * 1024)).toFixed(1) + " MB" : Math.ceil(value / 1024) + " KB";
}

export default function PortalChatHub({ role, academicYear, term, periodReady, isDemo = false }: Props) {
  const [classes, setClasses] = useState<ClassItem[]>([]);
  const [activeSubjectId, setActiveSubjectId] = useState("");
  const [messages, setMessages] = useState<Message[]>([]);
  const [currentUserId, setCurrentUserId] = useState("");
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const [search, setSearch] = useState("");
  const [draft, setDraft] = useState("");
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [loadingClasses, setLoadingClasses] = useState(true);
  const [loadingMessages, setLoadingMessages] = useState(false);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [mobileThreadOpen, setMobileThreadOpen] = useState(false);
  const threadRef = useRef<HTMLDivElement | null>(null);
  const conversationHeadingRef = useRef<HTMLHeadingElement | null>(null);
  const activeClassButtonRef = useRef<HTMLButtonElement | null>(null);
  const wasMobileThreadOpenRef = useRef(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const periodKey = `${academicYear}:${term}`;
  const periodKeyRef = useRef(periodKey);
  const activeSubjectIdRef = useRef("");
  const activeClass = classes.find(item => item.subjectId === activeSubjectId) ?? null;
  const visibleClasses = useMemo(() => classes.filter(item =>
    [item.classId, item.code, item.title, item.teacherName].filter(Boolean).join(" ").toLowerCase().includes(search.trim().toLowerCase())
  ), [classes, search]);

  // The mobile split-pane hides the previous panel with display:none. Move
  // keyboard/screen-reader focus into the conversation, then return it to the
  // selected class when the user goes back to the list.
  useEffect(() => {
    if (window.innerWidth > 760) {
      wasMobileThreadOpenRef.current = mobileThreadOpen;
      return;
    }
    if (mobileThreadOpen) {
      conversationHeadingRef.current?.focus({ preventScroll: true });
    } else if (wasMobileThreadOpenRef.current && activeClassButtonRef.current?.isConnected) {
      activeClassButtonRef.current.focus({ preventScroll: true });
    }
    wasMobileThreadOpenRef.current = mobileThreadOpen;
  }, [mobileThreadOpen, activeSubjectId]);

  const loadClasses = useCallback(async (signal?: AbortSignal) => {
    const query = new URLSearchParams({ academicYear, term });
    const response = await fetch("/api/portal-chat?" + query.toString(), { cache: "no-store", signal });
    const data = await response.json();
    if (signal?.aborted) return;
    if (!response.ok) throw new Error(data.error || "Could not load your Portal Chat classes.");
    const changedPeriod = periodKeyRef.current !== periodKey;
    if (changedPeriod) {
      periodKeyRef.current = periodKey;
      setMobileThreadOpen(false);
      setMessages([]);
      setCurrentUserId("");
      setHasMore(false);
      setNextCursor(null);
    }
    const values = Array.isArray(data.classes) ? data.classes as ClassItem[] : [];
    const currentSubjectId = activeSubjectIdRef.current;
    const nextSubjectId = values.some(item => item.subjectId === currentSubjectId)
      ? currentSubjectId
      : values[0]?.subjectId ?? "";
    if (changedPeriod || nextSubjectId !== currentSubjectId) {
      setLoadingMessages(Boolean(nextSubjectId));
    }
    activeSubjectIdRef.current = nextSubjectId;
    setClasses(values);
    setActiveSubjectId(nextSubjectId);
  }, [academicYear, term, periodKey]);

  const loadMessages = useCallback(async (subjectId: string, signal?: AbortSignal) => {
    setLoadingMessages(true);
    setError("");
    try {
      const response = await fetch("/api/class-chats/" + encodeURIComponent(subjectId) + "/messages", { cache: "no-store", signal });
      const data = await response.json() as MessageResponse;
      if (signal?.aborted) return;
      if (!response.ok) throw new Error(data.error || "Could not load the conversation.");
      setMessages(Array.isArray(data.messages) ? data.messages : []);
      setCurrentUserId(data.currentUser?.id ?? "");
      // The successful latest-page request has advanced this user's read receipt.
      // Mirror that state locally so the sidebar does not keep showing a stale badge.
      setClasses(current => current.map(item =>
        item.subjectId === subjectId ? { ...item, hasUnread: false } : item
      ));
      setHasMore(Boolean(data.hasMore));
      setNextCursor(data.nextCursor ?? null);
      requestAnimationFrame(() => {
        if (threadRef.current) threadRef.current.scrollTop = threadRef.current.scrollHeight;
      });
    } catch (reason) {
      if (!signal?.aborted) setError(reason instanceof Error ? reason.message : "Could not load the conversation.");
    } finally {
      if (!signal?.aborted) setLoadingMessages(false);
    }
  }, []);

  useEffect(() => {
    if (!periodReady || isDemo) return;
    const controller = new AbortController();
    const initialLoad = window.setTimeout(() => {
      void loadClasses(controller.signal).catch(reason => {
        if (!controller.signal.aborted) setError(reason instanceof Error ? reason.message : "Could not load Portal Chat.");
      }).finally(() => {
        if (!controller.signal.aborted) setLoadingClasses(false);
      });
    }, 0);
    return () => {
      window.clearTimeout(initialLoad);
      controller.abort();
    };
  }, [periodReady, isDemo, loadClasses]);

  useEffect(() => {
    if (!activeSubjectId || isDemo) return;
    const controller = new AbortController();
    const messageLoad = window.setTimeout(() => {
      void loadMessages(activeSubjectId, controller.signal);
    }, 0);
    return () => {
      window.clearTimeout(messageLoad);
      controller.abort();
    };
  }, [activeSubjectId, academicYear, term, loadMessages, isDemo]);

  async function loadOlder() {
    if (!activeSubjectId || !nextCursor || loadingOlder) return;
    setLoadingOlder(true); setError("");
    const previousHeight = threadRef.current?.scrollHeight ?? 0;
    try {
      const response = await fetch("/api/class-chats/" + encodeURIComponent(activeSubjectId) + "/messages?before=" + encodeURIComponent(nextCursor), { cache: "no-store" });
      const data = await response.json() as MessageResponse;
      if (!response.ok) throw new Error(data.error || "Could not load older messages.");
      setMessages(current => [...(data.messages ?? []), ...current]);
      setHasMore(Boolean(data.hasMore));
      setNextCursor(data.nextCursor ?? null);
      requestAnimationFrame(() => {
        if (threadRef.current) threadRef.current.scrollTop = threadRef.current.scrollHeight - previousHeight;
      });
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not load older messages.");
    } finally { setLoadingOlder(false); }
  }

  async function refreshConversation(subjectId: string) {
    // Refresh the thread first so the API commits its read receipt before the
    // class index is reloaded and recalculates unread indicators.
    await loadMessages(subjectId);
    try {
      await loadClasses();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not refresh your conversations.");
    }
  }

  async function uploadAttachment(file: File, subjectId: string): Promise<AttachmentMeta> {
    const response = await fetch("/api/class-chats/" + encodeURIComponent(subjectId) + "/attachments/upload-url", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ fileName: file.name, fileType: file.type || "application/octet-stream", fileSize: file.size })
    });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || "Could not prepare the attachment upload.");
    const upload = await fetch(data.uploadUrl, { method: "PUT", headers: data.uploadHeaders, body: file });
    if (!upload.ok) throw new Error("The attachment upload did not complete. Please try again.");
    return data.attachment as AttachmentMeta;
  }

  async function send(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const text = draft.trim();
    if (!activeClass || sending || (!text && !selectedFile) || isDemo) return;
    setSending(true); setError(""); setNotice("");
    let attachment: AttachmentMeta | undefined;
    try {
      if (selectedFile) attachment = await uploadAttachment(selectedFile, activeClass.subjectId);
      const response = await fetch("/api/class-chats/" + encodeURIComponent(activeClass.subjectId) + "/messages", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text, ...(attachment ? { attachment } : {}) })
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Could not send the message.");
      if (data.message) setMessages(current => [...current, data.message as Message]);
      setDraft(""); setSelectedFile(null);
      if (fileInputRef.current) fileInputRef.current.value = "";
      setNotice("Message sent.");
      requestAnimationFrame(() => {
        if (threadRef.current) threadRef.current.scrollTop = threadRef.current.scrollHeight;
      });
      void loadClasses();
    } catch (reason) {
      if (attachment && activeClass) {
        await fetch("/api/class-chats/" + encodeURIComponent(activeClass.subjectId) + "/attachments/discard", {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ fileKey: attachment.fileKey })
        }).catch(() => undefined);
      }
      setError(reason instanceof Error ? reason.message : "Could not send the message.");
    } finally { setSending(false); }
  }

  function attachmentHref(message: Message) {
    return "/api/class-chats/" + encodeURIComponent(activeSubjectId) + "/messages/" + encodeURIComponent(message.id) + "/attachment";
  }

  if (isDemo) return <section className="section-block"><div className="section-heading"><div><span className="eyebrow">PRIVATE CLASS MESSAGING</span><h2>Portal Chat</h2></div></div><div className="alert alert-info">The demo does not access or store real class messages. Sign in to a school account to use Portal Chat.</div></section>;

  return <section className={"class-chats-messenger portal-chat-messenger" + (mobileThreadOpen ? " mobile-thread-open" : "")} aria-label="Portal Chat">
    <aside className={"class-chat-sidebar" + (mobileThreadOpen ? " mobile-hidden" : "")} aria-label="Class conversations">
      <div className="class-chat-sidebar-top">
        <div className="class-chat-sidebar-title"><div><span className="eyebrow">SAGA MESSAGING</span><h3>Portal Chat</h3></div><span className="class-chat-count" aria-label={classes.length + " classes"}>{classes.length}</span></div>
        <label className="class-chat-search"><span aria-hidden="true">⌕</span><input value={search} onChange={event => setSearch(event.target.value)} placeholder="Search classes…" aria-label="Search class conversations"/></label>
      </div>
      <div className="class-chat-list-label">YOUR CLASSES <span>{visibleClasses.length}</span></div>
      {loadingClasses && <div className="class-chat-list-empty" role="status">Loading conversations…</div>}
      {!loadingClasses && classes.length === 0 && <div className="class-chat-list-empty">No enrolled or assigned classes for {academicYear} · {term}.</div>}
      <nav className="class-chat-space-list" aria-label="Class conversation list">
        {visibleClasses.map(item => <button type="button" key={item.subjectId} className={"class-chat-space" + (item.subjectId === activeSubjectId ? " active" : "")} onClick={event => { activeClassButtonRef.current = event.currentTarget; activeSubjectIdRef.current = item.subjectId; setActiveSubjectId(item.subjectId); setLoadingMessages(true); setMobileThreadOpen(true); setNotice(""); }} aria-current={item.subjectId === activeSubjectId ? "page" : undefined}>
          <div className="class-chat-space-main"><span className="class-chat-space-code">{item.classId ? item.classId + " · " : ""}{item.code}</span><span className="class-chat-space-time">{item.lastMessage ? timeLabel(item.lastMessage.createdAt) : ""}</span></div>
          <strong>{item.title}</strong>
          <div className="class-chat-space-foot"><span>{item.lastMessage ? (item.lastMessage.authorId === currentUserId ? "You: " : "") + item.lastMessage.text : role === "STUDENT" ? "Message your teacher" : "Start a class conversation"}</span>{item.hasUnread && <span className="class-chat-unread" aria-label="Unread message">New</span>}</div>
          <small className="portal-chat-teacher-label">{role === "STUDENT" ? "Instructor: " + item.teacherName : item.rosterCount + " enrolled"}</small>
        </button>)}
      </nav>
      <footer className="class-chat-sidebar-footer">Messages and attachments are stored privately by SAGA for this class.</footer>
    </aside>
    <main className={"class-chat-conversation" + (!mobileThreadOpen ? " mobile-hidden" : "")} aria-label="Portal Chat conversation">
      {activeClass ? <>
        <header className="class-chat-conversation-header">
          <button type="button" className="class-chat-mobile-back" onClick={() => setMobileThreadOpen(false)} aria-label="Back to conversations">‹</button>
          <div className="class-chat-conversation-title"><span className="class-chat-subject-code">{activeClass.classId ? activeClass.classId + " · " : ""}{activeClass.code}</span><h3 ref={conversationHeadingRef} tabIndex={-1}>{activeClass.title}</h3><span className="class-chat-roster">{role === "STUDENT" ? "Instructor: " + activeClass.teacherName : activeClass.rosterCount + " enrolled students"}</span></div>
          <div className="class-chat-header-actions"><button type="button" className="btn btn-outline-secondary btn-sm" onClick={() => void refreshConversation(activeClass.subjectId)} disabled={loadingMessages}>Refresh</button></div>
        </header>
        <div className="class-chat-thread" ref={threadRef} aria-live="polite">
          {hasMore && <div className="text-center mb-3"><button type="button" className="btn btn-outline-secondary btn-sm" onClick={() => void loadOlder()} disabled={loadingOlder}>{loadingOlder ? "Loading older…" : "Load older messages"}</button></div>}
          {loadingMessages ? <div className="class-chat-thread-loading" role="status">Loading messages…</div>
            : messages.length === 0 ? <div className="class-chat-thread-empty"><div aria-hidden="true">✉</div><strong>No messages yet</strong><span>Start a conversation with your {role === "STUDENT" ? "teacher" : "students"}.</span></div>
            : messages.map(message => {
              const mine = message.author.id === currentUserId;
              return <article key={message.id} className={"class-chat-message-row " + (mine ? "instructor" : "student") + (mine ? " portal-chat-mine" : "")}>
                <div className="class-chat-message-stack">
                  <div className="class-chat-message-meta"><strong>{mine ? "You" : message.author.fullName}</strong><span>{message.author.role === "TEACHER" ? "Faculty" : "Student"}</span></div>
                  <div className="class-chat-message-bubble">
                    {message.text && <p>{message.text}</p>}
                    {message.attachment && (message.attachment.mimeType?.startsWith("image/") ? <a className="portal-chat-media-link" href={attachmentHref(message)} target="_blank" rel="noopener noreferrer"><Image className="portal-chat-image-preview" src={attachmentHref(message) + "?inline=1"} alt={message.attachment.fileName} width={360} height={240} unoptimized loading="lazy" referrerPolicy="no-referrer"/><span>{message.attachment.fileName} · {fileSize(message.attachment.fileSize)}</span></a> : message.attachment.mimeType?.startsWith("video/") ? <video className="portal-chat-media-player" controls preload="metadata" src={attachmentHref(message) + "?inline=1"} aria-label={message.attachment.fileName}/> : message.attachment.mimeType?.startsWith("audio/") ? <audio className="portal-chat-media-player" controls preload="metadata" src={attachmentHref(message) + "?inline=1"} aria-label={message.attachment.fileName}/> : <a className="class-chat-attachment" href={attachmentHref(message)} target="_blank" rel="noopener noreferrer"><span className="class-chat-attachment-icon" aria-hidden="true">↧</span><span><strong>{message.attachment.fileName}</strong><small>{fileSize(message.attachment.fileSize)}</small></span></a>)}
                  </div>
                  <time className="class-chat-message-time" dateTime={message.createdAt}>{dateLabel(message.createdAt)} · {timeLabel(message.createdAt)}</time>
                </div>
              </article>;
            })}
        </div>
        <form className="class-chat-composer" onSubmit={send}>
          {selectedFile && <div className="portal-chat-file-preview"><span>{selectedFile.name} · {fileSize(selectedFile.size)}</span><button type="button" className="btn btn-link btn-sm" onClick={() => { setSelectedFile(null); if (fileInputRef.current) fileInputRef.current.value = ""; }}>Remove</button></div>}
          <div className="class-chat-composer-row">
            <input ref={fileInputRef} className="portal-chat-file-input" type="file" accept=".pdf,.rtf,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.gif,.jpg,.jpeg,.png,.webp,.mp4,.webm,.mp3,.m4a,.wav,.ogg,.csv,.txt" aria-label="Attach a file" onChange={event => setSelectedFile(event.target.files?.[0] ?? null)} />
            <button type="button" className="portal-chat-attach-button" onClick={() => fileInputRef.current?.click()} aria-label="Attach a file" title="Attach a file">＋</button>
            <textarea value={draft} onChange={event => setDraft(event.target.value)} placeholder="Write a message…" rows={1} maxLength={4000} aria-label="Message text"/>
            <button type="submit" className="btn btn-primary" disabled={sending || (!draft.trim() && !selectedFile)}>{sending ? "Sending…" : "Send"}</button>
          </div>
          <div className="class-chat-composer-hint">Private SAGA class conversation · Attachments up to 5 MB</div>
          
          {notice && <p className="portal-chat-inline-notice" role="status">{notice}</p>}
        </form>
      </> : <div className="class-chat-empty-selection"><div className="class-chat-thread-icon">✉</div><strong>Select a class conversation</strong><span>Choose one of your classes to view and send messages.</span></div>}
    </main>
    <FeedbackDialog open={Boolean(error)} variant="error" title="Portal Chat action failed" message={error} onClose={() => setError("")}/>
  </section>;
}
