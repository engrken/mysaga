"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import type {
  LessonDocument,
  LessonModule,
  QuizAnswer,
  QuizAnswerMap,
  QuizQuestion,
  QuizQuestionType,
  QuizMedia,
  QuizResponseAttachment,
  QuizSettings
} from "@/lib/lms-workspace";
import { QuizStudentTemplate } from "@/components/lms/QuizStudentTemplate";
import { LessonStudentViewer } from "@/components/lms/LessonStudentViewer";
import { LiveQuizTeaser } from "@/components/lms/LiveQuizTeaser";
import FeedbackDialog from "@/components/FeedbackDialog";

type ListedLesson = LessonDocument & {
  progress: { isCompleted: boolean; completedAt: string | null; lastScrollPosition: number } | null;
};
type ListedActivity = {
  id: string;
  type: "QUIZ" | "LESSON" | "ASSIGNMENT" | "RESOURCE";
  title: string;
  orderIndex: number;
  practice: boolean;
  availableAt: string | null;
  dueAt: string | null;
  quiz: {
    id: string;
    maxAttempts: number;
    attempts: Array<{
      id: string;
      attemptNumber: number;
      startedAt: string;
      submittedAt: string | null;
      scoreRaw: number | null;
      scoreMax: number | null;
      scorePercent: number | null;
      isPassed: boolean | null;
      status: string;
      isLate: boolean;
    }>;
  } | null;
  lesson: ListedLesson | null;
};
type ListedModule = {
  id: string;
  classId: string;
  title: string;
  description: string | null;
  orderIndex: number;
  subject: {
    id: string;
    code: string;
    title: string;
    term: string;
    academicYear: string;
    isPublished: boolean;
    teacher: { fullName: string };
  };
  activities: ListedActivity[];
};
type AttemptQuestion = {
  id: string;
  questionType: QuizQuestionType;
  prompt: string;
  points: number;
  config: Record<string, unknown>;
};
type ServerAttemptPayload = {
  id: string;
  attemptNumber: number;
  startedAt: string;
  lastQuestionIndex: number;
  timeLimitMinutes: number | null;
  remainingSeconds: number | null;
  settings: {
    hideTimer: boolean;
    displayMode: "SINGLE" | "FULL";
    preventBacktracking: boolean;
    feedbackMode: "DEFAULT" | "INSTANT" | "RETRY";
  };
  responses: Record<string, unknown>;
  questions: AttemptQuestion[];
};
type QuizOpenState = {
  quizId: string;
  title: string;
  attempt: ServerAttemptPayload;
  settings: QuizSettings;
  questions: QuizQuestion[];
};
type Feedback = { variant: "error" | "info"; title: string; message: string };

async function fetchJson<T>(url: string, body?: unknown, signal?: AbortSignal): Promise<T> {
  const response = await fetch(url, {
    signal,
    cache: "no-store",
    ...(body === undefined ? {} : {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body)
    })
  });
  const data = await response.json().catch(() => null) as (T & { error?: string }) | null;
  if (!response.ok || !data) throw new Error(data?.error || "The LMS request could not be completed.");
  return data;
}

