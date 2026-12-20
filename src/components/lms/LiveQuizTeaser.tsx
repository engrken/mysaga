import { isLiveQuizTeaserEnabled } from "@/lib/live-quiz/feature-flags";

export function LiveQuizTeaser({ audience }: { audience: "teacher" | "student" }) {
  if (!isLiveQuizTeaserEnabled()) return null;

  const isTeacher = audience === "teacher";
  const interactiveUiEnabled = process.env.NEXT_PUBLIC_SAGA_LIVE_QUIZ_UI_ENABLED === "true";

  return (
    <aside className="border rounded-3 p-3 mb-3 bg-body-tertiary" aria-label="SAGA Live Quiz feature teaser">
      <div className="d-flex flex-wrap align-items-center justify-content-between gap-2 mb-2">
        <div>
          <p className="small text-uppercase fw-bold text-primary mb-1">SAGA Live Quiz</p>
          <h3 className="h6 mb-0">
            {isTeacher ? "Host interactive classroom quiz sessions" : "Join interactive classroom quiz sessions"}
          </h3>
        </div>
        <span className="badge text-bg-warning">In development</span>
      </div>
      <p className="small text-secondary mb-2">
        {isTeacher
          ? "A live, PIN-based quiz experience built around your existing Learning Management question bank, with synchronized questions and class response insights."
          : "A teacher-hosted quiz experience with a join PIN, synchronized questions, live feedback, and a classroom leaderboard."}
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
            ? "Interactive controls are visible; session creation still requires the separate server-side runtime gate."
            : "Interactive controls are visible; joining still requires the separate server-side runtime gate."
          : "Coming soon — live sessions are not available in this environment."}
      </p>
    </aside>
  );
}
