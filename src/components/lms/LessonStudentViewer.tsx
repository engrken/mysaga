"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { UIEvent } from "react";
import type { LessonDocument, LessonModule } from "@/lib/lms-workspace";
import { DocumentAttachmentViewer } from "./DocumentAttachmentViewer";
import { LessonStudentNotes } from "./LessonStudentNotes";
import styles from "./lms-workspace.module.css";

function videoEmbedUrl(lesson: LessonDocument) {
  const media = lesson.media;
  if (!media?.sourceUrl) return "";
  try {
    const url = new URL(media.sourceUrl);
    if (media.sourceType === "YOUTUBE") {
      const id = url.hostname.includes("youtu.be") ? url.pathname.slice(1) : url.searchParams.get("v") ?? url.pathname.split("/").filter(Boolean).pop();
      return id ? "https://www.youtube-nocookie.com/embed/" + id : "";
    }
    if (media.sourceType === "VIMEO") {
      const id = url.pathname.split("/").filter(Boolean).pop();
      return id && /^\d+$/.test(id) ? "https://player.vimeo.com/video/" + id : "";
    }
    return "";
  } catch {
    return "";
  }
}

export function LessonTOCSidebar({
  modules,
  activeLessonId,
  completedLessonIds,
  onSelect,
  className = ""
}: {
  modules: LessonModule[];
  activeLessonId: string;
  completedLessonIds: string[];
  onSelect: (lesson: LessonDocument) => void;
  className?: string;
}) {
  return (
    <aside className={"lms-reader-toc " + className} aria-label="Course table of contents">
      <p className="lms-eyebrow mb-1">COURSE CONTENT</p>
      <h2 className="h6 mb-3">Lessons</h2>
      <div className="d-grid gap-3">
        {modules.map(module => (
          <section key={module.id}>
            <h3 className="small fw-bold text-secondary mb-2">{module.title}</h3>
            <div className="d-grid gap-1">
              {[...module.lessons].sort((a, b) => a.orderIndex - b.orderIndex).map(lesson => {
                const completed = completedLessonIds.includes(lesson.id);
                const locked = lesson.isLocked && !lesson.isPreview && !completed;
                return <button type="button" key={lesson.id} className={"btn btn-sm text-start " + (activeLessonId === lesson.id ? "btn-primary" : "btn-light")}
                  disabled={locked} onClick={() => onSelect(lesson)} aria-current={activeLessonId === lesson.id ? "page" : undefined}>
                  <span className="me-2" aria-hidden="true">{locked ? "🔒" : completed ? "✓" : "○"}</span>
                  {lesson.title}
                </button>;
              })}
            </div>
          </section>
        ))}
      </div>
    </aside>
  );
}

