"use client";

import FeedbackDialog from "./FeedbackDialog";
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent, type PointerEvent as ReactPointerEvent } from "react";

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
type Reaction = { emoji: string; count: number; reactedByMe: boolean };
type ReplyPreview = { id: string; text: string; author: { id: string; fullName: string; role: "TEACHER" | "STUDENT" } };
type Message = {
  id: string; text: string; createdAt: string;
  author: { id: string; fullName: string; role: "TEACHER" | "STUDENT" };
  replyToMessage: ReplyPreview | null; reactions: Reaction[]; isPinned: boolean;
};
type MessageResponse = {
  messages: Message[];
  currentUser: { id: string; role: string; fullName: string };
  hasMore: boolean;
  nextCursor: string | null;
  error?: string;
};
type Props = { role: "TEACHER" | "STUDENT"; academicYear: string; term: string; periodReady: boolean; isDemo?: boolean };
type MessageGesture = {
  messageId: string;
  pointerId: number;
  startX: number;
  startY: number;
  longPressTimer: number | null;
  longPressTriggered: boolean;
};

const MESSAGE_LONG_PRESS_MS = 520;
const MESSAGE_SWIPE_REPLY_PX = 68;
const MESSAGE_SWIPE_VERTICAL_TOLERANCE_PX = 42;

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

