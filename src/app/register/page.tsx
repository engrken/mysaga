"use client";
import FeedbackDialog from "@/components/FeedbackDialog";
import Link from "next/link";
import { FormEvent, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import SchoolSelect, { NEW_SCHOOL_OPTION } from "@/components/SchoolSelect";
import StudentDirectoryRequestForm from "@/components/StudentDirectoryRequestForm";

export default function RegisterPage() {
  const router = useRouter();
  const [error, setError] = useState("");
  const [challengeId, setChallengeId] = useState("");
  const [busy, setBusy] = useState(false);
  const [role, setRole] = useState<"STUDENT" | "TEACHER">("STUDENT");
  const [schoolId, setSchoolId] = useState("");
  const [schoolName, setSchoolName] = useState("");
  const [teacherSchoolChoice, setTeacherSchoolChoice] = useState("");
  const [studentNumber, setStudentNumber] = useState("");
  const [classInviteCode, setClassInviteCode] = useState("");
  const [classInviteStatus, setClassInviteStatus] = useState<"idle" | "checking" | "matched" | "invalid">("idle");
  const [classInvitePreview, setClassInvitePreview] = useState<{ class: { code: string; title: string }; school: { id: string; name: string }; expiresAt: string } | null>(null);
  const [studentDirectoryName, setStudentDirectoryName] = useState("");
  const [studentDirectoryLookup, setStudentDirectoryLookup] = useState<"idle" | "loading" | "matched" | "not-found" | "error">("idle");
  const [facultyId, setFacultyId] = useState("");
  const [email, setEmail] = useState("");
  const [invitationToken, setInvitationToken] = useState("");
  const [invitation, setInvitation] = useState<{ schoolId: string; schoolName: string; email: string; role: string } | null>(null);
  const [invitationLoading, setInvitationLoading] = useState(false);
  const [invitationError, setInvitationError] = useState("");
  const [registrationComplete, setRegistrationComplete] = useState<{ classEnrollment: { class: { code: string; title: string }; created: boolean; linked: boolean } | null; inviteMessage: string | null; hadInvite: boolean } | null>(null);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const token = params.get("invite") || "";
    setInvitationToken(token);
    setStudentNumber(params.get("studentNumber") || "");
    setSchoolId(params.get("schoolId") || "");
    const requestedName = params.get("schoolName") || "";
    const requestedSchoolId = params.get("schoolId") || "";
    setSchoolName(requestedName);
    setTeacherSchoolChoice(requestedName ? NEW_SCHOOL_OPTION : requestedSchoolId);
    setEmail(params.get("email") || "");
    const classInvite = !token ? (params.get("classInvite") || window.localStorage.getItem("saga:pending-class-invite") || "").slice(0, 32) : "";
    if (classInvite) {
      setClassInviteCode(classInvite);
      window.localStorage.setItem("saga:pending-class-invite", classInvite);
    }
    if (token) {
      setRole("TEACHER");
      setInvitationLoading(true);
      fetch(`/api/auth/invitation?token=${encodeURIComponent(token)}`, { cache: "no-store" })
        .then(async response => {
          const data = await response.json();
          if (!response.ok) throw new Error(data.error || "This invitation link is invalid or expired.");
          setInvitation({ schoolId: data.school.id, schoolName: data.school.name, email: data.email, role: data.role });
          setSchoolId(data.school.id);
          setTeacherSchoolChoice(data.school.id);
          setEmail(data.email);
        })
        .catch(error => setInvitationError(error instanceof Error ? error.message : "This invitation link is invalid or expired."))
        .finally(() => setInvitationLoading(false));
    }
  }, []);

  useEffect(() => {
    if (role !== "STUDENT") return;
    const code = classInviteCode.trim();
    if (!code) {
      setClassInviteStatus("idle");
      setClassInvitePreview(null);
      return;
    }
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      setClassInviteStatus("checking");
      fetch("/api/auth/class-invitation", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ code }),
        signal: controller.signal,
        cache: "no-store"
      }).then(async response => {
        const data = await response.json().catch(() => null);
        if (controller.signal.aborted) return;
        if (!response.ok || !data?.school?.id || !data?.class?.title) {
          setClassInvitePreview(null);
          setClassInviteStatus("invalid");
          return;
        }
        setClassInvitePreview({ class: data.class, school: data.school, expiresAt: data.expiresAt });
        setSchoolId(data.school.id);
        setChallengeId("");
        setClassInviteStatus("matched");
      }).catch(error => {
        if (!controller.signal.aborted && error?.name !== "AbortError") {
          setClassInvitePreview(null);
          setClassInviteStatus("invalid");
        }
      });
    }, 350);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [role, classInviteCode]);

  useEffect(() => {
    if (role !== "STUDENT") {
      setStudentDirectoryName("");
      setStudentDirectoryLookup("idle");
      return;
    }
    const lookupEmail = email.trim();
    const lookupStudentNumber = studentNumber.trim();
    if (!schoolId || !lookupStudentNumber || !/^[^\\s@]+@[^\\s@]+\\.[^\\s@]+$/.test(lookupEmail)) {
      setStudentDirectoryName("");
      setStudentDirectoryLookup("idle");
      return;
    }

    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      setStudentDirectoryLookup("loading");
      fetch("/api/auth/student-registration-name", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ schoolId, studentNumber: lookupStudentNumber, email: lookupEmail }),
        signal: controller.signal,
        cache: "no-store"
      }).then(async response => {
        const data = await response.json().catch(() => null);
        if (controller.signal.aborted) return;
        if (response.ok && typeof data?.fullName === "string" && data.fullName.trim()) {
          setStudentDirectoryName(data.fullName);
          setStudentDirectoryLookup("matched");
        } else {
          setStudentDirectoryName("");
          setStudentDirectoryLookup(response.status === 404 ? "not-found" : "error");
        }
      }).catch(error => {
        if (!controller.signal.aborted && error?.name !== "AbortError") {
          setStudentDirectoryName("");
          setStudentDirectoryLookup("error");
        }
      });
    }, 450);

    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [role, schoolId, studentNumber, email]);

  const teacherCreatingSchool = teacherSchoolChoice === NEW_SCHOOL_OPTION;
  function chooseRole(nextRole: "STUDENT" | "TEACHER") {
    if (role === nextRole || invitationToken) return;
    if (nextRole === "TEACHER") {
      window.localStorage.removeItem("saga:pending-class-invite");
      setClassInviteCode("");
      setClassInvitePreview(null);
      setClassInviteStatus("idle");
    }
    setRole(nextRole);
    setChallengeId("");
    setError("");
  }
  function chooseTeacherSchool(nextChoice: string) {
    setTeacherSchoolChoice(nextChoice);
    setChallengeId("");
    setError("");
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError("");
    const form = new FormData(event.currentTarget);
    try {
      const response = await fetch("/api/auth/register", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          schoolId: role === "STUDENT" ? schoolId : role === "TEACHER" && !teacherCreatingSchool ? teacherSchoolChoice : undefined,
          schoolName: role === "TEACHER" && teacherCreatingSchool ? schoolName : undefined,
          fullName: form.get("fullName") || undefined,
          email: form.get("email"),
          password: form.get("password"),
          studentNumber: form.get("studentNumber") || undefined,
          classInviteCode: role === "STUDENT" && classInviteStatus === "matched" ? classInviteCode.trim() : undefined,
          facultyId: role === "TEACHER" ? facultyId : undefined,
          inviteCode: form.get("inviteCode") || undefined,
          invitationToken: invitationToken || undefined,
          role,
          challengeId: challengeId || undefined,
          code: challengeId ? form.get("code") : undefined,
          acknowledgedPrivacyNotice: form.get("privacyNotice") === "on",
          acknowledgedTerms: form.get("termsOfService") === "on",
          termsVersion: "2026-11-12"
        })
      });
      const data = await response.json();
      if (!response.ok) { setError(data.error || "Unable to create account."); return; }
      if (response.status === 202) { setChallengeId(data.challengeId); return; }
      if (role === "STUDENT") {
        window.localStorage.removeItem("saga:pending-class-invite");
        setRegistrationComplete({
          classEnrollment: data.classEnrollment?.class ? data.classEnrollment : null,
          inviteMessage: typeof data.classInviteMessage === "string" ? data.classInviteMessage : null,
          hadInvite: Boolean(classInviteCode.trim())
        });
        return;
      }
      router.replace("/dashboard");
      router.refresh();
    } catch {
      setError("Unable to reach SAGA. Check your connection and try again.");
    } finally {
      setBusy(false);
    }
  }

  const canSubmit = !busy && (role === "STUDENT"
    ? !!schoolId && studentDirectoryLookup === "matched" && (!classInviteCode.trim() || classInviteStatus === "matched" || classInviteStatus === "invalid")
    : (invitationToken ? !!invitation && !invitationLoading : (teacherCreatingSchool ? schoolName.trim().length >= 2 : !!teacherSchoolChoice)) && facultyId.trim().length >= 3);
  const selectedSchoolId = role === "STUDENT" ? schoolId : teacherCreatingSchool ? "" : teacherSchoolChoice;
  const privacyHref = selectedSchoolId ? `/privacy?schoolId=${encodeURIComponent(selectedSchoolId)}` : "/privacy";
  const termsHref = selectedSchoolId ? `/terms?schoolId=${encodeURIComponent(selectedSchoolId)}` : "/terms";

  if (registrationComplete) {
    const joined = registrationComplete.classEnrollment;
    return <main className="auth-shell">
      <section className="auth-art"><div className="brand-mark">S</div><p className="eyebrow">SAGA · SCHOOL GRADE PORTAL</p><h1>Learn with<br/>confidence.</h1><p className="auth-caption">One workspace for class records, assessments, attendance, and student grade access.</p><div className="art-orbit orbit-one"/><div className="art-orbit orbit-two"/><div className="art-spark">✦</div><div className="auth-art-footer">School workspaces are kept separate</div></section>
      <section className="auth-panel"><div className="auth-form-wrap">
        <div className="mobile-brand"><span className="brand-mark small">S</span><span>SAGA Portal</span></div>
        <p className="eyebrow text-primary">REGISTRATION COMPLETE</p>
        <h2>Your student account is ready.</h2>
        {joined ? <div className="alert alert-success" role="status">
          <strong>{joined.class.code} — {joined.class.title}</strong>
          <p className="small mb-0 mt-1">{joined.created ? "You have automatically joined this class." : joined.linked ? "Your existing class roster entry has been linked to your account without changing saved scores." : "You are already enrolled in this class."}</p>
        </div> : registrationComplete.hadInvite ? <div className="alert alert-warning" role="status">
          {registrationComplete.inviteMessage || "Your account was created, but the invitation could not be used. Ask your teacher for a current code, then join from Student Portal."}
        </div> : <p className="muted">Your account was created successfully. Any existing class roster entries matching your Student ID were connected automatically.</p>}
        <Link href="/dashboard" className="btn btn-primary w-100 mt-3">Continue to SAGA Portal</Link>
      </div></section>
    </main>;
  }

  return <main className="auth-shell">
    <section className="auth-art"><div className="brand-mark">S</div><p className="eyebrow">SAGA · SCHOOL GRADE PORTAL</p><h1>Learn with<br/>confidence.</h1><p className="auth-caption">One workspace for class records, assessments, attendance, and student grade access.</p><div className="art-orbit orbit-one"/><div className="art-orbit orbit-two"/><div className="art-spark">✦</div><div className="auth-art-footer">School workspaces are kept separate</div></section>
    <section className="auth-panel"><div className="auth-form-wrap"><div className="mobile-brand"><span className="brand-mark small">S</span><span>SAGA Portal</span></div><p className="eyebrow text-primary">GET STARTED</p><h2>Create your account</h2><p className="muted mb-4">Students join registered schools. Teachers can select an existing school or register a new school if it is not listed.</p>
      <form onSubmit={submit}>
        <label className="form-label">I am a</label>
        <div className="role-switch mb-3"><button type="button" className={role === "STUDENT" ? "active" : ""} onClick={() => chooseRole("STUDENT")} disabled={!!invitationToken}>Student</button><button type="button" className={role === "TEACHER" ? "active" : ""} onClick={() => chooseRole("TEACHER")} disabled={!!invitationToken}>Teacher</button></div>
        {role === "STUDENT" ? <>
          <label className="form-label" htmlFor="student-class-invite">Class invitation code (optional)</label>
          <input
            className="form-control mb-1"
            id="student-class-invite"
            value={classInviteCode}
            onChange={event => {
              const next = event.target.value.toUpperCase().slice(0, 32);
              setClassInviteCode(next);
              setClassInvitePreview(null);
              setClassInviteStatus(next.trim() ? "checking" : "idle");
              if (next.trim()) window.localStorage.setItem("saga:pending-class-invite", next);
              else window.localStorage.removeItem("saga:pending-class-invite");
              setChallengeId("");
              setError("");
            }}
            placeholder="XXXX-XXXX-XXXX"
            autoComplete="off"
            maxLength={32}
          />
          <div className="form-text mb-2">Enter the code shared by your teacher, or open the registration link. SAGA remembers it on this device while your school reviews your directory request.</div>
          {classInviteStatus === "checking" && <p className="small text-secondary mb-2" role="status">Checking the class invitation…</p>}
          {classInviteStatus === "invalid" && <p className="small text-warning-emphasis mb-2" role="status">This code is invalid, expired, or unavailable. You can still register normally; ask your teacher for a new code to join later.</p>}
          {classInviteStatus === "matched" && classInvitePreview && <div className="alert alert-success py-2 mb-3" role="status">
            <strong>{classInvitePreview.class.code} — {classInvitePreview.class.title}</strong>
            <span className="d-block small">Invitation confirmed for {classInvitePreview.school.name}. After your school approves your directory request and you verify your SAGA account, the class will be joined automatically if the code is still active.</span>
          </div>}
          {classInviteStatus === "matched" && classInvitePreview ? <>
            <label className="form-label" htmlFor="schoolId-invited">School</label>
            <div id="schoolId-invited" className="form-control form-control-lg mb-3" aria-label="School selected by invitation">{classInvitePreview.school.name}</div>
          </> : <>
            <label className="form-label" htmlFor="schoolId">School</label>
            <SchoolSelect id="schoolId" value={schoolId} onChange={value => { setSchoolId(value); setChallengeId(""); setError(""); }}/>
            <div className="form-text mb-3">Only schools with a registered teacher appear here.</div>
          </>}
          <label className="form-label" htmlFor="studentNumber">Student ID</label>
          <input className="form-control mb-3" id="studentNumber" name="studentNumber" value={studentNumber} onChange={event=>setStudentNumber(event.target.value)} required maxLength={40}/>
        </> : <>
          {invitationToken ? <div className="alert alert-primary py-3" role={invitationError ? "alert" : "status"}>
            {invitationLoading ? "Checking your invitation…" : invitationError || (invitation ? <>Invited to <b>{invitation.schoolName}</b> as {invitation.role === "SCHOOL_ADMIN" ? "school administrator" : "teacher"}.</> : "Invitation unavailable.")}
          </div> : <>
            <label className="form-label" htmlFor="teacherSchoolId">School</label>
            <SchoolSelect id="teacherSchoolId" value={teacherSchoolChoice} onChange={chooseTeacherSchool} audience="teacher" allowNotListed/>
            {teacherCreatingSchool ? <>
              <div className="form-text mb-2">Your school is not in the list. Enter its official name to create a new school workspace.</div>
              <label className="form-label" htmlFor="schoolName">New school name</label>
              <input className="form-control mb-2" id="schoolName" name="schoolName" placeholder="Enter the complete official school name"
                value={schoolName} onChange={event => { setSchoolName(event.target.value); setChallengeId(""); setError(""); }}
                autoComplete="organization" required maxLength={160} minLength={2}/>
              <div className="form-text mb-3">A new school is created only after your email verification succeeds. Use the official name to avoid duplicate schools.</div>
            </> : <div className="form-text mb-3">Select your existing school to join its workspace. Additional teacher accounts depend on the school's plan. If your school is missing, select “Not listed” above.</div>}
          </>}
          <label className="form-label" htmlFor="fullName">Full name</label>
          <input className="form-control mb-3" id="fullName" name="fullName" required maxLength={120}/>
          <label className="form-label" htmlFor="facultyId">Faculty ID</label>
          <input className="form-control mb-2" id="facultyId" name="facultyId" type="text"
            autoComplete="off" placeholder="e.g., FAC-2026-001" value={facultyId}
            onChange={event => { setFacultyId(event.target.value); setChallengeId(""); setError(""); }}
            required minLength={3} maxLength={40} pattern="[A-Za-z0-9][A-Za-z0-9._/-]{2,39}"/>
          <div className="form-text mb-3">Use the Faculty ID assigned by your school (3–40 letters, numbers, hyphens, dots, underscores, or slashes). It must be unique within your school.</div>
          {!invitationToken && <>
            <label className="form-label" htmlFor="inviteCode">Teacher invitation code</label>
            <input className="form-control mb-3" id="inviteCode" name="inviteCode" required/>
          </>}
        </>}
        <label className="form-label" htmlFor="regEmail">Email address</label><input className="form-control mb-3" id="regEmail" name="email" type="email" autoComplete="email" placeholder="name@example.com" value={email} onChange={event=>{setEmail(event.target.value);setChallengeId("");setError("");}} readOnly={!!invitationToken} required maxLength={200}/>
        {role === "STUDENT" && <div className="mb-3">
          <label className="form-label" htmlFor="studentOfficialName">Official name (school directory)</label>
          <input className="form-control" id="studentOfficialName" value={studentDirectoryName} readOnly
            placeholder={studentDirectoryLookup === "loading" ? "Checking school records…" : "Enter your Student ID and registered email"}
            aria-live="polite"/>
          <div className="form-text">
            {studentDirectoryLookup === "matched"
              ? "Matched with your school's Student Directory. This official name will be used for your SAGA account and class records."
              : studentDirectoryLookup === "loading"
                ? "Checking your Student ID and email against the school directory…"
                : studentDirectoryLookup === "not-found"
                  ? "No matching record found. Check your Student ID and registered email, or contact your school."
                  : studentDirectoryLookup === "error"
                    ? "The official name could not be checked right now. SAGA will verify your details again when you register."
                    : "Your official name is retrieved from your school's Student Directory; it is not manually editable here."}
          </div>
        </div>}
        <label className="form-label" htmlFor="regPassword">Password</label><input className="form-control" id="regPassword" name="password" type="password" minLength={12} required autoComplete="new-password"/><div className="form-text mb-3">Use at least 12 characters.</div>
        <div className="form-check mb-2"><input className="form-check-input" type="checkbox" id="termsOfService" name="termsOfService" required/><label className="form-check-label small" htmlFor="termsOfService">I agree to the <Link href={termsHref} target="_blank" rel="noreferrer">Terms of Service</Link>.</label></div>
        <div className="form-check mb-3"><input className="form-check-input" type="checkbox" id="privacyNotice" name="privacyNotice" required/><label className="form-check-label small" htmlFor="privacyNotice">I have read the <Link href={privacyHref} target="_blank" rel="noreferrer">Privacy Notice</Link>.</label></div>
        {challengeId && <div className="mt-3"><label className="form-label" htmlFor="verificationCode">Email verification code</label><input className="form-control" id="verificationCode" name="code" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" maxLength={6} required/><p className="form-text">Enter the six-digit code sent to your email. It expires in 10 minutes.</p><button type="button" className="btn btn-link px-0" onClick={() => { setChallengeId(""); setError(""); }}>Request another code</button></div>}
        <FeedbackDialog open={Boolean(error || invitationError)} variant="error" title="Registration needs attention" message={error || invitationError} onClose={() => { setError(""); setInvitationError(""); }} />
        <button className="btn btn-primary w-100 mt-2" disabled={!canSubmit}>{busy ? "Please wait…" : challengeId ? "Verify and create account" : "Send verification code"}</button>
      </form>
      {role === "STUDENT" && studentDirectoryLookup === "not-found" && schoolId && studentNumber.trim() && email.trim() &&
        <StudentDirectoryRequestForm
          key={schoolId + ":" + studentNumber + ":" + email}
          schoolId={schoolId}
          studentNumber={studentNumber}
          email={email}
          privacyHref={privacyHref}
        />}
      <p className="auth-bottom">Already registered? <Link href={`/login?schoolId=${encodeURIComponent(schoolId)}`}>Sign in</Link></p><p className="privacy-note">Student registration requires a matching Student Directory record. Students not yet listed can request approval from their school administrator.</p>
    </div></section>
  </main>;
}
