"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  SAGA_PRIVACY_NOTICE_EFFECTIVE_DATE,
  SAGA_PRIVACY_NOTICE_VERSION
} from "@/lib/privacy-notice";

const STORAGE_KEY = "saga:privacy-notice:" + SAGA_PRIVACY_NOTICE_VERSION;
const FOCUSABLE = 'a[href], button:not([disabled]), [tabindex]:not([tabindex="-1"])';

type LoginPrivacyNoticeProps = {
  schoolId: string;
};

/**
 * A first-visit summary of the current privacy notice.
 * Dismissal records that the notice was displayed; it is not consent.
 */
export default function LoginPrivacyNotice({ schoolId }: LoginPrivacyNoticeProps) {
  const [open, setOpen] = useState(false);
  const dialogRef = useRef<HTMLElement | null>(null);
  const continueButtonRef = useRef<HTMLButtonElement | null>(null);

  const dismiss = useCallback(() => {
    try {
      window.localStorage.setItem(STORAGE_KEY, "seen");
    } catch {
      // Storage may be disabled; the notice can still be dismissed for this visit.
    }
    setOpen(false);
  }, []);

  useEffect(() => {
    try {
      setOpen(window.localStorage.getItem(STORAGE_KEY) !== "seen");
    } catch {
      setOpen(true);
    }
  }, []);

  useEffect(() => {
    if (!open) return;

    const previousFocus = document.activeElement instanceof HTMLElement
      ? document.activeElement
      : null;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    continueButtonRef.current?.focus();

    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        event.preventDefault();
        dismiss();
        return;
      }
      if (event.key !== "Tab") return;

      const items = Array.from(dialogRef.current?.querySelectorAll<HTMLElement>(FOCUSABLE) ?? []);
      if (!items.length) return;
      const first = items[0];
      const last = items[items.length - 1];

      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    }

    window.addEventListener("keydown", handleKeyDown);
    return () => {
      window.removeEventListener("keydown", handleKeyDown);
      document.body.style.overflow = previousOverflow;
      if (previousFocus?.isConnected) previousFocus.focus();
    };
  }, [open, dismiss]);

  if (!open) return null;

  const privacyHref = schoolId
    ? "/privacy?schoolId=" + encodeURIComponent(schoolId)
    : "/privacy";

  return (
    <div className="login-privacy-overlay">
      <section
        ref={dialogRef}
        className="login-privacy-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="login-privacy-title"
        aria-describedby="login-privacy-intro"
        tabIndex={-1}
      >
        <header className="login-privacy-header">
          <div>
            <p className="login-privacy-kicker">SAGA PORTAL · PRIVACY NOTICE</p>
            <h2 id="login-privacy-title">Your privacy matters</h2>
            <p id="login-privacy-intro">
              Please review this summary of how SAGA Portal handles account and school
              information before using the portal.
            </p>
            <span className="login-privacy-version">
              Version {SAGA_PRIVACY_NOTICE_VERSION} · Effective {SAGA_PRIVACY_NOTICE_EFFECTIVE_DATE}
            </span>
          </div>
          <button
            type="button"
            className="login-privacy-close"
            aria-label="Dismiss privacy notice"
            onClick={dismiss}
          >
            ×
          </button>
        </header>

        <div className="login-privacy-content">
          <section>
            <h3>Information handled</h3>
            <p>
              Depending on your role and the features you use, SAGA may process your
              name, email, student or faculty identifier, school and class membership,
              attendance, assessments, scores and grades, lesson progress, quiz and
              assignment submissions, feedback, account communications, and security
              or technical records.
            </p>
          </section>

          <section>
            <h3>Why it is used and who is responsible</h3>
            <p>
              Information is used to verify accounts, manage school workspaces and
              enrollments, provide class and learning features, record academic
              activity, display results, send necessary account messages, and protect
              the service. The participating school normally determines the purposes
              and handling instructions for student and academic records. SAGA&apos;s
              operator hosts the platform and handles service, account, and security
              information.
            </p>
          </section>

          <section>
            <h3>Google connections and file sharing</h3>
            <p>
              Google Sign-In, Google Chat, and Google Drive are optional and use
              separate authorization flows. SAGA does not read current Google Chat
              message history. Text sent from the SAGA Chat composer is delivered to
              Google and is not kept as a SAGA chat archive. Google API user data is
                           not used to train or improve AI models.
            </p>
            <p className="login-privacy-important">
              Files uploaded through the Google Drive workflow may be shared as
              <strong> Anyone with the link · Viewer</strong>. Anyone who obtains that
              link may be able to view or download the file. Do not use that workflow
              for confidential or restricted material.
            </p>
          </section>

          <section>
            <h3>Cookies, advertising, and service providers</h3>
            <p>
              SAGA uses an essential session cookie to keep you signed in. The
              Google AdSense script is also loaded by the shared site layout; Google
              may receive the page URL, IP address, browser or device details, and
              cookie or advertising identifiers. Ad personalization depends on
              Google&apos;s settings and your choices. Hosting, database, email, and file
              providers may process information, and some processing may occur
              outside the Philippines depending on provider configuration.
            </p>
          </section>

          <section>
            <h3>Retention and your privacy rights</h3>
            <p>
              There is no single automatic deletion period for all school records.
              Schools should set and document retention rules. Under the Philippine
              Data Privacy Act of 2012 (Republic Act No. 10173), you may have rights
              to be informed, access or correct information, object to certain
              processing, and request blocking or erasure where legally available.
              Contact your school or its Data Protection Officer first about student,
              class, grade, attendance, or school-account records.
            </p>
          </section>

          <p className="login-privacy-disclaimer">
            This is an informational notice, not a request for blanket consent or a
            waiver of your rights. Your school may separately request any permission
            or consent required for its use of the service.
          </p>
        </div>

        <footer className="login-privacy-actions">
          <Link className="login-privacy-full-link" href={privacyHref}>
            Read the full Privacy Notice
          </Link>
          <button
            ref={continueButtonRef}
            type="button"
            className="login-privacy-continue"
            onClick={dismiss}
          >
            Continue to sign in
          </button>
        </footer>
      </section>
    </div>
  );
}
