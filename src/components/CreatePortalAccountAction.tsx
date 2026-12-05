"use client";

import { useState, type FormEvent } from "react";

type Props = {
  schoolId: string;
  studentNumber: string;
  updatedAt: string | null;
  fullName: string;
  email: string;
  mode: "create" | "resend";
  onChanged: () => void;
};

export default function CreatePortalAccountAction({
  schoolId, studentNumber, updatedAt, fullName, email, mode, onChanged
}: Props) {
  const [expanded, setExpanded] = useState(false);
  const [actionMode, setActionMode] = useState(mode);
  const [password, setPassword] = useState("");
  const [confirmed, setConfirmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!updatedAt || busy || !confirmed || !password) return;
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const response = await fetch(
        "/api/tenant-management/schools/" + encodeURIComponent(schoolId) + "/portal-account",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            studentNumber,
            updatedAt,
            currentPassword: password,
            confirmedSchoolRecord: true
          })
        }
      );
      const data = await response.json();
      if (!response.ok) {
        if (data.accountPending) setActionMode("resend");
        throw new Error(data.error || "Could not create the student portal account.");
      }
      setPassword("");
      setConfirmed(false);
      setExpanded(false);
      setMessage(data.resentActivation
        ? "A new activation link was sent to " + email + "."
        : "The portal account was created. An activation link was sent to " + email + ".");
      onChanged();
    } catch (submitError) {
      setError(submitError instanceof Error ? submitError.message : "Could not create the student portal account.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="roster-action-control roster-create-account-control">
      <button
        type="button"
        className={"btn btn-sm roster-action-btn " + (actionMode === "create" ? "btn-outline-primary" : "btn-outline-secondary")}
        aria-label={actionMode === "create" ? "Create Portal Account for " + fullName : "Resend activation for " + fullName}
        title={actionMode === "create" ? "Create a portal account and send an activation link" : "Resend the activation link"}
        aria-expanded={expanded}
        onClick={() => { setExpanded(value => !value); setError(""); }}
        disabled={busy}
      >
        {actionMode === "create" ? "Create account" : "Resend link"}
      </button>
      {message && <span className="small text-success" role="status">{message}</span>}
      {error && <span className="small text-danger" role="alert">{error}</span>}
      {expanded && (
        <form onSubmit={submit} className="border rounded-3 p-3 mt-1 bg-body-tertiary roster-action-form roster-create-account-form">
          <p className="small mb-2">
            SAGA will email a one-time activation link to <strong>{email}</strong>. The student will set their own password and accept the Privacy Notice and Terms of Service before signing in.
          </p>
          <div className="mb-3">
            <label className="form-label small" htmlFor={"portal-account-password-" + studentNumber}>Your current password</label>
            <input
              id={"portal-account-password-" + studentNumber}
              type="password"
              className="form-control form-control-sm"
              autoComplete="current-password"
              maxLength={100}
              value={password}
              onChange={event => setPassword(event.target.value)}
              required
            />
          </div>
          <label className="form-check d-flex align-items-start gap-2 mb-3">
            <input
              className="form-check-input mt-1"
              type="checkbox"
              checked={confirmed}
              onChange={event => setConfirmed(event.target.checked)}
              required
            />
            <span className="form-check-label small">
              I confirm that {fullName}&apos;s identity, student number, and email address match official school records.
            </span>
          </label>
          <div className="d-flex flex-wrap gap-2">
            <button type="submit" className="btn btn-primary btn-sm" disabled={busy || !confirmed || !password}>
              {busy ? "Sending…" : actionMode === "create" ? "Create and send activation" : "Resend activation link"}
            </button>
            <button type="button" className="btn btn-outline-secondary btn-sm" disabled={busy} onClick={() => setExpanded(false)}>
              Cancel
            </button>
          </div>
        </form>
      )}
    </div>
  );
}
