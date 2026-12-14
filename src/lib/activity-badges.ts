export type LessonProgressSummary = {
  isLocked: boolean;
  isPreview: boolean;
  prerequisiteId: string | null;
  progress: Array<{ isCompleted: boolean }>;
  prerequisite: { progress: Array<{ isCompleted: boolean }> } | null;
};

/**
 * Count lessons a student can currently access but has not completed.
 * Locked lessons stay out of the badge until their prerequisite is complete.
 */
export function countUnreadLessons(lessons: LessonProgressSummary[]): number {
  return lessons.reduce((count, lesson) => {
    const completed = lesson.progress[0]?.isCompleted === true;
    const prerequisiteCompleted = lesson.prerequisite?.progress.some(item => item.isCompleted) ?? false;
    const accessible = !lesson.isLocked || lesson.isPreview ||
      (!!lesson.prerequisiteId && prerequisiteCompleted);

    return count + (accessible && !completed ? 1 : 0);
  }, 0);
}
