"use client";

import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type FormEvent, type KeyboardEvent } from "react";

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
  sender: { name: string; displayName: string; type: string; avatarUrl?: string | null };
  thread: { name: string } | null;
  threadReply: boolean;
  cards: unknown[];
  cardsV2: unknown[];
  attachments: Array<{ name: string | null; contentName: string }>;
  canManage: boolean;
  optimistic?: boolean;
};

type GoogleChatEvent = {
  type: "created" | "updated" | "deleted";
  name: string;
  eventTime: string | null;
  message: GoogleChatMessage | null;
};

type Props = {
  subjectId: string;
  role: "TEACHER" | "STUDENT";
  spaceLinked: boolean;
  spaceUri: string | null;
  spaceName: string;
  classCode: string;
  classTitle: string;
  rosterCount: number;
  membershipStatus: string | null;
  onManageSpace?: () => void;
  onBack?: () => void;
};

const QUICK_EMOJIS = ["😀", "🙂", "😂", "❤️", "👍", "👏", "🎉", "🙏", "💡", "✅"];
const QUICK_REACTIONS = ["👍", "❤️", "😂", "😮", "👏", "🎉"];

const asObject = (value: unknown): Record<string, unknown> =>
  value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
const asText = (value: unknown) => typeof value === "string" ? value : "";

function safeExternalUrl(value: unknown) {
  if (typeof value !== "string") return null;
  try {
    const url = new URL(value);
    return url.protocol === "https:" ? url.toString() : null;
  } catch {
    return null;
  }
}

function initials(value: string) {
  const parts = value.trim().split(/\s+/).filter(Boolean);
  return (parts.length > 1 ? parts[0][0] + parts[parts.length - 1][0] : (parts[0] ?? "GC").slice(0, 2)).toUpperCase();
}

function dateKey(value: string | null) {
  const date = new Date(value ?? "");
  return Number.isNaN(date.getTime()) ? "" : date.getFullYear() + "-" + date.getMonth() + "-" + date.getDate();
}

function dateDivider(value: string | null) {
  const date = new Date(value ?? "");
  if (Number.isNaN(date.getTime())) return "";
  const today = new Date();
  const todayStart = new Date(today.getFullYear(), today.getMonth(), today.getDate()).getTime();
  const dateStart = new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
  const daysAgo = Math.round((todayStart - dateStart) / 86_400_000);
  if (daysAgo === 0) return "Today";
  if (daysAgo === 1) return "Yesterday";
  return date.toLocaleDateString([], {
    weekday: "long",
    month: "long",
    day: "numeric",
    year: date.getFullYear() === today.getFullYear() ? undefined : "numeric"
  });
}

function messageTime(value: string | null, edited: string | null) {
  const date = new Date(value ?? "");
  if (Number.isNaN(date.getTime())) return "";
  const time = date.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  const updated = edited ? new Date(edited) : null;
  return updated && !Number.isNaN(updated.getTime()) && updated.getTime() > date.getTime()
    ? time + " · edited"
    : time;
}