function mapQuestion(source: AttemptQuestion): QuizQuestion {
  const config = source.config ?? {};
  const base = {
    id: source.id,
    type: source.questionType,
    prompt: source.prompt,
    points: source.points,
    ...(typeof config.explanation === "string" ? { explanation: config.explanation } : {}),
    ...(config.media && typeof config.media === "object" ? { media: config.media as QuizMedia } : {}),
    ...(typeof config.negativeMarking === "number" ? { negativeMarking: config.negativeMarking } : {})
  };
  switch (source.questionType) {
    case "SINGLE_CHOICE":
    case "MULTIPLE_CHOICE":
    case "TRUE_FALSE":
    case "IMAGE_CHOICE":
      return {
        ...base,
        type: source.questionType,
        options: Array.isArray(config.options) ? config.options as { id: string; label: string; imageUrl?: string }[] : [],
        correctOptionIds: []
      } as QuizQuestion;
    case "FILL_BLANK":
      return { ...base, type: "FILL_BLANK", correctAnswers: [], caseSensitive: config.caseSensitive === true };
    case "SHORT_ANSWER":
      return { ...base, type: "SHORT_ANSWER", acceptedAnswers: [] };
    case "ESSAY":
      return {
        ...base, type: "ESSAY",
        minCharacters: typeof config.minCharacters === "number" ? config.minCharacters : undefined,
        maxCharacters: typeof config.maxCharacters === "number" ? config.maxCharacters : 5000
      };
    case "MATCHING":
      return {
        ...base, type: "MATCHING",
        leftItems: Array.isArray(config.leftItems) ? config.leftItems as { id: string; label: string }[] : [],
        rightItems: Array.isArray(config.rightItems) ? config.rightItems as { id: string; label: string }[] : [],
        correctPairs: {}
      };
    case "ORDERING":
      return {
        ...base, type: "ORDERING",
        items: Array.isArray(config.items) ? config.items as { id: string; label: string }[] : [],
        correctOrder: []
      };
    case "IMAGE_MARKING":
      return {
        ...base, type: "IMAGE_MARKING",
        imageUrl: typeof config.imageUrl === "string" ? config.imageUrl : "",
        markers: [],
        tolerancePercent: typeof config.tolerancePercent === "number" ? config.tolerancePercent : 0
      };
    case "RANGE_SLIDER": {
      const min = typeof config.min === "number" ? config.min : 0;
      return {
        ...base, type: "RANGE_SLIDER",
        min,
        max: typeof config.max === "number" ? config.max : 100,
        step: typeof config.step === "number" ? config.step : 1,
        correctValue: min,
        tolerance: typeof config.tolerance === "number" ? config.tolerance : 0
      };
    }
  }
}

function lessonModulesForClass(modules: ListedModule[], classId: string): LessonModule[] {
  return modules.filter(module => module.classId === classId).map(module => ({
    id: module.id,
    title: module.title,
    orderIndex: module.orderIndex,
    lessons: module.activities.flatMap(activity => activity.lesson ? [activity.lesson] : [])
      .sort((a, b) => a.orderIndex - b.orderIndex)
  })).filter(module => module.lessons.length > 0);
}

function lessonsWithAccess(modules: LessonModule[]): LessonModule[] {
  const allLessons = modules.flatMap(module => module.lessons);
  return modules.map(module => ({
    ...module,
    lessons: module.lessons.map(lesson => {
      const prerequisite = lesson.prerequisiteLessonId
        ? allLessons.find(item => item.id === lesson.prerequisiteLessonId)
        : null;
      const prerequisiteCompleted = !!prerequisite && !!(prerequisite as ListedLesson).progress?.isCompleted;
      return {
        ...lesson,
        isLocked: lesson.isLocked && !lesson.isPreview && (!lesson.prerequisiteLessonId || !prerequisiteCompleted)
      };
    })
  }));
}

