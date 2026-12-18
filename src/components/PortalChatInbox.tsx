"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { CLASS_CHAT_ATTACHMENT_ACCEPT } from "@/lib/class-chat-files";

type ChatClass = {
  subjectId: string; classId: string | null; code: string; title: string;
  term: string; academicYear: string; rosterCount: number; messageCount: number;
};
type ChatMessage = {
  id: string; text: string; createdAt: string;
  author: { id: string; fullName: string; role: "TEACHER" | "STUDENT" };
  attachment: { fileName: string; fileSize: number | null; mimeType: string | null } | null;
};
type CurrentUser = { id: string; role: string; fullName: string };
type UploadResult = {
  uploadUrl: string; uploadHeaders: Record<string, string>;
  attachment: { fileKey: string; fileName: string; fileSize: number; mimeType: string };
};

const dateTime = (value: string) => new Intl.DateTimeFormat("en-PH", {
  dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Manila"
}).format(new Date(value));
const fileSize = (value: number | null) => value === null ? "File attachment" :
  value < 1024 * 1024 ? Math.max(1, Math.round(value / 1024)) + " KB" : (value / (1024 * 1024)).toFixed(1) + " MB";

export default function PortalChatInbox({ role, academicYear, term, periodReady }: {
  role: "TEACHER" | "STUDENT"; academicYear: string; term: string; periodReady: boolean;
}) {
  const [classes, setClasses] = useState<ChatClass[]>([]);
  const [activeId, setActiveId] = useState("");
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [currentUser, setCurrentUser] = useState<CurrentUser | null>(null);
  const [search, setSearch] = useState("");
  const [text, setText] = useState("");
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const [loadingClasses, setLoadingClasses] = useState(true);
  const [loadingMessages, setLoadingMessages] = useState(false);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [sending, setSending] = useState(false);
  const [mobileThreadOpen, setMobileThreadOpen] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const fileInput = useRef<HTMLInputElement>(null);
  const threadRef = useRef<HTMLDivElement>(null);

  const activeClass = classes.find(item => item.subjectId === activeId) ?? null;
  const visibleClasses = useMemo(() => {
    const query = search.trim().toLowerCase();
    return query ? classes.filter(item => [item.code, item.title, item.classId ?? ""].some(value => value.toLowerCase().includes(query))) : classes;
  }, [classes, search]);

  const loadClasses = useCallback(async () => {
    if (!periodReady) return;
    setLoadingClasses(true);
    setError("");
    try {
      const query = new URLSearchParams({ academicYear, term });
      const response = await fetch("/api/class-chats?" + query.toString(), { cache: "no-store" });
      const data = await response.json().catch(() => null);
      if (!response.ok || !Array.isArray(data?.classes)) throw new Error(data?.error || "Could not load your classes.");
      const items = data.classes as ChatClass[];
      setClasses(items);
      setActiveId(current => items.some(item => item.subjectId === current) ? current : items[0]?.subjectId ?? "");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not load your classes.");
      setClasses([]);
    } finally {
      setLoadingClasses(false);
    }
  }, [academicYear, term, periodReady]);

  const loadMessages = useCallback(async (subjectId: string, older = false, beforeId?: string) => {
    if (!subjectId) return;
    if (older) setLoadingOlder(true);
    else setLoadingMessages(true);
    try {
      const before = older ? beforeId : undefined;
      const query = before ? "?before=" + encodeURIComponent(before) : "";
      const response = await fetch("/api/class-chats/" + encodeURIComponent(subjectId) + "/messages" + query, { cache: "no-store" });
      const data = await response.json().catch(() => null);
      if (!response.ok || !Array.isArray(data?.messages)) throw new Error(data?.error || "Could not load this Portal Chat conversation.");
      const page = data.messages as ChatMessage[];
      setCurrentUser(data.currentUser as CurrentUser);
      setHasMore(Boolean(data.hasMore));
      setMessages(current => older ? [...page, ...current] : page);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not load this conversation.");
    } finally {
      setLoadingMessages(false);
      setLoadingOlder(false);
    }
  }, []);

  useEffect(() => { void loadClasses(); }, [loadClasses]);
  useEffect(() => {
    setMessages([]);
    setHasMore(false);
    setError("");
    if (!activeId) return;
    void loadMessages(activeId);
    const poll = window.setInterval(() => {
      if (document.visibilityState === "visible") void loadMessages(activeId);
    }, 15_000);
    return () => window.clearInterval(poll);
  }, [activeId, loadMessages]);

  useEffect(() => {
    const thread = threadRef.current;
    if (thread && messages.length && !loadingOlder) thread.scrollTop = thread.scrollHeight;
  }, [activeId, messages.length, loadingOlder]);

  async function discardUpload(fileKey: string) {
    await fetch("/api/class-chats/" + encodeURIComponent(activeId) + "/attachments/discard", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ fileKey })
    }).catch(() => undefined);
  }

  async function sendMessage(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!activeId || (!text.trim() && !selectedFile) || sending) return;
    setSending(true); setError(""); setNotice("");
    let attachment: UploadResult["attachment"] | undefined;
    try {
      if (selectedFile) {
        const uploadResponse = await fetch("/api/class-chats/" + encodeURIComponent(activeId) + "/attachments/upload-url", {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ fileName: selectedFile.name, fileType: selectedFile.type || "application/octet-stream", fileSize: selectedFile.size })
        });
        const uploadData = await uploadResponse.json().catch(() => null) as UploadResult | null;
        if (!uploadResponse.ok || !uploadData?.uploadUrl || !uploadData.attachment) {
          throw new Error((uploadData as { error?: string } | null)?.error || "Could not prepare the attachment upload.");
        }
        const putResponse = await fetch(uploadData.uploadUrl, {
          method: "PUT", headers: uploadData.uploadHeaders, body: selectedFile
        });
        if (!putResponse.ok) throw new Error("The private attachment upload failed. Please try again.");
        attachment = uploadData.attachment;
      }
      const response = await fetch("/api/class-chats/" + encodeURIComponent(activeId) + "/messages", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text: text.trim(), ...(attachment ? { attachment } : {}) })
      });
      const data = await response.json().catch(() => null);
      if (!response.ok || !data?.message) throw new Error(data?.error || "Could not send the message.");
      setMessages(current => [...current.filter(item => item.id !== data.message.id), data.message as ChatMessage]);
      setText("");
      setSelectedFile(null);
      if (fileInput.current) fileInput.current.value = "";
      setNotice("Message sent.");
      setClasses(current => current.map(item => item.subjectId === activeId ? { ...item, messageCount: item.messageCount + 1 } : item));
    } catch (reason) {
      if (attachment) await discardUpload(attachment.fileKey);
      setError(reason instanceof Error ? reason.message : "Could not send this message.");
    } finally { setSending(false); }
  }

  if (!periodReady || loadingClasses) return <section className="class-chats-messenger-page"><div className="inline-empty" role="status">Loading Portal Chat…</div></section>;

  return <section className="class-chats-messenger-page">
    <div className="class-chats-page-heading">
      <div><span className="eyebrow">PRIVATE CLASS CONVERSATIONS</span><h2>Portal Chat</h2><p>Message your assigned classes inside SAGA. Attachments stay private behind class access checks.</p></div>
      <span className="class-chat-period-pill">{term} · {academicYear}</span>
    </div>
    {error && <div className="alert alert-warning py-2" role="alert">{error}<button type="button" className="btn btn-sm btn-link" onClick={() => setError("")}>Dismiss</button></div>}
    {notice && <div className="alert alert-success py-2" role="status">{notice}</div>}
    <div className={"class-chats-messenger" + (mobileThreadOpen && activeClass ? " mobile-thread-open" : "")}>
      <aside className="class-chat-sidebar" aria-label="Portal Chat conversations">
        <div className="class-chat-sidebar-top">
          <div className="class-chat-sidebar-title"><div><span className="eyebrow">CONVERSATIONS</span><h3>Portal Chat</h3></div><span className="class-chat-count">{classes.length}</span></div>
          <label className="class-chat-search"><span aria-hidden="true">⌕</span><input value={search} onChange={event => setSearch(event.target.value)} placeholder="Search classes" aria-label="Search Portal Chat classes"/></label>
        </div>
        <div className="class-chat-list-label"><span>YOUR CLASSES</span><span>{visibleClasses.length}</span></div>
        <div className="class-chat-space-list">
          {visibleClasses.length ? visibleClasses.map(item => <button type="button" key={item.subjectId}
            className={"class-chat-space" + (activeId === item.subjectId ? " active" : "")}
            aria-current={activeId === item.subjectId ? "true" : undefined}
            onClick={() => { setActiveId(item.subjectId); setMobileThreadOpen(true); }}>
            <div className="class-chat-space-main"><span className="class-chat-space-code">{item.code}</span><span className="class-chat-space-time">{item.messageCount ? item.messageCount + " messages" : "New"}</span></div>
            <strong>{item.title}</strong>
            <div className="class-chat-space-foot"><span>{item.classId || item.term + " · " + item.academicYear}</span><span>{item.rosterCount} members</span></div>
          </button>) : <div className="class-chat-list-empty">{search ? "No matching classes." : "No classes are available for this academic period."}</div>}
        </div>
        <div className="class-chat-sidebar-footer"><span className="class-chat-online-dot" aria-hidden="true"/><span>Portal Chat · private to your school class</span></div>
      </aside>
      <section className="class-chat-conversation" aria-label={activeClass ? activeClass.code + " Portal Chat" : "No active conversation"}>
        {activeClass ? <>
          <header className="class-chat-conversation-header">
            <button type="button" className="class-chat-mobile-back" onClick={() => setMobileThreadOpen(false)} aria-label="Back to conversations">←</button>
            <div className="class-chat-conversation-title"><span className="class-chat-subject-code">{activeClass.code}</span><h3>{activeClass.title}</h3><span className="class-chat-roster">{activeClass.term} · {activeClass.academicYear} · {role === "TEACHER" ? "Instructor conversation" : "Enrolled class"}</span></div>
            <div className="class-chat-header-actions"><span className="badge text-bg-secondary">Portal Chat</span></div>
          </header>
          <div className="class-chat-thread" ref={threadRef} aria-live="polite" aria-relevant="additions">
            {hasMore && <div className="class-chat-load-older-wrap"><button type="button" className="btn btn-sm btn-outline-secondary" disabled={loadingOlder} onClick={() => void loadMessages(activeId, true, messages[0]?.id)}>{loadingOlder ? "Loading…" : "Load older messages"}</button></div>}
            {loadingMessages && !messages.length ? <div className="class-chat-thread-loading" role="status">Loading conversation…</div>
              : messages.length ? messages.map(message => {
                const own = currentUser?.id === message.author.id;
                return <article key={message.id} className={"class-chat-message-row " + (own ? "instructor" : "student")}>
                  <div className="class-chat-message-stack">
                    <div className="class-chat-message-meta"><strong>{own ? "You" : message.author.fullName}</strong><span>{message.author.role === "TEACHER" ? "Teacher" : "Student"}</span></div>
                    <div className="class-chat-message-bubble">
                      {message.text && <p>{message.text}</p>}
                      {message.attachment && <a className="class-chat-attachment" href={"/api/class-chats/" + encodeURIComponent(activeId) + "/messages/" + encodeURIComponent(message.id) + "/attachment"} target="_blank" rel="noopener noreferrer">
                        <span className="class-chat-attachment-icon" aria-hidden="true">↧</span><span><strong>{message.attachment.fileName}</strong><small>{fileSize(message.attachment.fileSize)}</small></span>
                      </a>}
                    </div>
                    <time className="class-chat-message-time" dateTime={message.createdAt}>{dateTime(message.createdAt)}</time>
                  </div>
                </article>;
              }) : <div className="class-chat-thread-empty"><div aria-hidden="true">✉</div><strong>Start the conversation</strong><span>Send a class update, ask a question, or share a file with this class.</span></div>}
          </div>
          <form className="class-chat-composer" onSubmit={sendMessage}>
            {selectedFile && <div className="class-chat-selected-file"><span aria-hidden="true">📎</span><span>{selectedFile.name}</span><small>{fileSize(selectedFile.size)}</small><button type="button" aria-label="Remove selected file" onClick={() => { setSelectedFile(null); if (fileInput.current) fileInput.current.value = ""; }}>×</button></div>}
            <div className="class-chat-composer-row">
              <input ref={fileInput} type="file" className="class-chat-file-input" accept={CLASS_CHAT_ATTACHMENT_ACCEPT} onChange={event => setSelectedFile(event.target.files?.[0] ?? null)} aria-label="Choose a private chat attachment"/>
              <button type="button" className="class-chat-attach-button" onClick={() => fileInput.current?.click()} disabled={sending} aria-label="Attach a file">＋</button>
              <input className="class-chat-message-input" value={text} onChange={event => setText(event.target.value)} maxLength={4000} placeholder="Write a message…" aria-label="Write a Portal Chat message"/>
              <button type="submit" className="class-chat-send-button" disabled={sending || (!text.trim() && !selectedFile)}>{sending ? "Sending…" : "Send"}</button>
            </div>
            <div className="class-chat-composer-hint">Up to 4,000 characters · one private attachment up to 5 MB · allowed document and image formats</div>
          </form>
        </> : <div className="class-chat-select-prompt">{classes.length ? "Choose a class to open its Portal Chat." : "There are no class conversations for this academic period."}</div>}
      </section>
    </div>
  </section>;
}
