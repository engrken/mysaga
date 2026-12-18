export type SubmittedAssessmentRow = {
  enrollmentId: string;
  activity: {
    assessmentId: string | null;
    subjectId: string;
  };
};

function assessmentKey(subjectId: string, assessmentId: string): string {
  return JSON.stringify([subjectId, assessmentId]);
}

/**
 * Build submission keys only from rows whose enrollment belongs to the
 * same subject as the submitted Class Activity. This prevents a submission
 * in one class from hiding a same-assessment task in another class.
 */
export function buildSubmittedAssessmentKeys(
  rows: readonly SubmittedAssessmentRow[],
  subjectIdByEnrollmentId: ReadonlyMap<string, string>
): Set<string> {
  const keys = new Set<string>();

  for (const row of rows) {
    const { assessmentId, subjectId } = row.activity;
    if (!assessmentId || !subjectId ||
        subjectIdByEnrollmentId.get(row.enrollmentId) !== subjectId) {
      continue;
    }

    keys.add(assessmentKey(subjectId, assessmentId));
  }

  return keys;
}

export function hasSubmittedAssessment(
  submittedAssessmentKeys: ReadonlySet<string>,
  subjectId: string,
  assessmentId: string | null | undefined
): boolean {
  if (!assessmentId) return false;
  return submittedAssessmentKeys.has(assessmentKey(subjectId, assessmentId));
}
