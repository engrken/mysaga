"use client";

import { useCallback, useEffect, useRef, useState } from "react";

type IdentityStatus = {
  linked: boolean;
  canLink: boolean;
};

type Props = {
  studentId: string;
  schoolSlug: string;
};

export default function StudentGoogleIdentityNotice({ studentId, schoolSlug }: Props) {
  const [visible, setVisible] = useState(false);
  const [canLink, setCanLink] = useState(false);
  const [mounted, setMounted] = useState(false);
  const dismissButtonRef = useRef<HTMLButtonElement | null>(null);
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);

  useEffect(() => setMounted(true), []);

  useEffect(() => {
    let active = true;

    fetch("/api/student/google-identity", { cache: "no-store" })
      .then(async response => {
        if (!response.ok) return null;
        return await response.json() as IdentityStatus;
      })
      .then(status => {
        if (!active || !status || status.linked) return;

        setCanLink(status.canLink === true);
        const dismissalKey = "saga:google-identity-notice:dismissed:" + studentId;
        let dismissed = false;
        try {
          dismissed = window.sessionStorage.getItem(dismissalKey) === "1";
        } catch {
          // Storage may be unavailable; the student can still dismiss this instance.
        }
        if (!dismissed) setVisible(true);
      })
      .catch(() => {
        // Do not interrupt portal use when the identity-status endpoint is unavailable.
      });

    return () => {
      active = false;
    };
  }, [studentId]);

  const remindLater = useCallback(() => {
    try {
      window.sessionStorage.setItem("saga:google-identity-notice:dismissed:" + studentId, "1");
    } catch {
      // The notice still closes for the current mounted portal session.
    }
    setVisible(false);
  }, [studentId]);

  useEffect(() => {
    if (!visible || !mounted) return;

    const previousOverflow = document.body.style.overflow;
    previousFocusRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    document.body.style.overflow = "hidden";
    dismissButtonRef.current?.focus();

    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        event.preventDefault();
        remindLater();
        return;
      }
      if (event.key !== "Tab") return;

      const focusable = dialogRef.current?.querySelectorAll<HTMLElement>(
        'button:not([disabled]), a[href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
      );
      if (!focusable?.length) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    }

    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("keydown", handleKeyDown);
      document.body.style.overflow = previousOverflow;
      previousFocusRef.current?.focus();
    };
  }, [visible, mounted, remindLater]);

  if (!visible || !mounted) return null;

  return (
    <div
      className="modal show d-block"
      role="presentation"
      style={{ backgroundColor: "rgba(10, 20, 38, 0.68)", zIndex: 1200 }}
    >
      <div className="modal-dialog modal-dialog-centered modal-dialog-scrollable" ref={dialogRef}>
        <section
          className="modal-content border-0 shadow-lg"
          role="dialog"
          aria-modal="true"
          aria-labelledby="student-google-identity-notice-title"
          aria-describedby="student-google-identity-notice-description"
        >
          <div className="modal-header">
            <div>
              <span className="badge text-bg-primary mb-2">Account security</span>
              <h2 id="student-google-identity-notice-title" className="modal-title h5 mb-0">
                Link your verified Google account
              </h2>
            </div>
          </div>
          <div className="modal-body">
            <p id="student-google-identity-notice-description">
              SAGA is preparing restricted access to class learning materials. Please link the Google account that uses the same email address as your verified SAGA student account.
            </p>
            {canLink ? (
              <p className="small text-secondary mb-0">
                This step verifies your identity only. It does not connect your Google Drive, request Drive or Chat permissions, or automatically grant access to class files.
              </p>
            ) : (
              <p className="small text-warning mb-0">
                Verify your SAGA sign-in email in your profile before linking your Google account.
              </p>
            )}
          </div>
          <div className="modal-footer">
            <button
              ref={dismissButtonRef}
              type="button"
              className="btn btn-outline-secondary"
              onClick={remindLater}
            >
              Remind me later
            </button>
            {canLink ? (
              <form action="/api/student/google-identity/connect" method="get">
                <button type="submit" className="btn btn-primary">
                  Link Google account
                </button>
              </form>
            ) : (
              <a className="btn btn-primary" href={"/" + encodeURIComponent(schoolSlug) + "/profile"}>
                Open profile
              </a>
            )}
          </div>
        </section>
      </div>
    </div>
  );
}
