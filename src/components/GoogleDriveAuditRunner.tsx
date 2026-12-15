"use client";

import { useState, type FormEvent } from "react";
import Link from "next/link";
import type { GoogleDriveAuditSummary } from "@/lib/google-drive-audit-summary";

function Count({ value }: { value: number | boolean | undefined }) {
  return <strong className="tabular-nums">{typeof value === "boolean" ? (value ? "Yes" : "No") : (value ?? 0).toLocaleString()}</strong>;
}

export default function GoogleDriveAuditRunner({ administratorName }: { administratorName: string }) {
  const [currentPassword, setCurrentPassword] = useState("");
  const [confirmed, setConfirmed] = useState(false);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState("");
  const [summary, setSummary] = useState<GoogleDriveAuditSummary | null>(null);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (running || !confirmed || !currentPassword) return;
    setRunning(true);
    setError("");
    setSummary(null);
    try {
      const response = await fetch("/api/tenant-management/google-drive-audit", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        cache: "no-store",
        body: JSON.stringify({ currentPassword, confirmed: true })
      });
      const payload = await response.json().catch(() => null);
      if (!response.ok) {
        throw new Error(typeof payload?.error === "string" ? payload.error : "The audit could not be completed.");
      }
      setSummary(payload as GoogleDriveAuditSummary);
      setCurrentPassword("");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "The audit could not be completed.");
    } finally {
      setRunning(false);
    }
  }

  const inventory = summary?.inventory;
  const findings = summary?.findings;
  const inventoryMetrics = inventory ? [
    ["Source records", inventory.sourceRecords],
    ["Distinct Drive files", inventory.distinctDriveFileIds],
    ["Scanned", inventory.scannedSuccessfullyDriveFileIds],
    ["Failed to scan", inventory.failedToScanDriveFileIds],
    ["Unresolved references", inventory.unresolvedDriveReferences],
    ["Not attempted", inventory.notAttemptedDriveFileIds]
  ] as const : [];

  return (
    <main className="container py-4" style={{ maxWidth: 960 }}>
      <div className="d-flex flex-wrap align-items-center justify-content-between gap-3 mb-4">
        <div>
          <p className="text-uppercase small fw-semibold text-primary mb-1">SAGA Portal · Security tools</p>
          <h1 className="h3 fw-bold mb-1">Google Drive access audit</h1>
          <p className="text-secondary mb-0">Filamer Christian University, Inc.</p>
        </div>
        <Link className="btn btn-outline-secondary" href="/manage">Back to management</Link>
      </div>

      <section className="card border-0 shadow-sm mb-4">
        <div className="card-body p-3 p-md-4">
          <h2 className="h5 fw-semibold">Read-only audit</h2>
          <p className="text-secondary">
            This tool inspects SAGA-linked FCU Drive files and reports access-risk counts.
            It does not create, update or revoke Google Drive permissions, and it does not
            save the detailed file-level report.
          </p>
          <div className="alert alert-info small mb-3" role="note">
            The audit is limited to six distinct Drive file IDs, two concurrent Drive requests,
            and up to two permission pages per file. An incomplete or failed scan is not evidence
            that a file is private.
          </div>
          <form onSubmit={submit} className="d-grid gap-3">
            <div>
              <label htmlFor="audit-current-password" className="form-label fw-semibold">Confirm your current SAGA password</label>
              <input
                id="audit-current-password"
                className="form-control"
                type="password"
                autoComplete="current-password"
                maxLength={100}
                required
                value={currentPassword}
                onChange={(event) => setCurrentPassword(event.target.value)}
                disabled={running}
              />
            </div>
            <label className="d-flex align-items-start gap-2">
              <input
                className="form-check-input mt-1"
                type="checkbox"
                checked={confirmed}
                onChange={(event) => setConfirmed(event.target.checked)}
                disabled={running}
                required
              />
              <span className="small">
                I understand this runs a read-only audit for FCU. It will inspect Google Drive
                access metadata but will not change sharing permissions.
              </span>
            </label>
            <button className="btn btn-primary" type="submit" disabled={running || !confirmed || !currentPassword}>
              {running ? "Inspecting Drive permissions…" : "Run FCU read-only audit"}
            </button>
            <p className="small text-secondary mb-0">
              Signed in as {administratorName}. The audit is restricted to the FCU tenant and is
              limited to three runs per 15 minutes for this account.
            </p>
          </form>
          {error && <div className="alert alert-danger mt-3 mb-0" role="alert">{error}</div>}
        </div>
      </section>

      {summary && inventory && findings && (
        <section className="card border-0 shadow-sm" aria-live="polite">
          <div className="card-body p-3 p-md-4">
            <div className="d-flex flex-wrap align-items-start justify-content-between gap-2 mb-3">
              <div>
                <h2 className="h5 fw-semibold mb-1">Audit results</h2>
                <p className="small text-secondary mb-0">Completed {new Date(summary.generatedAt).toLocaleString()}</p>
              </div>
              <span className="badge text-bg-success">Read-only</span>
            </div>

            <div className="row g-2 mb-3">
              {inventoryMetrics.map(([label, value]) => (
                <div className="col-6 col-md-4" key={label}>
                  <div className="rounded border p-3 h-100">
                    <div className="small text-secondary">{label}</div>
                    <div className="fs-4 fw-semibold"><Count value={value as number} /></div>
                  </div>
                </div>
              ))}
            </div>

            {(inventory.truncated || Number(inventory.failedToScanDriveFileIds) > 0 || Number(inventory.notAttemptedDriveFileIds) > 0) && (
              <div className="alert alert-warning" role="alert">
                This inventory is incomplete. Do not use it to authorize a permission migration or revoke any sharing.
              </div>
            )}
            {!inventory.permissionLedgerAvailable && (
              <div className="alert alert-warning" role="alert">
                The SAGA permission ledger is not available in the current production schema. This is expected
                before its separate migration, but it means no ledger history was available for comparison.
              </div>
            )}

            <h3 className="h6 fw-semibold mt-4">Access findings</h3>
            <div className="row g-2">
              {[
                ["Direct public permissions", findings.directPublicPermissions],
                ["Inherited public permissions", findings.inheritedPublicPermissions],
                ["Domain-wide permissions", findings.domainWidePermissions],
                ["Inherited permissions", findings.inheritedPermissions],
                ["Shared-drive files", findings.sharedDriveFiles],
                ["Owner metadata mismatches", findings.ownerMetadataMismatch],
                ["Missing owner connections", findings.ownerConnectionMissing],
                ["Unavailable owner tokens", findings.ownerTokenUnavailable],
                ["File read failures", findings.fileReadFailures],
                ["Ledger metadata mismatches", findings.ledgerMetadataMismatch],
                ["Ledger relationship problems", findings.ledgerRelationshipProblems],
                ["Revoked ledger grants still present", findings.ledgerRevokedPermissionStillPresent]
              ].map(([label, value]) => (
                <div className="col-12 col-sm-6" key={label}>
                  <div className="d-flex justify-content-between gap-3 border-bottom py-2">
                    <span className="small">{label}</span>
                    <Count value={value as number} />
                  </div>
                </div>
              ))}
            </div>

            {summary.issueCounts.length > 0 && (
              <>
                <h3 className="h6 fw-semibold mt-4">Issue codes</h3>
                <div className="table-responsive">
                  <table className="table table-sm align-middle mb-0">
                    <thead><tr><th scope="col">Issue code</th><th scope="col" className="text-end">Count</th></tr></thead>
                    <tbody>
                      {summary.issueCounts.map((item) => (
                        <tr key={item.code}><td><code>{item.code}</code></td><td className="text-end"><Count value={item.count} /></td></tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </>
            )}

            <div className="border-top mt-4 pt-3 small text-secondary">
              <p className="mb-2"><strong>Coverage:</strong> {summary.coverage.scopeLimitation}</p>
              <p className="mb-1">Database: {summary.guarantees.databaseTransaction}. Drive permission calls: {summary.guarantees.drivePermissionRequests}.</p>
              <p className="mb-0">OAuth refresh: {summary.guarantees.oauthRefresh}. No permission create, update or delete operations were performed.</p>
            </div>
          </div>
        </section>
      )}
    </main>
  );
}
