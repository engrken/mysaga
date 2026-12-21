"use client";

import { useEffect, useSyncExternalStore, type ReactNode } from "react";
import { createPortal } from "react-dom";

const subscribeToMount = () => () => undefined;
const getClientSnapshot = () => typeof document !== "undefined";
const getServerSnapshot = () => false;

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
  const mounted = useSyncExternalStore(
    subscribeToMount,
    getClientSnapshot,
    getServerSnapshot
  );

  useEffect(() => {
    if (!lockScroll) return;

    const body = document.body;
    const root = document.documentElement;
    const appContent = document.querySelector<HTMLElement>(".saga-app-content");
    const previousBodyOverflow = body.style.overflow;
    const previousRootOverflow = root.style.overflow;
    const previousAppInert = appContent?.inert ?? false;

    body.style.overflow = "hidden";
    root.style.overflow = "hidden";
    if (appContent) appContent.inert = true;

    return () => {
      body.style.overflow = previousBodyOverflow;
      root.style.overflow = previousRootOverflow;
      if (appContent) appContent.inert = previousAppInert;
    };
  }, [lockScroll]);

  if (!mounted || typeof document === "undefined" || !document.body) return null;
  return createPortal(children, document.body);
}