export function LessonStudentViewer({
  lesson: initialLesson,
  modules: suppliedModules,
  initialCompletedLessonIds = [],
  onProgress,
  onExit
}: {
  lesson: LessonDocument;
  modules?: LessonModule[];
  initialCompletedLessonIds?: string[];
  onProgress?: (lessonId: string, progress: { lastScrollPosition: number; completed: boolean; videoCompleted: boolean }) => Promise<void>;
  onExit?: () => void;
}) {
  const [lesson, setLesson] = useState(initialLesson);
  const [completedLessonIds, setCompletedLessonIds] = useState<string[]>(initialCompletedLessonIds);
  const [tocOpen, setTocOpen] = useState(false);
  const [scrollComplete, setScrollComplete] = useState(false);
  const [videoComplete, setVideoComplete] = useState(false);
  const [focusMode, setFocusMode] = useState(true);
  const [progressSaving, setProgressSaving] = useState(false);
  const [progressError, setProgressError] = useState("");
  const readerContentRef = useRef<HTMLDivElement | null>(null);
  const pendingProgressRef = useRef<{
    lessonId: string;
    lastScrollPosition: number;
    completed: boolean;
    videoCompleted: boolean;
  } | null>(null);
  const progressQueueRef = useRef<Promise<void>>(Promise.resolve());
  const progressSaveCountRef = useRef(0);
  const currentLessonIdRef = useRef(lesson.id);
  const scrollCompletionRequestedRef = useRef(false);

  const modules = useMemo(() => suppliedModules?.length ? suppliedModules : [{
    id: lesson.moduleId ?? "current-module",
    title: "Current module",
    orderIndex: 0,
    lessons: [lesson]
  }], [suppliedModules, lesson]);
  const allLessons = modules.flatMap(module => [...module.lessons].sort((a, b) => a.orderIndex - b.orderIndex));
  const activeIndex = allLessons.findIndex(item => item.id === lesson.id);
  const previousLesson = activeIndex > 0 ? allLessons[activeIndex - 1] : null;
  const nextLesson = activeIndex >= 0 && activeIndex < allLessons.length - 1 ? allLessons[activeIndex + 1] : null;
  const completedCount = completedLessonIds.length;
  const progress = allLessons.length ? Math.round((completedCount / allLessons.length) * 100) : 0;
  const completed = completedLessonIds.includes(lesson.id);
  const mp4Video = lesson.media?.sourceType === "MP4_URL" && !!lesson.media.sourceUrl;
  const embedUrl = videoEmbedUrl(lesson);

  const lastSavedScroll = useRef(0);
  const persistProgress = useCallback(async (
    lessonId: string,
    lastScrollPosition: number,
    completed: boolean,
    videoCompleted = false,
    force = false
  ): Promise<boolean> => {
    if (!onProgress) {
      if (completed) {
        setCompletedLessonIds(current => current.includes(lessonId) ? current : [...current, lessonId]);
        window.dispatchEvent(new Event("saga:activity-badges-refresh"));
      }
      return true;
    }
    const position = Math.max(0, Math.min(1, lastScrollPosition));
    const previousBucket = Math.floor(lastSavedScroll.current * 10);
    const nextBucket = Math.floor(position * 10);
    if (!force && !completed && !videoCompleted && nextBucket <= previousBucket) return true;

    lastSavedScroll.current = Math.max(lastSavedScroll.current, position);
    const payload = { lessonId, lastScrollPosition: position, completed, videoCompleted };
    pendingProgressRef.current = payload;
    if (currentLessonIdRef.current === lessonId) setProgressError("");

    progressSaveCountRef.current += 1;
    setProgressSaving(true);
    const request = progressQueueRef.current.then(() => onProgress(lessonId, {
      lastScrollPosition: position,
      completed,
      videoCompleted
    }));
    progressQueueRef.current = request.then(() => undefined, () => undefined);

    try {
      await request;
      if (completed) {
        setCompletedLessonIds(current => current.includes(lessonId) ? current : [...current, lessonId]);
        window.dispatchEvent(new Event("saga:activity-badges-refresh"));
      }
      if (pendingProgressRef.current === payload) pendingProgressRef.current = null;
      if (currentLessonIdRef.current === lessonId && pendingProgressRef.current === null) setProgressError("");
      return true;
    } catch (error) {
      if (pendingProgressRef.current === payload && currentLessonIdRef.current === lessonId) {
        setProgressError(error instanceof Error ? error.message : "Your lesson progress could not be saved.");
      }
      return false;
    } finally {
      progressSaveCountRef.current -= 1;
      if (progressSaveCountRef.current === 0) setProgressSaving(false);
    }
  }, [onProgress]);

  const retryPendingProgress = () => {
    const pending = pendingProgressRef.current;
    if (!pending || progressSaving) return;
    void persistProgress(
      pending.lessonId,
      pending.lastScrollPosition,
      pending.completed,
      pending.videoCompleted,
      true
    );
  };

  const markComplete = () => {
    if (progressSaving) return;
    if (lesson.completionTrigger === "SCROLL_90" && !scrollComplete) return;
    if (lesson.completionTrigger === "VIDEO_COMPLETE" && !videoComplete) return;
    void persistProgress(lesson.id, lesson.completionTrigger === "SCROLL_90" ? 1 : 0, true, videoComplete);
  };

  useEffect(() => {
    if (lesson.completionTrigger !== "SCROLL_90") return;
    const timeout = window.setTimeout(() => {
      const element = readerContentRef.current;
      if (element && element.scrollHeight <= element.clientHeight) {
        setScrollComplete(true);
        if (!scrollCompletionRequestedRef.current) {
          scrollCompletionRequestedRef.current = true;
          void persistProgress(lesson.id, 1, true);
        }
      }
    }, 0);
    return () => window.clearTimeout(timeout);
  }, [lesson.id, lesson.body, lesson.completionTrigger, persistProgress]);

  const selectLesson = (next: LessonDocument) => {
    currentLessonIdRef.current = next.id;
    pendingProgressRef.current = null;
    scrollCompletionRequestedRef.current = false;
    setProgressError("");
    setLesson(next);
    lastSavedScroll.current = 0;
    setTocOpen(false);
    setScrollComplete(false);
    setVideoComplete(false);
  };

  const handleScroll = (event: UIEvent<HTMLElement>) => {
    if (lesson.completionTrigger !== "SCROLL_90") return;
    const target = event.currentTarget;
    const depth = target.scrollHeight > target.clientHeight
      ? (target.scrollTop + target.clientHeight) / target.scrollHeight
      : 1;
    if (depth >= .9) {
      setScrollComplete(true);
      if (!scrollCompletionRequestedRef.current) {
        scrollCompletionRequestedRef.current = true;
        void persistProgress(lesson.id, depth, true);
      }
    } else {
      void persistProgress(lesson.id, depth, false);
    }
  };

  const content = (
    <div className="lms-focus-screen">
      <header className="border-bottom bg-white px-3 py-3">
        <div className="container">
          <div className="d-flex align-items-center justify-content-between gap-2">
            <div className="min-width-0">
              <p className="small text-secondary mb-1">Course › Module › {lesson.title}</p>
              <h1 className="h5 mb-0 text-truncate">{lesson.title}</h1>
            </div>
            <div className="d-flex align-items-center gap-2">
              <button type="button" className="btn btn-sm btn-outline-secondary d-md-none" onClick={() => setTocOpen(value => !value)} aria-expanded={tocOpen}>Contents</button>
              <button type="button" className="btn btn-sm btn-outline-secondary" onClick={() => onExit ? onExit() : setFocusMode(false)}>Exit focus mode</button>
            </div>
          </div>
          <div className="d-flex align-items-center gap-3 mt-3">
            <div className="lms-progress-track flex-grow-1" role="progressbar" aria-label="Course progress" aria-valuenow={progress} aria-valuemin={0} aria-valuemax={100}>
              <div className="lms-progress-fill" style={{ width: progress + "%" }} />
            </div>
            <small className="text-secondary text-nowrap">{progress}% complete</small>
          </div>
        </div>
      </header>
      <div className="container py-4">
        <div className="lms-reader-layout">
          <LessonTOCSidebar
            modules={modules}
            activeLessonId={lesson.id}
            completedLessonIds={completedLessonIds}
            onSelect={selectLesson}
            className={tocOpen ? "lms-toc-mobile-open" : ""}
          />
          <main>
            {lesson.media?.sourceUrl && <section className="lms-studio-card mb-4">
              <p className="lms-eyebrow mb-2">LESSON VIDEO</p>
              {mp4Video
                ? <video className="w-100" controls poster={lesson.media.posterUrl || undefined}
                    onEnded={() => {
                      setVideoComplete(true);
                      if (lesson.completionTrigger === "VIDEO_COMPLETE") {
                        void persistProgress(lesson.id, 0, true, true);
                      }
                    }}>
                    <source src={lesson.media.sourceUrl} />
                    Your browser does not support video.
                  </video>
                : embedUrl
                  ? <iframe className="lms-video-frame" src={embedUrl} title={lesson.title + " video"}
                      allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
                      allowFullScreen />
                  : <div className="alert alert-warning mb-0">This media source cannot be previewed safely. Use a supported YouTube, Vimeo, or MP4 URL.</div>}
              {lesson.media.durationSeconds && <small className="text-secondary d-block mt-2">Runtime: {Math.floor(lesson.media.durationSeconds / 60)}:{String(lesson.media.durationSeconds % 60).padStart(2, "0")}</small>}
            </section>}
            <section className="lms-studio-card">
              <div className="d-flex justify-content-between gap-2 align-items-center mb-3">
                <span className="badge text-bg-light border text-secondary">{lesson.estimatedReadMinutes} min read</span>
                {lesson.isPreview && <span className="badge text-bg-info">Free preview</span>}
              </div>
              <div ref={readerContentRef} className="lms-reader-content" onScroll={handleScroll} style={{ maxHeight: "68vh", overflowY: "auto", padding: "0 .25rem" }}>
                <div dangerouslySetInnerHTML={{ __html: lesson.body }} />
              </div>
            </section>
            <LessonStudentNotes key={lesson.id} lessonId={lesson.id} />
            {lesson.attachments.length > 0 && <section className="lms-studio-card mt-3">
              <h2 className="h6 mb-3">Lesson files and links</h2>
              <div className="d-grid gap-2">
                {lesson.attachments.map(file => <DocumentAttachmentViewer key={file.id} file={file} />)}
              </div>
            </section>}
            {progressError && <div className="alert alert-warning d-flex flex-wrap align-items-center justify-content-between gap-2 mt-3 mb-0" role="alert">
              <span>{progressError}</span>
              <button type="button" className="btn btn-sm btn-outline-primary" onClick={retryPendingProgress} disabled={progressSaving}>Retry save</button>
            </div>}
            <footer className="lms-bottom-bar">
              <button type="button" className="btn btn-outline-secondary" disabled={!previousLesson || progressSaving} onClick={() => previousLesson && selectLesson(previousLesson)}>← Previous lesson</button>
              <span className="small text-secondary">{progressSaving ? "Saving lesson progress…" : completed ? "✓ Completed" : lesson.completionTrigger === "SCROLL_90" ? (scrollComplete ? "Reading goal reached" : "Read at least 90% to complete") : lesson.completionTrigger === "VIDEO_COMPLETE" ? (videoComplete ? "Video completed" : "Watch the video to complete") : "In progress"}</span>
              {completed
                ? <button type="button" className="btn btn-primary" disabled={!nextLesson} onClick={() => nextLesson && selectLesson(nextLesson)}>Next lesson →</button>
                : <button type="button" className="btn btn-primary"
                    disabled={progressSaving || (lesson.completionTrigger === "SCROLL_90" && !scrollComplete) || (lesson.completionTrigger === "VIDEO_COMPLETE" && !videoComplete)}
                    onClick={markComplete}>Mark as complete</button>}
            </footer>
          </main>
        </div>
      </div>
    </div>
  );

  if (!focusMode) return <div className={styles.workspace}><div className="alert alert-info">Focus mode closed. Use the class workspace to return to this lesson.</div></div>;
  return <div className={styles.workspace}>{content}</div>;
}
