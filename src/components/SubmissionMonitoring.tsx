"use client";

import { useEffect, useMemo, useState } from "react";
import type { SubmissionStatus } from "@/lib/submission-monitoring";
import { submissionStatusLabel } from "@/lib/submission-monitoring";

export type SubmissionMonitoringEntry = {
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
  studentName: string;
  studentNumber: string | null;
  submittedAt: string;
  status: SubmissionStatus;
  revision: number;
  attemptNumber: number | null;
  score: number | null;
  maxScore: number | null;
  isLate: boolean;
};

type ClassOption = {
  id: string;
  code: string;
  title: string;
  academicYear: string;
  term: string;
};

function makeMonitoringQuery(
  mode: "compact" | "all", classId: string, academicYear: string,
  term: string, status: string, cursor?: string
) {
  const query = new URLSearchParams({ limit: mode === "compact" ? "8" : "20", status });
  if (classId) query.set("classId", classId);
  if (academicYear) query.set("academicYear", academicYear);
  if (term) query.set("term", term);
  if (cursor) query.set("cursor", cursor);
  return query.toString();
}

type Props = {
  schoolSlug: string;
  mode: "compact" | "all";
  initialClassId?: string;
  initialAcademicYear?: string;
  initialTerm?: string;
  initialStatus?: string;
  onOpen?: (entry: SubmissionMonitoringEntry) => void;
};

function formatDate(value: string) {
  return new Intl.DateTimeFormat("en-PH", {
    dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Manila"
  }).format(new Date(value));
}

function typeLabel(type: string) {
  if (type === "LMS_QUIZ") return "LMS quiz";
  if (type === "QUIZ") return "Quiz";
  if (type === "ASSIGNMENT") return "Assignment";
  if (type === "LESSON") return "Lesson";
  if (type === "RESOURCE") return "Resource";
  return "Learning activity";
}

function badgeClass(status: SubmissionStatus) {
  switch (status) {
    case "AWAITING_REVIEW": return "text-bg-warning";
    case "GRADED": return "text-bg-success";
    case "RESUBMITTED": return "text-bg-info";
    case "CLOSED": return "text-bg-secondary";
  }
}

function reviewHref(schoolSlug: string, entry: SubmissionMonitoringEntry) {
  const params = new URLSearchParams({
    class: entry.classId,
    section: "activities",
    activityId: entry.activityId
  });
  if (entry.source === "ACTIVITY_SUBMISSION") params.set("submissionId", entry.id);
  else if (entry.source === "LEGACY_QUIZ_ATTEMPT") params.set("quizAttemptId", entry.id);
  else params.set("lmsAttemptId", entry.id);
  return `/${encodeURIComponent(schoolSlug)}/classes?${params.toString()}`;
}

