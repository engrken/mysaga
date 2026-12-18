"use client";

import { FormEvent, useCallback, useEffect, useMemo, useState } from "react";
import FeedbackDialog from "./FeedbackDialog";
import { AnnouncementMarkdown } from "@/lib/announcement-markdown";

type Status = "DRAFT" | "PUBLISHED" | "ARCHIVED";
type Announcement = {
  id: string; title: string; body: string; status: Status; isPinned: boolean;
  publishAt: string | null; expiresAt: string | null; createdAt: string; updatedAt: string;
  readAt: string | null;
  author: { id: string; fullName: string; role: string };
};
type Faculty = { id: string; fullName: string; email: string; canManageSchoolAnnouncements: boolean };
type FormState = { title: string; body: string; status: Status; isPinned: boolean; publishAt: string; expiresAt: string };
const emptyForm = (): FormState => ({ title: "", body: "", status: "PUBLISHED", isPinned: false, publishAt: "", expiresAt: "" });
const dateLabel = (value: string | null) => value
  ? new Intl.DateTimeFormat("en-PH", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Manila" }).format(new Date(value))
  : "Not scheduled";
const localDate = (value: string | null) => {
  if (!value) return "";
  const date = new Date(value);
  return Number.isFinite(date.getTime()) ? new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16) : "";
};
const isoDate = (value: string) => value ? new Date(value).toISOString() : null;

