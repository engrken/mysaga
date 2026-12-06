"use client";

import { useEffect, useMemo, useState } from "react";
import type { SubmissionStatus } from "@/lib/submission-monitoring";
import { submissionStatusLabel } from "@/lib/submission-monitoring";

type SubmissionEntry = {
  id: string;
  source: "ACTIVITY_SUBMISSION" | "LEGACY_QUIZ_ATTEMPT" | "LMS_QUIZ_ATTEMPT";
  activityId: string;
  activityTitle: string;
  activityType: string;
  classId: string;
  classCode: string;
  classTitle: string;
  academicYear: string;
  term: string;
  submittedAt: string;
  status: SubmissionStatus;
  revision: number;
  attemptNumber: number | null;
  isLate: boolean;
};

type ClassOption = {
  id: string;
  code: string;
  title: string;
  academicYear: string;
  term: string;
};

type Props = {
  schoolSlug: string;
  academicYear: string;
  term: string;
  mode: "compact" | "all";
};

function statusClass(status: SubmissionStatus) {
  switch (status) {
    case "AWAITING_REVIEW": return "text-bg-warning";
    case "GRADED": return "text-bg-success";
    case "RESUBMITTED": return "text-bg-info";
    case "CLOSED": return "text-bg-secondary";
  }
}

function activityTypeLabel(type: string) {
  if (type === "LMS_QUIZ") return "LMS quiz";
  if (type === "QUIZ") return "Quiz";
  if (type === "ASSIGNMENT") return "Assignment";
  if (type === "LESSON") return "Lesson";
  if (type === "RESOURCE") return "Resource";
  return "Learning activity";
}

function formatDate(value: string) {
  return new Intl.DateTimeFormat("en-PH", {
    dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Manila"
  }).format(new Date(value));
}

function queryString(
  mode: "compact" | "all", classId: string, academicYear: string,
  term: string, status: string, cursor?: string
) {
  const params = new URLSearchParams({
    limit: mode === "compact" ? "8" : "20",
    status: mode === "compact" ? "ALL" : status
  });
  if (classId) params.set("classId", classId);
  if (academicYear) params.set("academicYear", academicYear);
  if (term) params.set("term", term);
  if (cursor) params.set("cursor", cursor);
  return params.toString();
}

