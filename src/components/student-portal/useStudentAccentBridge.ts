"use client";

import { useEffect } from "react";
import { STUDENT_PORTAL_ACCENTS, type StudentAccent } from "./types";

/**
 * Publishes the chosen accent on the student layout so it colours every student page, not only the
 * Overview dashboard. Ocean Blue is the built-in default, so it removes the marker and leaves the
 * original styling alone. The marker is intentionally not cleared on unmount: the layout element
 * outlives tab changes, which keeps the accent applied while a student moves between pages.
 */
export function useStudentAccentBridge(accent: StudentAccent) {
  useEffect(() => {
    const layout = document.querySelector<HTMLElement>('.portal-layout[data-saga-role="student"]');
    if (!layout) return;
    if (accent === "ocean") {
      layout.removeAttribute("data-student-accent");
      return;
    }
    layout.setAttribute("data-student-accent", accent);
    layout.style.setProperty("--student-accent", STUDENT_PORTAL_ACCENTS[accent].color);
  }, [accent]);
}
