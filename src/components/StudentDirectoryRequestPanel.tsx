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
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  async function load() {
    setLoading(true);
    setError("");
    try {
      const response = await fetch(endpoint, { cache: "no-store" });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || "Could not load student requests.");
      setRequests(data.requests || []);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not load student requests.");
    } finally {
      setLoading(false);
    }
  }
  useEffect(() => { void load(); }, [endpoint]);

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

  return <section className="surface p-3 p-lg-4 mb-3" aria-labelledby="student-directory-requests-heading">
    <div className="d-flex flex-wrap justify-content-between align-items-start gap-2 mb-2">
      <div>
        <p className="eyebrow text-primary mb-1">SCHOOL ADMINISTRATION</p>
        <h2 id="student-directory-requests-heading" className="h5 mb-1">Student directory requests</h2>
        <p className="small text-secondary mb-0">Review verified student requests before creating official school-directory entries.</p>
      </div>
      <span className="badge text-bg-light border">{loading ? "Loading…" : requests.length + " pending"}</span>
    </div>
    {error && <p className="text-danger small mb-2" role="alert">{error}</p>}
    {notice && <p className="text-success small mb-2" role="status">{notice}</p>}
    {loading ? <p className="small text-secondary mb-0">Loading requests…</p>
      : requests.length === 0 ? <p className="small text-secondary mb-0">There are no pending student-directory requests.</p>
      : <div className="d-grid gap-2">
        {requests.map(item => <article key={item.id} className="border rounded-3 p-3">
          <div className="d-flex flex-wrap align-items-start justify-content-between gap-2">
            <div className="min-w-0">
              <h3 className="h6 mb-1">{item.lastName}, {item.firstName}{item.middleName ? " " + item.middleName : ""}</h3>
              <p className="small text-secondary mb-1">Student ID: {item.studentNumber} · {item.courseProgram} · {item.yearLevel} · Section {item.section}</p>
              <p className="small mb-1 text-break">{item.email}</p>
              <small className="text-secondary">Submitted {new Date(item.createdAt).toLocaleString("en-PH", { timeZone: "Asia/Manila" })}</small>
            </div>
            <div className="d-flex flex-wrap gap-2">
              <button type="button" className="btn btn-sm btn-primary" disabled={busyId !== null} onClick={() => void review(item, "APPROVE")}>{busyId === item.id ? "Saving…" : "Approve"}</button>
              <button type="button" className="btn btn-sm btn-outline-danger" disabled={busyId !== null} onClick={() => void review(item, "REJECT")}>Reject</button>
            </div>
          </div>
        </article>)}
      </div>}
  </section>;
}
