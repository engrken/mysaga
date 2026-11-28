"use client";
import FeedbackDialog from "@/components/FeedbackDialog";
import Link from "next/link";
import { FormEvent, useEffect, useState } from "react";
import SchoolSelect from "@/components/SchoolSelect";

export default function ForgotPasswordPage() {
  const [email, setEmail] = useState("");
  const [schoolId, setSchoolId] = useState("");
  useEffect(() => { const params = new URLSearchParams(window.location.search); setEmail(params.get("email") || ""); setSchoolId(params.get("schoolId") || ""); }, []);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); setBusy(true); setError(""); setMessage("");
    try {
      const response = await fetch("/api/auth/forgot-password", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ schoolId, email }) });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Unable to request a reset link.");
      setMessage(data.message || "If an account exists for that email, a password reset link has been sent.");
    } catch (e) { setError(e instanceof Error ? e.message : "Unable to request a reset link."); }
    finally { setBusy(false); }
  }
  return <main className="auth-shell"><section className="auth-art"><div className="brand-mark">G</div><p className="eyebrow">ACCOUNT RESTORATION</p><h1>Get back<br/>to your portal.</h1><p className="auth-caption">We’ll send a time-limited password reset link to your registered email.</p><div className="art-orbit orbit-one"/><div className="art-orbit orbit-two"/><div className="art-spark">✦</div><div className="auth-art-footer">Independent school service</div></section><section className="auth-panel"><div className="auth-form-wrap"><div className="mobile-brand"><span className="brand-mark small">G</span><span>Student Grade Portal</span></div><p className="eyebrow text-primary">FORGOT PASSWORD</p><h2>Restore your account</h2><p className="muted mb-4">Enter the email address linked to your portal account. If it matches, we’ll email a reset link that expires in 30 minutes.</p><form onSubmit={submit}><label className="form-label" htmlFor="schoolId">School</label><SchoolSelect id="schoolId" value={schoolId} onChange={setSchoolId}/><label className="form-label" htmlFor="email">Email address</label><input className="form-control form-control-lg" id="email" type="email" autoComplete="email" placeholder="name@example.com" value={email} onChange={e=>setEmail(e.target.value)} maxLength={200} required/><FeedbackDialog open={Boolean(error || message)} variant={error ? "error" : "success"} title={error ? "Password reset request failed" : "Check your email"} message={error || message} onClose={() => { setError(""); setMessage(""); }} /><button className="btn btn-primary btn-lg w-100 mt-4" disabled={busy || !schoolId}>{busy ? "Sending…" : "Send reset link"}</button></form><p className="auth-bottom"><Link href={`/login?schoolId=${encodeURIComponent(schoolId)}`}>Back to sign in</Link></p><p className="privacy-note">If the email does not arrive, check your spam folder or contact the portal administrator.</p></div></section></main>;
}
