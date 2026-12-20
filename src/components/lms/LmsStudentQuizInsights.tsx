"use client";

import { useMemo } from "react";
import {
  buildLmsStudentQuizInsights,
  type LmsStudentInsightModule,
  type LmsStudentLearningTopicInsight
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

export function LmsStudentQuizInsights({
  modules,
  topicInsights
}: {
  modules: LmsStudentInsightModule[];
  topicInsights: LmsStudentLearningTopicInsight[];
}) {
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

      <div className="border-top pt-3 mt-3" aria-labelledby="lms-student-topic-insights-heading">
        <h4 id="lms-student-topic-insights-heading" className="h6 mb-1">Learning topics and objectives</h4>
        <p className="small text-secondary mb-3">
          These indicators summarize your marks on questions your instructor tagged with a learning topic or objective.
          Labels need at least two marked responses; they are study signals, not a formal measure of ability.
        </p>
        {topicInsights.length ? (
          <div className="d-grid gap-3">
            {topicInsights.slice(0, 6).map(topic => {
              const percent = Math.max(0, Math.min(100, topic.scorePercent));
              const evidenceLabel = topic.evidence === "STRONG" ? "Strong signal"
                : topic.evidence === "DEVELOPING" ? "Developing"
                  : topic.evidence === "NEEDS_PRACTICE" ? "Needs practice" : "Limited evidence";
              const evidenceClass = topic.evidence === "STRONG" ? "text-success"
                : topic.evidence === "NEEDS_PRACTICE" ? "text-danger" : "text-secondary";
              return (
                <article key={topic.topic} className="border rounded p-3">
                  <div className="d-flex flex-wrap justify-content-between align-items-start gap-2 mb-1">
                    <strong>{topic.topic}</strong>
                    <div className="text-end">
                      <strong>{formatScore(topic.scorePercent)}</strong>
                      <small className={"d-block " + evidenceClass}>{evidenceLabel}</small>
                    </div>
                  </div>
                  <div
                    className="progress mb-2"
                    role="meter"
                    aria-label={topic.topic + " tagged-question performance"}
                    aria-valuemin={0}
                    aria-valuemax={100}
                    aria-valuenow={percent}
                    aria-valuetext={formatScore(topic.scorePercent)}
                    style={{ height: "0.45rem" }}
                  >
                    <div className="progress-bar" style={{ width: percent + "%" }} />
                  </div>
                  <small className="text-secondary">
                    {topic.observationCount} marked question response(s) · {topic.attemptCount} attempt(s) · {topic.quizCount} {topic.quizCount === 1 ? "quiz" : "quizzes"}
                  </small>
                  {topic.objectives.length > 0 && (
                    <div className="mt-2">
                      <small className="fw-semibold">Learning objectives</small>
                      <ul className="small mb-0 ps-3">
                        {topic.objectives.slice(0, 3).map(objective => (
                          <li key={objective.objective}>
                            {objective.objective} — {formatScore(objective.scorePercent)}
                            {objective.observationCount < 2 ? " · limited evidence" : ""}
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                  {topic.moduleReferences.length > 0 && (
                    <small className="d-block text-secondary mt-2">
                      Related course module(s): {topic.moduleReferences.join("; ")}.
                      Review the lessons and worked examples in these modules.
                    </small>
                  )}
                </article>
              );
            })}
          </div>
        ) : (
          <p className="small text-secondary mb-0">
            Topic insights will appear after your instructor tags quiz questions with a learning topic or objective and you receive a visible score.
          </p>
        )}
        {topicInsights.length > 6 && (
          <p className="small text-secondary mt-2 mb-0">Showing the six topics with the lowest current scores first.</p>
        )}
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