export function SubmissionMonitoring({
  schoolSlug, mode, initialClassId = "", initialAcademicYear = "",
  initialTerm = "", initialStatus = "ALL", onOpen
}: Props) {
  const [classes, setClasses] = useState<ClassOption[]>([]);
  const [rows, setRows] = useState<SubmissionMonitoringEntry[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [classId, setClassId] = useState(initialClassId);
  const [academicYear, setAcademicYear] = useState(initialAcademicYear);
  const [term, setTerm] = useState(initialTerm);
  const [status, setStatus] = useState(initialStatus);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [failure, setFailure] = useState("");

  const years = useMemo(
    () => [...new Set(classes.map(item => item.academicYear))].sort().reverse(),
    [classes]
  );
  const terms = useMemo(() => [...new Set(classes
    .filter(item => (!classId || item.id === classId) && (!academicYear || item.academicYear === academicYear))
    .map(item => item.term))].sort(), [classes, classId, academicYear]);

  useEffect(() => {
    const controller = new AbortController();
    const load = async () => {
      if (controller.signal.aborted) return;
      setLoading(true);
      setFailure("");
      setRows([]);
      setNextCursor(null);
      try {
        const response = await fetch(`/api/teacher/submission-monitoring?${makeMonitoringQuery(mode, classId, academicYear, term, status)}`, {
          cache: "no-store", signal: controller.signal
        });
        const data = await response.json().catch(() => null);
        if (!response.ok || !data) throw new Error(data?.error || "Could not load submissions.");
        setClasses(data.classes ?? []);
        setRows(data.submissions ?? []);
        setNextCursor(data.nextCursor ?? null);
      } catch (error) {
        if (!controller.signal.aborted) {
          setFailure(error instanceof Error ? error.message : "Could not load submissions.");
        }
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    };
    void Promise.resolve().then(load);
    return () => controller.abort();
  }, [mode, classId, academicYear, term, status]);

  async function loadMore() {
    if (!nextCursor || loadingMore) return;
    setLoadingMore(true);
    setFailure("");
    try {
      const response = await fetch(`/api/teacher/submission-monitoring?${makeMonitoringQuery(mode, classId, academicYear, term, status, nextCursor)}`, {
        cache: "no-store"
      });
      const data = await response.json().catch(() => null);
      if (!response.ok || !data) throw new Error(data?.error || "Could not load more submissions.");
      setRows(current => {
        const seen = new Set(current.map(row => row.source + ":" + row.id));
        return [...current, ...(data.submissions ?? []).filter((row: SubmissionMonitoringEntry) =>
          !seen.has(row.source + ":" + row.id))];
      });
      setNextCursor(data.nextCursor ?? null);
    } catch (error) {
      setFailure(error instanceof Error ? error.message : "Could not load more submissions.");
    } finally {
      setLoadingMore(false);
    }
  }

  const viewAllQuery = new URLSearchParams();
  viewAllQuery.set("classId", classId || "ALL");
  viewAllQuery.set("academicYear", academicYear || "ALL");
  viewAllQuery.set("term", term || "ALL");
  viewAllQuery.set("status", status || "ALL");
  const viewAllHref = `/${encodeURIComponent(schoolSlug)}/submissions?${viewAllQuery.toString()}`;

  return <section className="surface mb-3 submission-monitoring" aria-labelledby="submission-monitoring-heading">
    <div className="d-flex flex-wrap justify-content-between align-items-start gap-2 mb-3">
      <div>
        <h2 id="submission-monitoring-heading" className="mb-1">
          {mode === "compact" ? "Recent submissions" : "Submission Monitoring"}
        </h2>
        <p className="small text-secondary mb-0">
          {mode === "compact"
            ? `Latest student work for ${term || "all terms"} · ${academicYear || "all school years"}. Select an entry to review the exact submission.`
            : "Review assignment submissions and quiz attempts across your classes and academic periods."}
        </p>
      </div>
      {mode === "compact" && <a className="btn btn-sm btn-outline-primary" href={viewAllHref}>View all submissions</a>}
    </div>

    {mode === "all" && <>
    <div className="row g-2 mb-3" aria-label="Submission filters">
      <div className="col-12 col-md-3">
        <label className="form-label small mb-1" htmlFor={`submission-filter-class-${mode}`}>Class</label>
        <select id={`submission-filter-class-${mode}`} className="form-select form-select-sm" value={classId}
          onChange={event => {
            const nextClass = classes.find(item => item.id === event.target.value);
            setClassId(nextClass?.id ?? "");
            setAcademicYear(nextClass?.academicYear ?? academicYear);
            setTerm(nextClass?.term ?? "");
          }}>
          <option value="">All classes</option>
          {classes.map(item => <option key={item.id} value={item.id}>{item.code} · {item.title}</option>)}
        </select>
      </div>
      <div className="col-12 col-md-3">
        <label className="form-label small mb-1" htmlFor={`submission-filter-year-${mode}`}>Academic year</label>
        <select id={`submission-filter-year-${mode}`} className="form-select form-select-sm" value={academicYear}
          onChange={event => { setAcademicYear(event.target.value); setTerm(""); }}>
          <option value="">All school years</option>
          {years.map(value => <option key={value} value={value}>{value}</option>)}
        </select>
      </div>
      <div className="col-12 col-md-3">
        <label className="form-label small mb-1" htmlFor={`submission-filter-term-${mode}`}>Semester / term</label>
        <select id={`submission-filter-term-${mode}`} className="form-select form-select-sm" value={term}
          onChange={event => setTerm(event.target.value)}>
          <option value="">All terms</option>
          {terms.map(value => <option key={value} value={value}>{value}</option>)}
        </select>
      </div>
      <div className="col-12 col-md-3">
        <label className="form-label small mb-1" htmlFor={`submission-filter-status-${mode}`}>Status</label>
        <select id={`submission-filter-status-${mode}`} className="form-select form-select-sm" value={status}
          onChange={event => setStatus(event.target.value)}>
          <option value="ALL">All statuses</option>
          <option value="AWAITING_REVIEW">Awaiting review</option>
          <option value="GRADED">Graded</option>
          <option value="RESUBMITTED">Resubmitted</option>
          <option value="CLOSED">Closed</option>
        </select>
      </div>
    </div>
    </>}

    {failure && <div className="alert alert-danger py-2" role="alert">{failure}</div>}
    {loading ? <p className="text-secondary mb-0" role="status">Loading submissions…</p>
      : !rows.length ? <p className="text-secondary mb-0">No submissions match these filters.</p>
      : <div className="list-group list-group-flush">
        {rows.map(entry => <article className="list-group-item px-0 py-3" key={entry.source + ":" + entry.id}>
          <div className="d-flex flex-wrap justify-content-between align-items-start gap-2">
            <div className="flex-grow-1 min-w-0">
              <div className="d-flex flex-wrap align-items-center gap-2 mb-1">
                <strong className="text-break">{entry.activityTitle}</strong>
                <span className={`badge ${badgeClass(entry.status)}`}>{submissionStatusLabel(entry.status)}</span>
                {entry.isLate && <span className="badge text-bg-warning">Late</span>}
              </div>
              <div className="small text-secondary">
                {entry.studentName}{entry.studentNumber ? ` · ${entry.studentNumber}` : ""}
                {" · "}{entry.classCode} · {entry.classTitle}
              </div>
              <div className="small text-secondary">
                {typeLabel(entry.activityType)} · {entry.term} · {entry.academicYear}
                {entry.revision > 1
                  ? ` · ${entry.source === "ACTIVITY_SUBMISSION" ? "Revision" : "Attempt"} ${entry.revision}`
                  : ""}
                {" · Submitted "}{formatDate(entry.submittedAt)}
              </div>
              {entry.score !== null && entry.maxScore !== null &&
                <div className="small text-secondary mt-1">Score: {entry.score} / {entry.maxScore}</div>}
            </div>
            {onOpen
              ? <button type="button" className="btn btn-sm btn-outline-primary flex-shrink-0"
                  onClick={() => onOpen(entry)}>Review</button>
              : <a className="btn btn-sm btn-outline-primary flex-shrink-0" href={reviewHref(schoolSlug, entry)}>Review</a>}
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
