"use client";

import FeedbackDialog from "@/components/FeedbackDialog";
import Link from "next/link";
import { FormEvent, useMemo, useState, useSyncExternalStore } from "react";
import { useRouter } from "next/navigation";
import SchoolSelect from "@/components/SchoolSelect";
import LoginSponsorPlacement from "@/components/monetization/LoginSponsorPlacement";
import LoginPrivacyNotice from "@/components/LoginPrivacyNotice";

type LoginType = "EMAIL" | "STUDENT_ID";

function subscribeToSearchChanges(callback: () => void) {
  window.addEventListener("popstate", callback);
  return () => window.removeEventListener("popstate", callback);
}

function getClientSearch() {
  return window.location.search;
}

function getServerSearch() {
  return "";
}

const GOOGLE_ERROR_MESSAGES: Record<string, string> = {
  "school-required": "Select your school before continuing with Google.",
  "school-inactive": "This school workspace is inactive or its subscription has expired. Contact your school administrator.",
  "class-invitation-invalid": "This class invitation is invalid, expired, or no longer accepting students. Ask your teacher for a new code.",
  "student-directory-required": "Your Student ID is not yet approved in the school's Student Directory. Use the registration form to request approval.",
  "student-directory-mismatch": "Use the Google account with the exact email address listed in your school's Student Directory.",
  "student-removed": "This student record was removed from the active school roster. Contact the school administrator.",
  "student-account-conflict": "Your Student ID and email do not match one active student account. Contact your school administrator.",
  "class-enrollment-failed": "Your Google identity was verified, but SAGA could not complete the class enrollment. Use the email fallback or contact your teacher.",
  "terms-acknowledgement-required": "Read and acknowledge the Privacy Notice and Terms before continuing with Google.",
  "identity-conflict": "This Google account is already linked to a different SAGA account at this school. Contact your school administrator.",
  "identity-already-linked": "This SAGA account is already linked to a different Google account. Use the linked account or contact your school administrator.",
  "email-not-verified": "Verify your existing SAGA account email before linking Google, or use the email verification fallback.",
  "account-disabled": "This student account is disabled or was removed from the active roster. Contact your school administrator.",
  "throttled": "Too many Google sign-in attempts. Please wait and try again.",
  "not-configured": "Google Sign-In is not configured yet. Use your regular SAGA sign-in or contact the portal administrator.",
  "cancelled": "Google sign-in was cancelled. You can try again or use your regular SAGA sign-in.",
  "invalid-state": "This Google sign-in request expired or could not be verified. Please try again.",
  "identity-unverified": "Google did not return a verified email address. Choose a verified Google account.",
  "token-exchange-failed": "Google could not complete sign-in. Please try again.",
  "account-not-found": "This Google email is not registered for the selected school. Use the email linked to your SAGA account.",
  "failed": "Google sign-in could not be completed. Please try again."
};