export function LmsStudentActivities({
  subjectId,
  academicYear,
  term,
  readOnly = false
}: {
  subjectId?: string;
  academicYear?: string;
  term?: string;
  readOnly?: boolean;
}) {
  const [modules, setModules] = useState<ListedModule[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshKey, setRefreshKey] = useState(0);
  const [busy, setBusy] = useState(false);
  const [activeQuiz, setActiveQuiz] = useState<QuizOpenState | null>(null);
  const [activeLesson, setActiveLesson] = useState<{ lesson: LessonDocument; modules: LessonModule[]; completedIds: string[] } | null>(null);
  const [dialog, setDialog] = useState<Feedback | null>(null);
  const activeQuizRegionRef = useRef<HTMLElement | null>(null);
  const activeLessonRegionRef = useRef<HTMLElement | null>(null);
  const activeQuizAttemptId = activeQuiz?.attempt.id;
  const activeLessonId = activeLesson?.lesson.id;

  useEffect(() => {
    const target = activeLessonId
      ? activeLessonRegionRef.current
      : activeQuizAttemptId ? activeQuizRegionRef.current : null;
    if (!target) return;
    const frame = window.requestAnimationFrame(() => {
      const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      target.scrollIntoView({ behavior: reduceMotion ? "auto" : "smooth", block: "start" });
      target.focus({ preventScroll: true });
    });
    return () => window.cancelAnimationFrame(frame);
  }, [activeLessonId, activeQuizAttemptId]);

  useEffect(() => {
    const controller = new AbortController();
    const params = new URLSearchParams();
    if (subjectId) params.set("subjectId", subjectId);
    if (academicYear) params.set("academicYear", academicYear);
    if (term) params.set("term", term);
    const url = "/api/student/lms/activities" + (params.size ? "?" + params.toString() : "");
    void fetchJson<{ modules: ListedModule[] }>(url, undefined, controller.signal)
      .then(data => {
        if (controller.signal.aborted) return;
        setModules(data.modules ?? []);
        setLoading(false);
      })
      .catch(cause => {
        if (!controller.signal.aborted) {
          setDialog({
            variant: "error",
            title: "LMS content could not be loaded",
            message: cause instanceof Error ? cause.message : "Try reloading the Activities workspace."
          });
          setLoading(false);
        }
      });
    return () => controller.abort();
  }, [subjectId, academicYear, term, refreshKey]);

  const visibleModules = useMemo(
    () => subjectId ? modules.filter(module => module.classId === subjectId) : modules,
    [modules, subjectId]
  );

  async function openQuiz(activity: ListedActivity) {
    if (!activity.quiz || readOnly || busy) return;
    setBusy(true);
    setDialog(null);
    try {
      const url = "/api/lms/quizzes/" + encodeURIComponent(activity.quiz.id) + "/attempt";
      const state = await fetchJson<{
        attempt: ServerAttemptPayload | null;
        canStart: boolean;
        attemptsUsed: number;
        maxAttempts: number;
      }>(url);
      let attempt = state.attempt;
      if (!attempt) {
        if (!state.canStart) {
          throw new Error("You have used all " + state.maxAttempts + " allowed attempts for this quiz.");
        }
        const started = await fetchJson<{ attempt: ServerAttemptPayload }>(url, { action: "start" });
        attempt = started.attempt;
      }
      const questions = attempt.questions.map(mapQuestion);
      const settings: QuizSettings = {
        timeLimitSeconds: attempt.timeLimitMinutes === null ? null : attempt.timeLimitMinutes * 60,
        hideTimer: attempt.settings.hideTimer,
        displayMode: attempt.settings.displayMode === "FULL" ? "FULL_PAGE" : "SINGLE",
        allowBacktracking: !attempt.settings.preventBacktracking,
        questionPoolSize: null,
        randomizeQuestions: false,
        shuffleChoices: false,
        feedbackMode: attempt.settings.feedbackMode === "INSTANT" ? "INSTANT_REVEAL" : attempt.settings.feedbackMode === "RETRY" ? "RETRY" : "AFTER_SUBMIT",
        maxAttempts: state.maxAttempts,
        passPercent: 80,
        partialCredit: true,
        defaultNegativeMarking: 0
      };
      setActiveLesson(null);
      setActiveQuiz({ quizId: activity.quiz.id, title: activity.title, attempt, settings, questions });
    } catch (cause) {
      setDialog({
        variant: "error",
        title: "Quiz could not be opened",
        message: cause instanceof Error ? cause.message : "A quiz attempt could not be started."
      });
    } finally {
      setBusy(false);
    }
  }

  function openLesson(module: ListedModule, activity: ListedActivity) {
    if (!activity.lesson) return;
    const classModules = lessonsWithAccess(lessonModulesForClass(modules, module.classId));
    const selectedModule = classModules.find(item => item.id === module.id);
    const lesson = selectedModule?.lessons.find(item => item.id === activity.lesson!.id);
    if (!selectedModule || !lesson) return;
    if (lesson.isLocked) {
      setDialog({
        variant: "info",
        title: "Lesson locked",
        message: "Complete the required lesson before opening this content."
      });
      return;
    }
    const completedIds = classModules.flatMap(item => item.lessons)
      .filter(item => !!(item as ListedLesson).progress?.isCompleted)
      .map(item => item.id);
    setActiveQuiz(null);
    setActiveLesson({ lesson, modules: classModules, completedIds });
  }

  async function saveLessonProgress(lessonId: string, progress: {
    lastScrollPosition: number; completed: boolean; videoCompleted: boolean
  }) {
    await fetchJson("/api/lms/lessons/" + encodeURIComponent(lessonId) + "/progress", progress);
    if (progress.completed) {
      setModules(current => current.map(module => ({
        ...module,
        activities: module.activities.map(activity => activity.lesson?.id === lessonId
          ? { ...activity, lesson: { ...activity.lesson, progress: {
            isCompleted: true,
            completedAt: new Date().toISOString(),
            lastScrollPosition: Math.max(activity.lesson.progress?.lastScrollPosition ?? 0, progress.lastScrollPosition)
          } } }
          : activity)
      })));
    }
  }

  async function saveAnswer(questionId: string, answer: QuizAnswer) {
    if (!activeQuiz) throw new Error("This quiz attempt is no longer active.");
    const url = "/api/lms/quizzes/" + encodeURIComponent(activeQuiz.quizId) + "/attempt";
    return fetchJson<{ instantFeedback?: {
      correct: boolean | null; pointsEarned: number | null; needsManualGrading: boolean; explanation?: string
    } }>(url, {
      action: "save-answer",
      attemptId: activeQuiz.attempt.id,
      questionId,
      answer
    });
  }

  async function uploadResponseAttachment(questionId: string, file: File): Promise<QuizResponseAttachment> {
    if (!activeQuiz) throw new Error("This quiz attempt is no longer active.");
    const url = "/api/lms/quizzes/" + encodeURIComponent(activeQuiz.quizId) + "/response-upload-url";
    const prepared = await fetchJson<{
      uploadUrl: string;
      uploadHeaders: Record<string, string>;
      attachment: QuizResponseAttachment;
    }>(url, {
      attemptId: activeQuiz.attempt.id,
      questionId,
      fileName: file.name,
      fileType: file.type || "application/octet-stream",
      fileSize: file.size
    });
    const uploaded = await fetch(prepared.uploadUrl, {
      method: "PUT",
      headers: prepared.uploadHeaders,
      body: file
    });
    if (!uploaded.ok) throw new Error("SAGA storage rejected " + file.name + ". Please try again.");
    return prepared.attachment;
  }

  async function submitQuiz() {
    if (!activeQuiz) throw new Error("This quiz attempt is no longer active.");
    return fetchJson<{
      ok: boolean;
      message: string;
      resultPending: boolean;
      manualQuestionCount: number;
      attempt: {
        scoreRaw: number | null; scoreMax: number | null; scorePercent: number | null;
        isPassed: boolean | null; isLate: boolean; status: string
      }
    }>("/api/lms/quizzes/" + encodeURIComponent(activeQuiz.quizId) + "/submit", {
      attemptId: activeQuiz.attempt.id
    });
  }

  const allActivities = visibleModules.flatMap(module =>
    module.activities.map(activity => ({ module, activity }))
  );

  return <section className="surface mb-3" aria-labelledby="lms-student-activities-heading">
    <div className="d-flex flex-wrap align-items-center justify-content-between gap-2 mb-2">
      <h2 id="lms-student-activities-heading" className="h5 mb-0">Lessons and quizzes</h2>
      <span className="small text-secondary">{allActivities.length} LMS item(s)</span>
    </div>
    <LiveQuizTeaser audience="student" />
    {loading ? <p className="small text-secondary mb-0" role="status">Loading lessons and quizzes…</p>
      : !allActivities.length ? <p className="small text-secondary mb-0">No published LMS lessons or quizzes are available in this class yet.</p>
      : <div className="d-grid gap-3">
        {visibleModules.map(module => {
          const activities = module.activities.filter(activity => activity.type === "LESSON" || activity.type === "QUIZ");
          if (!activities.length) return null;
          return <section key={module.id}>
            <div className="d-flex justify-content-between align-items-center gap-2 mb-2">
              <strong>{module.title}</strong>
              <small className="text-secondary">{module.subject.code} · {module.subject.term}</small>
            </div>
            <div className="list-group">
              {activities.map(activity => {
                const latest = activity.quiz?.attempts?.[0];
                const duePassed = !!activity.dueAt && Date.parse(activity.dueAt) <= Date.now();
                const locked = !!activity.lesson?.isLocked && !activity.lesson.progress?.isCompleted;
                const label = activity.type === "LESSON"
                  ? activity.lesson?.progress?.isCompleted ? "Completed" : locked ? "Locked" : "Lesson"
                  : latest?.status === "NEEDS_MANUAL_GRADING" ? "Awaiting instructor review"
                    : latest?.submittedAt ? latest.scoreRaw === null ? "Submitted" : "Scored " + latest.scoreRaw + " / " + (latest.scoreMax ?? 0)
                      : duePassed ? "Closed" : "Quiz";
                return <div key={activity.id} className="list-group-item d-flex flex-wrap justify-content-between align-items-center gap-2">
                  <div className="min-width-0">
                    <strong className="d-block">{activity.title}</strong>
                    <small className="text-secondary">{label}
                      {activity.dueAt ? " · Due " + new Date(activity.dueAt).toLocaleString("en-PH", { timeZone: "Asia/Manila" }) : ""}
                    </small>
                  </div>
                  {activity.type === "QUIZ" && <button type="button" className="btn btn-sm btn-primary"
                    disabled={readOnly || busy || duePassed || !activity.quiz || (!!latest?.submittedAt && (activity.quiz?.attempts.length ?? 0) >= (activity.quiz?.maxAttempts ?? 1))}
                    onClick={() => void openQuiz(activity)}>{latest && !latest.submittedAt ? "Resume quiz" : "Open quiz"}</button>}
                  {activity.type === "LESSON" && <button type="button" className="btn btn-sm btn-outline-primary"
                    disabled={locked} onClick={() => openLesson(module, activity)}>{activity.lesson?.progress?.isCompleted ? "Review lesson" : "Open lesson"}</button>}
                </div>;
              })}
            </div>
          </section>;
        })}
      </div>}
    {activeQuiz && <section ref={activeQuizRegionRef} tabIndex={-1} role="region" aria-label={"Active quiz: " + activeQuiz.title} className="border rounded p-2 mt-3">
      <QuizStudentTemplate
        title={activeQuiz.title}
        breadcrumb="Class activities > Course > Quiz"
        questions={activeQuiz.questions}
        settings={activeQuiz.settings}
        onExit={() => { setActiveQuiz(null); setRefreshKey(current => current + 1); }}
        serverAttempt={{
          attemptId: activeQuiz.attempt.id,
          attemptNumber: activeQuiz.attempt.attemptNumber,
          startedAt: activeQuiz.attempt.startedAt,
          remainingSeconds: activeQuiz.attempt.remainingSeconds,
          resumeIndex: activeQuiz.attempt.settings.preventBacktracking
            ? Math.min(
                activeQuiz.attempt.lastQuestionIndex +
                  (activeQuiz.attempt.questions[activeQuiz.attempt.lastQuestionIndex]?.id &&
                   Object.prototype.hasOwnProperty.call(
                     activeQuiz.attempt.responses,
                     activeQuiz.attempt.questions[activeQuiz.attempt.lastQuestionIndex].id
                   ) ? 1 : 0),
                Math.max(0, activeQuiz.attempt.questions.length - 1)
              )
            : 0,
          preventBacktracking: activeQuiz.attempt.settings.preventBacktracking,
          initialAnswers: activeQuiz.attempt.responses as unknown as QuizAnswerMap,
          onSaveAnswer: saveAnswer,
          onUploadAttachment: uploadResponseAttachment,
          onSubmit: submitQuiz
        }}
      />
    </section>}
    {activeLesson && <section ref={activeLessonRegionRef} tabIndex={-1} role="region" aria-label={"Active lesson: " + activeLesson.lesson.title} className="border rounded p-2 mt-3">
      <LessonStudentViewer
        lesson={activeLesson.lesson}
        modules={activeLesson.modules}
        initialCompletedLessonIds={activeLesson.completedIds}
        onProgress={saveLessonProgress}
        onExit={() => { setActiveLesson(null); setRefreshKey(current => current + 1); }}
      />
    </section>}
    <FeedbackDialog open={Boolean(dialog)} variant={dialog?.variant ?? "error"}
      title={dialog?.title ?? ""} message={dialog?.message ?? ""}
      onClose={() => setDialog(null)} />
  </section>;
}
