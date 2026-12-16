export const ATTENDANCE_MARKS = ["PRESENT", "LATE", "ABSENT", "EXCUSED"] as const;
export const LATES_PER_ABSENCE = 3;

export const EARLY_ABSENCE_PERCENT = 10;
export const HIGH_RISK_ABSENCE_PERCENT = 20;

export type AttendanceAlertLevel = "none" | "early" | "critical";

export function attendanceAlertLevel(absencePercent: number | null): AttendanceAlertLevel {
  if (absencePercent === null || !Number.isFinite(absencePercent)) return "none";
  if (absencePercent >= HIGH_RISK_ABSENCE_PERCENT) return "critical";
  if (absencePercent >= EARLY_ABSENCE_PERCENT) return "early";
  return "none";
}

export function attendanceMark(score?: { remark: string | null; points: number | null }) {
  if (score?.remark === "LATE") return "late";
  if (score?.remark === "EXCUSED") return "excused";
  if (score?.remark === "ABSENT" || score?.remark === "DID_NOT_SUBMIT") return "absent";
  if (score?.remark === "PRESENT" || (score?.points != null && score.points > 0)) return "present";
  return null;
}

export const CONVERTED_LATE_LABEL = "Absent (three consecutive lates)";

export function attendanceTotals(absent: number, present: number, late: number, lateAbsences: number) {
  const effectiveAbsent = absent + lateAbsences;
  const counted = present + absent + late;
  return { lateAbsences, effectiveAbsent, counted, percent: counted ? effectiveAbsent / counted * 100 : null };
}

export function attendanceRiskSummary(
  assessments: ReadonlyArray<{ id: string; title: string; dueDate: Date | string | null }>,
  scores: ReadonlyMap<string, { remark: string | null; points: number | null }>,
  today: string,
  converted = consecutiveLateAbsences(attendanceDays(assessments, today), id => scores.get(id)?.remark)
) {
  const counts = { absent: 0, present: 0, late: 0, excused: 0 };
  for (const assessment of assessments) {
    if (!assessment.title.toLowerCase().startsWith("attendance ·")) continue;
    if (attendanceDate(assessment) > today) continue;
    const mark = attendanceMark(scores.get(assessment.id));
    if (mark) counts[mark]++;
  }
  const { lateAbsences, effectiveAbsent, counted, percent } = attendanceTotals(
    counts.absent, counts.present, counts.late, converted.size
  );
  return { ...counts, recordedAbsent: counts.absent, absent: effectiveAbsent, lateAbsences, counted, percent };
}

export const DROPPING_ABSENCE_THRESHOLD = 3;

export type AbsenceStreak = { days: number; startDate: string; endDate: string; dates: string[] };

type AttendanceDateSource = { title?: string; dueDate?: Date | string | null };

export function attendanceDate(assessment: AttendanceDateSource) {
  return (typeof assessment.dueDate === "string" ? assessment.dueDate.slice(0, 10) : assessment.dueDate?.toISOString().slice(0, 10))
    || /^attendance ·\s*(\d{4}-\d{2}-\d{2})$/i.exec(assessment.title ?? "")?.[1] || "";
}

export function attendanceDays(
  assessments: ReadonlyArray<AttendanceDateSource & { id: string }>,
  today = "9999-12-31"
) {
  const days = new Map<string, string[]>();
  for (const assessment of assessments) {
    if (!assessment.title?.toLowerCase().startsWith("attendance ·")) continue;
    const date = attendanceDate(assessment);
    if (!date || date > today) continue;
    const ids = days.get(date) ?? [];
    ids.push(assessment.id);
    days.set(date, ids);
  }
  return [...days].sort(([a], [b]) => a.localeCompare(b));
}

export function consecutiveLateAbsences(
  days: ReturnType<typeof attendanceDays>,
  remarkFor: (assessmentId: string) => string | null | undefined
) {
  const converted = new Set<string>();
  let consecutive = 0;
  for (const [, ids] of days) {
    if (!ids.every(id => remarkFor(id) === "LATE")) {
      consecutive = 0;
      continue;
    }
    consecutive++;
    if (consecutive === LATES_PER_ABSENCE) {
      for (const id of ids) converted.add(id);
      consecutive = 0;
    }
  }
  return converted;
}

export type AbsenceDate = { date: string; fromLate: boolean };

export function absenceDates(
  days: ReturnType<typeof attendanceDays>,
  scoreFor: (id: string) => Parameters<typeof attendanceMark>[0],
  converted: ReadonlySet<string>
): AbsenceDate[] {
  return days.flatMap(([date, ids]) => {
    const fromLate = ids.some(id => converted.has(id));
    return fromLate || ids.some(id => attendanceMark(scoreFor(id)) === "absent")
      ? [{ date, fromLate }]
      : [];
  });
}

export function droppingAbsenceStreak(
  days: ReturnType<typeof attendanceDays>,
  scoreFor: (id: string) => Parameters<typeof attendanceMark>[0],
  converted: ReadonlySet<string>
): AbsenceStreak | null {
  const consecutive: string[] = [];
  let foundMarkedDay = false;
  for (let index = days.length - 1; index >= 0; index--) {
    const [date, ids] = days[index];
    // A pending roll call after the last marked meeting does not resolve the warning.
    if (!foundMarkedDay && ids.every(id => attendanceMark(scoreFor(id)) === null)) continue;
    foundMarkedDay = true;
    if (!ids.every(id => converted.has(id) || scoreFor(id)?.remark === "ABSENT")) break;
    consecutive.push(date);
  }
  if (consecutive.length < DROPPING_ABSENCE_THRESHOLD) return null;
  const dates = consecutive.reverse();
  return { days: dates.length, startDate: dates[0], endDate: dates[dates.length - 1], dates };
}
