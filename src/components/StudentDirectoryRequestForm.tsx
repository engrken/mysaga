"use client";

import { useState, type FormEvent } from "react";

type Props = { schoolId: string; studentNumber: string; email: string; privacyHref: string };

export default function StudentDirectoryRequestForm({ schoolId, studentNumber, email, privacyHref }: Props) {
  const [fullName, setFullName] = useState("");
  const [courseProgram, setCourseProgram] = useState("");
  const [yearLevel, setYearLevel] = useState("");
  const [section, setSection] = useState("A");
  const [acknowledged, setAcknowledged] = useState(false);
  const [challengeId, setChallengeId] = useState("");
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [submitted, setSubmitted] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || submitted) return;
    setBusy(true);
    setError("");
    try {
      const response = await fetch("/api/auth/student-directory-request", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          schoolId, studentNumber, email, fullName, courseProgram, yearLevel, section,
          acknowledgedRequestPrivacy: acknowledged,
          challengeId: challengeId || undefined,
          code: challengeId ? code : undefined
        }),
        cache: "no-store"
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || "Could not submit the request.");
      if (response.status === 202) {
        setChallengeId(data.challengeId);
        setCode("");
        return;
      }
      setSubmitted(true);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not submit the request.");
    } finally {
      setBusy(false);
    }
  }

  if (submitted) return <section className="surface mt-3 p-3" aria-live="polite">
    <h3 className="h6 mb-2">Request submitted for school review</h3>
    <p className="small mb-0">Your email has been verified and your details were sent to the school administrator. Your official Student Directory record will only be created after approval. Once approved, return to registration and complete the normal account-verification process.</p>
  </section>;

  return <section className="surface mt-3 p-3" aria-labelledby="directory-request-title">
    <p className="eyebrow text-primary mb-1">STUDENT DIRECTORY REQUEST</p>
    <h3 id="directory-request-title" className="h5 mb-2">Not listed in your school yet?</h3>
    <p className="small text-secondary">Submit a request to your school administrator. This does not create an account or add you to a class. Your email must be verified before the school receives the request.</p>
    <div className="small mb-3"><strong>Student ID:</strong> {studentNumber} <span className="mx-2">·</span> <strong>Email:</strong> {email}</div>
    <form onSubmit={submit}>
      <div className="row g-2">
        <div className="col-12">
          <label className="form-label" htmlFor="directory-request-name">Complete name</label>
          <input id="directory-request-name" className="form-control" value={fullName} onChange={event => setFullName(event.target.value)} maxLength={120} required disabled={busy || Boolean(challengeId)} />
        </div>
        <div className="col-12 col-md-6">
          <label className="form-label" htmlFor="directory-request-program">Course / Program</label>
          <input id="directory-request-program" className="form-control" value={courseProgram} onChange={event => setCourseProgram(event.target.value)} maxLength={120} required disabled={busy || Boolean(challengeId)} />
        </div>
        <div className="col-8 col-md-4">
          <label className="form-label" htmlFor="directory-request-year">Year level</label>
          <input id="directory-request-year" className="form-control" value={yearLevel} onChange={event => setYearLevel(event.target.value)} maxLength={40} placeholder="e.g. 1st Year" required disabled={busy || Boolean(challengeId)} />
        </div>
        <div className="col-4 col-md-2">
          <label className="form-label" htmlFor="directory-request-section">Section</label>
          <input id="directory-request-section" className="form-control" value={section} onChange={event => setSection(event.target.value)} maxLength={40} required disabled={busy || Boolean(challengeId)} />
        </div>
      </div>
      {challengeId && <div className="mt-3">
        <label className="form-label" htmlFor="directory-request-code">Email verification code</label>
        <input id="directory-request-code" className="form-control" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" maxLength={6} value={code} onChange={event => setCode(event.target.value.replace(/\D/g, "").slice(0, 6))} required disabled={busy} />
        <p className="form-text">Enter the six-digit code sent to {email}. It expires in 10 minutes.</p>
        <button type="button" className="btn btn-link btn-sm px-0" disabled={busy} onClick={() => { setChallengeId(""); setCode(""); setError(""); }}>Request another code</button>
      </div>}
      {!challengeId && <div className="form-check mt-3">
        <input id="directory-request-privacy" className="form-check-input" type="checkbox" checked={acknowledged} onChange={event => setAcknowledged(event.target.checked)} required disabled={busy}/>
        <label className="form-check-label small" htmlFor="directory-request-privacy">I agree that these details may be sent to my school administrator for verification and school-directory registration. See the <a href={privacyHref} target="_blank" rel="noreferrer">Privacy Notice</a>.</label>
      </div>}
      {error && <p className="text-danger small mt-3 mb-0" role="alert">{error}</p>}
      <button className="btn btn-outline-primary w-100 mt-3" type="submit" disabled={busy || !fullName.trim() || !courseProgram.trim() || !yearLevel.trim() || !acknowledged || (Boolean(challengeId) && !/^\d{6}$/.test(code))}>
        {busy ? "Please wait…" : challengeId ? "Verify email and submit request" : "Send verification code"}
      </button>
    </form>
  </section>;
}
