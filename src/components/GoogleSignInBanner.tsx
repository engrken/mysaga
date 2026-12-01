"use client";

import { useEffect, useState } from "react";

const PROFILE_COOKIE = "saga_google_profile";

type GoogleProfile = { name: string; picture: string };

function readProfileCookie(): GoogleProfile | null {
  const entry = document.cookie.split("; ").find(item => item.startsWith(`${PROFILE_COOKIE}=`));
  if (!entry) return null;
  try {
    const parsed = JSON.parse(decodeURIComponent(entry.slice(PROFILE_COOKIE.length + 1)));
    const name = typeof parsed?.name === "string" ? parsed.name.slice(0, 80) : "";
    const picture = typeof parsed?.picture === "string" && parsed.picture.startsWith("https://") ? parsed.picture : "";
    return name || picture ? { name, picture } : null;
  } catch {
    return null;
  }
}

/**
 * Shows the Google display name and picture once after "Continue with Google"
 * (the userinfo.profile scope), then clears the short-lived cookie.
 */
export default function GoogleSignInBanner() {
  const [profile, setProfile] = useState<GoogleProfile | null>(null);
  const [avatarFailed, setAvatarFailed] = useState(false);

  useEffect(() => {
    // Deferred so React strict-mode double effects still find the cookie.
    const show = setTimeout(() => {
      const value = readProfileCookie();
      if (!value) return;
      document.cookie = `${PROFILE_COOKIE}=; Max-Age=0; path=/`;
      setProfile(value);
    }, 0);
    return () => clearTimeout(show);
  }, []);

  useEffect(() => {
    if (!profile) return;
    const hide = setTimeout(() => setProfile(null), 8000);
    return () => clearTimeout(hide);
  }, [profile]);

  if (!profile) return null;
  return (
    <div
      role="status"
      aria-live="polite"
      className="alert alert-success shadow d-flex align-items-center gap-2 py-2 px-3 mb-0"
      style={{ position: "fixed", top: "calc(env(safe-area-inset-top, 0px) + 12px)", right: 12, zIndex: 2000, maxWidth: "min(92vw, 360px)" }}
    >
      {profile.picture && !avatarFailed && (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={profile.picture}
          alt=""
          width={32}
          height={32}
          className="rounded-circle"
          referrerPolicy="no-referrer"
          onError={() => setAvatarFailed(true)}
        />
      )}
      <span className="small">
        Signed in with Google{profile.name ? <> as <strong>{profile.name}</strong></> : null}.
      </span>
      <button type="button" className="btn-close ms-auto" aria-label="Dismiss" onClick={() => setProfile(null)} />
    </div>
  );
}
