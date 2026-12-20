"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";

type OutboxDeadLetter = {
  id: string;
  sessionId: string;
  sequence: number;
  attemptCount: number;
  lastErrorCode: string | null;
  deadAt: string;
  createdAt: string;
  sessionStatus: string;
};

type OperationsData = {
  observedAt: string;
  lookbackDays: number;
  runtimeEnabled: boolean;
  providerConfigured: boolean;
  health: { state: "CONFIGURED_UNVERIFIED" | "DISABLED" | "BLOCKED" | "ATTENTION" | "CRITICAL"; message: string };
  summary: {
    pendingCount: number;
    dueCount: number;
    retryScheduledCount: number;
    expiredClaimCount: number;
    deadLetterCount: number;
    publishedLast24h: number;
    oldestPendingAt: string | null;
    newestDeadAt: string | null;
  };
  deadLetters: OutboxDeadLetter[];
};

const dateTime = (value: string | null) => value
  ? new Date(value).toLocaleString("en-PH", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Manila" })
  : "—";

export default function LiveQuizOperationsPanel({ backHref, schoolName }: {
  backHref: string;
  schoolName: string;
}) {
  const [data, setData] = useState<OperationsData | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [busyId, setBusyId] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const fetchOperations = useCallback(async () => {
    const response = await fetch("/api/lms/live-quiz/operations/outbox", {
      method: "GET",
      cache: "no-store"
    });
    const payload = await response.json().catch(() => null);
    if (!response.ok) {
      throw new Error(typeof payload?.error === "string" ? payload.error : "Live Quiz operations could not be loaded.");
    }
    return payload as OperationsData;
  }, []);

  const load = useCallback(async (quiet = false) => {
    if (quiet) setRefreshing(true);
    else setLoading(true);
    setError("");
    try {
      setData(await fetchOperations());
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Live Quiz operations could not be loaded.");
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [fetchOperations]);

  useEffect(() => {
    let active = true;
    fetchOperations()
      .then(payload => { if (active) setData(payload); })
      .catch(cause => {
        if (active) setError(cause instanceof Error ? cause.message : "Live Quiz operations could not be loaded.");
      })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [fetchOperations]);

  async function requeue(item: OutboxDeadLetter) {
    if (busyId || !data?.runtimeEnabled || !data.providerConfigured) return;
    const confirmed = window.confirm(
      "Requeue notification " + item.id + " for one bounded provider retry? The durable session event will not be changed."
    );
    if (!confirmed) return;

    setBusyId(item.id);
    setError("");
    setNotice("");
    try {
      const response = await fetch("/api/lms/live-quiz/operations/outbox", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        cache: "no-store",
        body: JSON.stringify({ outboxId: item.id })
      });
      const payload = await response.json().catch(() => null);
      if (!response.ok) {
        throw new Error(typeof payload?.error === "string" ? payload.error : "The notification could not be requeued.");
      }
      setNotice(
        "Notification requeued. Immediate dispatch published " + (payload?.dispatched ?? 0) +
        " and scheduled " + (payload?.retried ?? 0) + " for another retry."
      );
      await load(true);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "The notification could not be requeued.");
    } finally {
      setBusyId("");
    }
  }

  const metrics = data?.summary;
  const cards = metrics ? [
    { label: "Pending", value: metrics.pendingCount, detail: "Unpublished queue items" },
    { label: "Due now", value: metrics.dueCount, detail: "Ready for dispatch" },
    { label: "Expired claims", value: metrics.expiredClaimCount, detail: "Claims older than 30 seconds" },
    { label: "Dead letters", value: metrics.deadLetterCount, detail: "Require operator review" },
    { label: "Published · 24h", value: metrics.publishedLast24h, detail: "Recent provider wake-ups" },
    { label: "Scheduled retries", value: metrics.retryScheduledCount, detail: "Waiting for backoff" }
  ] : [];

  return <main className="container py-4" data-bs-theme="light">
    <header className="d-flex flex-wrap justify-content-between align-items-start gap-3 mb-4">
      <div>
        <Link href={backHref} className="small text-decoration-none">← Back to school administration</Link>
        <p className="eyebrow text-primary mt-3 mb-1">SAGA OPERATIONS</p>
        <h1 className="h2 fw-bold mb-1">Live Quiz notification health</h1>
        <p className="text-secondary mb-0">{schoolName} · School-scoped operations only</p>
      </div>
      <button type="button" className="btn btn-outline-primary" disabled={loading || refreshing} onClick={() => void load(true)}>
        {refreshing ? "Refreshing…" : "Refresh status"}
      </button>
    </header>

    {error && <div className="alert alert-danger" role="alert">{error}</div>}
    {notice && <div className="alert alert-success" role="status">{notice}</div>}

    {loading ? <div className="surface p-5 text-center" role="status">Loading Live Quiz notification health…</div> : data ? <>
      <section className="surface p-3 p-md-4 mb-3" aria-labelledby="live-quiz-health-heading">
        <div className="d-flex flex-wrap align-items-center justify-content-between gap-2">
          <div>
            <h2 id="live-quiz-health-heading" className="h5 mb-1">Operations health</h2>
            <p className="mb-0">{data.health.message}</p>
          </div>
          <span className={"badge " + (
            data.health.state === "CRITICAL" ? "text-bg-danger" :
            data.health.state === "ATTENTION" ? "text-bg-warning" :
            data.health.state === "CONFIGURED_UNVERIFIED" ? "text-bg-success" : "text-bg-secondary"
          )}>{data.health.state}</span>
        </div>
      </section>

      <section className="surface p-3 p-md-4 mb-3" aria-labelledby="live-quiz-runtime-heading">
        <div className="d-flex flex-wrap align-items-center justify-content-between gap-3">
          <div>
            <h2 id="live-quiz-runtime-heading" className="h5 mb-1">Runtime readiness</h2>
            <p className="small text-secondary mb-0">This screen does not enable Live Quiz or change provider credentials. Credential presence does not prove live provider delivery.</p>
          </div>
          <span className={"badge " + (data.runtimeEnabled && data.providerConfigured ? "text-bg-success" : "text-bg-secondary")}>
            {data.runtimeEnabled && data.providerConfigured ? "Credentials present · live verification pending" : "Not enabled for classroom use"}
          </span>
        </div>
        <div className="row g-3 mt-1">
          <div className="col-12 col-md-6">
            <div className="border rounded-3 p-3 h-100">
              <span className="small text-secondary d-block">Server runtime flag</span>
              <strong>{data.runtimeEnabled ? "Enabled" : "Disabled"}</strong>
            </div>
          </div>
          <div className="col-12 col-md-6">
            <div className="border rounded-3 p-3 h-100">
              <span className="small text-secondary d-block">Shared Upstash provider configuration</span>
              <strong>{data.providerConfigured ? "Present" : "Not configured"}</strong>
            </div>
          </div>
        </div>
        <p className="small text-secondary mt-3 mb-0">
          Queue metrics cover sessions created within the last {data.lookbackDays} days. Last checked {dateTime(data.observedAt)}.
        </p>
      </section>

      <section className="row g-3 mb-3" aria-label="Notification queue counters">
        {cards.map(card => <div className="col-6 col-lg-4" key={card.label}>
          <div className="surface p-3 h-100">
            <span className="small text-secondary d-block">{card.label}</span>
            <strong className="fs-3 tabular-nums">{card.value.toLocaleString()}</strong>
            <span className="small text-secondary d-block">{card.detail}</span>
          </div>
        </div>)}
      </section>

      <section className="surface p-3 p-md-4" aria-labelledby="live-quiz-dead-letters-heading">
        <div className="d-flex flex-wrap justify-content-between align-items-center gap-2 mb-3">
          <div>
            <h2 id="live-quiz-dead-letters-heading" className="h5 mb-1">Dead-lettered notifications</h2>
            <p className="small text-secondary mb-0">At most 20 recent items are shown. Requeue does not alter quiz answers or event history.</p>
          </div>
          <span className="badge text-bg-light">{data.deadLetters.length} shown</span>
        </div>
        {data.deadLetters.length === 0 ? <p className="text-secondary mb-0">No dead-lettered notifications were found in this school’s 30-day operations window.</p> : (
          <div className="table-responsive">
            <table className="table table-sm align-middle mb-0">
              <thead><tr>
                <th scope="col">Session / event</th>
                <th scope="col">Attempts</th>
                <th scope="col">Last error</th>
                <th scope="col">Dead-lettered</th>
                <th scope="col"><span className="visually-hidden">Action</span></th>
              </tr></thead>
              <tbody>{data.deadLetters.map(item => <tr key={item.id}>
                <td>
                  <code className="small d-block">{item.sessionId}</code>
                  <span className="small text-secondary">Sequence {item.sequence} · {item.sessionStatus}</span>
                </td>
                <td className="tabular-nums">{item.attemptCount}</td>
                <td><code>{item.lastErrorCode || "Unknown"}</code></td>
                <td className="small">{dateTime(item.deadAt)}</td>
                <td className="text-end">
                  <button type="button" className="btn btn-sm btn-outline-primary"
                    disabled={!data.runtimeEnabled || !data.providerConfigured || Boolean(busyId)}
                    onClick={() => void requeue(item)}>
                    {busyId === item.id ? "Requeueing…" : "Requeue"}
                  </button>
                </td>
              </tr>)}</tbody>
            </table>
          </div>
        )}
        {(!data.runtimeEnabled || !data.providerConfigured) && data.deadLetters.length > 0 && (
          <p className="small text-secondary mt-3 mb-0">
            Manual recovery is disabled until the server runtime and shared notification provider are configured. This screen never bypasses those safeguards.
          </p>
        )}
      </section>
      <p className="small text-secondary mt-3 mb-0">
        This is a notification-delivery diagnostic, not an academic record. Students recover current session state through authenticated event replay even when a wake-up notification is unavailable.
      </p>
    </> : <div className="surface p-4">No operations data is available.</div>}
  </main>;
}
