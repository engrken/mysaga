/**
 * Reconcile durable Live Quiz state when a suspended browser tab becomes active
 * again. EventSource reconnects automatically, but browsers may throttle
 * timers while hidden; an explicit replay and heartbeat prevents the client
 * from waiting for the next background interval after a long suspension.
 */
export function subscribeLiveQuizResume(
  documentTarget: Pick<Document, "visibilityState"> & EventTarget,
  windowTarget: EventTarget,
  onResume: () => void
): () => void {
  const resumeWhenVisible = () => {
    if (documentTarget.visibilityState === "visible") onResume();
  };

  documentTarget.addEventListener("visibilitychange", resumeWhenVisible);
  windowTarget.addEventListener("pageshow", resumeWhenVisible);

  return () => {
    documentTarget.removeEventListener("visibilitychange", resumeWhenVisible);
    windowTarget.removeEventListener("pageshow", resumeWhenVisible);
  };
}
