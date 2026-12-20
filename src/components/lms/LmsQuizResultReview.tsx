"use client";

export type LmsQuizResultReviewData = {
  attemptId: string;
  attemptNumber: number;
  submittedAt: string | null;
  scoreRaw: number | null;
  scoreMax: number | null;
  scorePercent: number | null;
  isPassed: boolean | null;
  isLate: boolean;
  resultPending: boolean;
  reviewAvailable: boolean;
  reviewReason: string | null;
  questions?: Array<{
    id: string;
    number: number;
    questionType: string;
    prompt: string;
    points: number;
    media: { kind: string; url: string; alt: string | null } | null;
    imageUrl: string | null;
    yourAnswer: string;
    correctAnswer: string;
    isCorrect: boolean | null;
    pointsEarned: number | null;
    instructorFeedback: string | null;
    explanation: string | null;
  }>;
};

export function LmsQuizResultReview({
  title,
  result,
  onClose
}: {
  title: string;
  result: LmsQuizResultReviewData;
  onClose?: () => void;
}) {
  const questions = result.questions ?? [];
  return <section className="lms-question-card d-grid gap-3" aria-label="Quiz result review">
    <div className="d-flex flex-wrap align-items-start justify-content-between gap-2">
      <div>
        <p className="lms-eyebrow mb-1">QUIZ RESULT</p>
        <h2 className="h4 mb-1">{title}</h2>
        <p className="small text-secondary mb-0">Attempt {result.attemptNumber}
          {result.submittedAt ? " · Submitted " + new Date(result.submittedAt).toLocaleString("en-PH", { timeZone: "Asia/Manila" }) : ""}
        </p>
      </div>
      {result.isPassed !== null && <span className={"badge rounded-pill " + (result.isPassed ? "text-bg-success" : "text-bg-secondary")}>
        {result.isPassed ? "Passed" : "Below pass mark"}
      </span>}
    </div>

    {result.scoreRaw !== null && result.scoreMax !== null && <div className="d-flex flex-wrap align-items-end gap-3">
      <strong className="display-6">{result.scoreRaw.toFixed(2)} / {result.scoreMax.toFixed(2)}</strong>
      {result.scorePercent !== null && <span className="h5 text-secondary mb-2">{result.scorePercent.toFixed(2)}%</span>}
    </div>}
    {result.isLate && <p className="small text-warning mb-0">This attempt was submitted after the quiz time limit.</p>}

    {result.resultPending
      ? <div className="alert alert-info mb-0" role="status">
          Your written responses are still awaiting instructor review. The answer key will remain unavailable until grading is complete.
        </div>
      : !result.reviewAvailable
        ? <div className="alert alert-secondary mb-0" role="status">
            {result.reviewReason || "Your score is available, but question-level answer review has not been released."}
          </div>
        : <>
            <div>
              <h3 className="h6 mb-1">Question-by-question review</h3>
              <p className="small text-secondary mb-0">Compare your submitted responses with the released answer key and explanations.</p>
            </div>
            <div className="d-grid gap-3">
              {questions.map(question => <article className="border rounded p-3 d-grid gap-2" key={question.id}>
                <div className="d-flex flex-wrap align-items-start justify-content-between gap-2">
                  <div>
                    <p className="small text-secondary mb-1">QUESTION {question.number} · {question.questionType.replaceAll("_", " ")}</p>
                    <h3 className="h6 mb-0">{question.prompt}</h3>
                  </div>
                  <span className="small text-secondary text-nowrap">
                    {question.pointsEarned === null ? "Pending" : question.pointsEarned.toFixed(2) + " / " + question.points.toFixed(2) + " pts"}
                  </span>
                </div>
                {question.media?.kind === "IMAGE" && <p className="small mb-0"><a href={question.media.url} target="_blank" rel="noreferrer">
                  Open question image{question.media.alt ? ": " + question.media.alt : ""}
                </a></p>}
                {question.media?.kind === "AUDIO" && <audio controls src={question.media.url} className="w-100">Your browser does not support audio.</audio>}
                {question.media?.kind === "VIDEO" && <video controls src={question.media.url} className="w-100 rounded" style={{ maxHeight: 360 }}>Your browser does not support video.</video>}
                {question.imageUrl && <p className="small mb-0"><a href={question.imageUrl} target="_blank" rel="noreferrer">Open image-marking question image</a></p>}
                {question.isCorrect !== null                {question.isCorrect !== null
                  ? <span className={"badge rounded-pill align-self-start " + (question.isCorrect ? "text-bg-success" : "text-bg-danger")}>
                      {question.isCorrect ? "Correct" : "Incorrect"}
                    </span>
                  : question.pointsEarned !== null
                    ? <span className="badge rounded-pill text-bg-info align-self-start">Teacher graded</span>
                    : <span className="badge rounded-pill text-bg-secondary align-self-start">Awaiting grading</span>}
                <div className="rounded bg-body-tertiary p-2">
                  <div className="small text-secondary">Your answer</div>
                  <p className="mb-0 text-break">{question.yourAnswer || "No answer"}</p>
                </div>
                <div className="rounded bg-body-tertiary p-2">
                  <div className="small text-secondary">Correct answer</div>
                  <p className="mb-0 text-break">{question.correctAnswer || "No answer configured"}</p>
                </div>
                {question.explanation && <div className="alert alert-info mb-0">
                  <strong className="small d-block mb-1">Explanation</strong>
                  <p className="mb-0">{question.explanation}</p>
                </div>}
                {question.instructorFeedback && <div className="alert alert-light border mb-0">
                  <strong className="small d-block mb-1">Teacher feedback</strong>
                  <p className="mb-0">{question.instructorFeedback}</p>
                </div>}
              </article>)}
            </div>
          </>}
    {onClose && <div className="d-flex justify-content-end">
      <button type="button" className="btn btn-primary" onClick={onClose}>Close review</button>
    </div>}
  </section>;
}
