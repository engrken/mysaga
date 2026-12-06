"use client";
import FeedbackDialog from "./FeedbackDialog";

import { useCallback, useEffect, useState } from "react";

type Connection = { connected: boolean; connection: { googleEmail: string } | null; messageScopeGranted?: boolean };
type Space = { spaceName: string; displayName: string; externalUserAllowed: boolean } | null;
type SpaceOption = { name: string; displayName: string; externalUserAllowed: boolean };

export default function GoogleChatControls({ subjectId, onSpaceChanged }: { subjectId: string; onSpaceChanged?: () => void }) {
  const [connection, setConnection] = useState<Connection | null>(null);
  const [space, setSpace] = useState<Space>(null);
  const [spaceInaccessible, setSpaceInaccessible] = useState(false);
  const [spaces, setSpaces] = useState<SpaceOption[]>([]);
  const [selectedSpaceName, setSelectedSpaceName] = useState("");
  const [announcement, setAnnouncement] = useState("");
  const [busy, setBusy] = useState(false);
  const [spacesLoading, setSpacesLoading] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  const loadSpaces = useCallback(async () => {
    setSpacesLoading(true);
    try {
      const response = await fetch("/api/teacher/google-chat/spaces", { cache: "no-store" });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Could not list Google Chat Spaces.");
      const nextSpaces = Array.isArray(data.spaces) ? data.spaces : [];
      setSpaces(nextSpaces);
      return nextSpaces;
    } finally {
      setSpacesLoading(false);
    }
  }, []);

  const refreshSpaceStatus = useCallback(async (notify = false) => {
    const response = await fetch(
      `/api/teacher/google-chat/subjects/${encodeURIComponent(subjectId)}/space`,
      { cache: "no-store" }
    );
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || "Could not verify the linked Google Chat Space.");
    setSpace(data.space ?? null);
    setSpaceInaccessible(data.inaccessible === true);
    onSpaceChanged?.();
    if (data.inaccessible) {
      setError("");
      setMessage(data.error || "This Google account can no longer access the linked Space. You can explicitly replace the SAGA link.");
    } else if (data.deleted) {
      setError("");
      setMessage("The linked Google Chat Space was deleted or is no longer available. SAGA removed the stale link; create or link a replacement Space to resume member sync.");
    } else if (notify && data.space) {
      setError("");
      setMessage("The linked Google Chat Space is still available in Google Chat.");
    }
  }, [subjectId, onSpaceChanged]);

  const refresh = useCallback(async () => {
    const [connectionResponse, spaceResponse] = await Promise.all([
      fetch("/api/teacher/google-chat/connection", { cache: "no-store" }),
      fetch(`/api/teacher/google-chat/subjects/${encodeURIComponent(subjectId)}/space`, { cache: "no-store" })
    ]);
    if (connectionResponse.ok) {
      const connectionData = await connectionResponse.json() as Connection;
      setConnection(connectionData);
      if (connectionData.connected) {
        try { await loadSpaces(); }
        catch (e) { setError(e instanceof Error ? e.message : "Could not list Google Chat Spaces."); }
      } else {
        setSpaces([]);
      }
    }
    if (spaceResponse.ok) {
      const spaceData = await spaceResponse.json();
      setSpace(spaceData.space ?? null);
      setSpaceInaccessible(spaceData.inaccessible === true);
      if (spaceData.inaccessible) {
        setMessage(spaceData.error || "This Google account can no longer access the linked Space. You can explicitly replace the SAGA link.");
      } else if (spaceData.deleted) {
        setMessage("The linked Google Chat Space was deleted or is no longer available. SAGA removed the stale link; create or link a replacement Space to resume member sync.");
      }
    }
  }, [subjectId, loadSpaces]);

  useEffect(() => {
    const initialLoad = window.setTimeout(() => {
      void refresh().catch(error => {
        setError(error instanceof Error ? error.message : "Could not load the Google Chat connection.");
      });
    }, 0);
    const checkSpace = () => {
      if (document.visibilityState === "visible") void refreshSpaceStatus().catch(() => undefined);
    };
    const interval = window.setInterval(checkSpace, 30_000);
    window.addEventListener("focus", checkSpace);
    document.addEventListener("visibilitychange", checkSpace);
    return () => {
      window.clearTimeout(initialLoad);
      window.clearInterval(interval);
      window.removeEventListener("focus", checkSpace);
      document.removeEventListener("visibilitychange", checkSpace);
    };
  }, [refresh, refreshSpaceStatus]);

  function connectGoogleAccount() {
    const returnTo = window.location.pathname + window.location.search;
    const url = new URL("/api/teacher/google-chat/connect", window.location.origin);
    url.searchParams.set("returnTo", returnTo);
    window.location.assign(url.toString());
  }

  async function createSpace() {
    setBusy(true); setError(""); setMessage("");
    try {
      const requestCreate = async (replaceInaccessibleSpace: boolean) => {
        const response = await fetch(`/api/teacher/google-chat/subjects/${encodeURIComponent(subjectId)}/space`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(replaceInaccessibleSpace ? { replaceInaccessibleSpace: true } : {})
        });
        return { response, data: await response.json() };
      };

      let result = await requestCreate(false);
      if (!result.response.ok && result.data.replacementConfirmationRequired) {
        const confirmed = window.confirm(
          "Google Chat has denied this account access to the Space currently linked to this class. The old Space may still exist, or this account may no longer be a member.\n\nReplace the saved SAGA class link and create a new Space? This does NOT delete the old Google Chat Space or remove its participants. SAGA will reset its membership tracking so the class roster can be synced to the new Space."
        );
        if (!confirmed) {
          setMessage("No changes were made. The existing SAGA link was kept.");
          return;
        }
        result = await requestCreate(true);
      }

      if (!result.response.ok) throw new Error(result.data.error || "Could not create the class Space.");
      setSpace(result.data.space);
      setSpaceInaccessible(false);
      onSpaceChanged?.();
      setMessage("Google Chat Space created and linked to this class. Sync class members to invite the current roster.");
    } catch (e) { setError(e instanceof Error ? e.message : "Could not create the class Space."); }
    finally { setBusy(false); }
  }

  async function linkExistingSpace() {
    setBusy(true); setError(""); setMessage("");
    try {
      const response = await fetch(`/api/teacher/google-chat/subjects/${encodeURIComponent(subjectId)}/space`, {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ spaceName: selectedSpaceName })
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Could not link this Space.");
      setSpace(data.space);
      onSpaceChanged?.();
      setMessage("Existing Google Chat Space linked to this class.");
    } catch (e) { setError(e instanceof Error ? e.message : "Could not link this Space."); }
    finally { setBusy(false); }
  }

  async function sendAnnouncement() {
    setBusy(true); setError(""); setMessage("");
    try {
      const response = await fetch(`/api/teacher/google-chat/subjects/${encodeURIComponent(subjectId)}/announcements`, {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ text: announcement })
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Could not send the announcement.");
      setAnnouncement("");
      setMessage("Announcement sent to the linked Google Chat Space.");
    } catch (e) { setError(e instanceof Error ? e.message : "Could not send the announcement."); }
    finally { setBusy(false); }
  }

  async function syncMembers() {
    setBusy(true); setError(""); setMessage("");
    try {
      const response = await fetch(`/api/teacher/google-chat/subjects/${encodeURIComponent(subjectId)}/sync`, { method: "POST" });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Could not sync class members.");
      if (data.spaceDeleted) {
        setSpace(null);
        setMessage("The linked Google Chat Space was deleted or is no longer available. SAGA removed the stale link; create or link a replacement Space to resume member sync.");
        return;
      }
      setMessage(`Sync processed ${data.processed}: ${data.synced} added or already present; ${data.failed} failed; ${data.remaining} remaining.`);
    } catch (e) { setError(e instanceof Error ? e.message : "Could not sync class members."); }
    finally { setBusy(false); }
  }

  async function refreshSpaces() {
    setBusy(true); setError(""); setMessage("");
    try {
      const available = await loadSpaces();
      setMessage(`Found ${available.length} Google Chat Space${available.length === 1 ? "" : "s"} available to link.`);
    } catch (e) { setError(e instanceof Error ? e.message : "Could not list Google Chat Spaces."); }
    finally { setBusy(false); }
  }

  async function disconnectGoogleAccount() {
    if (!window.confirm("Disconnect this shared Google account from SAGA for all your classes? Existing Google Chat Spaces and memberships will remain in Google Chat.")) return;
    setBusy(true); setError(""); setMessage("");
    try {
      const response = await fetch("/api/teacher/google-chat/connection", { method: "DELETE" });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Could not disconnect Google.");
      setConnection({ connected: false, connection: null });
      setSpaces([]);
      onSpaceChanged?.();
      setMessage("Google account disconnected. SAGA removed its stored connection tokens; existing Spaces and memberships remain in Google Chat.");
    } catch (e) { setError(e instanceof Error ? e.message : "Could not disconnect Google."); }
    finally { setBusy(false); }
  }

  return <section className="surface class-chat-google-controls" aria-label="Google Chat class integration">
    <div className="section-heading class-chat-google-controls-heading">
      <div>
        <span className="eyebrow">LINKED CLASS SPACE</span>
        <h2>Google Chat</h2>
        <p className="muted">Manage the external Space, keep class membership aligned, and send announcements. SAGA conversations remain separate from Google Chat.</p>
      </div>
      {space && <span className={`badge ${spaceInaccessible ? "text-bg-warning" : "text-bg-success"}`}>{spaceInaccessible ? "Access unavailable" : "Space linked"}</span>}
    </div>

    <details className="class-chat-permissions">
      <summary>Google Chat permissions used by SAGA</summary>
      <div className="class-chat-permissions-content">
        <p>These permissions support the class Space management features currently available in SAGA:</p>
        <ul>
          <li><code>chat.spaces.readonly</code> lists available Spaces so you can link an existing class Space.</li>
          <li><code>chat.spaces.create</code> creates a new dedicated Space for this class.</li>
          <li><code>chat.memberships</code> invites enrolled students and removes their class membership when they leave the class.</li>
          <li><code>chat.messages</code> loads messages, visible card content and reactions from the linked class Space, sends text messages, updates or deletes messages sent by this connected account, and adds, lists or removes reactions made by this account. Existing card payloads are displayed read-only. SAGA does not use Google&apos;s separate Developer Preview for user-authored cards, and asynchronous card replacement requires Chat app authentication.</li>
        </ul>
      </div>
    </details>

    {!connection?.connected ? <div className="class-chat-google-account-row">
      <div className="class-chat-google-account-copy">
        <span className="eyebrow">GOOGLE ACCOUNT</span>
        <strong>Not connected</strong>
        <small>Connect a Google account to manage the linked class Space.</small>
      </div>
      <button type="button" className="btn btn-outline-primary" onClick={connectGoogleAccount}>Connect Google account</button>
    </div> : <div className="class-chat-google-account-row is-connected">
      <div className="class-chat-google-account-copy">
        <span className="eyebrow">CONNECTED GOOGLE ACCOUNT</span>
        <strong>{connection.connection?.googleEmail || "Google account connected"}</strong>
        <small>This account is shared across your linked class Spaces.</small>
      </div>
      <div className="class-chat-google-account-actions">
        <button type="button" className="btn btn-outline-secondary btn-sm" onClick={connectGoogleAccount}>Reconnect Google account</button>
        <button type="button" className="btn btn-outline-danger btn-sm" title="Disconnect the shared Google Chat connection for all your classes." onClick={() => void disconnectGoogleAccount()} disabled={busy}>Disconnect account</button>
      </div>
    </div>}

    {connection?.connected && connection.messageScopeGranted === false && <p className="class-chat-google-notice is-warning">Reconnect this Google account and approve the <code>chat.messages</code> permission to enable the linked Google Chat message feed, message controls, and reactions. Existing Spaces and memberships will be preserved.</p>}

    {connection?.connected && <div className="class-chat-google-space-row">
      <div className="class-chat-google-space-summary">
        <span className={`class-chat-google-space-state ${space ? (spaceInaccessible ? "is-warning" : "is-linked") : "is-unlinked"}`}>
          {space ? (spaceInaccessible ? "SPACE ACCESS UNAVAILABLE" : "LINKED CLASS SPACE") : "NO SPACE LINKED"}
        </span>
        <strong>{space?.displayName || "Create or link a Google Chat Space"}</strong>
        <p>{space
          ? "This Google Chat Space is associated with the selected SAGA class."
          : "Create a dedicated Space or link one that you already manage."}</p>
      </div>
      <div className="class-chat-google-space-actions">
        {space ? <>
          <button type="button" className="btn btn-outline-secondary btn-sm" onClick={() => {
            setBusy(true); setError(""); setMessage("");
            void refreshSpaceStatus(true).catch(e => setError(e instanceof Error ? e.message : "Could not verify the linked Google Chat Space."))
              .finally(() => setBusy(false));
          }} disabled={busy}>Refresh Space status</button>
          {spaceInaccessible
            ? <button type="button" className="btn btn-outline-danger btn-sm" onClick={() => void createSpace()} disabled={busy}>Replace inaccessible Space</button>
            : <button type="button" className="btn btn-primary btn-sm" onClick={() => void syncMembers()} disabled={busy}>Sync class members</button>}
        </> : <>
          <button type="button" className="btn btn-primary btn-sm" onClick={() => void createSpace()} disabled={busy}>Create class Space</button>
          <button type="button" className="btn btn-outline-secondary btn-sm" onClick={() => void refreshSpaces()} disabled={busy || spacesLoading}>{spacesLoading ? "Loading Spaces…" : "Refresh existing Spaces"}</button>
        </>}
        {!space && spaces.filter(item => item.externalUserAllowed).length > 0 && <>
          <select className="form-select form-select-sm class-chat-existing-space-select" value={selectedSpaceName} onChange={event => setSelectedSpaceName(event.target.value)} aria-label="Choose an existing Google Chat Space">
            <option value="">Choose an existing Space…</option>
            {spaces.filter(item => item.externalUserAllowed).map(item => <option key={item.name} value={item.name}>{item.displayName}</option>)}
          </select>
          <button type="button" className="btn btn-outline-primary btn-sm" onClick={() => void linkExistingSpace()} disabled={busy || !selectedSpaceName}>Link selected Space</button>
        </>}
      </div>
    </div>}

    {space && spaceInaccessible && <p className="class-chat-google-notice is-warning">Google Chat no longer lets this account access the linked Space. It may still exist. Replacing it removes only SAGA’s link; the old Space and its participants remain untouched.</p>}
    {space && !spaceInaccessible && !space.externalUserAllowed && <p className="class-chat-google-notice is-warning">This Space does not allow external Google accounts.</p>}
    {space && !connection?.connected && <p className="class-chat-google-notice">This class still has a linked Google Chat Space. Reconnect the Google account to manage its membership or send announcements.</p>}
    {space && !spaceInaccessible && connection?.connected && <p className="class-chat-google-notice">Roster sync invites verified enrolled students using their SAGA email. When a student is removed from this class roster, SAGA removes the corresponding tracked membership from the linked Space.</p>}

    {space && !spaceInaccessible && connection?.connected && <div className="class-chat-announcement-composer">
      <div className="class-chat-announcement-heading">
        <div>
          <label className="form-label" htmlFor={"chat-announcement-" + subjectId}>Send a class announcement</label>
          <p>Posts to the linked Google Chat Space, not to the SAGA conversation.</p>
        </div>
        <span>{announcement.length}/4000</span>
      </div>
      <textarea id={"chat-announcement-" + subjectId} className="form-control" rows={3} maxLength={4000} value={announcement} onChange={event => setAnnouncement(event.target.value)} placeholder="Write an announcement for this class…"/>
      <div className="class-chat-announcement-actions">
        <span>Sent directly to the linked Google Chat Space</span>
        <button type="button" className="btn btn-primary btn-sm" onClick={() => void sendAnnouncement()} disabled={busy || !announcement.trim()}>Send announcement</button>
      </div>
    </div>}

    <FeedbackDialog open={Boolean(error || message)} variant={error ? "error" : "success"} title={error ? "Google Chat action failed" : "Google Chat updated"} message={error || message} onClose={() => { setError(""); setMessage(""); }} />
  </section>;
}
