"use client";

import { useEffect, useRef, useState } from "react";

declare global {
  interface Window {
    adsbygoogle?: Array<Record<string, unknown>>;
  }
}

interface LoginAdPlacementProps {
  sessionId: string;
  adSlot?: string;
}

/**
 * A dismissible, in-flow AdSense placement for the authenticated Overview.
 * Google ads must not be rendered inside pop-up/modal or floating overlays.
 */
export default function LoginAdPlacement({ sessionId, adSlot }: LoginAdPlacementProps) {
  const configuredSlot = (adSlot || process.env.NEXT_PUBLIC_ADSENSE_LOGIN_SLOT || "").trim();
  const [isVisible, setIsVisible] = useState(false);
  const hasPushedAd = useRef(false);
  const storageKey = `saga_login_ad_seen:${sessionId}`;

  useEffect(() => {
    if (!sessionId || !/^\d+$/.test(configuredSlot)) return;

    try {
      if (window.sessionStorage.getItem(storageKey) === "true") return;
      // Mark it as seen as soon as it is presented so navigation/reloads
      // during the same authenticated session do not trigger it again.
      window.sessionStorage.setItem(storageKey, "true");
      setIsVisible(true);
    } catch {
      // Fail closed when session storage is unavailable: we cannot guarantee
      // the once-per-session behavior without it.
    }
  }, [configuredSlot, sessionId, storageKey]);

  useEffect(() => {
    if (!isVisible || hasPushedAd.current) return;
    hasPushedAd.current = true;

    try {
      // AdSense supports queuing the request before its global script finishes loading.
      const ads = window.adsbygoogle || [];
      window.adsbygoogle = ads;
      ads.push({});
    } catch (error) {
      console.error("AdSense initialization error:", error);
    }
  }, [isVisible]);

  if (!isVisible || !/^\d+$/.test(configuredSlot)) return null;

  return (
    <section className="card border shadow-sm my-3" aria-label="Sponsored links">
      <div className="card-header bg-body d-flex align-items-center justify-content-between py-2">
        <span className="small fw-semibold text-uppercase text-body-secondary">Sponsored links</span>
        <button
          type="button"
          className="btn btn-sm btn-outline-secondary"
          onClick={() => setIsVisible(false)}
          aria-label="Dismiss sponsored links"
        >
          Dismiss
        </button>
      </div>
      <div className="card-body p-2 p-md-3">
        <ins
          className="adsbygoogle"
          style={{ display: "block", minHeight: "90px" }}
          data-ad-client="ca-pub-7416698538862641"
          data-ad-slot={configuredSlot}
          data-ad-format="auto"
          data-full-width-responsive="true"
        />
      </div>
    </section>
  );
}
