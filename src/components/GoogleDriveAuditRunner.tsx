"use client";

import { useState, type FormEvent } from "react";
import Link from "next/link";
import type { GoogleDriveAuditSummary } from "@/lib/google-drive-audit-summary";
import type { GoogleDriveStudentAccessReadiness } from "@/lib/google-drive-student-access-readiness.mjs";

type LegacyPilotStudent = {
  selectionToken: string | null;
  displayName: string;
  studentNumber: string | null;
  maskedGoogleEmail: string | null;
  status: string;
  eligible: boolean;
};
type LegacyPilotCandidate = {
  attachmentId: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  activityTitle: string;
  classLabel: string;
  ownerDriveConnected: boolean;
  maskedOwnerGoogleEmail: string | null;
  eligibleStudentCount: number;
  students: LegacyPilotStudent[];
};
type LegacyPilotGrantResponse = {
  completedAt: string;
  activityTitle: string;
  fileName: string;
  results: Array<{ displayName: string; status: "SAGA_MANAGED_ACCESS" | "EXTERNAL_DIRECT_ACCESS" | "FAILED" }>;
  counts: { sagaManagedAccess: number; externalDirectAccess: number; failed: number };
  auditRecorded: boolean;
  publicPermissionRemovalAllowed: false;
  permissionRevocations: 0;
};

type AuditPermissionDetail = {
  permissionType: string | null;
  role: string | null;
  inherited: boolean;
  inheritanceSourcePresent: boolean;
};

type AuditPermission = {
  type: string;
  role: string;
  emailAddress: string | null;
  domain: string | null;
  publicLinkDiscoverable: boolean | null;
  inherited: boolean;
  inheritanceSourcePresent: boolean;
  permissionDetails: AuditPermissionDetail[];
  deleted: boolean;
};

type AuditFileDetail = {
  resourceType: "FILE" | "FOLDER";
  name: string;
  mimeType: string | null;
  fileSizeBytes: number | null;
  contentComparison: {
    status: "MATCHED_IN_SCANNED_SET" | "NO_MATCH_IN_SCANNED_SET" | "UNAVAILABLE";
    matchingFileCount: number | null;
    basis: string;
  };
  storageLocation: string;
  shared: boolean;
  scanStatus: "SCANNED" | "PARTIAL" | "FAILED" | "NOT_ATTEMPTED";
  readFailureCategory:
    | "APP_NOT_AUTHORIZED_TO_FILE"
    | "NOT_FOUND_OR_NO_READ_ACCESS"
    | "PERMISSION_DENIED"
    | "OTHER_READ_FAILURE"
    | null;
  owner: {
    role: string;
    connectedGoogleAccount: string | null;
    driveOwnerAccounts: string[];
  };
  sourceReferences: Array<{ source: string; label: string | null }>;
  permissions: AuditPermission[];
  issues: string[];
};

type AuditUrlDiagnosis = {
  category: string;
  protocol: string;
  hostClass: string;
  pathClass: string;
  hasIdQueryParameter: boolean;
};

type AuditDetails = {
  files: AuditFileDetail[];
  folders: AuditFileDetail[];
  unresolvedReferences: Array<{ source: string; label: string | null; issue: string; urlDiagnosis: AuditUrlDiagnosis | null }>;
  disclosure: {
    containsProviderPermissionIds: boolean;
    containsDriveFileIds: boolean;
    containsSagaUserIds: boolean;
    containsRawUrls: boolean;
    containsRawChecksums: boolean;
    containsOAuthTokens: boolean;
    containsRawProviderErrors: boolean;
    persisted: boolean;
  };
};

function Count({ value }: { value: number | boolean | undefined }) {
  return <strong className="tabular-nums">{typeof value === "boolean" ? (value ? "Yes" : "No") : (value ?? 0).toLocaleString()}</strong>;
}

function permissionLabel(permission: AuditPermission) {
  if (permission.type === "anyone") return "Anyone with the link";
  if (permission.type === "domain") return permission.domain ? `Domain: ${permission.domain}` : "Domain-wide";
  if (permission.type === "user" || permission.type === "group") return permission.emailAddress || permission.type;
  return permission.type;
}

function formatFileSize(bytes: number | null) {
  if (bytes === null) return "Not returned";
  if (bytes < 1024) return `${bytes} B`;
  const units = ["KB", "MB", "GB", "TB"];
  let value = bytes / 1024;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  return `${value.toFixed(1)} ${units[unit]}`;
}

