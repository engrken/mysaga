"use client";
import FeedbackDialog from "./FeedbackDialog";

import { useEffect, useState } from "react";

type Connection = { connected: boolean; connection: { googleEmail: string } | null };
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

  async function loadSpaces() {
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
  }

  async function refreshSpaceStatus(notify = false) {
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
  }

  async function refresh() {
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
  }

  useEffect(() => {
    void refresh();
    const checkSpace = () => {
      if (document.visibilityState === "visible") void refreshSpaceStatus().catch(() => undefined);
    };
    const interval = window.setInterval(checkSpace, 30_000);
    window.addEventListener("focus", checkSpace);
    document.addEventListener("visibilitychange", checkSpace);
    return () => {
      window.clearInterval(interval);
      window.removeEventListener("focus", checkSpace);
      document.removeEventListener("visibilitychange", checkSpace);
    };
  }, [subjectId, onSpaceChanged]);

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

  return <section className="surface gradebook-card mt-3" aria-label="Google Chat class integration">
    <div className="section-heading">
      <div><span className="eyebrow">CLASS SPACE MANAGEMENT</span><h2>Google Chat Space</h2>
        <p className="muted">Connect your Google account and keep this class Space aligned with the SAGA roster. Students are invited using their verified SAGA email, which must be the Google account email they use in Chat. External Gmail and Workspace invitations also depend on both organizations’ Chat policies; invited students may need to accept.</p>
      </div>
    </div>
    <details className="small mt-2">
      <summary className="fw-semibold">What Google Chat permissions does SAGA use?</summary>
      <ul className="mt-2 mb-0">
        <li><code>chat.spaces.readonly</code> lists available Spaces so you can link an existing class Space.</li>
        <li><code>chat.spaces.create</code> creates a new dedicated Space for this class.</li>
        <li><code>chat.memberships</code> invites enrolled students and removes their class membership when they leave the class.</li>
        <li><code>chat.messages.create</code> posts announcements that you write. SAGA does not read existing Chat messages.</li>
      </ul>
    </details>
    {!connection?.connected ? <div className="d-flex flex-wrap align-items-center gap-2">
      <button type="button" className="btn btn-outline-primary" onClick={connectGoogleAccount}>Connect Google account</button>
      <span className="muted small">Connect once; you can use the same account for your other classes.</span>
    </div> : <div className="d-flex flex-wrap align-items-center gap-2">
      <span className="small">Connected as <b>{connection.connection?.googleEmail}</b></span> <button type="button" className="btn btn-outline-secondary btn-sm" onClick={connectGoogleAccount}>Reconnect Google account</button> <button type="button" className="btn btn-outline-danger btn-sm" title="Disconnect the shared Google Chat connection for all your classes." onClick={() => void disconnectGoogleAccount()} disabled={busy}>Disconnect account</button>
      {!space ? <><button className="btn btn-primary btn-sm" onClick={() => void createSpace()} disabled={busy}>Create class Space</button>
        <button type="button" className="btn btn-outline-secondary btn-sm" onClick={() => void refreshSpaces()} disabled={busy || spacesLoading}>{spacesLoading ? "Loading Spaces…" : "Refresh existing Spaces"}</button>
        {spaces.filter(item => item.externalUserAllowed).length > 0 && <><select className="form-select form-select-sm" style={{maxWidth: "280px"}} value={selectedSpaceName} onChange={event => setSelectedSpaceName(event.target.value)}><option value="">Or choose an existing Space…</option>{spaces.filter(item => item.externalUserAllowed).map(item => <option key={item.name} value={item.name}>{item.displayName}</option>)}</select><button className="btn btn-outline-primary btn-sm" onClick={() => void linkExistingSpace()} disabled={busy || !selectedSpaceName}>Link selected Space</button></>}</> :
        <><span className={`badge ${spaceInaccessible ? "text-bg-warning" : "text-bg-success"}`}>{spaceInaccessible ? "Space access unavailable" : "Space linked"}</span><span className="small">{space.displayName}</span>
          <button type="button" className="btn btn-outline-secondary btn-sm" onClick={() => {
            setBusy(true); setError(""); setMessage("");
            void refreshSpaceStatus(true).catch(e => setError(e instanceof Error ? e.message : "Could not verify the linked Google Chat Space."))
              .finally(() => setBusy(false));
          }} disabled={busy}>Refresh Space status</button>
          {spaceInaccessible
            ? <button type="button" className="btn btn-outline-danger btn-sm" onClick={() => void createSpace()} disabled={busy}>Replace inaccessible Space</button>
            : <button className="btn btn-outline-primary btn-sm" onClick={() => void syncMembers()} disabled={busy}>Sync class members</button>}</>}
    </div>}
    {space && spaceInaccessible && <p className="text-warning small mt-2 mb-0">Google Chat no longer lets this account access the linked Space. It may still exist in Google Chat. Replacing it removes only SAGA’s link; the old Space and its participants remain untouched.</p>}
    {space && !spaceInaccessible && !space.externalUserAllowed && <p className="text-warning small mt-2">This Space does not allow external Google accounts.</p>}
    {space && !connection?.connected && <p className="muted small mt-2">This class still has a linked Google Chat Space. Reconnect the Google account to manage its membership or send announcements.</p>}
    {space && !spaceInaccessible && connection?.connected && <p className="muted small mt-2 mb-0">Roster sync invites verified enrolled students using their SAGA email. When a student is removed from this class roster, SAGA removes the corresponding tracked membership from the linked Space.</p>}
    {space && !spaceInaccessible && connection?.connected && <div className="mt-3">
      <label className="form-label small" htmlFor={`chat-announcement-${subjectId}`}>Send a class announcement</label>
      <p className="muted small mb-2">This announcement is sent to the linked Google Chat Space. It is not added to the SAGA conversation.</p>
      <textarea id={`chat-announcement-${subjectId}`} className="form-control mb-2" rows={3} maxLength={4000} value={announcement} onChange={event => setAnnouncement(event.target.value)} placeholder="Write an announcement for this class…" />
      <button className="btn btn-outline-primary btn-sm" onClick={() => void sendAnnouncement()} disabled={busy || !announcement.trim()}>Send announcement</button>
    </div>}
    <FeedbackDialog open={Boolean(error || message)} variant={error ? "error" : "success"} title={error ? "Google Chat action failed" : "Google Chat updated"} message={error || message} onClose={() => { setError(""); setMessage(""); }} />
  </section>;
}
