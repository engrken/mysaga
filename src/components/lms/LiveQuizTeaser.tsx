import { isLiveQuizTeaserEnabled } from "@/lib/live-quiz/feature-flags";

export function LiveQuizTeaser({ audience }: { audience: "teacher" | "student" }) {
  if (!isLiveQuizTeaserEnabled()) return null;

  const isTeacher = audience === "teacher";
  const interactiveUiEnabled = process.env.NEXT_PUBLIC_SAGA_LIVE_QUIZ_UI_ENABLED === "true";

  return (
    <aside className="border rounded-3 p-3 mb-3 bg-body-tertiary" aria-label="SAGA Live Quiz">
      <div className="d-flex flex-wrap align-items-center justify-content-between gap-2 mb-2">
        <div>
          <p className="small text-uppercase fw-bold text-primary mb-1">SAGA Live Quiz</p>
          <h3 className="h6 mb-0">
            {isTeacher ? "Host interactive classroom quiz sessions" : "Join interactive classroom quiz sessions"}
          </h3>
        </div>
        <span className="badge text-bg-success">Available</span>
      </div>
      <p className="small text-secondary mb-2">
        {isTeacher
          ? "Host a live, PIN-based session from a published quiz in your class. Only students enrolled in your class and school can join."
          : "Join a teacher-hosted quiz using the six-digit PIN. You must be enrolled in that class and school."}
      </p>
      <div className="d-flex flex-wrap gap-2 small text-secondary mb-2">
        <span>Intermittent-connection recovery</span>
        <span aria-hidden="true">·</span>
        <span>Saved-answer synchronization</span>
        <span aria-hidden="true">·</span>
        <span>Live class results</span>
      </div>
      <p className="small fw-semibold mb-0">
        {interactiveUiEnabled
          ? isTeacher
            ? "Choose a published quiz in your class and select Host live session."
            : "Enter your teacher's six-digit PIN below to join your class session."
          : "Live sessions are currently unavailable in this environment."}
      </p>
    </aside>
  );
}