function groupedWith(previous: GoogleChatMessage | undefined, current: GoogleChatMessage) {
  if (!previous || previous.sender.name !== current.sender.name || dateKey(previous.createTime) !== dateKey(current.createTime)) return false;
  const previousTime = new Date(previous.createTime ?? 0).getTime();
  const currentTime = new Date(current.createTime ?? 0).getTime();
  return currentTime >= previousTime && currentTime - previousTime <= 5 * 60_000;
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
      {image && <a className="google-chat-card-image-link" href={image} target="_blank" rel="noopener noreferrer">Open card image</a>}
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
          const imageWidget = asObject(widget.image);
          const paragraph = asText(textParagraph.text);
          const decorated = asText(decoratedText.text) || asText(keyValue.content) || asText(keyValue.topLabel);
          const imageUrl = safeExternalUrl(imageWidget.imageUrl);
          return <div className="google-chat-card-widget" key={widgetIndex}>
            {paragraph && <p>{paragraph}</p>}
            {decorated && <p>{decorated}</p>}
            {imageUrl && <a className="google-chat-card-image-link" href={imageUrl} target="_blank" rel="noopener noreferrer">Open image</a>}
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

function ChatIcon({ name, size = 18 }: { name: "search" | "back" | "external" | "send" | "info" | "close" | "emoji" | "attachment" | "users" | "chat"; size?: number }) {
  const common = {
    width: size, height: size, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor",
    strokeWidth: 1.8, strokeLinecap: "round" as const, strokeLinejoin: "round" as const,
    "aria-hidden": true as const
  };
  switch (name) {
    case "search": return <svg {...common}><circle cx="11" cy="11" r="7"/><path d="m20 20-4-4"/></svg>;
    case "back": return <svg {...common}><path d="m15 18-6-6 6-6"/><path d="M9 12h12"/></svg>;
    case "external": return <svg {...common}><path d="M14 4h6v6"/><path d="M20 4 10 14"/><path d="M18 13v6a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h6"/></svg>;
    case "send": return <svg {...common}><path d="m22 2-7 20-4-9-9-4Z"/><path d="M22 2 11 13"/></svg>;
    case "info": return <svg {...common}><circle cx="12" cy="12" r="9"/><path d="M12 11v5M12 8h.01"/></svg>;
    case "close": return <svg {...common}><path d="m18 6-12 12M6 6l12 12"/></svg>;
    case "emoji": return <svg {...common}><circle cx="12" cy="12" r="9"/><path d="M8 14s1.5 2 4 2 4-2 4-2M9 9h.01M15 9h.01"/></svg>;
    case "attachment": return <svg {...common}><path d="m21.4 11.1-8.9 8.9a6 6 0 0 1-8.5-8.5l9.2-9.2a4 4 0 0 1 5.7 5.7l-9.2 9.2a2 2 0 0 1-2.8-2.8l8.5-8.5"/></svg>;
    case "users": return <svg {...common}><path d="M16 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"/><circle cx="10" cy="7" r="4"/><path d="M20 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75"/></svg>;
    case "chat": return <svg {...common}><path d="M21 11.5a8.4 8.4 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.4 8.4 0 0 1-3.8-.9L3 21l1.9-5.7a8.4 8.4 0 0 1-.9-3.8A8.5 8.5 0 0 1 8.7 3.9a8.4 8.4 0 0 1 3.8-.9h.5a8.5 8.5 0 0 1 8 8z"/></svg>;
  }
}

export default function GoogleChatMessages({
  subjectId, role, spaceLinked, spaceUri, spaceName, classCode, classTitle, rosterCount,
  membershipStatus, onManageSpace, onBack
}: Props) {
  const [messages, setMessages] = useState<GoogleChatMessage[]>([]);
  const [currentGoogleUser, setCurrentGoogleUser] = useState("");
  const [canSendMessages, setCanSendMessages] = useState(role === "TEACHER");
  const [messageManagementPermissionRequired, setMessageManagementPermissionRequired] = useState(false);
  const [threadingEnabled, setThreadingEnabled] = useState<boolean | null>(null);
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
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchTerm, setSearchTerm] = useState("");
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [emojiOpen, setEmojiOpen] = useState(false);
  const [syncState, setSyncState] = useState<"connecting" | "live" | "reconnecting" | "paused">("connecting");
  const [lastSyncAt, setLastSyncAt] = useState<Date | null>(null);
  const [newMessagesCount, setNewMessagesCount] = useState(0);
  const [announcement, setAnnouncement] = useState("");
  const [activeThreadParent, setActiveThreadParent] = useState<GoogleChatMessage | null>(null);
  const [threadReplies, setThreadReplies] = useState<GoogleChatMessage[]>([]);
  const [threadDraft, setThreadDraft] = useState("");
  const [threadLoading, setThreadLoading] = useState(false);
  const [threadNextPageToken, setThreadNextPageToken] = useState<string | null>(null);
  const optimisticMessagePrefix = useId();

  const endpoint = "/api/class-chats/" + encodeURIComponent(subjectId) + "/google-messages";

  useEffect(() => {
    if (role !== "STUDENT") return;
    const url = new URL(window.location.href);
    const status = url.searchParams.get("studentGoogleChat");
    if (!status) return;
    const timer = window.setTimeout(() => {
      setNotice(status === "connected"
        ? "Your Google Chat account is connected. You can send your own text messages; editing and deleting are available through a separate optional permission."
        : "Google Chat could not be connected. Confirm that you used the same verified email as your SAGA student account.");
    }, 0);
    url.searchParams.delete("studentGoogleChat");
    url.searchParams.delete("reason");
    window.history.replaceState(window.history.state, "", url.toString());
    return () => window.clearTimeout(timer);
  }, [role]);
  const threadRef = useRef<HTMLDivElement | null>(null);
  const composerRef = useRef<HTMLTextAreaElement | null>(null);
  const messagesRef = useRef<GoogleChatMessage[]>([]);
  const optimisticMessageSequenceRef = useRef(0);
  const eventCursorRef = useRef<string | null>(null);
  const eventPollSinceRef = useRef<string | null>(null);
  const eventPageTokenRef = useRef<string | null>(null);
  const eventPollCheckedAtRef = useRef<string | null>(null);
  const eventPollInFlightRef = useRef(false);
  const threadPollInFlightRef = useRef(false);
  const followLatestRef = useRef(true);
  const prependScrollHeightRef = useRef<number | null>(null);
  const prependScrollTopRef = useRef(0);
  const pollTimerRef = useRef<number | null>(null);

  const setThreadMessages = useCallback((next: GoogleChatMessage[]) => {
    messagesRef.current = next;
    setMessages(next);
  }, []);

  const loadThreadReplies = useCallback(async (
    parent: GoogleChatMessage,
    options?: { pageToken?: string | null; append?: boolean; quiet?: boolean }
  ) => {
    const threadName = parent.thread?.name;
    if (!threadName) return;
    if (!options?.quiet) setThreadLoading(true);
    try {
      const params = new URLSearchParams({
        threadName,
        parentMessageName: parent.name
      });
      if (options?.pageToken) params.set("pageToken", options.pageToken);
      const response = await fetch(endpoint + "?" + params.toString(), { cache: "no-store" });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Could not load this Google Chat thread.");
      const incoming = Array.isArray(data.messages) ? data.messages as GoogleChatMessage[] : [];
      setThreadReplies(current => {
        const merged = new Map(
          (options?.append || options?.quiet ? current : []).map(message => [message.name, message])
        );
        for (const message of incoming) merged.set(message.name, message);
        return [...merged.values()].sort((left, right) =>
          new Date(left.createTime ?? 0).getTime() - new Date(right.createTime ?? 0).getTime()
        );
      });
      if (!options?.quiet) setThreadNextPageToken(data.nextPageToken ?? null);
    } catch (reason) {
      if (!options?.quiet) setError(reason instanceof Error ? reason.message : "Could not load this Google Chat thread.");
    } finally {
      if (!options?.quiet) setThreadLoading(false);
    }
  }, [endpoint]);

  const loadInitial = useCallback(async () => {
    if (!spaceLinked) return;
    setLoading(true);
    setError("");
    try {
      const response = await fetch(endpoint, { cache: "no-store" });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Could not load this Google Chat Space.");
      const incoming = Array.isArray(data.messages) ? data.messages as GoogleChatMessage[] : [];
      setThreadMessages(incoming);
      setCurrentGoogleUser(typeof data.currentGoogleUser === "string" ? data.currentGoogleUser : "");
      setCanSendMessages(data.canSendMessages === true || role === "TEACHER");
      setMessageManagementPermissionRequired(data.messageManagementPermissionRequired === true);
      setThreadingEnabled(data.threadingEnabled === true);
      setNextPageToken(data.nextPageToken ?? null);
      eventCursorRef.current = typeof data.checkedAt === "string" ? data.checkedAt : new Date().toISOString();
      eventPollSinceRef.current = null;
      eventPageTokenRef.current = null;
      eventPollCheckedAtRef.current = null;
      followLatestRef.current = true;
      setSyncState("live");
      setLastSyncAt(new Date());
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not load this Google Chat Space.");
      setSyncState("reconnecting");
      throw reason;
    } finally {
      setLoading(false);
    }
  }, [endpoint, role, setThreadMessages, spaceLinked]);

  const applyEvents = useCallback((events: GoogleChatEvent[]) => {
    if (!events.length) return;
    const next = new Map(messagesRef.current.map(message => [message.name, message]));
    let incomingWhileAway = 0;
    let latestAnnouncement = "";
    for (const event of events) {
      if (event.type === "deleted") {
        next.delete(event.name);
        setThreadReplies(current => current.filter(message => message.name !== event.name));
        if (activeThreadParent?.name === event.name) {
          setActiveThreadParent(null);
          setThreadReplies([]);
          setThreadNextPageToken(null);
        }
        continue;
      }
      if (!event.message?.name) continue;
      if (event.message.threadReply) {
        if (event.message.thread?.name && event.message.thread.name === activeThreadParent?.thread?.name) {
          setThreadReplies(current => {
            const merged = new Map(current.map(message => [message.name, message]));
            merged.set(event.message!.name, event.message!);
            return [...merged.values()].sort((left, right) =>
              new Date(left.createTime ?? 0).getTime() - new Date(right.createTime ?? 0).getTime()
            );
          });
        }
        continue;
      }
      const alreadyKnown = next.has(event.message.name);
      next.set(event.message.name, event.message);
      if (activeThreadParent?.name === event.message.name) setActiveThreadParent(event.message);
      if (event.type === "created" && !alreadyKnown && event.message.sender.name !== currentGoogleUser) {
        latestAnnouncement = "New message from " + (event.message.sender.displayName || "a class member");
        if (!followLatestRef.current) incomingWhileAway += 1;
      }
    }
    if (latestAnnouncement) setAnnouncement(latestAnnouncement);
    const sorted = [...next.values()].sort((left, right) =>
      new Date(left.createTime ?? 0).getTime() - new Date(right.createTime ?? 0).getTime()
    );
    setThreadMessages(sorted);
    if (incomingWhileAway) setNewMessagesCount(count => count + incomingWhileAway);
  }, [activeThreadParent, currentGoogleUser, setThreadMessages]);

  const pollEvents = useCallback(async () => {
    if (!spaceLinked || eventPollInFlightRef.current || document.visibilityState !== "visible") return;
    eventPollInFlightRef.current = true;
    try {
      const cursor = eventCursorRef.current ?? new Date(Date.now() - 30_000).toISOString();
      const since = eventPollSinceRef.current ?? new Date(new Date(cursor).getTime() - 1500).toISOString();
      const params = new URLSearchParams({ eventsSince: since });
      if (eventPageTokenRef.current) params.set("eventsPageToken", eventPageTokenRef.current);
      const response = await fetch(endpoint + "?" + params.toString(), { cache: "no-store" });
      const data = await response.json();
      if (!response.ok) {
        if (response.status === 400 && String(data.error ?? "").includes("cursor")) {
          await loadInitial();
          return;
        }
        throw new Error(data.error || "Live updates are temporarily unavailable.");
      }
      applyEvents(Array.isArray(data.events) ? data.events as GoogleChatEvent[] : []);
      if (data.nextPageToken) {
        eventPollSinceRef.current = since;
        eventPageTokenRef.current = data.nextPageToken;
        if (!eventPollCheckedAtRef.current) {
          eventPollCheckedAtRef.current = typeof data.checkedAt === "string" ? data.checkedAt : new Date().toISOString();
        }
      } else {
        eventPollSinceRef.current = null;
        eventPageTokenRef.current = null;
        eventCursorRef.current = eventPollCheckedAtRef.current ??
          (typeof data.checkedAt === "string" ? data.checkedAt : new Date().toISOString());
        eventPollCheckedAtRef.current = null;
      }
      setSyncState("live");
      setLastSyncAt(new Date());
      setError("");
    } finally {
      eventPollInFlightRef.current = false;
    }
  }, [applyEvents, endpoint, loadInitial, spaceLinked]);

  useEffect(() => {
    if (!activeThreadParent?.thread?.name || !spaceLinked) return;
    const refresh = () => {
      if (document.visibilityState !== "visible" || threadPollInFlightRef.current) return;
      threadPollInFlightRef.current = true;
      void loadThreadReplies(activeThreadParent, { quiet: true }).finally(() => {
        threadPollInFlightRef.current = false;
      });
    };
    const timer = window.setInterval(refresh, 5000);
    return () => window.clearInterval(timer);
  }, [activeThreadParent, loadThreadReplies, spaceLinked]);

  useEffect(() => {
    if (!spaceLinked) return;
    let mounted = true;
    let failures = 0;
    const schedule = (delay: number) => {
      if (pollTimerRef.current !== null) window.clearTimeout(pollTimerRef.current);
      pollTimerRef.current = window.setTimeout(() => void runPoll(), delay);
    };
    const runPoll = async () => {
      if (!mounted) return;
      if (document.visibilityState !== "visible") {
        setSyncState("paused");
        schedule(12_000);
        return;
      }
      try {
        await pollEvents();
        failures = 0;
      } catch (reason) {
        failures += 1;
        setSyncState("reconnecting");
        setError(reason instanceof Error ? reason.message : "Trying to reconnect to Google Chat…");
      }
      if (mounted) schedule(failures ? Math.min(5000 * Math.pow(2, failures), 30_000) : 5000);
    };
    const initial = window.setTimeout(() => {
      void loadInitial().then(() => {
        if (mounted) void runPoll();
      }).catch(() => {
        if (mounted) schedule(10_000);
      });
    }, 0);
    const handleVisibility = () => {
      if (document.visibilityState === "visible") {
        if (pollTimerRef.current !== null) window.clearTimeout(pollTimerRef.current);
        void runPoll();
      } else {
        setSyncState("paused");
      }
    };
    document.addEventListener("visibilitychange", handleVisibility);
    return () => {
      mounted = false;
      window.clearTimeout(initial);
      if (pollTimerRef.current !== null) window.clearTimeout(pollTimerRef.current);
      document.removeEventListener("visibilitychange", handleVisibility);
    };
  }, [loadInitial, pollEvents, spaceLinked]);

  useLayoutEffect(() => {
    const thread = threadRef.current;
    if (!thread) return;
    if (prependScrollHeightRef.current !== null) {
      const delta = thread.scrollHeight - prependScrollHeightRef.current;
      thread.scrollTop = prependScrollTopRef.current + delta;
      prependScrollHeightRef.current = null;
      return;
    }
    if (followLatestRef.current) {
      thread.scrollTop = thread.scrollHeight;
    }
  }, [messages]);

  useLayoutEffect(() => {
    const composer = composerRef.current;
    if (!composer) return;
    composer.style.height = "auto";
    composer.style.height = Math.min(composer.scrollHeight, 132) + "px";
  }, [draft]);

  function handleThreadScroll() {
    const thread = threadRef.current;
    if (!thread) return;
    const remaining = thread.scrollHeight - thread.scrollTop - thread.clientHeight;
    followLatestRef.current = remaining < 120;
    if (followLatestRef.current) setNewMessagesCount(0);
  }

  function jumpToLatest() {
    followLatestRef.current = true;
    threadRef.current?.scrollTo({ top: threadRef.current.scrollHeight, behavior: "smooth" });
    setNewMessagesCount(0);
  }

  async function loadOlder() {
    if (!nextPageToken || loadingOlder) return;
    const thread = threadRef.current;
    if (thread) {
      prependScrollHeightRef.current = thread.scrollHeight;
      prependScrollTopRef.current = thread.scrollTop;
    }
    setLoadingOlder(true);
    try {
      const params = new URLSearchParams({ pageToken: nextPageToken });
      const response = await fetch(endpoint + "?" + params.toString(), { cache: "no-store" });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Could not load older Google Chat messages.");
      const older = Array.isArray(data.messages) ? data.messages as GoogleChatMessage[] : [];
      const merged = new Map(older.map(message => [message.name, message]));
      for (const message of messagesRef.current) merged.set(message.name, message);
      setThreadMessages([...merged.values()].sort((left, right) =>
        new Date(left.createTime ?? 0).getTime() - new Date(right.createTime ?? 0).getTime()
      ));
      setNextPageToken(data.nextPageToken ?? null);
    } catch (reason) {
      prependScrollHeightRef.current = null;
      setError(reason instanceof Error ? reason.message : "Could not load older Google Chat messages.");
    } finally {
      setLoadingOlder(false);
    }
  }

  async function openThread(message: GoogleChatMessage) {
    if (!message.thread?.name || message.threadReply) return;
    if (activeThreadParent?.name === message.name) {
      setActiveThreadParent(null);
      setThreadReplies([]);
      setThreadDraft("");
      setThreadNextPageToken(null);
      return;
    }
    setActiveThreadParent(message);
    setThreadReplies([]);
    setThreadDraft("");
    setThreadNextPageToken(null);
    setError("");
    await loadThreadReplies(message);
  }

  async function loadOlderThreadReplies() {
    if (!activeThreadParent || !threadNextPageToken || threadLoading) return;
    await loadThreadReplies(activeThreadParent, { pageToken: threadNextPageToken, append: true });
  }

  async function createThreadReply(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const parent = activeThreadParent;
    const threadName = parent?.thread?.name;
    const text = threadDraft.trim();
    if (!parent || !threadName || !text || busy) return;
    const result = await sendAction("POST", {
      action: "create",
      text,
      threadName,
      parentMessageName: parent.name
    });
    if (result?.message) {
      setThreadReplies(current => {
        const merged = new Map(current.map(message => [message.name, message]));
        merged.set(result.message!.name, result.message!);
        return [...merged.values()].sort((left, right) =>
          new Date(left.createTime ?? 0).getTime() - new Date(right.createTime ?? 0).getTime()
        );
      });
      setThreadDraft("");
      setNotice("Reply sent in the Google Chat thread.");
    }
  }

  async function loadReactions(message: GoogleChatMessage) {
    const key = message.name;
    const nextOpen = !reactionsOpen[key];
    setReactionsOpen(current => ({ ...current, [key]: nextOpen }));
    if (!nextOpen || reactions[key]) return;
    setReactionLoading(current => ({ ...current, [key]: true }));
    try {
      const params = new URLSearchParams({ reactionsFor: message.name });
      const response = await fetch(endpoint + "?" + params.toString(), { cache: "no-store" });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Could not load reactions.");
      setReactions(current => ({ ...current, [key]: Array.isArray(data.reactions) ? data.reactions : [] }));
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not load reactions.");
      setReactionsOpen(current => ({ ...current, [key]: false }));
    } finally {
      setReactionLoading(current => ({ ...current, [key]: false }));
    }
  }

  async function disconnectStudentChat() {
    if (role !== "STUDENT" || !canSendMessages || busy) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const response = await fetch("/api/student/google-chat/connection", {
        method: "DELETE",
        cache: "no-store"
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || "Could not disconnect your Google Chat account.");
      setCanSendMessages(false);
      setMessageManagementPermissionRequired(false);
      setThreadMessages(messagesRef.current.map(message => ({ ...message, canManage: false })));
      setNotice("Your Google Chat account has been disconnected from SAGA.");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not disconnect your Google Chat account.");
    } finally {
      setBusy(false);
    }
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
      if (data.messageManagementPermissionRequired === true) setMessageManagementPermissionRequired(true);
      if (!response.ok) throw new Error(data.error || "The Google Chat action could not be completed.");
      if (method === "DELETE" && body.messageName) {
        const filtered = messagesRef.current.filter(message => message.name !== body.messageName);
        setThreadMessages(filtered);
        setThreadReplies(current => current.filter(message => message.name !== body.messageName));
        if (activeThreadParent?.name === body.messageName) {
          setActiveThreadParent(null);
          setThreadReplies([]);
          setThreadNextPageToken(null);
        }
      } else if (method === "PATCH" && data.message?.name) {
        const updated = messagesRef.current.map(message => message.name === data.message.name ? data.message as GoogleChatMessage : message);
        setThreadMessages(updated);
        setThreadReplies(current => current.map(message => message.name === data.message.name ? data.message as GoogleChatMessage : message));
        if (activeThreadParent?.name === data.message.name) setActiveThreadParent(data.message as GoogleChatMessage);
      }
      if (body.messageName) {
        setReactions(current => {
          const next = { ...current };
          delete next[body.messageName];
          return next;
        });
      }
      return data as { message?: GoogleChatMessage; reaction?: GoogleChatReaction } | null;
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "The Google Chat action could not be completed.");
      return null;
    } finally {
      setBusy(false);
    }
  }

  async function createMessage(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const text = draft.trim();
    if (!text || busy) return;
    const temporaryName = "local-" + optimisticMessagePrefix + "-" + (++optimisticMessageSequenceRef.current);
    const optimisticTime = lastSyncAt?.toISOString() ?? messagesRef.current.at(-1)?.createTime ?? "1970-01-01T00:00:00.000Z";
    const optimistic: GoogleChatMessage = {
      name: temporaryName,
      text,
      createTime: optimisticTime,
      lastUpdateTime: null,
      sender: { name: currentGoogleUser, displayName: "You", type: "HUMAN" },
      thread: null,
      threadReply: false,
      cards: [],
      cardsV2: [],
      attachments: [],
      canManage: false,
      optimistic: true
    };
    setThreadMessages([...messagesRef.current, optimistic]);
    followLatestRef.current = true;
    setDraft("");
    const result = await sendAction("POST", { action: "create", text });
    if (result?.message) {
      const confirmed = messagesRef.current.map(message => message.name === temporaryName ? result.message! : message);
      setThreadMessages(confirmed);
      setNotice("Message sent to Google Chat.");
    } else {
      setThreadMessages(messagesRef.current.filter(message => message.name !== temporaryName));
      setDraft(text);
    }
  }

  async function saveEdit(message: GoogleChatMessage) {
    const text = editDraft.trim();
    if (!text) return;
    const result = await sendAction("PATCH", { messageName: message.name, text });
    if (result?.message) {
      setEditingName("");
      setEditDraft("");
      setNotice("Message updated in Google Chat.");
    }
  }

  async function deleteMessage(message: GoogleChatMessage) {
    if (!window.confirm("Delete this message from Google Chat? This action cannot be undone.")) return;
    const result = await sendAction("DELETE", { action: "delete-message", messageName: message.name });
    if (result) setNotice("Message deleted from Google Chat.");
  }

  async function addReaction(message: GoogleChatMessage, emoji: string) {
    const result = await sendAction("POST", { action: "react", messageName: message.name, emoji });
    if (result?.reaction) {
      setReactions(current => ({ ...current, [message.name]: [...(current[message.name] ?? []), result.reaction!] }));
      setReactionsOpen(current => ({ ...current, [message.name]: true }));
    }
  }

  async function removeReaction(message: GoogleChatMessage, reaction: GoogleChatReaction) {
    const result = await sendAction("DELETE", { action: "delete-reaction", reactionName: reaction.name });
    if (result) {
      setReactions(current => ({ ...current, [message.name]: (current[message.name] ?? []).filter(item => item.name !== reaction.name) }));
    }
  }

  function handleComposerKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      const form = event.currentTarget.form;
      form?.requestSubmit();
    }
  }

  if (!spaceLinked) {
    return <section className="google-chat-shell google-chat-shell-empty">
      <header className="google-chat-thread-header">
        {onBack && <button type="button" className="class-chat-mobile-back" onClick={onBack} aria-label="Back to classes"><ChatIcon name="back"/></button>}
        <div className="google-chat-space-avatar">{initials(classCode)}</div>
        <div className="google-chat-thread-heading">
          <span className="class-chat-subject-code">{classCode}</span>
          <h2>{classTitle}</h2>
          <span className="google-chat-thread-status">Google Chat Space not linked</span>
        </div>
        {onManageSpace && <button type="button" className="btn btn-primary btn-sm" onClick={onManageSpace}>Manage Space</button>}
      </header>
      <div className="google-chat-no-space">
        <div className="google-chat-no-space-icon"><ChatIcon name="users" size={27}/></div>
        <strong>No Google Chat Space linked to this class</strong>
        <span>{role === "TEACHER" ? "Create a dedicated Space or link an existing Google Chat Space to start the class conversation." : "Ask your class teacher to connect the Google Chat Space for this class."}</span>
        {onManageSpace && <button type="button" className="btn btn-primary" onClick={onManageSpace}>Set up Google Chat Space</button>}
      </div>
    </section>;
  }

  const visibleMessages = messages.filter(message =>
    !searchTerm.trim() || (message.sender.displayName + " " + message.text).toLowerCase().includes(searchTerm.trim().toLowerCase())
  );

  return <section className="google-chat-shell" aria-label="Google Chat class conversation">
    <header className="google-chat-thread-header">
      {onBack && <button type="button" className="class-chat-mobile-back" onClick={onBack} aria-label="Back to classes"><ChatIcon name="back"/></button>}
      <div className="google-chat-space-avatar">{initials(spaceName || classCode)}</div>
      <div className="google-chat-thread-heading">
        <span className="class-chat-subject-code">{classCode} · {rosterCount} members</span>
        <h2>{spaceName || classTitle}</h2>
        <span className="google-chat-thread-status">
          <span className={"google-chat-live-dot " + (syncState === "live" ? "is-live" : "")}/>
          {syncState === "live" ? "Live · updates automatically" : syncState === "paused" ? "Paused while this tab is hidden" : syncState === "reconnecting" ? "Reconnecting to Google Chat…" : "Connecting to Google Chat…"}
          {lastSyncAt && syncState === "live" ? " · synced " + lastSyncAt.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }) : ""}
        </span>
      </div>
      <div className="google-chat-thread-actions">
        <button type="button" className={"google-chat-icon-button" + (searchOpen ? " active" : "")} onClick={() => { setSearchOpen(value => !value); setSearchTerm(""); }} aria-label="Search this conversation" title="Search conversation"><ChatIcon name="search"/></button>
        <button type="button" className={"google-chat-icon-button" + (detailsOpen ? " active" : "")} onClick={() => setDetailsOpen(value => !value)} aria-label="Conversation information" title="Conversation information"><ChatIcon name="info"/></button>
        {spaceUri && <a className="google-chat-icon-button" href={spaceUri} target="_blank" rel="noopener noreferrer" aria-label="Open in Google Chat" title="Open in Google Chat"><ChatIcon name="external"/></a>}
        {onManageSpace && <button type="button" className="btn btn-outline-primary btn-sm google-chat-manage-action" onClick={onManageSpace}><ChatIcon name="users" size={15}/> Manage</button>}
      </div>
    </header>

    {searchOpen && <div className="google-chat-search-row">
      <ChatIcon name="search" size={16}/>
      <input autoFocus value={searchTerm} onChange={event => setSearchTerm(event.target.value)} placeholder="Search messages in this Space…" aria-label="Search messages"/>
      <button type="button" onClick={() => { setSearchTerm(""); setSearchOpen(false); }} aria-label="Close search"><ChatIcon name="close" size={15}/></button>
    </div>}

    {detailsOpen && <div className="google-chat-space-details">
      <strong>{spaceName || classTitle}</strong>
      <span>{classCode} · {classTitle}</span>
      <span>{rosterCount} enrolled students · {membershipStatus === "JOINED" ? "Your Google account is a joined member" : "Membership is checked when the thread connects"}</span>
      <small>Messages are read from Google Chat and are not copied into SAGA message records.</small>
    </div>}

    {error && <div className="google-chat-inline-error" role="alert">{error}{role === "TEACHER" && error.includes("Reconnect Google Chat") && <form action="/api/teacher/google-chat/connect" method="get"><input type="hidden" name="returnTo" value="/dashboard"/><button type="submit" className="google-chat-reconnect-link">Reconnect Google Chat</button></form>}{role === "STUDENT" && /reconnect your (own )?Google Chat account/i.test(error) && <form action="/api/student/google-chat/connect" method="get"><input type="hidden" name="returnTo" value="/dashboard"/><button type="submit" className="google-chat-reconnect-link">Reconnect Google Chat</button></form>}</div>}
    {notice && <div className="google-chat-inline-notice" role="status">{notice}</div>}
    {messageManagementPermissionRequired && <div className="google-chat-inline-notice" role="note">
      <strong>Optional message editing and deletion.</strong> Sending text messages and replying in threads do not require this additional permission. To edit or delete only messages sent by your own connected Google account, you can separately authorize Google&apos;s broader <code>chat.messages</code> scope.
      <form action={role === "TEACHER" ? "/api/teacher/google-chat/connect" : "/api/student/google-chat/connect"} method="get">
        <input type="hidden" name="returnTo" value="/dashboard"/>
        <input type="hidden" name="manageMessages" value="1"/>
        <button type="submit" className="google-chat-reconnect-link">Enable edit and delete for my own messages</button>
      </form>
    </div>}
    {threadingEnabled === false && <div className="google-chat-inline-notice" role="note">
      This Google Chat Space does not expose native message threads. Replying to a specific message inside SAGA is unavailable for this Space; use a threaded class Space to enable grouped replies.
    </div>}

    <div className="visually-hidden" role="status" aria-live="polite">{announcement}</div>
    <div className="google-chat-thread" ref={threadRef} onScroll={handleThreadScroll} aria-busy={loading}>
      {nextPageToken && <div className="google-chat-older-wrap">
        <button type="button" className="google-chat-load-older" onClick={() => void loadOlder()} disabled={loadingOlder}>
          {loadingOlder ? "Loading older messages…" : "Load older messages"}
        </button>
      </div>}
      {loading && messages.length === 0 && <div className="google-chat-feed-state">Loading messages from Google Chat…</div>}
      {!loading && messages.length === 0 && !error && <div className="google-chat-first-message">
        <div className="google-chat-no-space-icon"><ChatIcon name="chat" size={25}/></div>
        <strong>This Space is ready for conversation</strong>
        <span>New messages from Google Chat will appear here automatically.</span>
      </div>}
      {visibleMessages.map((message, index) => {
        const previous = visibleMessages[index - 1];
        const grouped = groupedWith(previous, message);
        const showDate = !previous || dateKey(previous.createTime) !== dateKey(message.createTime);
        const outgoing = Boolean(currentGoogleUser && message.sender.name === currentGoogleUser);
        const senderName = outgoing ? "You" : (message.sender.displayName || "Google Chat member");
        return <div className="google-chat-message-unit" key={message.name}>
          {showDate && <div className="google-chat-date-divider"><span>{dateDivider(message.createTime)}</span></div>}
          <article className={"google-chat-message-row " + (outgoing ? "is-outgoing" : "is-incoming") + (grouped ? " is-grouped" : "") + (message.optimistic ? " is-optimistic" : "")}>
            {!grouped
              ? <div className={"google-chat-sender-avatar " + (outgoing ? "is-outgoing" : "")} aria-hidden="true">{initials(senderName)}</div>
              : <span className="google-chat-avatar-spacer" aria-hidden="true"/>}
            <div className="google-chat-message-column">
              {!grouped && <div className={"google-chat-sender-name " + (outgoing ? "is-outgoing" : "")}>{senderName}</div>}
              <div className="google-chat-message-bubble">
                {editingName === message.name ? <div className="google-chat-edit-message">
                  <textarea value={editDraft} onChange={event => setEditDraft(event.target.value)} maxLength={4000} rows={3} aria-label="Edit Google Chat message"/>
                  <div>
                    <button type="button" className="btn btn-outline-secondary btn-sm" onClick={() => setEditingName("")} disabled={busy}>Cancel</button>
                    <button type="button" className="btn btn-primary btn-sm" onClick={() => void saveEdit(message)} disabled={busy || !editDraft.trim()}>Save changes</button>
                  </div>
                </div> : message.text && <p className="google-chat-message-text">{message.text}</p>}
                {[...message.cardsV2, ...message.cards].map((card, cardIndex) => <GoogleCardPreview value={card} key={cardIndex}/>)}
                {message.attachments.map((attachment, attachmentIndex) => <div className="google-chat-message-attachment" key={attachment.name ?? attachmentIndex}>📎 {attachment.contentName}</div>)}
                {message.thread && <small className="google-chat-thread-label">Threaded conversation</small>}
                <div className="google-chat-message-foot">
                  <time>{messageTime(message.createTime, message.lastUpdateTime)}</time>
                  {outgoing && <span className="google-chat-sent-state">{message.optimistic ? "Sending…" : "Sent"}</span>}
                  {message.canManage && !message.optimistic && <div className="google-chat-message-actions">
                    {message.text && <button type="button" onClick={() => { setEditingName(message.name); setEditDraft(message.text); }} disabled={busy || editingName === message.name}>Edit</button>}
                    <button type="button" onClick={() => void deleteMessage(message)} disabled={busy}>Delete</button>
                  </div>}
                </div>
              </div>
              <div className={"google-chat-reactions-row " + (outgoing ? "is-outgoing" : "")}>
                {threadingEnabled && message.thread?.name && !message.threadReply && <button
                  type="button"
                  className="google-chat-reply-toggle"
                  onClick={() => void openThread(message)}
                  aria-expanded={activeThreadParent?.name === message.name}
                >
                  {activeThreadParent?.name === message.name ? "Hide replies" : "Reply"}
                </button>}
                <button type="button" className="google-chat-reaction-toggle" onClick={() => void loadReactions(message)} disabled={reactionLoading[message.name]}>
                  {reactionLoading[message.name] ? "Loading…" : reactionsOpen[message.name] ? "Hide reactions" : "Reactions"}
                </button>
                {role === "TEACHER" && QUICK_REACTIONS.slice(0, 3).map(emoji => <button type="button" className="google-chat-quick-reaction" key={emoji} onClick={() => void addReaction(message, emoji)} disabled={busy} aria-label={"React with " + emoji}>{emoji}</button>)}
              </div>
              {reactionsOpen[message.name] && <div className={"google-chat-reaction-list " + (outgoing ? "is-outgoing" : "")}>
                {reactionLoading[message.name] && <span>Loading reactions…</span>}
                {(reactions[message.name] ?? []).map(reaction => {
                  const own = role === "TEACHER" && reaction.ownedByCurrentUser;
                  return <button type="button" key={reaction.name} className={own ? "is-own-reaction" : ""} disabled={!own || busy} title={own ? "Remove your reaction" : (reaction.user.displayName || "Google Chat member")} onClick={() => void removeReaction(message, reaction)}>
                    {reaction.emoji} <small>{reaction.user.displayName || (own ? "You" : "Member")}</small>
                  </button>;
                })}
                {(reactions[message.name] ?? []).length === 0 && !reactionLoading[message.name] && <small>No reactions yet.</small>}
              </div>}
            </div>
          </article>
          {activeThreadParent?.name === message.name && <section className="google-chat-inline-thread" aria-label={"Replies to " + (message.sender.displayName || "message")}>
            <header className="google-chat-inline-thread-header">
              <div>
                <strong>Thread replies</strong>
                <small>Responses stay grouped under this message.</small>
              </div>
              <button type="button" onClick={() => {
                setActiveThreadParent(null);
                setThreadReplies([]);
                setThreadDraft("");
                setThreadNextPageToken(null);
              }} aria-label="Close thread">×</button>
            </header>
            <div className="google-chat-inline-thread-replies" aria-live="polite">
              {threadLoading && threadReplies.length === 0 && <p className="google-chat-thread-empty">Loading replies…</p>}
              {!threadLoading && threadReplies.length === 0 && <p className="google-chat-thread-empty">No replies yet. Start the discussion below.</p>}
              {threadReplies.map(threadReply => {
                const replyOutgoing = Boolean(currentGoogleUser && threadReply.sender.name === currentGoogleUser);
                return <article className={"google-chat-inline-reply " + (replyOutgoing ? "is-outgoing" : "")} key={threadReply.name}>
                  <div className="google-chat-inline-reply-meta">
                    <strong>{replyOutgoing ? "You" : (threadReply.sender.displayName || "Google Chat member")}</strong>
                    <time>{messageTime(threadReply.createTime, threadReply.lastUpdateTime)}</time>
                  </div>
                  {editingName === threadReply.name ? <div className="google-chat-edit-message">
                    <textarea value={editDraft} onChange={event => setEditDraft(event.target.value)} maxLength={4000} rows={2} aria-label="Edit thread reply"/>
                    <div>
                      <button type="button" className="btn btn-outline-secondary btn-sm" onClick={() => setEditingName("")} disabled={busy}>Cancel</button>
                      <button type="button" className="btn btn-primary btn-sm" onClick={() => void saveEdit(threadReply)} disabled={busy || !editDraft.trim()}>Save changes</button>
                    </div>
                  </div> : <p>{threadReply.text}</p>}
                  {threadReply.canManage && !threadReply.optimistic && <div className="google-chat-inline-reply-actions">
                    {threadReply.text && <button type="button" onClick={() => { setEditingName(threadReply.name); setEditDraft(threadReply.text); }} disabled={busy || editingName === threadReply.name}>Edit</button>}
                    <button type="button" onClick={() => void deleteMessage(threadReply)} disabled={busy}>Delete</button>
                  </div>}
                </article>;
              })}
              {threadNextPageToken && <button type="button" className="google-chat-load-older" onClick={() => void loadOlderThreadReplies()} disabled={threadLoading}>
                {threadLoading ? "Loading…" : "Load older replies"}
              </button>}
            </div>
            {canSendMessages ? <form className="google-chat-thread-reply-composer" onSubmit={createThreadReply}>
              <textarea
                value={threadDraft}
                onChange={event => setThreadDraft(event.target.value)}
                maxLength={4000}
                rows={2}
                placeholder="Reply in this thread…"
                aria-label="Reply in this Google Chat thread"
                disabled={busy || syncState !== "live"}
              />
              <button type="submit" className="google-chat-send-button" disabled={busy || syncState !== "live" || !threadDraft.trim()} aria-label="Send thread reply">Send</button>
            </form> : <p className="google-chat-thread-connect-note">Connect your own Google Chat account to reply directly from SAGA.</p>}
          </section>}
        </div>;
      })}
      <div className="google-chat-thread-bottom"/>
    </div>

    {newMessagesCount > 0 && <button type="button" className="google-chat-new-messages" onClick={jumpToLatest}>
      {newMessagesCount} new {newMessagesCount === 1 ? "message" : "messages"} · Jump to latest
    </button>}

    {role === "STUDENT" && canSendMessages && <div className="google-chat-student-composer google-chat-student-connection-status">
      <span><strong>Google Chat connected.</strong> Messages you send here use your own Google account.</span>
      <button type="button" onClick={() => void disconnectStudentChat()} disabled={busy}>Disconnect</button>
    </div>}
    {canSendMessages ? <form className="google-chat-composer" onSubmit={createMessage} aria-label="Send a Google Chat message">
      {emojiOpen && <div className="google-chat-emoji-picker" aria-label="Choose an emoji">
        {QUICK_EMOJIS.map(emoji => <button type="button" key={emoji} onClick={() => { setDraft(current => current + emoji); setEmojiOpen(false); composerRef.current?.focus(); }}>{emoji}</button>)}
      </div>}
      <button type="button" className={"google-chat-composer-tool" + (emojiOpen ? " active" : "")} onClick={() => setEmojiOpen(value => !value)} aria-label="Insert emoji" title="Insert emoji"><ChatIcon name="emoji"/></button>
      <textarea
        ref={composerRef}
        value={draft}
        onChange={event => setDraft(event.target.value)}
        onKeyDown={handleComposerKeyDown}
        rows={1}
        maxLength={4000}
        placeholder="Write a message…"
        aria-label="Write a message to this Google Chat Space"
        disabled={busy || syncState !== "live"}
      />
      {spaceUri && <a className="google-chat-composer-tool" href={spaceUri} target="_blank" rel="noopener noreferrer" aria-label="Open Google Chat to attach files or record media" title="Attach files or record media in Google Chat"><ChatIcon name="attachment"/></a>}
      <button type="submit" className="google-chat-send-button" disabled={busy || syncState !== "live" || !draft.trim()} aria-label="Send message" title="Send message">
        <ChatIcon name="send" size={18}/>
      </button>
    </form> : <div className="google-chat-student-composer">
      <span>Connect the Google account that matches your verified SAGA email to send, edit, and delete your own messages directly in SAGA.</span>
      <form action="/api/student/google-chat/connect" method="get">
        <input type="hidden" name="returnTo" value="/dashboard"/>
        <button type="submit" className="btn btn-primary btn-sm">Connect Google Chat account</button>
      </form>
      {spaceUri && <a href={spaceUri} target="_blank" rel="noopener noreferrer">Open Google Chat <ChatIcon name="external" size={14}/></a>}
    </div>}

    <p className="google-chat-feed-disclaimer">The selected conversation checks Google Chat events automatically. The Class Chats inbox also monitors every other linked class Space in the selected academic period, even when it is not open. Typing and peer read receipts are not exposed by this integration. File uploads and voice/media recording open in Google Chat. Existing cards remain read-only previews.</p>
  </section>;
}
