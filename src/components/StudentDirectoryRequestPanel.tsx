"use client";

import { useEffect, useState } from "react";

type DirectoryRequest = {
  id: string; studentNumber: string; firstName: string; middleName: string | null;
  lastName: string; fullName: string; email: string; courseProgram: string;
  yearLevel: string; section: string; createdAt: string;
};

export default function StudentDirectoryRequestPanel({ schoolId, onChanged }: { schoolId: string; onChanged: () => void }) {
  const endpoint = "/api/tenant-management/schools/" + encodeURIComponent(schoolId) + "/student-directory-requests";
  const [requests, setRequests] = useState<DirectoryRequest[]>([]);
  const [loadedEndpoint, setLoadedEndpoint] = useState<string | null>(null);
  const loading = loadedEndpoint !== endpoint;
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      try {
        const response = await fetch(endpoint, { cache: "no-store", signal: controller.signal });
        const data = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(data.error || "Could not load student requests.");
        if (controller.signal.aborted) return;
        setRequests(data.requests || []);
        setError("");
      } catch (cause) {
        if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : "Could not load student requests.");
      } finally {
        if (!controller.signal.aborted) setLoadedEndpoint(endpoint);
      }
    }
    void load();
    return () => controller.abort();
  }, [endpoint]);

  async function review(item: DirectoryRequest, decision: "APPROVE" | "REJECT") {
    if (busyId) return;
    const verb = decision === "APPROVE" ? "approve and add this student to the official school directory" : "reject this request";
    if (!window.confirm("Are you sure you want to " + verb + "?")) return;
    setBusyId(item.id); setError(""); setNotice("");
    try {
      const response = await fetch(endpoint, {
        method: "PATCH", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ requestId: item.id, decision }), cache: "no-store"
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || "Could not review this request.");
      setRequests(current => current.filter(entry => entry.id !== item.id));
      setNotice(decision === "APPROVE" ? item.fullName + " was added to the official Student Directory." : "The request for " + item.fullName + " was rejected.");
      onChanged();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not review this request.");
    } finally {
      setBusyId(null);
    }
  }

  return <section className="surface student-directory-requests-panel p-3 p-lg-4 mb-3" aria-labelledby="student-directory-requests-heading">
    <div className="student-directory-requests-header d-flex flex-wrap justify-content-between align-items-start gap-2 mb-2">
      <div className="min-w-0">
        <p className="eyebrow text-primary student-directory-requests-eyebrow mb-1">SCHOOL ADMINISTRATION</p>
        <h2 id="student-directory-requests-heading" className="h5 student-directory-requests-title mb-1">Student directory requests</h2>
        <p className="small text-secondary student-directory-requests-description mb-0">Review verified student requests before adding official school-directory entries.</p>
      </div>
      <span className="student-directory-request-count" aria-live="polite">
        {loading ? "Loading…" : requests.length + " pending"}
      </span>
    </div>
    {error && <p className="text-danger small mb-2" role="alert">{error}</p>}
    {notice && <p className="text-success small mb-2" role="status">{notice}</p>}
    {loading ? <p className="small text-secondary mb-0 py-2" role="status">Loading requests…</p>
      : requests.length === 0 ? <p className="student-directory-requests-empty small text-secondary mb-0">There are no pending student-directory requests.</p>
      : <div className="student-directory-request-list d-grid gap-2">
        {requests.map(item => <article key={item.id} className="student-directory-request-card">
          <div className="student-directory-request-main">
            <div className="student-directory-request-heading">
              <h3 className="student-directory-request-name mb-0">{item.lastName}, {item.firstName}{item.middleName ? " " + item.middleName : ""}</h3>
              <span className="student-directory-request-id">ID {item.studentNumber}</span>
            </div>
            <p className="student-directory-request-course mb-0">{item.courseProgram} <span aria-hidden="true">·</span> {item.yearLevel} <span aria-hidden="true">·</span> Section {item.section}</p>
            <p className="student-directory-request-email mb-0">{item.email}</p>
            <small className="student-directory-request-date">Submitted {new Date(item.createdAt).toLocaleString("en-PH", { timeZone: "Asia/Manila" })}</small>
          </div>
          <div className="student-directory-request-actions" aria-label={"Review actions for " + item.fullName}>
            <button type="button" className="btn btn-primary btn-sm student-directory-request-action" aria-label={"Approve request for " + item.fullName}
              disabled={busyId !== null} aria-busy={busyId === item.id} onClick={() => void review(item, "APPROVE")}>
              {busyId === item.id ? "Saving…" : "Approve"}
            </button>
            <button type="button" className="btn btn-outline-danger btn-sm student-directory-request-action" aria-label={"Reject request for " + item.fullName}
              disabled={busyId !== null} onClick={() => void review(item, "REJECT")}>Reject</button>
          </div>
        </article>)}
      </div>}
  </section>;
}