function contentComparisonLabel(file: AuditFileDetail) {
  const basis = file.contentComparison.basis === "DRIVE_SHA256_AND_SIZE"
    ? "SHA-256 + size"
    : file.contentComparison.basis === "DRIVE_MD5_AND_SIZE"
      ? "MD5 + size"
      : null;
  if (!basis) return "Drive size/checksum not available";
  if (file.contentComparison.status === "MATCHED_IN_SCANNED_SET") {
    return `Matches ${file.contentComparison.matchingFileCount} scanned files by ${basis}`;
  }
  return `No ${basis} match in this scanned set`;
}

function scanStatusClass(status: AuditFileDetail["scanStatus"]) {
  if (status === "SCANNED") return "text-bg-success";
  if (status === "PARTIAL") return "text-bg-warning";
  if (status === "FAILED") return "text-bg-danger";
  return "text-bg-secondary";
}

function isTeacherSharedFolderReference(file: AuditFileDetail) {
  return file.resourceType === "FOLDER" && file.sourceReferences.some(reference =>
    reference.source === "LEGACY_CLASS_ACTIVITY_MATERIAL_URL"
  );
}

function readFailureLabel(category: NonNullable<AuditFileDetail["readFailureCategory"]>) {
  switch (category) {
    case "APP_NOT_AUTHORIZED_TO_FILE":
      return "The connected SAGA Drive app has not been authorized to read this resource.";
    case "NOT_FOUND_OR_NO_READ_ACCESS":
      return "Drive reports that the resource is missing or the connected account lacks read access.";
    case "PERMISSION_DENIED":
      return "Google Drive denied the read request.";
    default:
      return "Google Drive returned another read failure.";
  }
}