export default function PortalChatHub({ role, academicYear, term, periodReady, isDemo = false }: Props) {
  const [classes, setClasses] = useState<ClassItem[]>([]);
  const [activeSubjectId, setActiveSubjectId] = useState("");
  const [messages, setMessages] = useState<Message[]>([]);
  const [currentUserId, setCurrentUserId] = useState("");
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const [search, setSearch] = useState("");
  const [draft, setDraft] = useState("");
  const [replyingTo, setReplyingTo] = useState<Message | null>(null);
  const [emojiPickerOpen, setEmojiPickerOpen] = useState(false);
  const [reactionPickerFor, setReactionPickerFor] = useState<string | null>(null);
  const [loadingClasses, setLoadingClasses] = useState(true);
  const [loadingMessages, setLoadingMessages] = useState(false);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [mobileThreadOpen, setMobileThreadOpen] = useState(false);
  const threadRef = useRef<HTMLDivElement | null>(null);
  const composerRef = useRef<HTMLTextAreaElement | null>(null);
  const conversationHeadingRef = useRef<HTMLHeadingElement | null>(null);
  const activeClassButtonRef = useRef<HTMLButtonElement | null>(null);
  const wasMobileThreadOpenRef = useRef(false);
  const messageGestureRef = useRef<MessageGesture | null>(null);
  const periodKey = `${academicYear}:${term}`;
  const periodKeyRef = useRef(periodKey);
  const activeSubjectIdRef = useRef("");
  const activeClass = classes.find(item => item.subjectId === activeSubjectId) ?? null;
  const visibleClasses = useMemo(() => classes.filter(item =>
    [item.classId, item.code, item.title, item.teacherName].filter(Boolean).join(" ").toLowerCase().includes(search.trim().toLowerCase())
  ), [classes, search]);

  // Move keyboard/screen-reader focus into the selected conversation, then
  // return it to the selected class when the user goes back to the list. This
  // also handles a desktop-to-mobile resize while a conversation is active.
  useEffect(() => {
    if (mobileThreadOpen) {
      conversationHeadingRef.current?.focus({ preventScroll: true });
    } else if (wasMobileThreadOpenRef.current && activeClassButtonRef.current?.isConnected) {
      activeClassButtonRef.current.focus({ preventScroll: true });
    }
    wasMobileThreadOpenRef.current = mobileThreadOpen;
  }, [mobileThreadOpen, activeSubjectId]);

  useEffect(() => () => {
    const gesture = messageGestureRef.current;
    if (gesture?.longPressTimer !== null && gesture?.longPressTimer !== undefined) {
      window.clearTimeout(gesture.longPressTimer);
    }
  }, []);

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

  async function send(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const text = draft.trim();
    if (!activeClass || sending || !text || isDemo) return;
    setSending(true); setError(""); setNotice("");
    try {
      const response = await fetch("/api/class-chats/" + encodeURIComponent(activeClass.subjectId) + "/messages", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text, ...(replyingTo ? { replyToMessageId: replyingTo.id } : {}) })
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Could not send the message.");
      if (data.message) setMessages(current => [...current, data.message as Message]);
      setDraft(""); setReplyingTo(null); setEmojiPickerOpen(false);
      setNotice("Message sent to the class group.");
      requestAnimationFrame(() => { if (threadRef.current) threadRef.current.scrollTop = threadRef.current.scrollHeight; });
      void loadClasses();
    } catch (reason) { setError(reason instanceof Error ? reason.message : "Could not send the message."); }
    finally { setSending(false); }
  }

  function appendEmoji(emoji: string) {
    setDraft(current => (current + emoji).slice(0, 4000));
    setEmojiPickerOpen(false);
    composerRef.current?.focus();
  }

  function beginReply(message: Message) {
    setReplyingTo(message);
    setReactionPickerFor(null);
    requestAnimationFrame(() => composerRef.current?.focus());
  }

  function handleMessagePointerDown(event: ReactPointerEvent<HTMLDivElement>, message: Message) {
    // Desktop users use the visible Reply and React buttons. Touch users get
    // long-press reactions and swipe-to-reply gestures directly on the bubble.
    if (event.pointerType !== "touch" || event.button !== 0) return;
    const previous = messageGestureRef.current;
    if (previous?.longPressTimer !== null && previous?.longPressTimer !== undefined) {
      window.clearTimeout(previous.longPressTimer);
    }
    const gesture: MessageGesture = {
      messageId: message.id,
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      longPressTimer: null,
      longPressTriggered: false
    };
    messageGestureRef.current = gesture;
    try { event.currentTarget.setPointerCapture(event.pointerId); } catch { /* enhancement only */ }
    gesture.longPressTimer = window.setTimeout(() => {
      if (messageGestureRef.current !== gesture) return;
      gesture.longPressTriggered = true;
      setReactionPickerFor(message.id);
    }, MESSAGE_LONG_PRESS_MS);
  }

  function handleMessagePointerMove(event: ReactPointerEvent<HTMLDivElement>) {
    const gesture = messageGestureRef.current;
    if (!gesture || gesture.pointerId !== event.pointerId) return;
    const deltaX = event.clientX - gesture.startX;
    const deltaY = event.clientY - gesture.startY;

    // Vertical movement is normal thread scrolling, not a chat gesture.
    if (Math.abs(deltaY) > 12 && Math.abs(deltaY) > Math.abs(deltaX)) {
      if (gesture.longPressTimer !== null) window.clearTimeout(gesture.longPressTimer);
      messageGestureRef.current = null;
      event.currentTarget.style.removeProperty("--portal-chat-swipe-offset");
      return;
    }
    if (Math.abs(deltaX) > 12 && gesture.longPressTimer !== null) {
      window.clearTimeout(gesture.longPressTimer);
      gesture.longPressTimer = null;
    }
    if (deltaX > 0 && Math.abs(deltaY) <= MESSAGE_SWIPE_VERTICAL_TOLERANCE_PX) {
      event.currentTarget.style.setProperty("--portal-chat-swipe-offset", Math.min(deltaX, 76) + "px");
    }
  }

  function finishMessagePointerGesture(event: ReactPointerEvent<HTMLDivElement>, message: Message) {
    const gesture = messageGestureRef.current;
    if (!gesture || gesture.pointerId !== event.pointerId) return;
    if (gesture.longPressTimer !== null) window.clearTimeout(gesture.longPressTimer);
    const deltaX = event.clientX - gesture.startX;
    const deltaY = Math.abs(event.clientY - gesture.startY);
    const shouldReply = gesture.messageId === message.id
      && !gesture.longPressTriggered
      && deltaX >= MESSAGE_SWIPE_REPLY_PX
      && deltaY <= MESSAGE_SWIPE_VERTICAL_TOLERANCE_PX;
    messageGestureRef.current = null;
    event.currentTarget.style.removeProperty("--portal-chat-swipe-offset");
    if (shouldReply) beginReply(message);
  }

  function cancelMessagePointerGesture(event: ReactPointerEvent<HTMLDivElement>) {
    const gesture = messageGestureRef.current;
    if (gesture?.pointerId === event.pointerId) {
      if (gesture.longPressTimer !== null) window.clearTimeout(gesture.longPressTimer);
      messageGestureRef.current = null;
    }
    event.currentTarget.style.removeProperty("--portal-chat-swipe-offset");
  }

  async function toggleReaction(message: Message, emoji: string) {
    if (!activeSubjectId) return;
    const existing = message.reactions.find(reaction => reaction.emoji === emoji);
    const method = existing?.reactedByMe ? "DELETE" : "POST";
    setError("");
    try {
      const response = await fetch("/api/class-chats/" + encodeURIComponent(activeSubjectId) + "/messages/" + encodeURIComponent(message.id) + "/reactions", {
        method, headers: { "Content-Type": "application/json" },
        ...(method === "POST" ? { body: JSON.stringify({ emoji }) } : {})
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Could not update the reaction.");
      await loadMessages(activeSubjectId);
    } catch (reason) { setError(reason instanceof Error ? reason.message : "Could not update the reaction."); }
  }

  async function togglePin(message: Message) {
    if (!activeSubjectId || role !== "TEACHER") return;
    setError("");
    try {
      const response = await fetch("/api/class-chats/" + encodeURIComponent(activeSubjectId) + "/messages/" + encodeURIComponent(message.id) + "/pin", {
        method: message.isPinned ? "DELETE" : "POST"
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Could not update the pinned message.");
      await loadMessages(activeSubjectId);
    } catch (reason) { setError(reason instanceof Error ? reason.message : "Could not update the pinned message."); }
  }

  if (isDemo) return <section className="section-block"><div className="section-heading"><div><span className="eyebrow">CLASS GROUP CHAT</span><h2>Portal Chat</h2></div></div><div className="alert alert-info">The demo does not access or store real class messages. Sign in to a school account to use Portal Chat.</div></section>;

  return <section className={"class-chats-messenger portal-chat-messenger" + (mobileThreadOpen ? " mobile-thread-open" : "")} aria-label="Portal Chat">
    <aside className={"class-chat-sidebar" + (mobileThreadOpen ? " mobile-hidden" : "")} aria-label="Class conversations">
      <div className="class-chat-sidebar-top">
        <div className="class-chat-sidebar-title"><div><span className="eyebrow">CLASS GROUP CHAT</span><h3>Portal Chat</h3></div><span className="class-chat-count" aria-label={classes.length + " classes"}>{classes.length}</span></div>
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
      <footer className="class-chat-sidebar-footer">Shared class conversation for the teacher and enrolled students. Text and emojis only.</footer>
    </aside>
    <main className={"class-chat-conversation" + (!mobileThreadOpen ? " mobile-hidden" : "")} aria-label="Portal Chat conversation">
      {activeClass ? <>
        <header className="class-chat-conversation-header">
          <button type="button" className="class-chat-mobile-back" onClick={() => setMobileThreadOpen(false)} aria-label="Back to conversations">‹</button>
          <div className="class-chat-conversation-title"><span className="class-chat-subject-code">{activeClass.classId ? activeClass.classId + " · " : ""}{activeClass.code}</span><h3 ref={conversationHeadingRef} tabIndex={-1}>{activeClass.title}</h3><span className="class-chat-roster">{role === "STUDENT" ? "Teacher: " + activeClass.teacherName : activeClass.rosterCount + " enrolled students"} · Group conversation</span></div>
          <div className="class-chat-header-actions"><button type="button" className="btn btn-outline-secondary btn-sm" onClick={() => void refreshConversation(activeClass.subjectId)} disabled={loadingMessages}>Refresh</button></div>
        </header>
        <div className="class-chat-thread" ref={threadRef} aria-live="polite">
          <div className="portal-chat-gesture-hint">Press and hold a message to react · Swipe right to reply</div>
          {hasMore && <div className="text-center mb-3"><button type="button" className="btn btn-outline-secondary btn-sm" onClick={() => void loadOlder()} disabled={loadingOlder}>{loadingOlder ? "Loading older…" : "Load older messages"}</button></div>}
          {loadingMessages ? <div className="class-chat-thread-loading" role="status">Loading messages…</div>
            : messages.length === 0 ? <div className="class-chat-thread-empty"><div aria-hidden="true">✉</div><strong>No messages yet</strong><span>Start a group conversation with your teacher and classmates.</span></div>
            : messages.map(message => {
              const mine = message.author.id === currentUserId;
              return <article key={message.id} className={"class-chat-message-row " + (mine ? "instructor" : "student") + (mine ? " portal-chat-mine" : "")}>
                <div className="class-chat-message-stack">
                  <div className="class-chat-message-meta"><strong>{mine ? "You" : message.author.fullName}</strong><span>{message.author.role === "TEACHER" ? "Faculty" : "Student"}</span>{message.isPinned && <span className="portal-chat-pinned-label">Pinned</span>}</div>
                  <div
                    className="class-chat-message-bubble portal-chat-gesture-surface"
                    onPointerDown={event => handleMessagePointerDown(event, message)}
                    onPointerMove={handleMessagePointerMove}
                    onPointerUp={event => finishMessagePointerGesture(event, message)}
                    onPointerCancel={cancelMessagePointerGesture}
                    onLostPointerCapture={event => cancelMessagePointerGesture(event)}
                  >
                    {message.replyToMessage && <div className="portal-chat-reply-quote"><strong>Replying to {message.replyToMessage.author.id === currentUserId ? "your message" : message.replyToMessage.author.fullName}</strong><p>{message.replyToMessage.text || "Original message"}</p></div>}
                    {message.text && <p>{message.text}</p>}
                  </div>
                  <div className="portal-chat-message-actions">
                    <button type="button" onClick={() => beginReply(message)} aria-label={"Reply to " + (mine ? "your message" : message.author.fullName)}>Reply</button>
                    {role === "TEACHER" && <button type="button" onClick={() => void togglePin(message)}>{message.isPinned ? "Unpin" : "Pin"}</button>}
                    <button type="button" onClick={() => setReactionPickerFor(current => current === message.id ? null : message.id)} aria-expanded={reactionPickerFor === message.id}>React</button>
                  </div>
                  {message.reactions.length > 0 && <div className="portal-chat-reaction-list" aria-label="Message reactions">
                    {message.reactions.map(reaction => <button type="button" key={reaction.emoji} className={reaction.reactedByMe ? "is-reacted" : ""} onClick={() => void toggleReaction(message, reaction.emoji)} aria-pressed={reaction.reactedByMe}>{reaction.emoji} <span>{reaction.count}</span></button>)}
                  </div>}
                  {reactionPickerFor === message.id && <div className="portal-chat-inline-reactions" role="group" aria-label="Choose a message reaction">
                    {["❤️", "👍", "😂", "😮", "😢", "🎉", "🔥", "🙏"].map(emoji => <button type="button" key={emoji} onClick={() => { setReactionPickerFor(null); void toggleReaction(message, emoji); }} aria-label={"React with " + emoji}>{emoji}</button>)}
                  </div>}
                  <time className="class-chat-message-time" dateTime={message.createdAt}>{dateLabel(message.createdAt)} · {timeLabel(message.createdAt)}</time>
                </div>
              </article>;
            })}
        </div>
        <form className="class-chat-composer" onSubmit={send}>
          {replyingTo && <div className="portal-chat-replying-to"><div><strong>Replying to {replyingTo.author.id === currentUserId ? "your message" : replyingTo.author.fullName}</strong><span>{replyingTo.text || "Original message"}</span></div><button type="button" onClick={() => setReplyingTo(null)} aria-label="Cancel reply">×</button></div>}
          {emojiPickerOpen && <div className="portal-chat-emoji-picker" id="portal-chat-emoji-panel" role="group" aria-label="Choose an emoji">
            {["😀", "😂", "🥰", "😍", "👍", "❤️", "🎉", "😮", "😢", "🔥", "🙏", "👏"].map(emoji => <button type="button" className="portal-chat-emoji-button" key={emoji} onClick={() => appendEmoji(emoji)} aria-label={"Insert " + emoji}>{emoji}</button>)}
          </div>}
          <div className="class-chat-composer-row">
            <button type="button" className="portal-chat-emoji-toggle" onClick={() => setEmojiPickerOpen(value => !value)} aria-label="Choose an emoji" aria-expanded={emojiPickerOpen} aria-controls="portal-chat-emoji-panel">☺</button>
            <textarea ref={composerRef} value={draft} onChange={event => setDraft(event.target.value)} placeholder="Message your class group…" rows={1} maxLength={4000} aria-label="Message text"/>
            <button type="submit" className="btn btn-primary" disabled={sending || !draft.trim()}>{sending ? "Sending…" : "Send"}</button>
          </div>
          <div className="class-chat-composer-hint">Class group conversation · Text and emojis only</div>
          {notice && <p className="portal-chat-inline-notice" role="status">{notice}</p>}
        </form>
      </> : <div className="class-chat-empty-selection"><div className="class-chat-thread-icon">✉</div><strong>Select a class conversation</strong><span>Choose one of your classes to view and send messages.</span></div>}
    </main>
    <FeedbackDialog open={Boolean(error)} variant="error" title="Portal Chat action failed" message={error} onClose={() => setError("")}/>
  </section>;
}
