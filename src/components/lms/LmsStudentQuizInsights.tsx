"use client";

import { useMemo } from "react";
import {
  buildLmsStudentQuizInsights,
  type LmsStudentInsightModule
} from "@/lib/lms-student-insights";

function formatScore(value: number): string {
  return value.toFixed(1) + "%";
}

function formatChange(value: number | null): string {
  if (value === null) return "One scored attempt";
  if (value > 0.5) return "+" + value.toFixed(1) + " percentage points";
  if (value < -0.5) return value.toFixed(1) + " percentage points";
  return "No material change";
}

export function LmsStudentQuizInsights({ modules }: { modules: LmsStudentInsightModule[] }) {
  const insights = useMemo(() => buildLmsStudentQuizInsights(modules), [modules]);
  if (!insights.availableQuizCount) return null;

  const average = insights.averageLatestScore === null
    ? "—"
    : formatScore(insights.averageLatestScore);

  return (
    <section className="border rounded-3 p-3 mb-3" aria-labelledby="lms-student-quiz-insights-heading">
      <div className="d-flex flex-wrap justify-content-between align-items-start gap-2 mb-3">
        <div>
          <h3 id="lms-student-quiz-insights-heading" className="h6 mb-1">Your quiz performance</h3>
          <p className="small text-secondary mb-0">
            A personal overview of your latest scored attempt in each visible quiz.
          </p>
        </div>
        <span className="badge text-bg-light border">Only your results</span>
      </div>

      <div className="row g-2 mb-3">
        <div className="col-6 col-lg-3">
          <div className="h-100 border rounded p-2">
            <small className="d-block text-secondary">Average latest score</small>
            <strong className="h5 mb-0">{average}</strong>
          </div>
        </div>
        <div className="col-6 col-lg-3">
          <div className="h-100 border rounded p-2">
            <small className="d-block text-secondary">Quizzes with scores</small>
            <strong className="h5 mb-0">{insights.quizzesWithScores}</strong>
            <small className="d-block text-secondary">of {insights.availableQuizCount} available</small>
          </div>
        </div>
        <div className="col-6 col-lg-3">
          <div className="h-100 border rounded p-2">
            <small className="d-block text-secondary">Scored attempts</small>
            <strong className="h5 mb-0">{insights.scoredAttemptCount}</strong>
          </div>
        </div>
        <div className="col-6 col-lg-3">
          <div className="h-100 border rounded p-2">
            <small className="d-block text-secondary">Awaiting grading</small>
            <strong className="h5 mb-0">{insights.pendingManualGradingCount}</strong>
          </div>
        </div>
      </div>

      {insights.quizzesWithScores > 0 ? (
        <>
          <div className="d-flex flex-wrap gap-3 small mb-2" aria-label="Attempt trends">
            <span className="text-success">Improving: {insights.improvingCount}</span>
            <span className="text-danger">Declining: {insights.decliningCount}</span>
            <span className="text-secondary">Stable: {insights.stableCount}</span>
          </div>
          <div className="d-grid gap-3">
            {insights.recentQuizzes.slice(0, 5).map(quiz => {
              const progressValue = Math.max(0, Math.min(100, quiz.latestScore));
              const changeClass = quiz.scoreChange === null || Math.abs(quiz.scoreChange) <= 0.5
                ? "text-secondary"
                : quiz.scoreChange > 0 ? "text-success" : "text-danger";
              return (
                <article key={quiz.quizId} className="border-top pt-2">
                  <div className="d-flex flex-wrap justify-content-between align-items-start gap-2 mb-1">
                    <div className="min-w-0">
                      <strong className="d-block">{quiz.title}</strong>
                      <small className="text-secondary">
                        {quiz.classCode} · {quiz.moduleTitle} · {quiz.practice ? "Practice" : "Class quiz"}
                      </small>
                    </div>
                    <div className="text-end">
                      <strong>{formatScore(quiz.latestScore)}</strong>
                      <small className={"d-block " + changeClass}>
                        {formatChange(quiz.scoreChange)}
                      </small>
                    </div>
                  </div>
                  <div
                    className="progress"
                    role="meter"
                    aria-label={quiz.title + " latest score"}
                    aria-valuemin={0}
                    aria-valuemax={100}
                    aria-valuenow={progressValue}
                    aria-valuetext={formatScore(quiz.latestScore)}
                    style={{ height: "0.45rem" }}
                  >
                    <div className="progress-bar" style={{ width: progressValue + "%" }} />
                  </div>
                  <small className="text-secondary">
                    {quiz.attemptCount} scored attempt(s) · Latest:{" "}
                    {new Date(quiz.latestSubmittedAt).toLocaleDateString("en-PH", { timeZone: "Asia/Manila" })}
                  </small>
                </article>
              );
            })}
          </div>
          {insights.quizzesWithScores > 5 && (
            <p className="small text-secondary mt-2 mb-0">
              Showing the five most recently scored quizzes.
            </p>
          )}
        </>
      ) : (
        <p className="small text-secondary mb-0">
          {insights.pendingManualGradingCount > 0
            ? "Your submitted written responses are waiting for instructor grading. Scored results will appear here when available."
            : "Complete a quiz and wait until its score is released to start building your performance overview."}
        </p>
      )}

      <p className="small text-secondary border-top pt-2 mt-3 mb-0">
        Scores follow your class result-visibility settings. Unreleased scores are excluded, and this overview does not display answer keys or other students’ results.
      </p>
    </section>
  );
}
