"use client";

import { useEffect, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";

/**
 * Mounts modal/full-screen LMS workspaces outside the portal's stacking
 * contexts so they can cover the desktop sidebar, mobile dock and global
 * footer. Scroll locking and inert background state are restored on close.
 */
export function LmsPortalLayer({
  children,
  lockScroll = false
}: {
  children: ReactNode;
  lockScroll?: boolean;
}) {
  const [mounted, setMounted] = useState(false);

  useEffect(() => {
    const body = document.body;
    const root = document.documentElement;
    const appContent = document.querySelector<HTMLElement>(".saga-app-content");
    const previousBodyOverflow = body.style.overflow;
    const previousRootOverflow = root.style.overflow;
    const previousAppInert = appContent?.inert ?? false;

    if (lockScroll) {
      body.style.overflow = "hidden";
      root.style.overflow = "hidden";
      if (appContent) appContent.inert = true;
    }

    setMounted(true);

    return () => {
      if (!lockScroll) return;
      body.style.overflow = previousBodyOverflow;
      root.style.overflow = previousRootOverflow;
      if (appContent) appContent.inert = previousAppInert;
    };
  }, [lockScroll]);

  if (!mounted) return null;
  return createPortal(children, document.body);
}
