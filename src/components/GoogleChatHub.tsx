"use client";

import { useEffect, useState } from "react";
import GoogleChatControls from "./GoogleChatControls";

type ClassItem = {
  subjectId: string;
  classId: string | null;
  code: string;
  title: string;
  term: string;
  academicYear: string;
  displayName: string;
  spaceUri: string | null;
  spaceLinked: boolean;
  externalUserAllowed: boolean;
  rosterCount: number;
  membershipCounts?: Record<string, number>;
  membershipStatus?: string | null;
};
type Props = { role: "TEACHER" | "STUDENT"; academicYear: string; term: string; periodReady: boolean; isDemo?: boolean };

function safeSpaceHref(value: string | null) {
  if (!value) return null;
  try {
    const url = new URL(value);
    if (url.protocol !== "https:" || !["chat.google.com", "mail.google.com"].includes(url.hostname)) return null;
    return url.toString();
  } catch {
    return null;
  }
}

export default function GoogleChatHub({ role, academicYear, term, periodReady, isDemo = false }: Props) {
  const [classes, setClasses] = useState<ClassItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [activeManager, setActiveManager] = useState("");

  useEffect(() => {
    if (!periodReady || isDemo) { setLoading(false); return; }
    let active = true;
    const query = new URLSearchParams({ academicYear, term });
    fetch("/api/class-chats?" + query.toString(), { cache: "no-store" })
      .then(async response => {
        const data = await response.json();
        if (!response.ok) throw new Error(data.error || "Could not load class Google Chat Spaces.");
        if (active) setClasses(Array.isArray(data.classes) ? data.classes : []);
      })
      .catch(reason => { if (active) setError(reason instanceof Error ? reason.message : "Could not load Google Chat."); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [academicYear, term, periodReady, isDemo]);

  function reload() {
    setActiveManager("");
    setClasses(current => current.map(item => ({ ...item })));
    const query = new URLSearchParams({ academicYear, term });
    void fetch("/api/class-chats?" + query.toString(), { cache: "no-store" })
      .then(async response => {
        const data = await response.json();
        if (!response.ok) throw new Error(data.error || "Could not reload Google Chat Spaces.");
        setClasses(Array.isArray(data.classes) ? data.classes : []);
      })
      .catch(reason => setError(reason instanceof Error ? reason.message : "Could not reload Google Chat Spaces."));
  }

  if (isDemo) return <section className="section-block"><div className="section-heading"><div><span className="eyebrow">EXTERNAL CLASS SPACES</span><h2>Google Chat</h2></div></div><div className="alert alert-info">The public demo does not connect to Google Chat or display live class Spaces. Sign in to a school account to manage or open an external class Space.</div></section>;

  if (!periodReady) return <section className="section-block"><div className="alert alert-info">Select an academic year and term to see linked Google Chat Spaces.</div></section>;

  return <section className="section-block google-chat-hub">
    <div className="section-heading"><div><span className="eyebrow">EXTERNAL CLASS SPACES</span><h2>Google Chat</h2><p className="muted">Manage class Space setup and membership invitations here. Open Google Chat to read and reply to external conversations.</p></div></div>
    {error && <div className="alert alert-danger" role="alert">{error}</div>}
    {loading ? <div className="inline-empty" role="status">Loading Google Chat Spaces…</div>
      : classes.length === 0 ? <div className="empty-state"><h3>No classes in this academic period</h3><p>Google Chat Space links will appear when a class is configured.</p></div>
      : <div className="google-chat-space-grid">{classes.map(item => {
        const href = safeSpaceHref(item.spaceUri);
        const managerOpen = activeManager === item.subjectId;
        return <article className="surface google-chat-space-card" key={item.subjectId}>
          <div className="google-chat-space-card-header"><span className="eyebrow">{item.classId ? item.classId + " · " : ""}{item.code}</span><span className={"badge " + (item.spaceLinked ? "text-bg-success" : "text-bg-secondary")}>{item.spaceLinked ? "Space linked" : "Not linked"}</span></div>
          <h3>{item.title}</h3>
          <p className="muted">{item.term} · {item.academicYear}</p>
          <div className="google-chat-space-card-footer"><span>{item.rosterCount} enrolled</span>{item.membershipCounts && <span>{Object.entries(item.membershipCounts).map(([key,value]) => key + ": " + value).join(" · ")}</span>}{item.membershipStatus && <span>Invitation: {item.membershipStatus}</span>}</div>
          <div className="google-chat-space-card-actions">
            {item.spaceLinked && href
              ? <a className="btn btn-primary" href={href} target="_blank" rel="noopener noreferrer">Open in Google Chat <span aria-hidden="true">↗</span></a>
              : <span className="text-body-secondary small">{item.spaceLinked ? "The saved Space link is unavailable. Ask the teacher to refresh it." : role === "STUDENT" ? "Your instructor has not linked a Space yet." : "Create or link a Google Chat Space for this class."}</span>}
            {role === "TEACHER" && <button type="button" className="btn btn-outline-secondary" aria-expanded={managerOpen} onClick={() => setActiveManager(managerOpen ? "" : item.subjectId)}>{managerOpen ? "Close management" : "Manage Space"}</button>}
          </div>
          {managerOpen && role === "TEACHER" && <div className="google-chat-management-panel"><GoogleChatControls subjectId={item.subjectId} onSpaceChanged={reload}/></div>}
        </article>;
      })}</div>}
  </section>;
}
