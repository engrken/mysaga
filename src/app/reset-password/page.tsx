"use client";

import FeedbackDialog from "@/components/FeedbackDialog";
import Link from "next/link";
import { FormEvent, useEffect, useState } from "react";

export default function ResetPasswordPage() {
  const [token, setToken] = useState("");
  const [tokenReady, setTokenReady] = useState(false);
  const [activationMode, setActivationMode] = useState(false);
  const [schoolId, setSchoolId] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [privacyAccepted, setPrivacyAccepted] = useState(false);
  const [termsAccepted, setTermsAccepted] = useState(false);
  const [error, setError] = useState("");
  const [done, setDone] = useState(false);
  const [invalidTokenDismissed, setInvalidTokenDismissed] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const search = new URLSearchParams(window.location.search);
    setToken(search.get("token") || "");
    setActivationMode(search.get("mode") === "activate");
    setSchoolId(search.get("schoolId") || "");
    setTokenReady(true);
  }, []);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    if (password !== confirm) { setError("The passwords do not match."); return; }
    if (activationMode && (!privacyAccepted || !termsAccepted)) {
      setError("Acknowledge the Privacy Notice and accept the Terms of Service to activate your account.");
      return;
    }
    setBusy(true);
    try {
      const payload = activationMode
        ? {
            token, password,
            acknowledgedPrivacyNotice: true as const,
            acknowledgedTerms: true as const,
            termsVersion: "2026-12-06.1" as const
          }
        : { token, password };
      const response = await fetch("/api/auth/reset-password", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload)
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Unable to update the password.");
      setDone(true);
    } catch (submitError) {
      setError(submitError instanceof Error ? submitError.message : "Unable to update the password.");
    } finally {
      setBusy(false);
    }
  }

  const privacyHref = schoolId ? "/privacy?schoolId=" + encodeURIComponent(schoolId) : "/privacy";
  const termsHref = schoolId ? "/terms?schoolId=" + encodeURIComponent(schoolId) : "/terms";

  return (
    <main className="auth-shell">
      <section className="auth-art">
        <div className="brand-mark">S</div>
        <p className="eyebrow">{activationMode ? "STUDENT ACCOUNT ACTIVATION" : "ACCOUNT RESTORATION"}</p>
        <h1>{activationMode ? <>Welcome to<br/>your portal.</> : <>Secure your<br/>account.</>}</h1>
        <p className="auth-caption">{activationMode ? "Finish setting up your SAGA student account." : "Choose a new password to regain access to your portal."}</p>
        <div className="art-orbit orbit-one"/><div className="art-orbit orbit-two"/><div className="art-spark">✦</div>
        <div className="auth-art-footer">Independent school service</div>
      </section>
      <section className="auth-panel">
        <div className="auth-form-wrap">
          <div className="mobile-brand"><span className="brand-mark small">S</span><span>SAGA Portal</span></div>
          <p className="eyebrow text-primary">{done ? (activationMode ? "ACCOUNT ACTIVATED" : "PASSWORD UPDATED") : (activationMode ? "ACTIVATE YOUR ACCOUNT" : "NEW PASSWORD")}</p>
          <h2>{done ? (activationMode ? "Your account is ready" : "Password updated") : (activationMode ? "Set your student password" : "Choose a new password")}</h2>
          {done ? (
            <>
              <p className="muted">{activationMode
                ? "Your email address is verified and your SAGA student account is active. Sign in using the password you just created."
                : "Your password has been changed. You can now sign in with the new password."}</p>
              <Link className="btn btn-primary btn-lg w-100 mt-3" href="/login">Go to sign in</Link>
            </>
          ) : !token ? (
            <p className="muted">{activationMode
              ? "This activation link is missing. Ask your school administrator to resend it."
              : "This reset link is missing. Request a new link to continue."}</p>
          ) : (
            <>
              <p className="muted mb-4">
                {activationMode
                  ? "This one-time activation link expires after 24 hours. Choose a password with at least 12 characters."
                  : "Use at least 12 characters. This link expires after 30 minutes and can only be used once."}
              </p>
              {activationMode && (
                <div className="alert alert-info small">
                  Opening this link confirms that you control the email address your school used for your account. You must review the notices below before activation.
                </div>
              )}
              <form onSubmit={submit}>
                <label className="form-label" htmlFor="password">New password</label>
                <input className="form-control form-control-lg mb-3" id="password" type="password" autoComplete="new-password" placeholder="At least 12 characters" minLength={12} maxLength={100} value={password} onChange={event => setPassword(event.target.value)} required/>
                <label className="form-label" htmlFor="confirmPassword">Confirm new password</label>
                <input className="form-control form-control-lg" id="confirmPassword" type="password" autoComplete="new-password" placeholder="Re-enter your new password" minLength={12} maxLength={100} value={confirm} onChange={event => setConfirm(event.target.value)} required/>
                {activationMode && (
                  <>
                    <div className="form-check mt-3">
                      <input className="form-check-input" type="checkbox" id="activationTerms" checked={termsAccepted} onChange={event => setTermsAccepted(event.target.checked)} required/>
                      <label className="form-check-label small" htmlFor="activationTerms">I agree to the <Link href={termsHref} target="_blank" rel="noreferrer">Terms of Service</Link>.</label>
                    </div>
                    <div className="form-check mt-2">
                      <input className="form-check-input" type="checkbox" id="activationPrivacy" checked={privacyAccepted} onChange={event => setPrivacyAccepted(event.target.checked)} required/>
                      <label className="form-check-label small" htmlFor="activationPrivacy">I have read the <Link href={privacyHref} target="_blank" rel="noreferrer">Privacy Notice</Link>.</label>
                    </div>
                  </>
                )}
                <button className="btn btn-primary btn-lg w-100 mt-4" disabled={busy || (activationMode && (!privacyAccepted || !termsAccepted))}>
                  {busy ? "Saving…" : activationMode ? "Activate student account" : "Reset password"}
                </button>
              </form>
            </>
          )}
          <p className="auth-bottom"><Link href="/login">Back to sign in</Link></p>
        </div>
      </section>
      <FeedbackDialog
        open={Boolean(error || (tokenReady && !token && !done && !invalidTokenDismissed))}
        variant={error ? "error" : "warning"}
        title={error ? "Account could not be updated" : (activationMode ? "Activation link unavailable" : "Reset link unavailable")}
        message={error || (activationMode
          ? "This activation link is missing, invalid, expired, or already used. Ask your school administrator to resend activation."
          : "This reset link is missing, invalid, expired, or already used. Request a new one to continue.")}
        onClose={() => { setError(""); setInvalidTokenDismissed(true); }}
        actionLabel={!token && !done && !activationMode ? "Request a new reset link" : undefined}
        onAction={!token && !done && !activationMode ? () => { window.location.assign("/forgot-password"); } : undefined}
      />
    </main>
  );
}
