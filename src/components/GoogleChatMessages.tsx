"use client";

import { useEffect, useState, type FormEvent } from "react";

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

type StudentConnection = { connected: boolean; reconnectRequired?: boolean; connection?: { googleEmail: string } | null };

function initials(value: string) {
  const parts = value.trim().split(/\s+/).filter(Boolean);
  return (parts.length > 1 ? parts[0][0] + parts[parts.length - 1][0] : (parts[0] ?? "GC").slice(0, 2)).toUpperCase();
}

export default function GoogleChatMessages({
  subjectId, role, spaceLinked, spaceUri, spaceName, classCode, classTitle, rosterCount,
  membershipStatus, onManageSpace, onBack
}: Props) {
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [disconnecting, setDisconnecting] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [studentConnection, setStudentConnection] = useState<StudentConnection | null>(null);

  useEffect(() => {
    if (role !== "STUDENT") return;
    const controller = new AbortController();
    void fetch("/api/student/google-chat/connection", { cache: "no-store", signal: controller.signal })
      .then(async response => {
        const data = await response.json().catch(() => ({})) as StudentConnection;
        if (!response.ok) throw new Error("Could not check your Google Chat connection.");
        if (!controller.signal.aborted) setStudentConnection(data);
      })
      .catch(() => {
        if (!controller.signal.aborted) setStudentConnection({ connected: false });
      });
    return () => controller.abort();
  }, [role]);

  useEffect(() => {
    const url = new URL(window.location.href);
    const status = url.searchParams.get("studentGoogleChat");
    if (!status) return;

    const message = status === "connected"
      ? "Your Google account is connected for sending text messages."
      : "Google Chat could not be connected. Use the same verified email as your SAGA student account.";
    url.searchParams.delete("studentGoogleChat");
    url.searchParams.delete("reason");
    window.history.replaceState(window.history.state, "", url.toString());

    const noticeTimer = window.setTimeout(() => setNotice(message), 0);
    return () => window.clearTimeout(noticeTimer);
  }, []);

  async function disconnectStudentGoogleAccount() {
    if (role !== "STUDENT" || disconnecting) return;
    const confirmed = window.confirm(
      "Disconnect your Google Chat account from SAGA? SAGA will delete the stored Google OAuth tokens. This will not remove you from the Google Chat Space or delete existing messages."
    );
    if (!confirmed) return;
    setDisconnecting(true);
    setError("");
    setNotice("");
    try {
      const response = await fetch("/api/student/google-chat/connection", {
        method: "DELETE",
        cache: "no-store"
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || "Could not disconnect your Google Chat account.");
      setStudentConnection({ connected: false });
      setNotice("Google account disconnected. SAGA removed its stored student OAuth tokens; your Google Chat membership and existing messages remain in Google Chat.");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not disconnect your Google Chat account.");
    } finally {
      setDisconnecting(false);
    }
  }

  async function sendMessage(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const text = draft.trim();
    if (!text || busy || !spaceLinked) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const response = await fetch("/api/class-chats/" + encodeURIComponent(subjectId) + "/google-messages", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text }),
        cache: "no-store"
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || "Could not send the Google Chat message.");
      setDraft("");
      setNotice("Message sent to the linked Google Chat Space. Open Google Chat to view the conversation and replies.");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not send the Google Chat message.");
    } finally {
      setBusy(false);
    }
  }

  const connectHref = "/api/student/google-chat/connect?returnTo=" + encodeURIComponent(
    typeof window === "undefined" ? "/dashboard" : window.location.pathname + window.location.search
  );
  const teacherReconnectHref = "/api/teacher/google-chat/connect?returnTo=" + encodeURIComponent(
    typeof window === "undefined" ? "/dashboard" : window.location.pathname + window.location.search
  );

  if (!spaceLinked) {
    return <section className="google-chat-shell google-chat-shell-empty" aria-label="Google Chat class Space">
      <header className="google-chat-thread-header">
        {onBack && <button type="button" className="class-chat-mobile-back" onClick={onBack} aria-label="Back to classes">‹</button>}
        <div className="google-chat-space-avatar">{initials(classCode)}</div>
        <div className="google-chat-thread-heading">
          <span className="class-chat-subject-code">{classCode}</span>
          <h2>{classTitle}</h2>
          <span className="google-chat-thread-status">Google Chat Space not linked</span>
        </div>
        {onManageSpace && <button type="button" className="btn btn-primary btn-sm" onClick={onManageSpace}>Manage Space</button>}
      </header>
      <div className="google-chat-no-space">
        <div className="google-chat-no-space-icon">◎</div>
        <strong>No Google Chat Space linked to this class</strong>
        <span>{role === "TEACHER" ? "Create a dedicated Space or link an existing Google Chat Space for this class." : "Ask your class teacher to connect the Google Chat Space for this class."}</span>
        {onManageSpace && <button type="button" className="btn btn-primary" onClick={onManageSpace}>Set up Google Chat Space</button>}
      </div>
    </section>;
  }

  return <section className="google-chat-shell" aria-label="Google Chat class message sender">
    <header className="google-chat-thread-header">
      {onBack && <button type="button" className="class-chat-mobile-back" onClick={onBack} aria-label="Back to classes">‹</button>}
      <div className="google-chat-space-avatar">{initials(spaceName || classCode)}</div>
      <div className="google-chat-thread-heading">
        <span className="class-chat-subject-code">{classCode} · {rosterCount} enrolled</span>
        <h2>{spaceName || classTitle}</h2>
        <span className="google-chat-thread-status">Connected class Space · sending enabled</span>
      </div>
      <div className="google-chat-thread-actions">
        {spaceUri && <a className="google-chat-icon-button" href={spaceUri} target="_blank" rel="noopener noreferrer" aria-label="Open in Google Chat" title="Open in Google Chat">↗</a>}
        {onManageSpace && <button type="button" className="btn btn-outline-primary btn-sm google-chat-manage-action" onClick={onManageSpace}>Manage</button>}
      </div>
    </header>

    <div className="google-chat-space-details">
      <strong>Google Chat is send-only inside SAGA</strong>
      <span>The approved permissions let SAGA create text messages, but do not allow it to read conversation history, message events, or reactions.</span>
      <span>{membershipStatus === "JOINED" ? "Your Google account is a joined member of this Space." : "Google Chat membership is checked before sending."}</span>
      {spaceUri && <a href={spaceUri} target="_blank" rel="noopener noreferrer">Open the full conversation in Google Chat ↗</a>}
    </div>

    {role === "STUDENT" && studentConnection?.connected && <div className="google-chat-inline-notice google-chat-connection-status" role="status">
      <span>Connected as {studentConnection.connection?.googleEmail || "your verified Google account"}.</span>
      <button type="button" className="btn btn-outline-secondary btn-sm" onClick={() => void disconnectStudentGoogleAccount()} disabled={disconnecting}>
        {disconnecting ? "Disconnecting…" : "Disconnect Google Chat"}
      </button>
    </div>}
    {role === "STUDENT" && studentConnection && !studentConnection.connected && <div className="google-chat-inline-notice" role="note">
      {studentConnection.reconnectRequired
        ? "Reconnect your Google account to replace the older message permission with the approved message-creation permission."
        : "Connect your own verified Google account to send messages from SAGA."}
      {" "}<a href={connectHref}>Connect Google Chat</a>
    </div>}
    {error && <div className="google-chat-inline-error" role="alert">
      {error}
      {role === "TEACHER" && /connect|reconnect/i.test(error) && <>{" "}<a href={teacherReconnectHref}>Reconnect Google Chat</a></>}
      {role === "STUDENT" && /connect|reconnect/i.test(error) && <>{" "}<a href={connectHref}>Connect Google Chat</a></>}
    </div>}
    {notice && <div className="google-chat-inline-notice" role="status">{notice}</div>}

    <div className="google-chat-thread google-chat-send-only-state">
      <div className="google-chat-first-message">
        <div className="google-chat-no-space-icon">↗</div>
        <strong>Conversation history opens in Google Chat</strong>
        <span>SAGA does not request permission to read messages. Messages sent here are delivered to the linked Space; use Google Chat to read messages, reply in threads, and manage reactions.</span>
        {spaceUri && <a className="btn btn-outline-primary" href={spaceUri} target="_blank" rel="noopener noreferrer">Open Google Chat</a>}
      </div>
    </div>

    <form className="google-chat-composer" onSubmit={sendMessage}>
      <textarea
        value={draft}
        onChange={event => setDraft(event.target.value)}
        maxLength={4000}
        rows={3}
        placeholder="Write a text message…"
        aria-label="Message text"
        disabled={busy || (role === "STUDENT" && studentConnection?.connected !== true)}
      />
      <div className="google-chat-composer-actions">
        <span>{draft.length}/4000 · Text messages only</span>
        <button type="submit" className="btn btn-primary" disabled={busy || !draft.trim() || (role === "STUDENT" && studentConnection?.connected === false)}>
          {busy ? "Sending…" : "Send message"}
        </button>
      </div>
    </form>
  </section>;
}