export default function SchoolAnnouncementsBoard({ role, isSchoolAdmin, isTenantManager }: {
  role: "TEACHER" | "STUDENT"; isSchoolAdmin: boolean; isTenantManager: boolean;
}) {
  const [items, setItems] = useState<Announcement[]>([]);
  const [form, setForm] = useState<FormState>(emptyForm);
  const [editing, setEditing] = useState<string | null>(null);
  const [canManage, setCanManage] = useState(false);
  const [faculty, setFaculty] = useState<Faculty[]>([]);
  const [expanded, setExpanded] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [showComposer, setShowComposer] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const canDelegate = role === "TEACHER" && (isSchoolAdmin || isTenantManager);

  const load = useCallback(async () => {
    const response = await fetch("/api/school-announcements", { cache: "no-store" });
    const data = await response.json().catch(() => null);
    if (!response.ok || !Array.isArray(data?.announcements)) throw new Error(data?.error || "Could not load school announcements.");
    setItems(data.announcements as Announcement[]);
    setCanManage(data.canManage === true);
  }, []);

  useEffect(() => {
    let active = true;
    void (async () => {
      setLoading(true); setError("");
      try {
        await load();
        if (canDelegate) {
          const response = await fetch("/api/teacher/school-announcements/managers", { cache: "no-store" });
          const data = await response.json().catch(() => null);
          if (!response.ok || !Array.isArray(data?.teachers)) throw new Error(data?.error || "Could not load faculty publishing permissions.");
          if (active) setFaculty(data.teachers as Faculty[]);
        }
      } catch (reason) {
        if (active) setError(reason instanceof Error ? reason.message : "Could not load school announcements.");
      } finally { if (active) setLoading(false); }
    })();
    return () => { active = false; };
  }, [load, canDelegate]);

  const ordered = useMemo(() => [...items].sort((a, b) =>
    Number(b.isPinned) - Number(a.isPinned) ||
    new Date(b.publishAt ?? b.createdAt).getTime() - new Date(a.publishAt ?? a.createdAt).getTime()
  ), [items]);
  const unread = items.filter(item => !item.readAt && role === "STUDENT").length;

  function startNew() { setForm(emptyForm()); setEditing(null); setShowComposer(true); setError(""); }
  function startEdit(item: Announcement) {
    setForm({
      title: item.title, body: item.body, status: item.status, isPinned: item.isPinned,
      publishAt: localDate(item.publishAt), expiresAt: localDate(item.expiresAt)
    });
    setEditing(item.id); setShowComposer(true); setError("");
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); setSaving(true); setError(""); setNotice("");
    try {
      const publishAt = form.status === "DRAFT" ? null : isoDate(form.publishAt);
      const expiresAt = isoDate(form.expiresAt);
      if (publishAt && expiresAt && new Date(expiresAt) <= new Date(publishAt)) throw new Error("The expiration date must be later than the publish date.");
      const response = await fetch(editing ? "/api/school-announcements/" + encodeURIComponent(editing) : "/api/school-announcements", {
        method: editing ? "PATCH" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ title: form.title, body: form.body, status: form.status, isPinned: form.isPinned, publishAt, expiresAt })
      });
      const data = await response.json().catch(() => null);
      if (!response.ok) throw new Error(data?.error || "Could not save the announcement.");
      await load(); setShowComposer(false); setEditing(null); setForm(emptyForm());
      setNotice(form.status === "DRAFT" ? "Draft saved." : "School announcement saved.");
    } catch (reason) { setError(reason instanceof Error ? reason.message : "Could not save the announcement."); }
    finally { setSaving(false); }
  }

  async function changeStatus(item: Announcement, status: Status) {
    setSaving(true); setError(""); setNotice("");
    try {
      const response = await fetch("/api/school-announcements/" + encodeURIComponent(item.id), {
        method: "PATCH", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: item.title, body: item.body, status, isPinned: item.isPinned,
          publishAt: status === "DRAFT" ? null : status === "PUBLISHED" ? new Date().toISOString() : item.publishAt,
          expiresAt: item.expiresAt
        })
      });
      const data = await response.json().catch(() => null);
      if (!response.ok) throw new Error(data?.error || "Could not update the announcement.");
      await load(); setNotice(status === "ARCHIVED" ? "Announcement archived." : "Announcement published.");
    } catch (reason) { setError(reason instanceof Error ? reason.message : "Could not update this announcement."); }
    finally { setSaving(false); }
  }

  async function remove(item: Announcement) {
    if (!window.confirm("Delete this school-wide announcement permanently?")) return;
    setSaving(true); setError(""); setNotice("");
    try {
      const response = await fetch("/api/school-announcements/" + encodeURIComponent(item.id), { method: "DELETE" });
      const data = await response.json().catch(() => null);
      if (!response.ok) throw new Error(data?.error || "Could not delete the announcement.");
      setItems(current => current.filter(value => value.id !== item.id));
      setNotice("Announcement deleted.");
    } catch (reason) { setError(reason instanceof Error ? reason.message : "Could not delete the announcement."); }
    finally { setSaving(false); }
  }

  async function markRead(item: Announcement) {
    if (role !== "STUDENT" || item.readAt || expanded.includes(item.id)) return;
    setExpanded(current => [...current, item.id]);
    try {
      const response = await fetch("/api/school-announcements/" + encodeURIComponent(item.id) + "/read", { method: "POST" });
      const data = await response.json().catch(() => null);
      if (!response.ok) throw new Error(data?.error || "Could not record the announcement as read.");
      setItems(current => current.map(value => value.id === item.id ? { ...value, readAt: data.readAt } : value));
    } catch (reason) { setError(reason instanceof Error ? reason.message : "Could not update the read receipt."); }
  }

  async function setFacultyPermission(member: Faculty, enabled: boolean) {
    setSaving(true); setError(""); setNotice("");
    try {
      const response = await fetch("/api/teacher/school-announcements/managers", {
        method: "PATCH", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ userId: member.id, canManage: enabled })
      });
      const data = await response.json().catch(() => null);
      if (!response.ok) throw new Error(data?.error || "Could not update the faculty permission.");
      setFaculty(current => current.map(value => value.id === member.id ? { ...value, canManageSchoolAnnouncements: enabled } : value));
      setNotice(enabled ? "Faculty publishing permission granted." : "Faculty publishing permission revoked.");
    } catch (reason) { setError(reason instanceof Error ? reason.message : "Could not update the permission."); }
    finally { setSaving(false); }
  }

  return <main className="school-announcements-page min-w-0">
    <header className="school-announcements-heading">
      <div><span className="eyebrow">SCHOOL-WIDE NOTICE BOARD</span><h2>Announcements</h2><p>Official notices for everyone in this school community.</p></div>
      <div className="d-flex flex-wrap align-items-center gap-2">
        {role === "STUDENT" && <span className="badge text-bg-primary">{unread} unread</span>}
        {canManage && <button type="button" className="btn btn-primary" onClick={startNew}>New announcement</button>}
      </div>
    </header>
    {notice && <div className="alert alert-success py-2" role="status">{notice}</div>}
    {error && <div className="alert alert-warning py-2" role="alert">{error}</div>}

    {canDelegate && <section className="surface p-3 mb-3 min-w-0">
      <div className="section-heading"><div><span className="eyebrow">SCHOOL ACCESS CONTROL</span><h3>Authorized faculty publishers</h3><p className="muted">School administrators can grant or revoke permission for faculty to manage school-wide announcements.</p></div></div>
      {faculty.length ? <div className="d-flex flex-column gap-2">{faculty.map(member => <div key={member.id} className="d-flex flex-wrap align-items-center justify-content-between gap-2 min-w-0 border rounded p-2">
        <div className="min-w-0"><strong className="d-block text-break">{member.fullName}</strong><small className="text-body-secondary text-break">{member.email}</small></div>
        <label className="d-flex align-items-center gap-2"><input type="checkbox" checked={member.canManageSchoolAnnouncements} disabled={saving} onChange={event => void setFacultyPermission(member, event.target.checked)}/><span className="small">Can manage announcements</span></label>
      </div>)}</div> : <p className="small text-body-secondary mb-0">No additional faculty accounts are available.</p>}
    </section>}

    {showComposer && canManage && <form className="surface p-3 mb-3 min-w-0" onSubmit={save}>
      <h3 className="h5">{editing ? "Edit school announcement" : "New school announcement"}</h3>
      <label className="form-label" htmlFor="school-announcement-title">Title</label>
      <input id="school-announcement-title" className="form-control mb-3" value={form.title} maxLength={160} required onChange={event => setForm(current => ({ ...current, title: event.target.value }))}/>
      <label className="form-label" htmlFor="school-announcement-body">Announcement</label>
      <textarea id="school-announcement-body" className="form-control mb-2" rows={7} value={form.body} maxLength={12000} required placeholder="Use Markdown for clear notices…" onChange={event => setForm(current => ({ ...current, body: event.target.value }))}/>
      <small className="text-body-secondary d-block mb-3">Markdown: # headings, **bold**, *emphasis*, lists, blockquotes, code, and HTTPS links.</small>
      <div className="row g-3">
        <div className="col-12 col-md-4"><label className="form-label" htmlFor="school-announcement-status">Publishing</label><select id="school-announcement-status" className="form-select" value={form.status} onChange={event => setForm(current => ({ ...current, status: event.target.value as Status }))}><option value="PUBLISHED">Publish or schedule</option><option value="DRAFT">Save draft</option><option value="ARCHIVED">Archived</option></select></div>
        <div className="col-12 col-md-4"><label className="form-label" htmlFor="school-announcement-publish">Publish at</label><input id="school-announcement-publish" type="datetime-local" className="form-control" disabled={form.status === "DRAFT"} value={form.publishAt} onChange={event => setForm(current => ({ ...current, publishAt: event.target.value }))}/></div>
        <div className="col-12 col-md-4"><label className="form-label" htmlFor="school-announcement-expiry">Expires at</label><input id="school-announcement-expiry" type="datetime-local" className="form-control" value={form.expiresAt} onChange={event => setForm(current => ({ ...current, expiresAt: event.target.value }))}/></div>
      </div>
      <div className="form-check my-3"><input id="school-announcement-pin" className="form-check-input" type="checkbox" checked={form.isPinned} onChange={event => setForm(current => ({ ...current, isPinned: event.target.checked }))}/><label className="form-check-label" htmlFor="school-announcement-pin">Pin this notice above other announcements</label></div>
      <div className="d-flex flex-wrap gap-2"><button type="submit" className="btn btn-primary" disabled={saving}>{saving ? "Saving…" : editing ? "Save changes" : "Publish announcement"}</button><button type="button" className="btn btn-outline-secondary" disabled={saving} onClick={() => { setShowComposer(false); setEditing(null); }}>Cancel</button></div>
    </form>}

    {loading ? <div className="inline-empty" role="status">Loading school announcements…</div> :
      ordered.length ? <div className="school-announcement-grid">{ordered.map(item => {
        const isExpanded = expanded.includes(item.id) || role === "TEACHER";
        const scheduled = item.status === "PUBLISHED" && item.publishAt && new Date(item.publishAt) > new Date();
        return <article key={item.id} className={"surface school-announcement-card min-w-0" + (item.isPinned ? " is-pinned" : "")}>
          <div className="d-flex flex-wrap align-items-center gap-2">
            <span className={"badge " + (item.status === "PUBLISHED" ? "text-bg-success" : item.status === "DRAFT" ? "text-bg-secondary" : "text-bg-dark")}>{scheduled ? "Scheduled" : item.status}</span>
            {item.isPinned && <span className="badge text-bg-warning">Pinned</span>}
            {role === "STUDENT" && <span className="badge text-bg-light">{item.readAt ? "Read" : "New"}</span>}
            <time className="small text-body-secondary ms-auto" dateTime={item.publishAt ?? item.createdAt}>{dateLabel(item.publishAt ?? item.createdAt)}</time>
          </div>
          <h3 className="h5 mt-3 mb-2 text-break">{item.title}</h3>
          <p className="small text-body-secondary mb-2">Posted by {item.author.fullName} · {item.author.role === "TEACHER" ? "Faculty" : item.author.role}</p>
          {isExpanded && <AnnouncementMarkdown value={item.body}/>}
          {role === "STUDENT" && <button type="button" className="btn btn-sm btn-outline-primary mt-2" onClick={() => void markRead(item)}>{item.readAt ? "Read" : expanded.includes(item.id) ? "Opened" : "Read announcement"}</button>}
          {canManage && <div className="d-flex flex-wrap gap-2 mt-3 pt-2 border-top">
            <button type="button" className="btn btn-sm btn-outline-primary" disabled={saving} onClick={() => startEdit(item)}>Edit</button>
            {item.status === "DRAFT" && <button type="button" className="btn btn-sm btn-outline-success" disabled={saving} onClick={() => void changeStatus(item, "PUBLISHED")}>Publish now</button>}
            {item.status === "PUBLISHED" && <button type="button" className="btn btn-sm btn-outline-secondary" disabled={saving} onClick={() => void changeStatus(item, "ARCHIVED")}>Archive</button>}
            {item.status === "ARCHIVED" && <button type="button" className="btn btn-sm btn-outline-success" disabled={saving} onClick={() => void changeStatus(item, "PUBLISHED")}>Republish</button>}
            <button type="button" className="btn btn-sm btn-outline-danger" disabled={saving} onClick={() => void remove(item)}>Delete</button>
          </div>}
        </article>;
      })}</div> : <div className="empty-state"><div className="empty-icon">▤</div><h3>No school announcements</h3><p>Official school-wide notices will be posted here.</p></div>}
    <FeedbackDialog open={false} variant="error" title="" message="" onClose={() => undefined}/>
  </main>;
}
