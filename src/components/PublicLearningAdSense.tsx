"use client";

import { useEffect } from "react";
import { usePathname } from "next/navigation";

const PUBLIC_HOSTS = new Set(["sagaportal.online", "www.sagaportal.online"]);
const ADSENSE_SCRIPT_SRC =
  "https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=ca-pub-7416698538862641";

export default function PublicLearningAdSense() {
  const pathname = usePathname();

  useEffect(() => {
    const hostname = window.location.hostname.toLowerCase();
    const isPublicHost = PUBLIC_HOSTS.has(hostname);
    const isLearningContentPath =
      pathname === "/learn" || pathname.startsWith("/learn/");
    const existingScript = document.head.querySelector(
      'script[src="' + ADSENSE_SCRIPT_SRC + '"]'
    );

    if (!isPublicHost) return;

    // A soft navigation away from the Learning Hub must not carry an active
    // advertising library onto product, legal, support, or portal screens.
    if (!isLearningContentPath) {
      if (existingScript) window.location.reload();
      return;
    }
    if (existingScript) return;

    const script = document.createElement("script");
    script.async = true;
    script.src = ADSENSE_SCRIPT_SRC;
    script.crossOrigin = "anonymous";
    document.head.appendChild(script);
  }, [pathname]);

  return null;
}