export default function StudentSubmissionMonitoring({ schoolSlug, academicYear, term, mode }: Props) {
  const [classes, setClasses] = useState<ClassOption[]>([]);
  const [rows, setRows] = useState<SubmissionEntry[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [classId, setClassId] = useState("");
  const [yearFilter, setYearFilter] = useState(academicYear);
  const [termFilter, setTermFilter] = useState(term);
  const [status, setStatus] = useState("ALL");
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [failure, setFailure] = useState("");

  const years = useMemo(() =>
    [...new Set(classes.map(item => item.academicYear))].sort((a, b) => b.localeCompare(a)),
    [classes]
  );
  const terms = useMemo(() => [...new Set(classes
    .filter(item => (!classId || item.id === classId) && (!yearFilter || item.academicYear === yearFilter))
    .map(item => item.term))].sort(),
  [classes, classId, yearFilter]);

  useEffect(() => {
    const controller = new AbortController();
    const load = async () => {
      setLoading(true);
      setFailure("");
      setRows([]);
      setNextCursor(null);
      try {
        const response = await fetch(\`/api/student/submission-monitoring?\${queryString(mode, classId, yearFilter, termFilter, status)}\`, {
          cache: "no-store", signal: controller.signal
        });
        const data = await response.json().catch(() => null);
        if (!response.ok || !data) throw new Error(data?.error || "Could not load your submissions.");
        setClasses(data.classes ?? []);
        setRows(data.submissions ?? []);
        setNextCursor(data.nextCursor ?? null);
      } catch (error) {
        if (!controller.signal.aborted) {
          setFailure(error instanceof Error ? error.message : "Could not load your submissions.");
        }
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    };
    void load();
    return () => controller.abort();
  }, [mode, classId, yearFilter, termFilter, status]);

  async function loadMore() {
    if (!nextCursor || loadingMore) return;
    setLoadingMore(true);
    setFailure("");
    try {
      const response = await fetch(\`/api/student/submission-monitoring?\${queryString(mode, classId, yearFilter, termFilter, status, nextCursor)}\`, {
        cache: "no-store"
      });
      const data = await response.json().catch(() => null);
      if (!response.ok || !data) throw new Error(data?.error || "Could not load more submissions.");
      setRows(current => {
        const seen = new Set(current.map(row => row.source + ":" + row.id));
        return [...current, ...(data.submissions ?? []).filter((row: SubmissionEntry) =>
          !seen.has(row.source + ":" + row.id))];
      });
      setNextCursor(data.nextCursor ?? null);
    } catch (error) {
      setFailure(error instanceof Error ? error.message : "Could not load more submissions.");
    } finally {
      setLoadingMore(false);
    }
  }

  const viewAllHref = \`/\${encodeURIComponent(schoolSlug)}/my-submissions\`;
  return <section className="surface mb-3 student-submission-monitoring" aria-labelledby={\`student-submissions-heading-\${mode}\`}>
    <div className="d-flex flex-wrap justify-content-between align-items-start gap-2 mb-3">
      <div>
        <span className="eyebrow">{mode === "compact" ? "YOUR ACTIVITY" : "SUBMISSION HISTORY"}</span>
        <h2 id={\`student-submissions-heading-\${mode}\`} className="mb-1">{mode === "compact" ? "My recent submissions" : "My submissions"}</h2>
        <p className="small text-secondary mb-0">
          {mode === "compact"
            ? \`Your latest assignment and quiz submissions for \${term} · \${academicYear}.\`
            : "Track assignment submissions and quiz attempts across your enrolled classes."}
        </p>
      </div>
      {mode === "compact"
        ? <a className="btn btn-sm btn-outline-primary" href={viewAllHref}>View all submissions</a>
        : <a className="btn btn-sm btn-outline-secondary" href={\`/\${encodeURIComponent(schoolSlug)}/overview\`}>Back to overview</a>}
    </div>

    {mode === "all" && <div className="row g-2 mb-3" aria-label="Submission history filters">
      <div className="col-12 col-md-3">
        <label className="form-label small mb-1" htmlFor="student-submission-class">Class</label>
        <select id="student-submission-class" className="form-select form-select-sm" value={classId}
          onChange={event => {
            const next = classes.find(item => item.id === event.target.value);
            setClassId(next?.id ?? "");
            setYearFilter(next?.academicYear ?? academicYear);
            setTermFilter(next?.term ?? term);
          }}>
          <option value="">All classes</option>
          {classes.map(item => <option key={item.id} value={item.id}>{item.code} · {item.title}</option>)}
        </select>
      </div>
      <div className="col-12 col-md-3">
        <label className="form-label small mb-1" htmlFor="student-submission-year">Academic year</label>
        <select id="student-submission-year" className="form-select form-select-sm" value={yearFilter}
          onChange={event => { setYearFilter(event.target.value); setClassId(""); setTermFilter(""); }}>
          <option value="">All school years</option>
          {years.map(value => <option key={value}>{value}</option>)}
        </select>
      </div>
      <div className="col-12 col-md-3">
        <label className="form-label small mb-1" htmlFor="student-submission-term">Semester / term</label>
        <select id="student-submission-term" className="form-select form-select-sm" value={termFilter}
          onChange={event => setTermFilter(event.target.value)}>
          <option value="">All terms</option>
          {terms.map(value => <option key={value}>{value}</option>)}
        </select>
      </div>
      <div className="col-12 col-md-3">
        <label className="form-label small mb-1" htmlFor="student-submission-status">Status</label>
        <select id="student-submission-status" className="form-select form-select-sm" value={status}
          onChange={event => setStatus(event.target.value)}>
          <option value="ALL">All statuses</option>
          <option value="AWAITING_REVIEW">Awaiting review</option>
          <option value="GRADED">Graded</option>
          <option value="RESUBMITTED">Resubmitted</option>
          <option value="CLOSED">Closed</option>
        </select>
      </div>
    </div>}

    {failure && <div className="alert alert-danger py-2" role="alert">{failure}</div>}
    {loading ? <p className="text-secondary mb-0" role="status">Loading submissions…</p>
      : !rows.length ? <p className="text-secondary mb-0">
          {mode === "compact"
            ? "You have no recorded submissions for this academic period yet."
            : "No submissions match these filters."}
        </p>
      : <div className="list-group list-group-flush">
        {rows.map(entry => <article className="list-group-item px-0 py-3" key={entry.source + ":" + entry.id}>
          <div className="d-flex flex-wrap justify-content-between align-items-start gap-2">
            <div className="flex-grow-1 min-w-0">
              <div className="d-flex flex-wrap align-items-center gap-2 mb-1">
                <strong className="text-break">{entry.activityTitle}</strong>
                <span className={\`badge \${statusClass(entry.status)}\`}>{submissionStatusLabel(entry.status)}</span>
                {entry.isLate && <span className="badge text-bg-warning">Late</span>}
              </div>
              <div className="small text-secondary">{entry.classCode} · {entry.classTitle}</div>
              <div className="small text-secondary">
                {activityTypeLabel(entry.activityType)} · {entry.term} · {entry.academicYear}
                {entry.revision > 1
                  ? \` · \${entry.source === "ACTIVITY_SUBMISSION" ? "Revision" : "Attempt"} \${entry.revision}\`
                  : ""}
                {" · Submitted "}{formatDate(entry.submittedAt)}
              </div>
            </div>
            <a className="btn btn-sm btn-outline-primary flex-shrink-0"
              href={\`/student/classes/\${encodeURIComponent(entry.classId)}/activities\`}>Open class</a>
          </div>
        </article>)}
      </div>}

    {!loading && mode === "all" && nextCursor && <div className="text-center mt-3">
      <button type="button" className="btn btn-outline-primary btn-sm" disabled={loadingMore} onClick={() => void loadMore()}>
        {loadingMore ? "Loading…" : "Load more"}
      </button>
    </div>}
  </section>;
}
