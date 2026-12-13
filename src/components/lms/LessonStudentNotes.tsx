"use client";

import { useEffect, useState } from "react";
import { ActivityRichEditor } from "@/components/ActivityRichEditor";

export function LessonStudentNotes({ lessonId }: { lessonId: string }) {
  const [content, setContent] = useState("");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState("");

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    fetch("/api/student/lms/lessons/" + encodeURIComponent(lessonId) + "/notes", {
      cache: "no-store", signal: controller.signal
    }).then(async response => {
      const data = await response.json().catch(() => null);
      if (!response.ok || !data) throw new Error(data?.error || "Notes could not be loaded.");
      setContent(typeof data.content === "string" ? data.content : "");
    }).catch(cause => {
      if (!controller.signal.aborted) setMessage(cause instanceof Error ? cause.message : "Notes could not be loaded.");
    }).finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [lessonId]);

  async function save() {
    setSaving(true);
    setMessage("");
    try {
      const response = await fetch("/api/student/lms/lessons/" + encodeURIComponent(lessonId) + "/notes", {
        method: "PUT", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ content }), cache: "no-store"
      });
      const data = await response.json().catch(() => null);
      if (!response.ok || !data) throw new Error(data?.error || "Your notes could not be saved.");
      setMessage("Notes saved privately.");
    } catch (cause) {
      setMessage(cause instanceof Error ? cause.message : "Your notes could not be saved.");
    } finally {
      setSaving(false);
    }
  }

  return <section className="lms-studio-card mt-3" aria-label="Private lesson notes">
    <div className="d-flex flex-wrap align-items-center justify-content-between gap-2 mb-2">
      <div><h2 className="h6 mb-1">My private notes</h2><p className="small text-secondary mb-0">Only you can see these notes. They do not change the lesson or your submission.</p></div>
      <button type="button" className="btn btn-sm btn-primary" disabled={loading || saving} onClick={() => void save()}>
        {saving ? "Saving…" : "Save notes"}
      </button>
    </div>
    {loading ? <p className="small text-secondary">Loading your notes…</p> :
      <ActivityRichEditor value={content} onChange={setContent} />}
    {message && <p className="small mt-2 mb-0" role="status">{message}</p>}
  </section>;
}