export default function LoginPage() {
  const router = useRouter();
  const search = useSyncExternalStore(subscribeToSearchChanges, getClientSearch, getServerSearch);
  const params = useMemo(() => new URLSearchParams(search), [search]);
  const [error, setError] = useState("");
  const [challengeId, setChallengeId] = useState("");
  const [busy, setBusy] = useState(false);
  const [loginTypeOverride, setLoginTypeOverride] = useState<LoginType | null>(null);
  const [emailOverride, setEmailOverride] = useState<string | null>(null);
  const [studentIdOverride, setStudentIdOverride] = useState<string | null>(null);
  const [schoolIdOverride, setSchoolIdOverride] = useState<string | null>(null);
  const [googleErrorOverride, setGoogleErrorOverride] = useState<string | null>(null);
  const [emailChangedDismissed, setEmailChangedDismissed] = useState(false);
  const [joinCode, setJoinCode] = useState("");
  const [joinEmail, setJoinEmail] = useState("");
  const [joinStudentId, setJoinStudentId] = useState("");
  const [joinPrivacyAcknowledged, setJoinPrivacyAcknowledged] = useState(false);
  const [joinTermsAcknowledged, setJoinTermsAcknowledged] = useState(false);
  const [joinChallengeId, setJoinChallengeId] = useState("");
  const [joinClassLabel, setJoinClassLabel] = useState("");
  const [joinError, setJoinError] = useState("");
  const [joinBusy, setJoinBusy] = useState(false);

  const loginType = loginTypeOverride ?? (params.get("studentNumber") ? "STUDENT_ID" : "EMAIL");
  const email = emailOverride ?? params.get("email") ?? "";
  const studentId = studentIdOverride ?? params.get("studentNumber") ?? "";
  const schoolId = schoolIdOverride ?? params.get("schoolId") ?? "";
  const emailChanged = !emailChangedDismissed && params.get("emailChanged") === "1";
  const googleError = googleErrorOverride ?? params.get("googleError") ?? "";
  const displayError = error || GOOGLE_ERROR_MESSAGES[googleError] || "";

  function changeIdentity(next: LoginType) {
    if (loginType === next) return;
    setLoginTypeOverride(next);
    setChallengeId("");
    setError("");
    setGoogleErrorOverride("");
  }

  async function continueWithGoogleClassInvitation() {
    setJoinError("");
    if (joinCode.trim().length < 12 || !joinStudentId.trim()) {
      setJoinError("Enter your class invitation code and registered Student ID first.");
      return;
    }
    if (!joinPrivacyAcknowledged || !joinTermsAcknowledged) {
      setJoinError("Read and acknowledge the Privacy Notice and Terms before continuing with Google.");
      return;
    }
    setJoinBusy(true);
    try {
      const response = await fetch("/api/auth/google/class-invitation", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        cache: "no-store",
        body: JSON.stringify({
          code: joinCode.trim(),
          studentNumber: joinStudentId.trim(),
          privacyAcknowledged: true,
          termsAcknowledged: true
        })
      });
      const data = await response.json().catch(() => null);
      if (!response.ok) {
        setJoinError(data?.error || "SAGA could not verify this class invitation.");
        return;
      }
      if (typeof data?.registrationUrl === "string" && data.registrationUrl.startsWith("/register?")) {
        router.push(data.registrationUrl);
        return;
      }
      if (typeof data?.authorizationUrl === "string") {
        const authorizationUrl = new URL(data.authorizationUrl);
        if (authorizationUrl.origin !== "https://accounts.google.com") {
          setJoinError("SAGA returned an invalid Google sign-in destination.");
          return;
        }
        window.location.assign(authorizationUrl.toString());
        return;
      }
      setJoinError("SAGA could not start Google sign-in. Use the email fallback instead.");
    } catch {
      setJoinError("Unable to reach SAGA. Check your connection and try again.");
    } finally {
      setJoinBusy(false);
    }
  }

  async function submitClassInvitation(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setJoinBusy(true);
    setJoinError("");
    const form = new FormData(event.currentTarget);
    try {
      const response = await fetch("/api/auth/class-invitation/join", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        cache: "no-store",
        body: JSON.stringify({
          classInviteCode: joinCode.trim(),
          email: joinEmail.trim(),
          studentNumber: joinStudentId.trim() || undefined,
          challengeId: joinChallengeId || undefined,
          code: joinChallengeId ? form.get("joinVerificationCode") : undefined
        })
      });
      const data = await response.json().catch(() => null);
      if (response.status === 202 && typeof data?.challengeId === "string") {
        setJoinChallengeId(data.challengeId);
        setJoinClassLabel(data.class?.title || data.class?.code || "your invited class");
        return;
      }
      if (!response.ok) {
        setJoinError(data?.error || "Unable to continue with this class invitation.");
        if (response.status === 404 || response.status === 409) {
          setJoinChallengeId("");
          setJoinClassLabel("");
        }
        return;
      }
      if (data?.next === "register" && typeof data.registrationUrl === "string" &&
          data.registrationUrl.startsWith("/register?")) {
        router.push(data.registrationUrl);
        return;
      }
      if (data?.ok) {
        router.replace("/dashboard");
        router.refresh();
        return;
      }
      setJoinError("SAGA could not complete the class enrollment. Please try again.");
    } catch {
      setJoinError("Unable to reach SAGA. Check your connection and try again.");
    } finally {
      setJoinBusy(false);
    }
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError("");
    setGoogleErrorOverride("");
    const form = new FormData(event.currentTarget);
    try {
      const response = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          schoolId,
          loginType,
          identifier: loginType === "STUDENT_ID" ? studentId : email,
          password: form.get("password"),
          challengeId: challengeId || undefined,
          code: challengeId ? form.get("code") : undefined
        })
      });
      const data = await response.json();
      if (!response.ok) { setError(data.error || "Unable to sign in."); return; }
      if (response.status === 202) { setChallengeId(data.challengeId); return; }
      router.replace("/dashboard");
      router.refresh();
    } catch {
      setError("Unable to reach SAGA. Check your connection and try again.");
    } finally {
      setBusy(false);
    }
  }

  const validIdentity = loginType === "STUDENT_ID" ? studentId.trim().length > 0 : email.trim().length > 3;

  return (
    <main className="auth-shell auth-shell--split-layout">
      <LoginPrivacyNotice schoolId={schoolId} />
      <div className="auth-split-grid">
        <section className="auth-left-column" aria-label="Join classes and sponsored partner">
          <div className="auth-left-card-grid">
            <div className="auth-join-card-wrap">
              <p className="auth-join-helper">Need to join a class instead? Use an invitation code below.</p>
              <div className="auth-join-panel">
            <div className="auth-join-heading">
              <span className="auth-join-icon" aria-hidden="true">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M15.5 7.5a4 4 0 1 0-7.8 1.2L3 13.4V17h3v2h3v-2h2l2.1-2.1a4 4 0 0 0 2.4-7.4Z" />
                  <circle cx="13" cy="7" r=".7" fill="currentColor" stroke="none" />
                </svg>
              </span>
              <div className="auth-join-heading-copy">
                <p className="eyebrow text-primary mb-1">JOIN A CLASS</p>
                <h3>Have a class invitation code?</h3>
              </div>
            </div>
            <p className="auth-join-description">
              Enter the code and the email address registered with your school. Existing student
              accounts can join with an email verification code.
            </p>
            <form className="auth-join-form" onSubmit={submitClassInvitation}>
              <div className="auth-join-form-fields">
              <label className="form-label" htmlFor="classInviteCode">Class invitation code</label>
              <input
                className="form-control mb-3"
                id="classInviteCode"
                name="classInviteCode"
                type="text"
                autoComplete="off"
                autoCapitalize="characters"
                spellCheck={false}
                placeholder="XXXX-XXXX-XXXX"
                style={{ textTransform: "uppercase" }}
                value={joinCode}
                onChange={event => {
                  setJoinCode(event.target.value.toUpperCase());
                  setJoinChallengeId("");
                  setJoinClassLabel("");
                  setJoinError("");
                }}
                required
                minLength={12}
                maxLength={32}
              />
              <label className="form-label" htmlFor="joinStudentId">Registered Student ID</label>
              <input
                className="form-control mb-3"
                id="joinStudentId"
                name="joinStudentId"
                type="text"
                autoComplete="username"
                placeholder="Enter your Student ID"
                value={joinStudentId}
                onChange={event => {
                  setJoinStudentId(event.target.value);
                  setJoinError("");
                }}
                maxLength={40}
              />
              <div className="form-check mb-2">
                <input className="form-check-input" type="checkbox" id="joinPrivacyAcknowledged"
                  checked={joinPrivacyAcknowledged} onChange={event => setJoinPrivacyAcknowledged(event.target.checked)} />
                <label className="form-check-label small" htmlFor="joinPrivacyAcknowledged">
                  I have read the <Link href="/privacy" target="_blank" rel="noreferrer">Privacy Notice</Link>.
                </label>
              </div>
              <div className="form-check mb-3">
                <input className="form-check-input" type="checkbox" id="joinTermsAcknowledged"
                  checked={joinTermsAcknowledged} onChange={event => setJoinTermsAcknowledged(event.target.checked)} />
                <label className="form-check-label small" htmlFor="joinTermsAcknowledged">
                  I agree to the <Link href="/terms" target="_blank" rel="noreferrer">Terms of Service</Link>.
                </label>
              </div>
              <label className="form-label" htmlFor="joinEmail">Email address for this class</label>
              <p className="form-text">Used by the email-verification fallback. Google sign-in uses the verified address returned by Google.</p>
              <input
                className="form-control mb-3"
                id="joinEmail"
                name="joinEmail"
                type="email"
                autoComplete="email"
                placeholder="student@example.com"
                value={joinEmail}
                onChange={event => {
                  setJoinEmail(event.target.value);
                  setJoinChallengeId("");
                  setJoinClassLabel("");
                  setJoinError("");
                }}
                required
                maxLength={200}
              />

              {joinChallengeId && (
                <div className="mb-3">
                  <p className="small text-success mb-2">
                    Invitation verified for <strong>{joinClassLabel}</strong>. Enter the six-digit
                    code sent to your email to sign in and join.
                  </p>
                  <label className="form-label" htmlFor="joinVerificationCode">Email verification code</label>
                  <input
                    className="form-control"
                    id="joinVerificationCode"
                    name="joinVerificationCode"
                    inputMode="numeric"
                    autoComplete="one-time-code"
                    pattern="[0-9]{6}"
                    maxLength={6}
                    required
                  />
                  <p className="form-text mb-0">The code expires in 10 minutes.</p>
                  <button
                    type="button"
                    className="btn btn-link btn-sm px-0 mt-2"
                    onClick={() => {
                      setJoinChallengeId("");
                      setJoinClassLabel("");
                      setJoinError("");
                    }}
                  >
                    Request a new verification code
                  </button>
                </div>
              )}

              {joinError && <div className="alert alert-danger py-2 small" role="alert">{joinError}</div>}
              </div>
              <button
                type="button"
                className="btn btn-primary w-100 auth-join-submit mb-2"
                disabled={joinBusy || joinCode.trim().length < 12 || !joinStudentId.trim() || !joinPrivacyAcknowledged || !joinTermsAcknowledged}
                aria-busy={joinBusy}
                onClick={continueWithGoogleClassInvitation}
              >
                {joinBusy && <span className="auth-spinner" aria-hidden="true" />}
                {joinBusy ? "Redirecting to Google…" : "Continue with Google"}
              </button>
              <p className="form-text text-center mb-3">Google verifies your school email. New accounts are created only after Student Directory and class-invitation checks pass.</p>
              <div className="small text-center text-muted mb-2">OR USE EMAIL VERIFICATION</div>
              <button
                type="submit"
                className="btn btn-outline-primary w-100 auth-join-submit"
                disabled={joinBusy || joinCode.trim().length < 12 || joinEmail.trim().length < 5}
                aria-busy={joinBusy}
              >
                {joinBusy && <span className="auth-spinner" aria-hidden="true" />}
                {joinBusy ? "Checking invitation…" : joinChallengeId ? "Verify and join class" : "Continue with email"}
              </button>
            </form>
          </div>
            </div>
            <div className="auth-sponsor-placement">
            <LoginSponsorPlacement />
          </div>
          </div>
          <div className="auth-hero-copy">
            <p className="auth-hero-kicker">SAGA · SCHOOL GRADE PORTAL</p>
            <h1>Your progress, in one place.</h1>
            <p>A secure space to follow your classes and academic progress.</p>
          </div>
        </section>
        <section className="auth-right-column" aria-label="Account sign in">
          <div className="auth-login-column">
            <div className="auth-top-notice">
              <p className="eyebrow">SAGA PORTAL · SECURE ACCESS</p>
              <h2 className="auth-signin-title">Sign in to your account</h2>
              <p className="auth-welcome-copy">
                Teachers and students can sign in with email. Students may also use their registered Student ID.
              </p>
            </div>

          <div className="auth-credentials-card">
            <form className="auth-signin-form" onSubmit={submit}>
              <FeedbackDialog
                open={Boolean(displayError || emailChanged)}
                variant={displayError ? "error" : "success"}
                title={displayError ? "Sign-in needs attention" : "Email address updated"}
                message={displayError || "Your email was updated. Sign in with your new email address."}
                onClose={() => {
                  setError("");
                  setGoogleErrorOverride("");
                  setEmailChangedDismissed(true);
                }}
              />

              <label className="form-label" htmlFor="schoolId">School</label>
              <SchoolSelect
                id="schoolId"
                value={schoolId}
                onChange={next => {
                  setSchoolIdOverride(next);
                  setChallengeId("");
                  setError("");
                  setGoogleErrorOverride("");
                }}
              />

              <button
                type="button"
                className="btn btn-outline-secondary btn-lg w-100 google-signin-button"
                disabled={!schoolId || busy}
                onClick={() => {
                  if (!schoolId) {
                    setError("Select your school before continuing with Google.");
                    return;
                  }
                  const target = new URL("/api/auth/google", window.location.origin);
                  target.searchParams.set("schoolId", schoolId);
                  window.location.assign(target.toString());
                }}
              >
                <svg className="google-g-mark" viewBox="0 0 48 48" aria-hidden="true" focusable="false">
                  <path fill="#4285F4" d="M43.6 24.5c0-1.4-.1-2.8-.4-4.1H24v7.8h11a9.4 9.4 0 0 1-4.1 6.2v5.1h6.6c3.9-3.6 6.1-8.8 6.1-15Z" />
                  <path fill="#34A853" d="M24 44c5.5 0 10.1-1.8 13.5-4.9l-6.6-5.1c-1.8 1.2-4.1 2-6.9 2-5.3 0-9.8-3.6-11.4-8.4H5.8v5.3A20 20 0 0 0 24 44Z" />
                  <path fill="#FBBC05" d="M12.6 27.6a12 12 0 0 1 0-7.2v-5.3H5.8a20 20 0 0 0 0 17.8l6.8-5.3Z" />
                  <path fill="#EA4335" d="M24 11.9c3 0 5.7 1 7.8 3.1l5.9-5.9C34.1 5.7 29.5 4 24 4A20 20 0 0 0 5.8 15.1l6.8 5.3c1.6-4.9 6.1-8.5 11.4-8.5Z" />
                </svg>
                Continue with Google
              </button>

              <div className="auth-signin-divider">Or use your SAGA credentials</div>

              <p className="auth-method-label">Sign in using</p>
              <div className="role-switch mb-3" role="group" aria-label="Choose sign-in method">
                <button
                  type="button"
                  className={loginType === "EMAIL" ? "active" : ""}
                  aria-pressed={loginType === "EMAIL"}
                  onClick={() => changeIdentity("EMAIL")}
                >
                  Email
                </button>
                <button
                  type="button"
                  className={loginType === "STUDENT_ID" ? "active" : ""}
                  aria-pressed={loginType === "STUDENT_ID"}
                  onClick={() => changeIdentity("STUDENT_ID")}
                >
                  Student ID
                </button>
              </div>

              {loginType === "EMAIL" ? (
                <>
                  <label className="form-label" htmlFor="email">Email address</label>
                  <input
                    className="form-control form-control-lg mb-3"
                    id="email"
                    name="identifier"
                    type="email"
                    autoComplete="username"
                    placeholder="name@example.com"
                    value={email}
                    required
                    maxLength={200}
                    onChange={event => {
                      setEmailOverride(event.target.value);
                      setChallengeId("");
                      setError("");
                      setGoogleErrorOverride("");
                    }}
                  />
                </>
              ) : (
                <>
                  <label className="form-label" htmlFor="studentLoginId">Student ID</label>
                  <input
                    className="form-control form-control-lg mb-2"
                    id="studentLoginId"
                    name="identifier"
                    type="text"
                    autoComplete="username"
                    placeholder="Enter your registered Student ID"
                    value={studentId}
                    onChange={event => {
                      setStudentIdOverride(event.target.value);
                      setChallengeId("");
                      setError("");
                      setGoogleErrorOverride("");
                    }}
                    required
                    maxLength={40}
                  />
                  <p className="form-text mb-3">
                    Only registered student accounts can use Student ID. Choose your school above.
                  </p>
                </>
              )}

              <div className="auth-password-label-row">
                <label className="form-label" htmlFor="password">Password</label>
                <Link
                  href={"/forgot-password?schoolId=" + encodeURIComponent(schoolId) +
                    (loginType === "EMAIL" && email ? "&email=" + encodeURIComponent(email) : "")}
                  className="auth-forgot-password"
                >
                  Forgot password?
                </Link>
              </div>
              <input
                className="form-control form-control-lg"
                id="password"
                name="password"
                type="password"
                autoComplete="current-password"
                placeholder="Enter your password"
                required
              />

              {challengeId && (
                <div className="mt-3">
                  <label className="form-label" htmlFor="verificationCode">Email verification code</label>
                  <input
                    className="form-control"
                    id="verificationCode"
                    name="code"
                    inputMode="numeric"
                    autoComplete="one-time-code"
                    pattern="[0-9]{6}"
                    maxLength={6}
                    required
                  />
                  <p className="form-text">
                    Enter the six-digit code sent to the email linked to your account. It expires in 10 minutes.
                  </p>
                  <button
                    type="button"
                    className="btn btn-link px-0"
                    onClick={() => {
                      setChallengeId("");
                      setError("");
                    }}
                  >
                    Request another code
                  </button>
                </div>
              )}

              <button
                type="submit"
                className="btn btn-primary btn-lg w-100 mt-4 auth-signin-submit"
                disabled={busy || !schoolId || !validIdentity}
                aria-busy={busy}
                aria-live="polite"
              >
                {busy && <span className="auth-spinner" aria-hidden="true" />}
                {busy ? "Signing in…" : challengeId ? "Verify and sign in" : "Sign in"}
              </button>
            </form>
          </div>

          <div className="auth-login-footer">
            <p className="auth-bottom auth-create-account">
              New to the portal? <Link href={"/register?schoolId=" + encodeURIComponent(schoolId)}>Create an account</Link>
            </p>
            <p className="auth-bottom auth-quick-check">
              Just checking a grade? <Link href={"/quick-check?schoolId=" + encodeURIComponent(schoolId)}>Use Quick Check</Link>
            </p>
            <p className="privacy-note">
              Your academic record is visible only to you and authorized course teachers.
            </p>
          </div>
          </div>
        </section>
      </div>
    </main>
  );
}
