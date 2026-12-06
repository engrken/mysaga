"use client";

import Image from "next/image";
import { useCallback, useEffect, useState, type FormEvent } from "react";

type GoogleChatReaction = {
  name: string;
  emoji: string;
  user: { name: string; displayName: string | null };
  ownedByCurrentUser: boolean;
};
type GoogleChatMessage = {
  name: string;
  text: string;
  createTime: string | null;
  lastUpdateTime: string | null;
  sender: { name: string; displayName: string; type: string };
  thread: { name: string } | null;
  cards: unknown[];
  cardsV2: unknown[];
  attachments: Array<{ name: string | null; contentName: string }>;
  canManage: boolean;
};

const QUICK_REACTIONS = ["👍", "❤️", "😂", "😮", "👏", "🎉"];
const messageKey = (name: string) => name;
const asObject = (value: unknown): Record<string, unknown> => value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
const asText = (value: unknown) => typeof value === "string" ? value : "";
function safeExternalUrl(value: unknown) {
  if (typeof value !== "string") return null;
  try {
    const url = new URL(value);
    return url.protocol === "https:" ? url.toString() : null;
  } catch { return null; }
}
function messageDate(value: string | null, edited: string | null) {
  const date = new Date(value || "");
  if (Number.isNaN(date.getTime())) return "";
  const time = date.toLocaleString([], { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
  const lastUpdate = edited ? new Date(edited) : null;
  return lastUpdate && !Number.isNaN(lastUpdate.getTime()) && lastUpdate.getTime() > date.getTime()
    ? `${time} · edited`
    : time;
}

function GoogleCardPreview({ value }: { value: unknown }) {
  const wrapper = asObject(value);
  const card = asObject(wrapper.card ?? wrapper);
  const header = asObject(card.header);
  const sections = Array.isArray(card.sections) ? card.sections : [];
  const title = asText(header.title);
  const subtitle = asText(header.subtitle);
  const image = safeExternalUrl(header.imageUrl);
  return <article className="google-chat-card-preview">
    {(title || subtitle || image) && <header>
      {image && <Image src={image} alt="" width={96} height={96} unoptimized/>}
      {title && <strong>{title}</strong>}
      {subtitle && <small>{subtitle}</small>}
    </header>}
    {sections.map((sectionValue, sectionIndex) => {
      const section = asObject(sectionValue);
      const widgets = Array.isArray(section.widgets) ? section.widgets : [];
      return <div className="google-chat-card-section" key={sectionIndex}>
        {asText(section.header) && <h4>{asText(section.header)}</h4>}
        {widgets.map((widgetValue, widgetIndex) => {
          const widget = asObject(widgetValue);
          const textParagraph = asObject(widget.textParagraph);
          const decoratedText = asObject(widget.decoratedText);
          const keyValue = asObject(widget.keyValue);
          const buttonList = asObject(widget.buttonList);
          const buttons = Array.isArray(buttonList.buttons) ? buttonList.buttons : [];
          const img = asObject(widget.image);
          const paragraph = asText(textParagraph.text);
          const decorated = asText(decoratedText.text) || asText(keyValue.content) || asText(keyValue.topLabel);
          const imageUrl = safeExternalUrl(img.imageUrl);
          return <div className="google-chat-card-widget" key={widgetIndex}>
            {paragraph && <p>{paragraph}</p>}
            {decorated && <p>{decorated}</p>}
            {imageUrl && <Image src={imageUrl} alt="" width={160} height={100} unoptimized/>}
            {buttons.map((buttonValue, buttonIndex) => {
              const button = asObject(buttonValue);
              const onClick = asObject(button.onClick);
              const openLink = asObject(onClick.openLink);
              const href = safeExternalUrl(openLink.url);
              return href ? <a key={buttonIndex} href={href} target="_blank" rel="noopener noreferrer">{asText(button.text) || "Open link"}</a> : null;
            })}
          </div>;
        })}
      </div>;
    })}
  </article>;
}

export default function GoogleChatMessages({ subjectId, role, spaceLinked, spaceUri }: {
  subjectId: string;
  role: "TEACHER" | "STUDENT";
  spaceLinked: boolean;
  spaceUri: string | null;
}) {
  const [messages, setMessages] = useState<GoogleChatMessage[]>([]);
  const [nextPageToken, setNextPageToken] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [draft, setDraft] = useState("");
  const [editingName, setEditingName] = useState("");
  const [editDraft, setEditDraft] = useState("");
  const [reactionsOpen, setReactionsOpen] = useState<Record<string, boolean>>({});
  const [reactions, setReactions] = useState<Record<string, GoogleChatReaction[]>>({});
  const [reactionLoading, setReactionLoading] = useState<Record<string, boolean>>({});

  const endpoint = `/api/class-chats/${encodeURIComponent(subjectId)}/google-messages`;

  const loadLatest = useCallback(async (showLoading = true) => {
    if (!spaceLinked) {
      setMessages([]);
      setNextPageToken(null);
      return;
    }
    if (showLoading) setLoading(true);
    try {
      const response = await fetch(endpoint, { cache: "no-store" });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Could not load Google Chat messages.");
      const incoming = Array.isArray(data.messages) ? data.messages as GoogleChatMessage[] : [];
      setMessages(current => {
        const merged = new Map(current.map(message => [message.name, message]));
        for (const message of incoming) merged.set(message.name, message);
        return [...merged.values()].sort((left, right) =>
          new Date(left.createTime ?? 0).getTime() - new Date(right.createTime ?? 0).getTime()
        );
      });
      setNextPageToken(data.nextPageToken ?? null);
      setError("");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not load Google Chat messages.");
    } finally {
      if (showLoading) setLoading(false);
    }
  }, [endpoint, spaceLinked]);

  useEffect(() => {
    setMessages([]);
    setNextPageToken(null);
    setReactions({});
    setReactionsOpen({});
    void loadLatest();
    if (!spaceLinked) return;
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible") void loadLatest(false);
    }, 25_000);
    return () => window.clearInterval(timer);
  }, [loadLatest, spaceLinked]);

  async function loadOlder() {
    if (!nextPageToken || loadingOlder) return;
    setLoadingOlder(true);
    try {
      const params = new URLSearchParams({ pageToken: nextPageToken });
      const response = await fetch(`${endpoint}?${params.toString()}`, { cache: "no-store" });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Could not load older Google Chat messages.");
      const older = Array.isArray(data.messages) ? data.messages as GoogleChatMessage[] : [];
      setMessages(current => {
        const known = new Set(current.map(item => item.name));
        return [...older.filter(item => !known.has(item.name)), ...current];
      });
      setNextPageToken(data.nextPageToken ?? null);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not load older Google Chat messages.");
    } finally { setLoadingOlder(false); }
  }

  async function loadReactions(message: GoogleChatMessage) {
    const key = messageKey(message.name);
    const nextOpen = !reactionsOpen[key];
    setReactionsOpen(current => ({ ...current, [key]: nextOpen }));
    if (!nextOpen || reactions[key]) return;
    setReactionLoading(current => ({ ...current, [key]: true }));
    try {
      const params = new URLSearchParams({ reactionsFor: message.name });
      const response = await fetch(`${endpoint}?${params.toString()}`, { cache: "no-store" });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Could not load reactions.");
      setReactions(current => ({ ...current, [key]: Array.isArray(data.reactions) ? data.reactions : [] }));
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not load reactions.");
      setReactionsOpen(current => ({ ...current, [key]: false }));
    } finally { setReactionLoading(current => ({ ...current, [key]: false })); }
  }

  async function sendAction(method: "POST" | "PATCH" | "DELETE", body: Record<string, string>) {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const response = await fetch(endpoint, {
        method,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body)
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || "The Google Chat action could not be completed.");
      await loadLatest(false);
      if (method === "DELETE" && body.messageName) {
        setMessages(current => current.filter(message => message.name !== body.messageName));
      } else if (method === "PATCH" && data.message?.name) {
        setMessages(current => current.map(message =>
          message.name === data.message.name ? data.message as GoogleChatMessage : message
        ));
      }
      if (body.messageName) {
        setReactions(current => {
          const next = { ...current };
          delete next[body.messageName];
          return next;
        });
      }
      return data;
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "The Google Chat action could not be completed.");
      return null;
    } finally { setBusy(false); }
  }

  async function createMessage(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const text = draft.trim();
    if (!text || busy) return;
    const result = await sendAction("POST", { action: "create", text });
    if (result) {
      setDraft("");
      setNotice("Message sent to the linked Google Chat Space.");
    }
  }

  async function saveEdit(message: GoogleChatMessage) {
    const text = editDraft.trim();
    if (!text) return;
    const result = await sendAction("PATCH", { messageName: message.name, text });
    if (result) {
      setEditingName("");
      setEditDraft("");
      setNotice("Google Chat message updated.");
    }
  }

  async function deleteMessage(message: GoogleChatMessage) {
    if (!window.confirm("Delete this message from Google Chat? This action cannot be undone.")) return;
    const result = await sendAction("DELETE", { action: "delete-message", messageName: message.name });
    if (result) setNotice("Message deleted from Google Chat.");
  }

  async function addReaction(message: GoogleChatMessage, emoji: string) {
    const result = await sendAction("POST", { action: "react", messageName: message.name, emoji });
    if (result) {
      setReactions(current => ({ ...current, [message.name]: [...(current[message.name] ?? []), result.reaction] }));
      setReactionsOpen(current => ({ ...current, [message.name]: true }));
      setNotice("Reaction added to the Google Chat message.");
    }
  }

  async function removeReaction(message: GoogleChatMessage, reaction: GoogleChatReaction) {
    const result = await sendAction("DELETE", { action: "delete-reaction", reactionName: reaction.name });
    if (result) {
      setReactions(current => ({ ...current, [message.name]: (current[message.name] ?? []).filter(item => item.name !== reaction.name) }));
      setNotice("Your reaction was removed from Google Chat.");
    }
  }

  if (!spaceLinked) return <section className="google-chat-feed google-chat-feed-empty">
    <span className="google-chat-feed-eyebrow">GOOGLE CHAT · EXTERNAL SPACE</span>
    <h3>No Google Chat Space linked</h3>
    <p>The teacher can link or create a Google Chat Space through <strong>Manage Space</strong>. SAGA messages remain available in the SAGA conversation.</p>
  </section>;

  return <section className="google-chat-feed" aria-label="Google Chat messages">
    <header className="google-chat-feed-header">
      <div>
        <span className="google-chat-feed-eyebrow">GOOGLE CHAT · LIVE LINKED SPACE</span>
        <h3>Google Chat messages</h3>
        <p>Messages are fetched from Google Chat when this tab is open. SAGA does not import them into its own message archive.</p>
      </div>
      <div className="google-chat-feed-header-actions">
        {spaceUri && <a href={spaceUri} className="btn btn-outline-secondary btn-sm" target="_blank" rel="noopener noreferrer">Open in Google Chat</a>}
        <button type="button" className="btn btn-outline-secondary btn-sm" onClick={() => void loadLatest()} disabled={loading}> {loading ? "Refreshing…" : "Refresh"} </button>
      </div>
    </header>

    {role === "TEACHER" && <form className="google-chat-compose" onSubmit={createMessage}>
      <label htmlFor={`google-chat-message-${subjectId}`}>Send a message to this Google Chat Space</label>
      <textarea id={`google-chat-message-${subjectId}`} value={draft} onChange={event => setDraft(event.target.value)} rows={2} maxLength={4000} placeholder="Write a message for this class…" disabled={busy}/>
      <div><small>{draft.length}/4000 · Sent as the connected teacher Google account</small><button type="submit" className="btn btn-primary btn-sm" disabled={busy || !draft.trim()}>{busy ? "Sending…" : "Send Google Chat message"}</button></div>
    </form>}

    {role === "STUDENT" && <p className="google-chat-readonly-note">You are viewing the linked Space as an enrolled class member. Use Google Chat to post, edit, delete, or react with your own Google account.</p>}

    {error && <div className="alert alert-danger py-2" role="alert">{error}{role === "TEACHER" && error.includes("Reconnect Google Chat") && <button type="button" className="btn btn-link btn-sm ms-2" onClick={() => window.location.assign(`/api/teacher/google-chat/connect?returnTo=${encodeURIComponent(window.location.pathname + window.location.search)}`)}>Reconnect Google Chat</button>}</div>}
    {notice && <div className="alert alert-success py-2" role="status">{notice}</div>}

    <div className="google-chat-feed-list" aria-live="polite" aria-busy={loading}>
      {loading && messages.length === 0 && <div className="google-chat-feed-state">Loading messages from Google Chat…</div>}
      {!loading && messages.length === 0 && !error && <div className="google-chat-feed-state"><strong>No messages are visible in this Space yet.</strong><span>{role === "TEACHER" ? "Send the first Google Chat text message above." : "New messages will appear here when posted in Google Chat."}</span></div>}
      {messages.map(message => <article className="google-chat-feed-message" key={message.name}>
        <header>
          <div><strong>{message.sender.displayName || "Google Chat member"}</strong><time>{messageDate(message.createTime, message.lastUpdateTime)}</time></div>
          {message.canManage && role === "TEACHER" && <div className="google-chat-message-actions">
            {message.text && <button type="button" onClick={() => { setEditingName(message.name); setEditDraft(message.text); }} disabled={busy || editingName === message.name}>Edit</button>}
            <button type="button" onClick={() => void deleteMessage(message)} disabled={busy}>Delete</button>
          </div>}
        </header>
        {editingName === message.name ? <div className="google-chat-edit-message">
          <textarea value={editDraft} onChange={event => setEditDraft(event.target.value)} maxLength={4000} rows={3} aria-label="Edit Google Chat message"/>
          <div><button type="button" className="btn btn-outline-secondary btn-sm" onClick={() => setEditingName("")} disabled={busy}>Cancel</button><button type="button" className="btn btn-primary btn-sm" onClick={() => void saveEdit(message)} disabled={busy || !editDraft.trim()}>Save changes</button></div>
        </div> : message.text && <p className="google-chat-message-text">{message.text}</p>}

        {[...message.cardsV2, ...message.cards].map((card, index) => <GoogleCardPreview value={card} key={index}/>)}
        {message.attachments.map((attachment, index) => <div className="google-chat-message-attachment" key={attachment.name ?? index}>📎 {attachment.contentName}</div>)}
        {message.thread && <small className="google-chat-thread-label">Threaded conversation</small>}

        <div className="google-chat-reaction-toolbar">
          <button type="button" onClick={() => void loadReactions(message)} disabled={reactionLoading[message.name]}>
            {reactionLoading[message.name] ? "Loading…" : reactionsOpen[message.name] ? "Hide reactions" : `Reactions${reactions[message.name] ? ` · ${reactions[message.name].length}` : ""}`}
          </button>
          {role === "TEACHER" && QUICK_REACTIONS.map(emoji => <button type="button" key={emoji} onClick={() => void addReaction(message, emoji)} disabled={busy} aria-label={`React with ${emoji}`} title={`React with ${emoji}`}>{emoji}</button>)}
        </div>
        {reactionsOpen[message.name] && <div className="google-chat-reaction-list">
          {reactionLoading[message.name] && <span>Loading reactions…</span>}
          {(reactions[message.name] ?? []).map(reaction => {
            const own = role === "TEACHER" && reaction.ownedByCurrentUser;
            return <button type="button" key={reaction.name} className={own ? "is-own-reaction" : ""} disabled={!own || busy} title={own ? "Remove your reaction" : (reaction.user.displayName || "Google Chat member")} onClick={() => void removeReaction(message, reaction)}>
              {reaction.emoji} <small>{reaction.user.displayName || (own ? "You" : "Member")}</small>
            </button>;
          })}
          {(reactions[message.name] ?? []).length === 0 && !reactionLoading[message.name] && <small>No reactions yet.</small>}
        </div>}
      </article>)}
    </div>

    {nextPageToken && <div className="google-chat-load-older"><button type="button" className="btn btn-outline-secondary btn-sm" onClick={() => void loadOlder()} disabled={loadingOlder}>{loadingOlder ? "Loading older messages…" : "Load older messages"}</button></div>}
    <p className="google-chat-feed-disclaimer">Google Chat content is provided by the linked Space. Editing and deletion are limited to messages sent by the connected teacher account. Existing card content is shown as a read-only preview; SAGA does not create or update card payloads through this user-authorized integration. Reactions managed here are added or removed by the connected teacher account.</p>
  </section>;
}
