"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import {
  SAGA_PRIVACY_NOTICE_EFFECTIVE_DATE,
  SAGA_PRIVACY_NOTICE_VERSION
} from "@/lib/privacy-notice";

const STORAGE_KEY = "saga:privacy-notice:" + SAGA_PRIVACY_NOTICE_VERSION;
const PRIVACY_NOTICE_CHANGE_EVENT = "saga:privacy-notice-change";
const FOCUSABLE = 'a[href], button:not([disabled]), [tabindex]:not([tabindex="-1"])';

function subscribeToPrivacyNotice(callback: () => void) {
  window.addEventListener(PRIVACY_NOTICE_CHANGE_EVENT, callback);
  window.addEventListener("storage", callback);
  return () => {
    window.removeEventListener(PRIVACY_NOTICE_CHANGE_EVENT, callback);
    window.removeEventListener("storage", callback);
  };
}

function getServerPrivacyNoticeSnapshot() {
  return true;
}

type LoginPrivacyNoticeProps = {
  schoolId: string;
};

/**
 * A first-visit summary of the current privacy notice.
 * Dismissal records that the notice was displayed; it is not consent.
 */
export default function LoginPrivacyNotice({ schoolId }: LoginPrivacyNoticeProps) {
  const [memoryDismissed, setMemoryDismissed] = useState(false);
  const getPrivacyNoticeSnapshot = useCallback(() => {
    if (memoryDismissed) return false;
    try {
      return window.localStorage.getItem(STORAGE_KEY) !== "seen";
    } catch {
      return true;
    }
  }, [memoryDismissed]);
  const open = useSyncExternalStore(
    subscribeToPrivacyNotice,
    getPrivacyNoticeSnapshot,
    getServerPrivacyNoticeSnapshot
  );
  const dialogRef = useRef<HTMLElement | null>(null);
  const continueButtonRef = useRef<HTMLButtonElement | null>(null);

  const dismiss = useCallback(() => {
    try {
      window.localStorage.setItem(STORAGE_KEY, "seen");
    } catch {
      // Keep a session-only dismissal when browser storage is unavailable.
      setMemoryDismissed(true);
    }
    window.dispatchEvent(new Event(PRIVACY_NOTICE_CHANGE_EVENT));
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
          <p>
            SAGA Portal processes account details and school records, such as class
            membership, attendance, grades, and learning activity, to provide its
            academic and account services. Your school generally decides how student
            and academic records are used and retained; SAGA operates and secures the
            platform.
          </p>
          <p>
            When Live Quiz is enabled, it may store student responses, answer receipt
            times, participation/presence timestamps, and game-only scores. Host
            teachers can see participant names and the game leaderboard; students see
            anonymized peer labels. These game points are not academic grades.
          </p>
          <p>
            Optional Google services and connected file storage process the
            information needed for the feature you choose. Access to an external
            file depends on that provider&apos;s sharing settings, so review permissions
            before distributing a link. The authenticated portal uses an essential
            sign-in cookie and does not load AdSense or display ads. Google AdSense
            may use advertising cookies and similar technologies on public Learning
            Hub article pages only; visitors can manage personalized ads in Google
            Ads Settings. Service providers may process information outside the
            Philippines.
          </p>
          <p>
            You may have rights under the Philippine Data Privacy Act of 2012
            (Republic Act No. 10173). Contact your school or its Data Protection
            Officer about student and academic records.
          </p>
          <p className="login-privacy-disclaimer">
            This is an informational notice, not blanket consent or a waiver of your
            privacy rights.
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
