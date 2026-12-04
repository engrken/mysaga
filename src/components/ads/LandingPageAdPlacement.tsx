"use client";

import { useEffect, useRef } from "react";

declare global {
  interface Window {
    adsbygoogle?: Array<Record<string, unknown>>;
  }
}

const PUBLISHER_ID = "ca-pub-7416698538862641";

export default function LandingPageAdPlacement() {
  const slot = (process.env.NEXT_PUBLIC_ADSENSE_LANDING_SLOT || "").trim();
  const isConfigured = /^\\d+$/.test(slot);
  const pushed = useRef(false);

  useEffect(() => {
    if (!isConfigured || pushed.current) return;
    pushed.current = true;
    try {
      const queue = window.adsbygoogle || [];
      window.adsbygoogle = queue;
      queue.push({});
    } catch (error) {
      pushed.current = false;
      console.error("Landing page AdSense initialization failed:", error);
    }
  }, [isConfigured]);

  if (!isConfigured) return null;

  return (
    <aside className="saga-landing-ad" aria-label="Advertisement">
      <span className="saga-landing-ad-label">Advertisement</span>
      <ins
        className="adsbygoogle"
        style={{ display: "block", minHeight: "90px" }}
        data-ad-client={PUBLISHER_ID}
        data-ad-slot={slot}
        data-ad-format="auto"
        data-full-width-responsive="true"
      />
    </aside>
  );
}
