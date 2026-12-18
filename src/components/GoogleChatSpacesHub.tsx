"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import GoogleChatControls from "./GoogleChatControls";

type ClassItem = {
  subjectId: string; classId: string | null; code: string; title: string;
  term: string; academicYear: string; rosterCount?: number; spaceLinked: boolean;
  displayName: string | null; spaceUri: string | null; externalUserAllowed: boolean;
};

export default function GoogleChatSpacesHub({ role, userId, academicYear, term }: {
  role: "TEACHER" | "STUDENT"; userId: string; academicYear: string; term: string;
}) {
  const [selectedAcademicYear, setSelectedAcademicYear] = useState(academicYear);
  const [selectedTerm, setSelectedTerm] = useState(term);
  const [classes, setClasses] = useState<ClassItem[]>([]);
  const [activeId, setActiveId] = useState("");
  const [search, setSearch] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [mobileDetailOpen, setMobileDetailOpen] = useState(false);
  const active = classes.find(item => item.subjectId === activeId) ?? null;
  const filtered = useMemo(() => {
    const query = search.trim().toLowerCase();
    return query ? classes.filter(item => [item.code, item.title, item.classId ?? ""].some(v => v.toLowerCase().includes(query))) : classes;
  }, [classes, search]);

  const refresh = useCallback(async () => {
    const params = new URLSearchParams({ academicYear: selectedAcademicYear, term: selectedTerm });
    const response = await fetch("/api/google-chat/spaces?" + params, { cache: "no-store" });
    const data = await response.json().catch(() => null);
    if (!response.ok || !Array.isArray(data?.classes)) throw new Error(data?.error || "Could not load Google Chat Spaces.");
    const items = data.classes as ClassItem[];
    setClasses(items);
    setActiveId(current => items.some(item => item.subjectId === current) ? current : items[0]?.subjectId ?? "");
  }, [selectedAcademicYear, selectedTerm]);

  useEffect(() => {
    try {
      const saved = window.localStorage.getItem("saga-academic-period:" + userId);
      if (saved) {
        const value = JSON.parse(saved) as { academicYear?: unknown; term?: unknown };
        if (typeof value.academicYear === "string" && /^\\d{4}-\\d{4}$/.test(value.academicYear)) setSelectedAcademicYear(value.academicYear);
        if (typeof value.term === "string" && value.term.trim()) setSelectedTerm(value.term);
      }
    } catch { /* Keep the portal's default academic period when the saved preference is unavailable. */ }
  }, [userId]);

  useEffect(() => {
    let activeRequest = true;
    setLoading(true); setError("");
    void refresh().catch(reason => { if (activeRequest) setError(reason instanceof Error ? reason.message : "Could not load Google Chat Spaces."); })
      .finally(() => { if (activeRequest) setLoading(false); });
    return () => { activeRequest = false; };
  }, [refresh]);

  const openSpace = active?.spaceUri;
  return <section className="class-chats-messenger-page google-chat-spaces-page min-w-0">
    <header className="class-chats-page-heading">
      <div><span className="eyebrow">EXTERNAL CLASS WORKSPACES</span><h2>Google Chat</h2><p>Manage class Spaces and launch conversations in Google Chat. In-app messages stay in Portal Chat.</p></div>
      <span className="class-chat-period-pill">{selectedTerm} · {selectedAcademicYear}</span>
    </header>
    {error && <div className="alert alert-warning py-2" role="alert">{error}<button className="btn btn-sm btn-link" type="button" onClick={() => void refresh()}>Retry</button></div>}
    {loading ? <div className="inline-empty" role="status">Loading Google Chat Spaces…</div> :
      <div className={"class-chats-messenger google-chat-spaces-messenger" + (mobileDetailOpen && active ? " mobile-thread-open" : "")}>
        <aside className="class-chat-sidebar" aria-label="Google Chat class Spaces">
          <div className="class-chat-sidebar-top">
            <div className="class-chat-sidebar-title"><div><span className="eyebrow">CLASS SPACES</span><h3>Google Chat</h3></div><span className="class-chat-count">{classes.length}</span></div>
            <label className="class-chat-search"><span aria-hidden="true">⌕</span><input value={search} onChange={event => setSearch(event.target.value)} placeholder="Search classes" aria-label="Search classes"/></label>
          </div>
          <div className="class-chat-space-list">
            {filtered.length ? filtered.map(item => <button key={item.subjectId} type="button" className={"class-chat-space" + (activeId === item.subjectId ? " active" : "")} onClick={() => { setActiveId(item.subjectId); setMobileDetailOpen(true); }}>
              <div className="class-chat-space-main"><span className="class-chat-space-code">{item.code}</span><span className="class-chat-space-time">{item.spaceLinked ? "Linked" : "Not linked"}</span></div>
              <strong>{item.title}</strong>
              <div className="class-chat-space-foot"><span>{item.classId ?? item.term}</span><span>{item.spaceLinked ? "Open Space" : "Set up Space"}</span></div>
            </button>) : <div className="class-chat-list-empty">{search ? "No matching classes." : "No classes are available for this term."}</div>}
          </div>
        </aside>
        <section className="class-chat-conversation google-chat-space-detail" aria-label="Selected Google Chat Space">
          {active ? <>
            <header className="class-chat-conversation-header">
              <button type="button" className="class-chat-mobile-back" onClick={() => setMobileDetailOpen(false)} aria-label="Back to class Spaces">←</button>
              <div className="class-chat-conversation-title"><span className="class-chat-subject-code">{active.code}</span><h3>{active.title}</h3><span className="class-chat-roster">{active.term} · {active.academicYear}</span></div>
              {openSpace && <a className="btn btn-primary btn-sm" href={openSpace} target="_blank" rel="noopener noreferrer">Open in Google Chat ↗</a>}
            </header>
            <div className="p-3 p-lg-4 min-w-0 overflow-y-auto">
              <div className="surface p-3 mb-3 min-w-0">
                <span className={"badge " + (active.spaceLinked ? "text-bg-success" : "text-bg-secondary")}>{active.spaceLinked ? "Space linked" : "Space setup needed"}</span>
                <h4 className="h5 mt-2">{active.displayName ?? "No Google Chat Space linked"}</h4>
                <p className="small text-body-secondary mb-0">{role === "TEACHER" ? "Create or link this class Space, sync the enrolled roster, and retry failed invitations." : "Open the linked external class Space in Google Chat. Membership and access are managed by your instructor."}</p>
                {active.spaceLinked && !active.spaceUri && <p className="small text-warning mt-2 mb-0">The Space link is not available. Ask the instructor to refresh Space status.</p>}
              </div>
              {role === "TEACHER" ? <GoogleChatControls key={active.subjectId} subjectId={active.subjectId} autoProvision onSpaceChanged={() => { void refresh(); }}/> :
                openSpace ? <a className="btn btn-primary" href={openSpace} target="_blank" rel="noopener noreferrer">Open in Google Chat ↗</a> :
                <p className="alert alert-secondary">Your instructor has not linked an external Google Chat Space yet.</p>}
            </div>
          </> : <div className="class-chat-select-prompt">{classes.length ? "Choose a class." : "No classes are available for this academic period."}</div>}
        </section>
      </div>}
  </section>;
}
