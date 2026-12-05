"use client";

import { useState, type ChangeEvent, type FormEvent } from "react";
import { parseStudentDirectoryCsv, type StudentDirectoryCsvIssue, type StudentDirectoryCsvRow } from "@/lib/student-directory-csv";

const template = "studentNumber,firstName,middleName,lastName,email,courseProgram,yearLevel,section\n2026-0001,Juan,Dela Cruz,Santos,juan.santos@example.edu,BS Electronics Engineering,1st Year,A\n";

export default function StudentDirectoryCsvImport({ schoolId, onImported }: { schoolId: string; onImported: () => void }) {
  const [rows, setRows] = useState<StudentDirectoryCsvRow[]>([]);
  const [issues, setIssues] = useState<StudentDirectoryCsvIssue[]>([]);
  const [fileName, setFileName] = useState("");
  const [password, setPassword] = useState("");
  const [confirmed, setConfirmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [result, setResult] = useState<{ createdCount: number; skippedCount: number; skipped: { line: number; studentNumber: string; reason: string }[] } | null>(null);

  async function chooseFile(event: ChangeEvent<HTMLInputElement>) {
    const file = event.currentTarget.files?.[0];
    if (!file) return;
    setError(""); setResult(null); setRows([]); setIssues([]); setFileName(file.name);
    if (file.size > 1024 * 1024) { setError("The CSV file is larger than 1 MB. Split it into smaller files."); return; }
    try {
      const parsed = parseStudentDirectoryCsv(await file.text());
      setRows(parsed.rows); setIssues(parsed.issues);
      if (!parsed.rows.length) setError("No valid student rows were found. Correct the listed issues and upload the CSV again.");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not read this CSV file.");
    }
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!rows.length || busy || !confirmed || !password) return;
    setBusy(true); setError(""); setResult(null);
    try {
      const response = await fetch("/api/tenant-management/schools/" + encodeURIComponent(schoolId) + "/student-directory/import", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ rows, currentPassword: password, confirmed: true })
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "The Student Directory import could not be completed.");
      setResult({ createdCount: data.createdCount, skippedCount: data.skippedCount, skipped: data.skipped ?? [] });
      setPassword(""); setConfirmed(false); onImported();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "The Student Directory import could not be completed.");
    } finally { setBusy(false); }
  }

  return (
    <section className="mb-4 rounded-3 border p-3 p-lg-4 bg-body-tertiary" aria-labelledby="student-directory-import-title">
      <div className="d-flex flex-wrap align-items-start justify-content-between gap-2 mb-2">
        <div>
          <h2 className="h6 fw-bold mb-1" id="student-directory-import-title">Bulk import Student Directory</h2>
          <p className="small text-secondary mb-0">Upload a CSV with up to 250 students. Preview and validate it before importing.</p>
        </div>
        <a className="btn btn-sm btn-outline-primary" href={"data:text/csv;charset=utf-8," + encodeURIComponent(template)} download="saga-student-directory-template.csv">Download CSV template</a>
      </div>
      <p className="small text-secondary">Required: Student Number, First Name, Last Name, Email, Course/Program, and Year Level. Middle Name and Section are optional. Existing records are skipped, never overwritten. This import only adds directory entries; it does not create portal accounts.</p>
      <label className="form-label small fw-semibold" htmlFor="student-directory-csv-file">Choose student directory CSV</label>
      <input id="student-directory-csv-file" className="form-control mb-2" type="file" accept=".csv,text/csv" onChange={event => void chooseFile(event)} disabled={busy} />
      {fileName && <p className="small text-secondary mb-2">Selected file: {fileName}</p>}
      {(rows.length > 0 || issues.length > 0) && <div className="border rounded-3 p-2 mb-3 bg-body">
        <div className="d-flex flex-wrap gap-3 small mb-2">
          <span className="text-success fw-semibold">{rows.length} valid row(s)</span>
          <span className={issues.length ? "text-danger fw-semibold" : "text-secondary"}>{issues.length} row issue(s)</span>
        </div>
        {rows.length > 0 && <div className="table-responsive" style={{ maxHeight: 220 }}>
          <table className="table table-sm align-middle mb-0">
            <thead><tr><th>CSV line</th><th>Student Number</th><th>Student</th><th>Program / Year / Section</th></tr></thead>
            <tbody>{rows.slice(0, 8).map(row => <tr key={row.line}><td>{row.line}</td><td>{row.studentNumber}</td><td>{[row.firstName, row.middleName, row.lastName].filter(Boolean).join(" ")}</td><td>{[row.courseProgram, row.yearLevel, row.section || "A"].join(" · ")}</td></tr>)}</tbody>
          </table>
          {rows.length > 8 && <p className="small text-secondary mb-0">Showing 8 of {rows.length} valid rows.</p>}
        </div>}
        {issues.length > 0 && <div className="small text-danger mt-2" role="alert">
          <strong>Rows not included in this import:</strong>
          <ul className="mb-0">{issues.slice(0, 8).map(issue => <li key={issue.line}>Line {issue.line}: {issue.message}</li>)}</ul>
          {issues.length > 8 && <span>And {issues.length - 8} more issue(s).</span>}
        </div>}
      </div>}
      {error && <p className="small text-danger" role="alert">{error}</p>}
      {result && <div className="alert alert-success py-2" role="status">
        <strong>{result.createdCount} student(s) added to the Student Directory.</strong>
        <span className="d-block small">{result.skippedCount} row(s) skipped because of duplicates, archived records, or existing portal accounts. No existing grades or enrollments were changed.</span>
        {result.skipped.length > 0 && <ul className="small mt-2 mb-0">{result.skipped.slice(0, 8).map((item, index) => <li key={index}>Line {item.line || "—"} {item.studentNumber}: {item.reason}</li>)}</ul>}
      </div>}
      <form onSubmit={submit} className="mt-3">
        <div className="row g-2 align-items-end">
          <div className="col-12 col-md-6">
            <label className="form-label small" htmlFor="student-directory-import-password">Current administrator password</label>
            <input id="student-directory-import-password" type="password" className="form-control" autoComplete="current-password" maxLength={100} value={password} onChange={event => setPassword(event.target.value)} required disabled={busy || rows.length === 0} />
          </div>
          <div className="col-12 col-md-6">
            <label className="form-check small mb-2">
              <input className="form-check-input" type="checkbox" checked={confirmed} onChange={event => setConfirmed(event.target.checked)} required disabled={busy || rows.length === 0} />
              <span className="form-check-label">I confirm these entries match the school&apos;s official records.</span>
            </label>
            <button type="submit" className="btn btn-primary w-100" disabled={busy || rows.length === 0 || !confirmed || !password}>
              {busy ? "Importing…" : "Import " + rows.length + " valid student(s)"}
            </button>
          </div>
        </div>
      </form>
    </section>
  );
}