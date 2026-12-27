"use client";
import FeedbackDialog from "./FeedbackDialog";
import Image from "next/image";
import { useRouter } from "next/navigation";

import { useEffect, useId, useRef, useState, type FormEvent } from "react";

export type AccountTheme = "light" | "dark";

type Props = {
  fullName: string;
  compact?: boolean;
  isDemo?: boolean;
  email: string;
  role: "Teacher" | "Student" | "Tenant manager";
  profileImagePath?: string | null;
  theme: AccountTheme;
  onThemeChange: (next: AccountTheme) => void;
  onEditProfile: () => void;
  onLogout: () => Promise<void> | void;
  onHelp?: () => void;
  onTenantDashboard?: () => void;
};

const initials = (name: string) => name.trim().split(/\s+/).slice(0, 2).map(part => part[0] || "").join("").toUpperCase() || "U";

/**
 * Shared account dropdown for SAGA's student, teacher, and tenant-manager pages.
 * Click-outside, Escape, semantic buttons, and native Tab order work on mobile
 * and with keyboards without relying on Bootstrap's JS dropdown runtime.
 */
export default function AccountMenu({
  fullName, email, role, profileImagePath, theme, onThemeChange, isDemo = false,
  onEditProfile, onLogout, onHelp, onTenantDashboard, compact = false
}: Props) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const [logoutError, setLogoutError] = useState("");
  const [revokeOpen, setRevokeOpen] = useState(false);
  const [revokePassword, setRevokePassword] = useState("");
  const [revokeBusy, setRevokeBusy] = useState(false);
  const [revokeError, setRevokeError] = useState("");
  const revokePasswordId = useId();
  const menuId = useId();
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    const outside = (event: PointerEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) {
        setOpen(false);
        setRevokeOpen(false);
        setRevokePassword("");
        setRevokeError("");
      }
    };
    const keys = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        setOpen(false);
        setRevokeOpen(false);
        setRevokePassword("");
        setRevokeError("");
        triggerRef.current?.focus();
      }
    };
    const focusOutside = (event: FocusEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) {
        setOpen(false);
        setRevokeOpen(false);
        setRevokePassword("");
        setRevokeError("");
      }
    };
    document.addEventListener("pointerdown", outside);
    document.addEventListener("keydown", keys);
    document.addEventListener("focusin", focusOutside);
    return () => {
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("keydown", keys);
      document.removeEventListener("focusin", focusOutside);
    };
  }, [open]);

  function select(action: () => void) {
    setOpen(false);
    setRevokeOpen(false);
    setRevokePassword("");
    setRevokeError("");
    action();
  }

  async function signOut() {
    if (signingOut) return;
    setLogoutError("");
    setSigningOut(true);
    try {
      await onLogout();
    } catch {
      setLogoutError("Couldn't sign out. Please try again.");
      setSigningOut(false);
    }
  }

  async function revokeAllSessions(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (revokeBusy) return;
    setRevokeError("");
    setRevokeBusy(true);
    try {
      const response = await fetch("/api/profile/sessions/revoke", {
        method: "POST",
        credentials: "same-origin",
        cache: "no-store",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ currentPassword: revokePassword })
      });
      const payload = await response.json().catch(() => ({})) as { error?: string };
      if (!response.ok) {
        setRevokeError(payload.error || "Unable to revoke sessions. Please try again.");
        setRevokeBusy(false);
        return;
      }
      // The server has invalidated every JWT and cleared this browser's cookie.
      router.replace("/login");
    } catch {
      setRevokeError("Unable to contact SAGA. Please try again.");
      setRevokeBusy(false);
    }
  }

  return <div className="account-menu-shell" ref={rootRef}>
    <button
      ref={triggerRef}
      type="button"
      className={`account-menu-trigger${compact ? " is-compact" : ""}${open ? " is-open" : ""}`}
      title={fullName}
      aria-label={`Account menu for ${fullName}`}
      aria-controls={menuId}
      aria-expanded={open}
      aria-haspopup="true"
      onClick={() => {
        if (open) {
          setOpen(false);
          setRevokeOpen(false);
          setRevokePassword("");
          setRevokeError("");
        } else {
          setOpen(true);
        }
        setLogoutError("");
      }}
    >
      <span className="account-menu-avatar" aria-hidden="true">
        {profileImagePath
          ? <Image src={`/api/media?pathname=${encodeURIComponent(profileImagePath)}`} alt="" width={40} height={40} unoptimized/>
          : initials(fullName)}
      </span>
      <span className="account-menu-trigger-copy"><b>{fullName}</b><small>{role}</small></span>
      <span className="account-menu-caret" aria-hidden="true">{open ? "⌃" : "⌄"}</span>
    </button>
    {open && <div id={menuId} className="account-menu-panel" aria-label="My account settings">
      <div className="account-menu-identity"><b>{fullName}</b><small>{email}</small><span>{role} account</span></div>
      <div className="account-menu-privacy" role="note"><span aria-hidden="true">✓</span><span><b>Private by default</b><small>Academic records are protected</small></span></div>
      <div className="account-menu-actions">
        <button type="button" className="account-menu-item" onClick={() => select(onEditProfile)}>
          <span className="account-menu-item-icon" aria-hidden="true">◉</span><span><b>Edit profile</b><small>Name, photo, email &amp; password</small></span>
        </button>
        {!isDemo && <>
        <button type="button" className="account-menu-item" onClick={() => {
          setRevokeOpen(current => !current);
          setRevokePassword("");
          setRevokeError("");
        }}>
          <span className="account-menu-item-icon" aria-hidden="true">⤴</span><span><b>Sign out all devices</b><small>End every active account session</small></span>
        </button>
        {revokeOpen && <form className="account-menu-revoke-form p-3 border rounded-3 mx-2 mb-2" onSubmit={event => void revokeAllSessions(event)}>
          <p className="small text-secondary mb-2">This signs out every device, including this one. Enter your current password to continue.</p>
          <label className="form-label small mb-1" htmlFor={revokePasswordId}>Current password</label>
          <input
            id={revokePasswordId}
            className="form-control form-control-sm"
            type="password"
            value={revokePassword}
            onChange={event => setRevokePassword(event.target.value)}
            autoComplete="current-password"
            maxLength={100}
            required
            disabled={revokeBusy}
          />
          {revokeError && <p className="small text-danger mt-2 mb-0" role="alert">{revokeError}</p>}
          <div className="d-flex gap-2 mt-3">
            <button type="button" className="btn btn-light btn-sm" onClick={() => {
              setRevokeOpen(false);
              setRevokePassword("");
              setRevokeError("");
            }} disabled={revokeBusy}>Cancel</button>
            <button type="submit" className="btn btn-danger btn-sm" disabled={revokeBusy || !revokePassword}>
              {revokeBusy ? "Revoking…" : "Sign out everywhere"}
            </button>
          </div>
        </form>}
        </>}
        {onTenantDashboard && <button type="button" className="account-menu-item" onClick={() => select(onTenantDashboard)}>
          <span className="account-menu-item-icon" aria-hidden="true">⚙</span><span><b>Tenant operations</b><small>Manage school workspaces</small></span>
        </button>}
        {onHelp && <button type="button" className="account-menu-item" onClick={() => select(onHelp)}>
          <span className="account-menu-item-icon" aria-hidden="true">?</span><span><b>Help &amp; guides</b><small>FAQ, onboarding &amp; manuals</small></span>
        </button>}
      </div>
      <div className="account-menu-theme">
        <span className="account-menu-section-label">Appearance</span>
        <div role="group" aria-label="Choose appearance" className="account-menu-theme-options">
          <button type="button" aria-pressed={theme === "light"} className={theme === "light" ? "selected" : ""} onClick={() => onThemeChange("light")}>☼ Light</button>
          <button type="button" aria-pressed={theme === "dark"} className={theme === "dark" ? "selected" : ""} onClick={() => onThemeChange("dark")}>◐ Dark</button>
        </div>
      </div>
      <div className="account-menu-footer">
        <FeedbackDialog open={Boolean(logoutError)} variant="error" title="Sign out could not be completed" message={logoutError} onClose={() => setLogoutError("")} />
        <button type="button" className="account-menu-item account-menu-logout" onClick={() => void signOut()} disabled={signingOut}>
          <span className="account-menu-item-icon" aria-hidden="true">↪</span><span>{signingOut ? "Signing out…" : "Log out"}</span>
        </button>
      </div>
    </div>}
  </div>;
}