export default function GoogleDriveAuditRunner({ administratorName }: { administratorName: string }) {
  const [currentPassword, setCurrentPassword] = useState("");
  const [confirmed, setConfirmed] = useState(false);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState("");
  const [summary, setSummary] = useState<GoogleDriveAuditSummary | null>(null);
  const [details, setDetails] = useState<AuditDetails | null>(null);
  const [readiness, setReadiness] = useState<GoogleDriveStudentAccessReadiness | null>(null);
  const [readinessGeneratedAt, setReadinessGeneratedAt] = useState<string | null>(null);
  const [readinessLoading, setReadinessLoading] = useState(false);
  const [readinessError, setReadinessError] = useState("");
  const [pilotCandidates, setPilotCandidates] = useState<LegacyPilotCandidate[]>([]);
  const [pilotSelectedAttachmentId, setPilotSelectedAttachmentId] = useState("");
  const [pilotSelectedTokens, setPilotSelectedTokens] = useState<string[]>([]);
  const [pilotCandidatesLoading, setPilotCandidatesLoading] = useState(false);
  const [pilotGranting, setPilotGranting] = useState(false);
  const [pilotPassword, setPilotPassword] = useState("");
  const [pilotConfirmed, setPilotConfirmed] = useState(false);
  const [pilotError, setPilotError] = useState("");
  const [pilotResults, setPilotResults] = useState<LegacyPilotGrantResponse | null>(null);


  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (running || !confirmed || !currentPassword) return;
    setRunning(true);
    setError("");
    setSummary(null);
    setDetails(null);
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
      setSummary(payload.summary as GoogleDriveAuditSummary);
      setDetails(payload.details as AuditDetails);
      setCurrentPassword("");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "The audit could not be completed.");
    } finally {
      setRunning(false);
    }
  }

  async function checkStudentIdentityReadiness() {
    if (readinessLoading) return;
    setReadinessLoading(true);
    setReadinessError("");
    try {
      const response = await fetch("/api/tenant-management/google-drive-audit/readiness", {
        method: "GET",
        cache: "no-store"
      });
      const payload = await response.json().catch(() => null);
      if (!response.ok) {
        throw new Error(typeof payload?.error === "string" ? payload.error : "The readiness check could not be completed.");
      }
      setReadiness(payload.readiness as GoogleDriveStudentAccessReadiness);
      setReadinessGeneratedAt(typeof payload.generatedAt === "string" ? payload.generatedAt : null);
    } catch (cause) {
      setReadinessError(cause instanceof Error ? cause.message : "The readiness check could not be completed.");
    } finally {
      setReadinessLoading(false);
    }
  }


  async function loadLegacyPilotCandidates() {
    if (pilotCandidatesLoading) return;
    setPilotCandidatesLoading(true);
    setPilotError("");
    setPilotResults(null);
    try {
      const response = await fetch("/api/tenant-management/google-drive-audit/legacy-pilot", {
        method: "GET",
        cache: "no-store"
      });
      const payload = await response.json().catch(() => null);
      if (!response.ok) throw new Error(typeof payload?.error === "string" ? payload.error : "Pilot candidates could not be loaded.");
      const candidates = Array.isArray(payload?.candidates) ? payload.candidates as LegacyPilotCandidate[] : [];
      setPilotCandidates(candidates);
      setPilotSelectedAttachmentId(candidates[0]?.attachmentId ?? "");
      setPilotSelectedTokens([]);
    } catch (cause) {
      setPilotError(cause instanceof Error ? cause.message : "Pilot candidates could not be loaded.");
    } finally {
      setPilotCandidatesLoading(false);
    }
  }

  function toggleLegacyPilotStudent(selectionToken: string, checked: boolean) {
    setPilotError("");
    setPilotResults(null);
    setPilotSelectedTokens((current) => {
      if (!checked) return current.filter((token) => token !== selectionToken);
      if (current.includes(selectionToken) || current.length >= 2) return current;
      return [...current, selectionToken];
    });
  }

  async function grantLegacyPilotAccess(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pilotGranting || pilotSelectedTokens.length !== 2 || !pilotSelectedAttachmentId || !pilotPassword || !pilotConfirmed) return;
    setPilotGranting(true);
    setPilotError("");
    setPilotResults(null);
    try {
      const response = await fetch("/api/tenant-management/google-drive-audit/legacy-pilot", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        cache: "no-store",
        body: JSON.stringify({
          attachmentId: pilotSelectedAttachmentId,
          selectionTokens: pilotSelectedTokens,
          currentPassword: pilotPassword,
          confirmed: true
        })
      });
      const payload = await response.json().catch(() => null);
      if (!response.ok) throw new Error(typeof payload?.error === "string" ? payload.error : "The restricted-access pilot could not be completed.");
      setPilotResults(payload as LegacyPilotGrantResponse);
      setPilotPassword("");
      setPilotConfirmed(false);
      setPilotSelectedTokens([]);
    } catch (cause) {
      setPilotError(cause instanceof Error ? cause.message : "The restricted-access pilot could not be completed.");
    } finally {
      setPilotGranting(false);
    }
  }

  const selectedPilotCandidate = pilotCandidates.find((candidate) => candidate.attachmentId === pilotSelectedAttachmentId) ?? null;

  const inventory = summary?.inventory;
  const findings = summary?.findings;
  const reviewResources = details ? [...details.files, ...details.folders] : [];
  const inventoryMetrics = inventory ? [
    ["Source records", inventory.sourceRecords],
    ["Distinct Drive files", inventory.distinctDriveFileIds],
    ["Files scanned", inventory.scannedSuccessfullyDriveFileIds],
    ["Files not scanned", Number(inventory.failedToScanDriveFileIds) + Number(inventory.notAttemptedDriveFileIds)],
    ["Distinct Drive folders", inventory.distinctDriveFolderIds],
    ["Folders scanned", inventory.scannedSuccessfullyDriveFolderIds],
    ["Folders not scanned", Number(inventory.failedToScanDriveFolderIds) + Number(inventory.notAttemptedDriveFolderIds)],
    ["Unresolved references", inventory.unresolvedDriveReferences]
  ] as const : [];

  return (
    <main className="container py-4" style={{ maxWidth: 1040 }}>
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
          <div className="d-flex flex-wrap align-items-start justify-content-between gap-3">
            <div>
              <h2 className="h5 fw-semibold mb-1">Student identity readiness</h2>
              <p className="small text-secondary mb-0">
                A separate database-only check of active class enrollments and verified Google identities.
                It does not call Google Drive, repeat the ACL audit, or change permissions.
              </p>
            </div>
            <button className="btn btn-outline-primary" type="button" onClick={checkStudentIdentityReadiness} disabled={readinessLoading}>
              {readinessLoading ? "Checking roster…" : "Check student identity coverage"}
            </button>
          </div>
          {readinessError && <div className="alert alert-danger mt-3 mb-0" role="alert">{readinessError}</div>}
          {readiness && (
            <div className="mt-3" aria-live="polite">
              {readinessGeneratedAt && <p className="small text-secondary mb-2">Database snapshot: {new Date(readinessGeneratedAt).toLocaleString()}</p>}
              <div className="row g-2">
                {[
                  ["Drive files referenced", readiness.distinctDriveFiles],
                  ["Classes with file references", readiness.referencedClassCount],
                  ["Active enrollment rows", readiness.activeEnrollmentRows],
                  ["Active roster members", readiness.distinctActiveRosterMembers],
                  ["Roster entries without SAGA accounts", readiness.rosterEntriesWithoutPortalAccount],
                  ["Verified Google identities", readiness.studentsWithVerifiedGoogleIdentity],
                  ["Missing verified identities", readiness.studentsMissingVerifiedGoogleIdentity]
                ].map(([label, value]) => (
                  <div className="col-6 col-md-4" key={label}>
                    <div className="rounded border p-3 h-100">
                      <div className="small text-secondary">{label}</div>
                      <div className="fs-4 fw-semibold"><Count value={value as number} /></div>
                    </div>
                  </div>
                ))}
              </div>
              <div className={`alert mt-3 mb-2 ${readiness.readyForRestrictedGrantProvisioning ? "alert-info" : "alert-warning"}`} role="status">
                {readiness.status === "NO_FILE_REFERENCES" && "No FCU class-activity Drive file references are currently available for this check."}
                {readiness.status === "NO_ACTIVE_ENROLLMENTS" && "No active student enrollments were found for the classes referencing these files. Keep existing file permissions unchanged and review the class roster."}
                {readiness.status === "BLOCKED_MISSING_VERIFIED_IDENTITIES" && <>
                  <span>Full-class restricted-access provisioning is blocked until every active roster member has a SAGA account and a verified Google identity linked to that account.</span>
                  <p className="small mt-2 mb-0">For the separate two-student pilot, each intended student should open <strong>Account menu → Edit profile → Verified Google identity → Link my Google account</strong>. Their Google email must match their verified SAGA email. A Google Drive upload connection does not count, and identity linking alone does not grant file access.</p>
                </>}
                {readiness.status === "IDENTITIES_COMPLETE_ACCESS_NOT_YET_VERIFIED" && "Identity coverage is complete. This only establishes eligibility to begin restricted-grant provisioning; it does not mean the students can open the Drive files yet."}
              </div>
              {readiness.classes.length > 0 && (
                <div className="table-responsive">
                  <table className="table table-sm align-middle mb-2">
                    <thead><tr><th scope="col">Class</th><th scope="col" className="text-end">Active roster entries</th><th scope="col" className="text-end">Verified identities</th><th scope="col" className="text-end">Missing identities</th><th scope="col" className="text-end">Without SAGA accounts</th></tr></thead>
                    <tbody>
                      {readiness.classes.map((item, index) => (
                        <tr key={`${item.classLabel}-${index}`}>
                          <td>{item.classLabel}</td>
                          <td className="text-end"><Count value={item.activeRosterEntries} /></td>
                          <td className="text-end"><Count value={item.verifiedGoogleIdentities} /></td>
                          <td className="text-end"><Count value={item.missingVerifiedGoogleIdentities} /></td>
                          <td className="text-end"><Count value={item.rosterEntriesWithoutPortalAccount} /></td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
              <p className="small text-secondary mb-0">
                Public permission removal remains blocked. The next stage must provision direct access, verify each intended student can open each file, and confirm an unrelated account is denied. No Drive permission is changed by this check.
              </p>
            </div>
          )}
        </div>
      </section>

      <section className="card border-0 shadow-sm mb-4" aria-labelledby="legacy-drive-pilot-heading">
        <div className="card-body p-3 p-md-4">
          <div className="d-flex flex-wrap align-items-start justify-content-between gap-2">
            <div>
              <h2 id="legacy-drive-pilot-heading" className="h5 fw-semibold">Legacy Drive grant-only pilot</h2>
              <p className="text-secondary mb-2">
                Provision direct reader access for one existing FCU class-activity PDF and exactly two selected students.
                This does not remove public access or alter inherited permissions.
              </p>
            </div>
            <button className="btn btn-outline-primary" type="button" onClick={loadLegacyPilotCandidates} disabled={pilotCandidatesLoading || pilotGranting}>
              {pilotCandidatesLoading ? "Loading candidates…" : "Load legacy pilot candidates"}
            </button>
          </div>

          <div className="alert alert-warning small mt-2 mb-3" role="note">
            This action creates only individual Google Drive user/reader grants through the existing SAGA permission ledger.
            It does not rerun the ACL audit, enumerate folders, revoke public access, or change inherited permissions.
            The two teacher-shared folder links remain outside this pilot.
          </div>

          {pilotError && <div className="alert alert-danger" role="alert">{pilotError}</div>}

          {pilotCandidates.length === 0 ? (
            <p className="small text-secondary mb-0">Load candidates to inspect the current FCU class-activity attachments and roster identity eligibility. This lookup is database-only.</p>
          ) : (
            <>
              <div className="mb-3">
                <label className="form-label fw-semibold" htmlFor="legacy-pilot-attachment">Existing class-activity PDF</label>
                <select
                  id="legacy-pilot-attachment"
                  className="form-select"
                  value={pilotSelectedAttachmentId}
                  onChange={(event) => {
                    setPilotSelectedAttachmentId(event.target.value);
                    setPilotSelectedTokens([]);
                    setPilotResults(null);
                  }}
                >
                  {pilotCandidates.map((candidate) => (
                    <option key={candidate.attachmentId} value={candidate.attachmentId}>
                      {candidate.classLabel} · {candidate.activityTitle} · {candidate.fileName}
                    </option>
                  ))}
                </select>
              </div>

              {selectedPilotCandidate && (
                <>
                  <div className="small text-secondary mb-3">
                    <div><strong>Class:</strong> {selectedPilotCandidate.classLabel}</div>
                    <div><strong>Activity:</strong> {selectedPilotCandidate.activityTitle}</div>
                    <div><strong>File:</strong> {selectedPilotCandidate.fileName}</div>
                    <div><strong>Original teacher Drive:</strong> {selectedPilotCandidate.ownerDriveConnected ? "Connected" : "Not connected"}{selectedPilotCandidate.maskedOwnerGoogleEmail ? " · " + selectedPilotCandidate.maskedOwnerGoogleEmail : ""}</div>
                    <div><strong>Eligible verified students:</strong> {selectedPilotCandidate.eligibleStudentCount}</div>
                  </div>

                  <p className="fw-semibold mb-2">Select exactly two eligible students</p>
                  {selectedPilotCandidate.students.length === 0 ? (
                    <p className="small text-warning">No active roster entries were found for this class.</p>
                  ) : (
                    <div className="list-group mb-3">
                      {selectedPilotCandidate.students.map((student, index) => {
                        const token = student.selectionToken;
                        const checked = Boolean(token && pilotSelectedTokens.includes(token));
                        return (
                          <label key={token ?? student.displayName + (student.studentNumber ?? "") + index} className={`list-group-item d-flex align-items-center gap-3 ${student.eligible ? "" : "text-secondary"}`}>
                            <input
                              className="form-check-input flex-shrink-0"
                              type="checkbox"
                              checked={checked}
                              disabled={!student.eligible || !token || (!checked && pilotSelectedTokens.length >= 2) || pilotGranting}
                              onChange={(event) => token && toggleLegacyPilotStudent(token, event.currentTarget.checked)}
                            />
                            <span className="flex-grow-1">
                              <span className="d-block fw-semibold">{student.displayName}{student.studentNumber ? " · " + student.studentNumber : ""}</span>
                              <span className="small text-secondary">{student.eligible ? "Verified Google identity · " + (student.maskedGoogleEmail ?? "email unavailable") : student.status === "GOOGLE_IDENTITY_NOT_LINKED" ? "Not linked — student must link their Google identity in SAGA Profile settings." : student.status.replaceAll("_", " ")}</span>
                            </span>
                          </label>
                        );
                      })}
                    </div>
                  )}

                  <form onSubmit={grantLegacyPilotAccess} className="border rounded p-3">
                    <p className="small mb-2"><strong>Selected:</strong> {pilotSelectedTokens.length} of 2</p>
                    <div className="mb-3">
                      <label htmlFor="legacy-pilot-password" className="form-label">Confirm with your current SAGA password</label>
                      <input
                        id="legacy-pilot-password"
                        className="form-control"
                        type="password"
                        autoComplete="current-password"
                        value={pilotPassword}
                        onChange={(event) => setPilotPassword(event.target.value)}
                        required
                        maxLength={100}
                      />
                    </div>
                    <div className="form-check mb-3">
                      <input
                        id="legacy-pilot-confirm"
                        className="form-check-input"
                        type="checkbox"
                        checked={pilotConfirmed}
                        onChange={(event) => setPilotConfirmed(event.currentTarget.checked)}
                      />
                      <label className="form-check-label small" htmlFor="legacy-pilot-confirm">
                        I authorize direct reader grants for only these two students and this one PDF. Existing public and inherited permissions must remain unchanged.
                      </label>
                    </div>
                    <button
                      className="btn btn-primary"
                      type="submit"
                      disabled={pilotGranting || !selectedPilotCandidate.ownerDriveConnected || pilotSelectedTokens.length !== 2 || !pilotPassword || !pilotConfirmed}
                    >
                      {pilotGranting ? "Provisioning reader access…" : "Grant restricted reader access to the two selected students"}
                    </button>
                  </form>
                </>
              )}
            </>
          )}

          {pilotResults && (
            <div className="alert alert-info mt-3 mb-0" role="status">
              <strong>Grant-only pilot result</strong>
              <div>{pilotResults.fileName} · {pilotResults.activityTitle}</div>
              <div className="small mt-1">
                SAGA-managed access: {pilotResults.counts.sagaManagedAccess} · Existing external direct access: {pilotResults.counts.externalDirectAccess} · Failed: {pilotResults.counts.failed}
              </div>
              <ul className="small mt-2 mb-2">
                {pilotResults.results.map((item, index) => (
                  <li key={index}>{item.displayName}: {item.status.replaceAll("_", " ")}</li>
                ))}
              </ul>
              <div className="small">Administrator audit event: {pilotResults.auditRecorded ? "recorded" : "not recorded; administrator review required"}</div>
              <div className="small">Public permission removal: not performed · Revocations: 0</div>
            </div>
          )}
        </div>
      </section>

      <section className="card border-0 shadow-sm mb-4">
        <div className="card-body p-3 p-md-4">
          <h2 className="h5 fw-semibold">Read-only audit</h2>
          <p className="text-secondary">
            This tool inspects SAGA-linked FCU Drive files and explicitly referenced folders, then reports
            access-risk counts plus a restricted file-and-folder report for authorized FCU administrators.
            It does not create, update or revoke Google Drive permissions, and it does not save the detailed report.
          </p>
          <div className="alert alert-info small mb-3" role="note">
            The audit scans up to six distinct Drive files and two separately counted Drive folders,
            with no more than two concurrent Drive requests and up to two permission pages per resource.
            Folder checks do not consume the six-file allowance. An incomplete scan is not evidence that access is private.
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
        <section className="card border-0 shadow-sm mb-4" aria-live="polite">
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

            {(inventory.truncated ||
              Number(inventory.failedToScanDriveFileIds) > 0 ||
              Number(inventory.notAttemptedDriveFileIds) > 0 ||
              Number(inventory.failedToScanDriveFolderIds) > 0 ||
              Number(inventory.notAttemptedDriveFolderIds) > 0) && (
              <div className="alert alert-warning" role="alert">
                {Number(inventory.failedToScanDriveFileIds) === 0 && Number(inventory.notAttemptedDriveFileIds) === 0 && !inventory.truncated
                  ? "All in-scope file IDs were scanned. Teacher-shared folder references could not be inspected by the connected app; preserve their links and request owner-side sharing verification. This does not establish that the folders are missing or private."
                  : "The file inventory is incomplete. Do not use it to authorize a permission migration or revoke any sharing."}
              </div>
            )}
            {!inventory.permissionLedgerAvailable && (
              <div className="alert alert-warning" role="alert">
                The SAGA permission ledger is not available in the current production schema. No ledger history was available for comparison.
              </div>
            )}

            <h3 className="h6 fw-semibold mt-4">Access findings</h3>
            <div className="row g-2">
              {[
                ["Direct public permissions · files", findings.directPublicPermissions],
                ["Inherited public permissions · files", findings.inheritedPublicPermissions],
                ["Domain-wide permissions · files", findings.domainWidePermissions],
                ["Inherited permissions · files", findings.inheritedPermissions],
                ["Direct public permissions · folders", findings.folderDirectPublicPermissions],
                ["Inherited public permissions · folders", findings.folderInheritedPublicPermissions],
                ["Domain-wide permissions · folders", findings.folderDomainWidePermissions],
                ["Inherited permissions · folders", findings.folderInheritedPermissions],
                ["Teacher-shared folder references · owner review", findings.folderReadFailures],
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

      {details && (
        <section className="card border-0 shadow-sm" aria-live="polite">
          <div className="card-body p-3 p-md-4">
            <div className="d-flex flex-wrap justify-content-between align-items-start gap-2 mb-3">
              <div>
                <h2 className="h5 fw-semibold mb-1">Restricted file and folder findings</h2>
                <p className="small text-secondary mb-0">Visible only in this authorized FCU administrator session. Report is held in page memory and is not saved.</p>
              </div>
              <span className="badge text-bg-warning">{details.files.length} files · {details.folders.length} folders</span>
            </div>

            {reviewResources.length === 0 && <p className="text-secondary mb-0">No resolved Drive files or folders were available in this scan.</p>}
            <div className="d-grid gap-3">
              {reviewResources.map((file, index) => (
                <article className="border rounded p-3" key={index}>
                  <div className="d-flex flex-wrap align-items-start justify-content-between gap-2">
                    <div className="me-2">
                      <h3 className="h6 fw-semibold mb-1">{file.name}</h3>
                      <p className="small text-secondary mb-0">
                        {file.resourceType === "FOLDER" ? "Google Drive folder" : (file.mimeType || "File type unavailable")} · {file.storageLocation}
                      </p>
                      {file.resourceType === "FILE" ? (
                        <p className="small text-secondary mb-0">
                          Size: {formatFileSize(file.fileSizeBytes)} · Content comparison: {contentComparisonLabel(file)}
                        </p>
                      ) : (
                        <p className="small text-secondary mb-0">Folder metadata and sharing permissions only; folder contents are not enumerated.</p>
                      )}
                    </div>
                    <span className={`badge ${isTeacherSharedFolderReference(file) ? "text-bg-warning" : scanStatusClass(file.scanStatus)}`}>{isTeacherSharedFolderReference(file) && file.scanStatus !== "SCANNED" ? "OWNER REVIEW" : file.scanStatus.replaceAll("_", " ")}</span>
                  </div>
                  {file.readFailureCategory && isTeacherSharedFolderReference(file) ? (
                    <p className="small text-warning mt-2 mb-0">
                      This is a teacher-supplied external folder link in an activity instruction, not a SAGA upload. SAGA could not read its Drive metadata; this does not establish that the folder is missing or private. Preserve the link and have the owner verify sharing directly in Google Drive. Folder contents are not enumerated.
                    </p>
                  ) : file.readFailureCategory ? (
                    <p className="small text-danger mt-2 mb-0">
                      Drive read diagnosis: {readFailureLabel(file.readFailureCategory)}
                    </p>
                  ) : null}
                  {file.scanStatus === "PARTIAL" && (
                    <p className="small text-warning mt-1 mb-0">
                      Metadata was read, but the permissions list did not complete.
                    </p>
                  )}

                  <div className="row g-2 mt-2">
                    <div className="col-12 col-md-6">
                      <div className="small text-secondary">Drive reports shared</div>
                      <div className="small fw-semibold">{file.shared ? "Yes" : "No / not reported"}</div>
                    </div>
                    <div className="col-12 col-md-6">
                      <div className="small text-secondary">SAGA owner role</div>
                      <div className="small fw-semibold">{file.owner.role}</div>
                    </div>
                    <div className="col-12 col-md-6">
                      <div className="small text-secondary">Connected Google account</div>
                      <div className="small fw-semibold text-break">{file.owner.connectedGoogleAccount || "Unavailable"}</div>
                    </div>
                    <div className="col-12">
                      <div className="small text-secondary">Google Drive owner account(s)</div>
                      <div className="small text-break">{file.owner.driveOwnerAccounts.length ? file.owner.driveOwnerAccounts.join(", ") : "Not returned by Drive"}</div>
                    </div>
                  </div>

                  <h4 className="small fw-semibold mt-3 mb-2">Sharing permissions ({file.permissions.length})</h4>
                  {file.permissions.length === 0 ? (
                    <p className="small text-secondary mb-0">No permission entries returned.</p>
                  ) : (
                    <div className="table-responsive">
                      <table className="table table-sm align-middle mb-2">
                        <thead><tr><th scope="col">Principal</th><th scope="col">Role</th><th scope="col">Inheritance summary</th><th scope="col">Per-entry details</th><th scope="col">Link discovery</th></tr></thead>
                        <tbody>
                          {file.permissions.map((permission, permissionIndex) => (
                            <tr key={permissionIndex}>
                              <td className="small text-break">
                                {permissionLabel(permission)}
                                {permission.deleted && <span className="d-block text-secondary">Deleted permission record</span>}
                              </td>
                              <td className="small">{permission.role}</td>
                              <td className="small">{permission.inherited ? "One or more inherited entries" : "No inherited entries reported"}</td>
                              <td className="small">
                                {permission.permissionDetails.length > 0 ? (
                                  <ul className="list-unstyled mb-0">
                                    {permission.permissionDetails.map((detail, detailIndex) => (
                                      <li key={detailIndex} className="mb-1">
                                        {(detail.permissionType || "Unknown type") + " · " + (detail.role || "Unknown role")} · {detail.inherited ? "Inherited" : "Direct"}
                                        {" · "}{detail.inheritanceSourcePresent ? "Source reference returned" : "No source reference returned"}
                                      </li>
                                    ))}
                                  </ul>
                                ) : "No per-entry inheritance details returned"}
                              </td>
                              <td className="small">{permission.type === "anyone" ? (permission.publicLinkDiscoverable ? "Discoverable" : "Link-only") : "—"}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}

                  {file.sourceReferences.length > 0 && (
                    <>
                      <h4 className="small fw-semibold mt-3 mb-1">SAGA references</h4>
                      <ul className="small mb-2">
                        {file.sourceReferences.map((reference, referenceIndex) => (
                          <li key={referenceIndex}>{reference.source}{reference.label ? ` — ${reference.label}` : ""}</li>
                        ))}
                      </ul>
                    </>
                  )}

                  {file.issues.length > 0 && (
                    <div className="small mt-2">
                      <strong>Review flags:</strong> {file.issues.map((issue) => <code className="me-2" key={issue}>{issue}</code>)}
                    </div>
                  )}
                </article>
              ))}
            </div>

            <div className="border-top mt-4 pt-3">
              <h3 className="h6 fw-semibold">Unresolved legacy references ({details.unresolvedReferences.length})</h3>
              {details.unresolvedReferences.length === 0 ? (
                <p className="small text-secondary mb-0">No unresolved legacy references in this scan.</p>
              ) : (
                <div className="table-responsive">
                  <table className="table table-sm align-middle mb-0">
                    <thead><tr><th scope="col">Source</th><th scope="col">Label</th><th scope="col">Issue</th><th scope="col">Sanitized URL diagnosis</th></tr></thead>
                    <tbody>
                      {details.unresolvedReferences.map((reference, index) => (
                        <tr key={index}>
                          <td className="small">{reference.source}</td>
                          <td className="small">{reference.label || "No label stored"}</td>
                          <td><code>{reference.issue}</code></td>
                          <td className="small">
                            {reference.urlDiagnosis ? (
                              <>
                                <code>{reference.urlDiagnosis.category}</code>
                                <div className="text-secondary">
                                  {reference.urlDiagnosis.protocol} · {reference.urlDiagnosis.hostClass} · {reference.urlDiagnosis.pathClass} · id parameter: {reference.urlDiagnosis.hasIdQueryParameter ? "present" : "absent"}
                                </div>
                              </>
                            ) : "Not available"}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>

            <div className="alert alert-info small mt-3 mb-0" role="note">
              This report omits Drive file IDs, permission IDs, SAGA user IDs, raw URLs, raw checksums, OAuth tokens and raw provider errors.
              Content matches use Drive-provided SHA-256 plus size when available, falling back to MD5 plus size. The checksum itself is never shown; a match is only a review candidate.
              It is not a permission-change tool. Do not revoke or edit sharing based solely on this report.
            </div>
          </div>
        </section>
      )}
    </main>
  );
}
