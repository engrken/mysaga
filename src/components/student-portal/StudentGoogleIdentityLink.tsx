"use client";

import { useEffect, useState } from "react";

type IdentityStatus = {
  linked: boolean;
  googleEmail: string | null;
  canLink: boolean;
  reason: string | null;
};

const ERROR_MESSAGES: Record<string, string> = {
  "account-unavailable": "Your SAGA student account must be active and email-verified before linking Google.",
  "invalid-state": "The Google identity-link request expired or could not be verified. Please try again.",
  "token-exchange-failed": "Google could not complete identity verification. Please try again.",
  "identity-unverified": "Google did not return a verified email address. Choose a verified Google account.",
  "session-required": "Your SAGA session changed during verification. Sign in to the same student account and try again.",
  "email-mismatch": "The Google email must exactly match the verified sign-in email on your SAGA student account.",
  "identity-conflict": "This Google account is already linked to another SAGA account at your school. Contact your school administrator.",
  "identity-already-linked": "Your SAGA account is already linked to a different Google account. Contact your school administrator.",
  "throttled": "Too many linking attempts. Please wait before trying again.",
  "cancelled": "Google account linking was cancelled. No identity was linked.",
  "failed": "Google identity linking could not be completed. Please try again."
};

export default function StudentGoogleIdentityLink() {
  const [status, setStatus] = useState<IdentityStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  useEffect(() => {
    let active = true;
    const feedbackTimer = window.setTimeout(() => {
      if (!active) return;
      const params = new URLSearchParams(window.location.search);
      if (params.get("googleIdentityLink") === "success") {
        setNotice("Your verified Google identity is now linked to this SAGA account. No Drive permissions were changed.");
      }
      const errorCode = params.get("googleIdentityError");
      if (errorCode) setError(ERROR_MESSAGES[errorCode] || ERROR_MESSAGES.failed);
    }, 0);

    fetch("/api/student/google-identity", { cache: "no-store" })
      .then(async response => {
        const data = await response.json().catch(() => null);
        if (!response.ok) throw new Error(typeof data?.error === "string" ? data.error : "Google identity status is unavailable.");
        if (active) setStatus(data as IdentityStatus);
      })
      .catch(cause => {
        if (active) setError(cause instanceof Error ? cause.message : "Google identity status is unavailable.");
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
      window.clearTimeout(feedbackTimer);
    };
  }, []);

  return (
    <section className="profile-media-card mt-4" aria-labelledby="student-google-identity-title">
      <div className="d-flex flex-wrap justify-content-between align-items-start gap-2">
        <div>
          <h3 id="student-google-identity-title" className="h5 mb-2">Verified Google identity</h3>
          <p className="muted small mb-2">
            Link the Google account that uses the same email address as your verified SAGA student account.
          </p>
        </div>
        {status?.linked && <span className="badge text-bg-success">Linked</span>}
      </div>

      {error && <div className="alert alert-warning py-2 small" role="alert">{error}</div>}
      {notice && <div className="alert alert-success py-2 small" role="status">{notice}</div>}

      {loading ? (
        <p className="small muted mb-0" role="status">Checking Google identity status…</p>
      ) : status?.linked ? (
        <p className="small mb-0">
          Your Google identity is linked{status.googleEmail ? <> as <strong>{status.googleEmail}</strong></> : ""}.
          You do not need to link it again.
        </p>
      ) : (
        <>
          {!status?.canLink && (
            <p className="small text-warning mb-2">Verify your SAGA sign-in email before linking a Google account.</p>
          )}
          <form action="/api/student/google-identity/connect" method="get">
            <button
              type="submit"
              className="btn btn-outline-primary btn-sm"
              disabled={!status?.canLink}
            >
              Link my Google account
            </button>
          </form>
          <p className="form-text mt-2 mb-0">
            This verifies identity only. It does not connect Google Drive, request Drive or Chat permissions, or grant access to class files. Your teacher or school administrator must separately authorize any class-material access.
          </p>
        </>
      )}
    </section>
  );
}
