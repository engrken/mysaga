"use client";

import { useEffect, useMemo, useState, type FormEvent } from "react";
import FeedbackDialog from "./FeedbackDialog";
import AnnouncementBody from "./AnnouncementBody";

type Status = "DRAFT" | "PUBLISHED" | "ARCHIVED";
type Announcement = {
  id: string;
  title: string;
  body: string;
  status: Status;
  isPinned: boolean;
  isImportant: boolean;
  publishAt: string | null;
  expiresAt: string | null;
  createdAt: string;
  updatedAt: string;
  author: { id: string; fullName: string; role: "TEACHER" | "STUDENT"; isSchoolAdmin: boolean };
};
type FormState = { title: string; body: string; status: Status; isPinned: boolean; isImportant: boolean; publishAt: string; expiresAt: string };

const blank: FormState = { title: "", body: "", status: "PUBLISHED", isPinned: false, isImportant: false, publishAt: "", expiresAt: "" };
function toLocal(value: string | null) {
  if (!value) return "";
  const date = new Date(value);
  return Number.isFinite(date.getTime()) ? new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16) : "";
}
function toIso(value: string) {
  if (!value) return null;
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) throw new Error("Enter a valid publication or expiration date.");
  return date.toISOString();
}
function dateLabel(value: string | null) {
  if (!value) return "Not scheduled";
  const date = new Date(value);
  return Number.isFinite(date.getTime())
    ? new Intl.DateTimeFormat("en-PH", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Manila" }).format(date)
    : "Date unavailable";
}

export default function SchoolAnnouncementsBoard({ schoolName, canManage, managerId, canManageAll = false, isDemo = false }: {
  schoolName: string;
  canManage: boolean;
  managerId?: string;
  canManageAll?: boolean;
  isDemo?: boolean;
}) {
  const [items, setItems] = useState<Announcement[]>([]);
  const [form, setForm] = useState<FormState>(blank);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [composerOpen, setComposerOpen] = useState(false);
  const [loading, setLoading] = useState(!isDemo);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [filter, setFilter] = useState<"CURRENT" | "ALL">("CURRENT");

  const load = async () => {
    const response = await fetch("/api/school-announcements", { cache: "no-store" });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || "Could not load school announcements.");
    setItems(Array.isArray(data.announcements) ? data.announcements : []);
  };
  useEffect(() => {
    if (isDemo) return;
    let active = true;
    fetch("/api/school-announcements", { cache: "no-store" })
      .then(async response => {
        const data = await response.json();
        if (!response.ok) throw new Error(data.error || "Could not load school announcements.");
        if (active) setItems(Array.isArray(data.announcements) ? data.announcements : []);
      })
      .catch(reason => { if (active) setError(reason instanceof Error ? reason.message : "Could not load announcements."); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [isDemo]);

  const visible = useMemo(() => {
    const current = items.filter(item => item.status === "PUBLISHED" && item.publishAt && new Date(item.publishAt) <= new Date() &&
      (!item.expiresAt || new Date(item.expiresAt) > new Date()));
    return (canManage && filter === "ALL" ? items : current).slice().sort((a, b) =>
      Number(b.isImportant) - Number(a.isImportant) ||
      Number(b.isPinned) - Number(a.isPinned) ||
      new Date(b.publishAt ?? b.updatedAt).getTime() - new Date(a.publishAt ?? a.updatedAt).getTime()
    );
  }, [items, canManage, filter]);

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSaving(true); setError(""); setNotice("");
    try {
      const payload = { ...form, publishAt: form.status === "DRAFT" ? null : toIso(form.publishAt), expiresAt: toIso(form.expiresAt) };
      const response = await fetch(editingId ? "/api/teacher/school-announcements/" + encodeURIComponent(editingId) : "/api/school-announcements", {
        method: editingId ? "PATCH" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload)
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Could not save the announcement.");
      await load();
      setComposerOpen(false); setEditingId(null); setForm(blank); setNotice("School announcement saved.");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not save the announcement.");
    } finally { setSaving(false); }
  }

  function edit(item: Announcement) {
    setEditingId(item.id);
    setForm({ title: item.title, body: item.body, status: item.status, isPinned: item.isPinned, isImportant: item.isImportant, publishAt: toLocal(item.publishAt), expiresAt: toLocal(item.expiresAt) });
    setComposerOpen(true); setError(""); setNotice("");
  }

  async function update(item: Announcement, status: Status) {
    setSaving(true); setError(""); setNotice("");
    try {
      const response = await fetch("/api/teacher/school-announcements/" + encodeURIComponent(item.id), {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: item.title, body: item.body, status, isPinned: item.isPinned, isImportant: item.isImportant,
          publishAt: status === "DRAFT" ? null : item.publishAt ?? new Date().toISOString(),
          expiresAt: item.expiresAt
        })
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Could not update the announcement.");
      await load();
      setNotice(status === "ARCHIVED" ? "Announcement archived." : "Announcement published.");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not update the announcement.");
    } finally { setSaving(false); }
  }

  async function remove(item: Announcement) {
    if (!window.confirm("Delete this school-wide announcement permanently?")) return;
    setSaving(true); setError("");
    try {
      const response = await fetch("/api/teacher/school-announcements/" + encodeURIComponent(item.id), { method: "DELETE" });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Could not delete the announcement.");
      await load();
      setNotice("Announcement deleted.");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not delete the announcement.");
    } finally { setSaving(false); }
  }

  if (isDemo) return <section className="section-block"><div className="section-heading"><div><span className="eyebrow">SCHOOL BULLETIN BOARD</span><h2>School announcements</h2></div></div><div className="alert alert-info">The public demo is read-only. Sign in to a school account to view your school&apos;s announcements.</div></section>;

  return <section className="section-block school-announcements-board">
    <div className="section-heading school-announcements-heading">
      <div className="min-w-0"><span className="eyebrow">SCHOOL BULLETIN BOARD</span><h2>{schoolName} announcements</h2><p className="muted">Official notices for students and faculty across your school.</p></div>
      <div className="school-announcement-actions">
        {canManage && <select className="form-select form-select-sm" value={filter} onChange={event => setFilter(event.target.value as "CURRENT" | "ALL")} aria-label="Announcement filter"><option value="CURRENT">Published notices</option><option value="ALL">All notices</option></select>}
        {canManage && <button type="button" className="btn btn-primary" onClick={() => { setForm(blank); setEditingId(null); setComposerOpen(true); }}>New announcement</button>}
      </div>
    </div>
    <FeedbackDialog open={Boolean(error || notice)} variant={error ? "error" : "success"} title={error ? "School announcement action failed" : "School announcements updated"} message={error || notice} onClose={() => { setError(""); setNotice(""); }}/>
    {composerOpen && canManage && <form className="surface p-3 school-announcement-composer" onSubmit={save}>
      <div className="d-flex align-items-center justify-content-between gap-2"><h3 className="h5 mb-0">{editingId ? "Edit school announcement" : "New school announcement"}</h3><button type="button" className="btn btn-outline-secondary btn-sm" onClick={() => { setComposerOpen(false); setEditingId(null); setForm(blank); }}>Close</button></div>
      <label className="form-label mt-3" htmlFor="school-announcement-title">Title</label>
      <input id="school-announcement-title" className="form-control" value={form.title} onChange={event => setForm(current => ({ ...current, title: event.target.value }))} maxLength={160} required/>
      <label className="form-label mt-3" htmlFor="school-announcement-body">Announcement (Markdown supported)</label>
      <textarea id="school-announcement-body" className="form-control" rows={7} value={form.body} onChange={event => setForm(current => ({ ...current, body: event.target.value }))} maxLength={12000} required placeholder={"Write the notice...\n\n**Important:** ...\n- First item\n- Second item"}/>
      <div className="row g-3 mt-1">
        <div className="col-12 col-md-4"><label className="form-label" htmlFor="school-announcement-status">Status</label><select id="school-announcement-status" className="form-select" value={form.status} onChange={event => setForm(current => ({ ...current, status: event.target.value as Status }))}><option value="PUBLISHED">Publish / schedule</option><option value="DRAFT">Save as draft</option><option value="ARCHIVED">Archived</option></select></div>
        <div className="col-12 col-md-4"><label className="form-label" htmlFor="school-announcement-publish">Publication time</label><input id="school-announcement-publish" className="form-control" type="datetime-local" value={form.publishAt} disabled={form.status !== "PUBLISHED"} onChange={event => setForm(current => ({ ...current, publishAt: event.target.value }))}/><small className="text-body-secondary">Leave blank to publish immediately.</small></div>
        <div className="col-12 col-md-4"><label className="form-label" htmlFor="school-announcement-expiry">Expiration</label><input id="school-announcement-expiry" className="form-control" type="datetime-local" value={form.expiresAt} onChange={event => setForm(current => ({ ...current, expiresAt: event.target.value }))}/></div>
      </div>
      <div className="form-check my-3"><input className="form-check-input" id="school-announcement-pin" type="checkbox" checked={form.isPinned} onChange={event => setForm(current => ({ ...current, isPinned: event.target.checked }))}/><label className="form-check-label" htmlFor="school-announcement-pin">Pin at the top of the school board</label></div>
      {canManageAll && <div className="form-check mb-3"><input className="form-check-input" id="school-announcement-important" type="checkbox" checked={form.isImportant} onChange={event => setForm(current => ({ ...current, isImportant: event.target.checked }))}/><label className="form-check-label" htmlFor="school-announcement-important">Mark as Important (school/tenant administrators)</label><small className="text-body-secondary d-block">Important notices receive priority in student login popups and notifications.</small></div>}
      <button type="submit" className="btn btn-primary" disabled={saving}>{saving ? "Saving…" : editingId ? "Save changes" : form.status === "DRAFT" ? "Save draft" : "Publish announcement"}</button>
    </form>}
    {loading ? <div className="inline-empty" role="status">Loading school announcements…</div>
      : visible.length === 0 ? <div className="empty-state"><h3>No school announcements</h3><p>New official school-wide notices will appear here.</p></div>
      : <div className="school-announcement-grid">{visible.map(item => <article key={item.id} className={"surface school-announcement-card" + (item.isPinned ? " is-pinned" : "")}>
        <div className="school-announcement-card-meta"><div className="d-flex flex-wrap gap-2 align-items-center">{item.isImportant && <span className="badge text-bg-danger">Important</span>}{item.isPinned && <span className="badge text-bg-warning">Pinned</span>}<span className={"badge " + (item.status === "PUBLISHED" ? "text-bg-success" : item.status === "DRAFT" ? "text-bg-secondary" : "text-bg-dark")}>{item.status}</span></div><time dateTime={item.publishAt ?? item.createdAt}>{dateLabel(item.publishAt ?? item.createdAt)}</time></div>
        <h3>{item.title}</h3>
        <AnnouncementBody body={item.body}/>
        <footer><span className="school-announcement-author">{item.author.fullName}</span><span className="badge text-bg-light">{item.author.isSchoolAdmin ? "School Admin" : item.author.role === "TEACHER" ? "Faculty" : "Student"}</span>
          {canManage && (canManageAll || item.author.id === managerId) && <div className="school-announcement-management"><button className="btn btn-outline-primary btn-sm" type="button" disabled={saving} onClick={() => edit(item)}>Edit</button>{item.status === "PUBLISHED" ? <button className="btn btn-outline-secondary btn-sm" type="button" disabled={saving} onClick={() => void update(item, "ARCHIVED")}>Archive</button> : <button className="btn btn-outline-success btn-sm" type="button" disabled={saving} onClick={() => void update(item, "PUBLISHED")}>Publish</button>}<button className="btn btn-outline-danger btn-sm" type="button" disabled={saving} onClick={() => void remove(item)}>Delete</button></div>}
        </footer>
      </article>)}</div>}
  </section>;
}
