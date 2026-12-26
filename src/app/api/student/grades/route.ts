import { NextResponse } from "next/server";
import { requireRole } from "@/lib/auth";
import { SchoolPrincipalContextError, withSchoolPrincipalContextTransaction } from "@/lib/tenant-context";
import { attendanceDays, attendanceRiskSummary, consecutiveLateAbsences, droppingAbsenceStreak, HIGH_RISK_ABSENCE_PERCENT } from "@/lib/attendance";
import { todayManila } from "@/lib/tenant-operations";
import { calculateEffectiveCategoryCourseWeights, calculateGradeBreakdown, equivalentFromBands } from "@/lib/grades";

export async function GET(request: Request) {
  const student = await requireRole("STUDENT");
  if (!student) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  try {
    return await withSchoolPrincipalContextTransaction({ id: student.id, schoolId: student.schoolId, role: "STUDENT" }, async tx => {
    const params = new URL(request.url).searchParams;
    const summaryOnly = params.get("view") === "summary";
    const enrollmentId = params.get("enrollmentId")?.trim();
    const academicYear = params.get("academicYear")?.trim();
    const term = params.get("term")?.trim();
    if (academicYear && !/^\d{4}-\d{4}$/.test(academicYear)) return NextResponse.json({ error: "Choose a valid academic year." }, { status: 400 });
    if (enrollmentId && enrollmentId.length > 160) {
      return NextResponse.json({ error: "Invalid class record." }, { status: 400 });
    }
    const enrollmentIdentity = [
      { studentUserId: student.id },
      ...(student.studentNumber ? [{ studentUserId: null, studentNumber: { equals: student.studentNumber.trim(), mode: "insensitive" as const } }] : [])
    ];
    const enrollments = await tx.enrollment.findMany({
      where: { OR: enrollmentIdentity, subject: { schoolId: student.schoolId, isPublished: true, ...(academicYear ? { academicYear } : {}), ...(term ? { term: term === "3rd Trimester" ? { in: ["3rd Trimester", "3rd Semester"] } : term } : {}) }, ...(enrollmentId ? { id: enrollmentId } : {}) },
      select: {
        id: true, remarks: true, finalGradeOverride: true,
        scores: { select: { assessmentId: true, points: true, remark: true } },
        subject: {
          select: {
            code: true, title: true, classId: true, schedule: true, term: true, academicYear: true,
            gradeStatus: true, submittedAt: true, verifiedAt: true,
            teacher: { select: { fullName: true } },
            gradeBands: { select: { minPercent: true, finalGrade: true, remarks: true } },
            categories: { select: {
              id: true, parentId: true, name: true, weight: true, conversionBase: true,
              assessments: { select: { id: true, title: true, maxScore: true, weight: true, dueDate: true } }
            } }
          }
        }
      },
      orderBy: { subject: { code: "asc" } }
    });
    const today = todayManila();
    const grades = enrollments.map(enrollment => {
      const { subject } = enrollment;
      // Only use scores belonging to THIS enrollment, never scores from
      // another student who happens to have a matching student number.
      const scoresByItem = new Map(enrollment.scores.map(score => [score.assessmentId, score]));
      const allItems = subject.categories.flatMap(category => category.assessments);
      const days = attendanceDays(allItems, today);
      const converted = consecutiveLateAbsences(days, id => scoresByItem.get(id)?.remark);
      const attendance = attendanceRiskSummary(allItems, scoresByItem, today, converted);
      const gradingCategories = subject.categories;
      const categoryById = new Map(gradingCategories.map(category => [category.id, category]));
      const parents = new Set(gradingCategories.flatMap(category => category.parentId ? [category.parentId] : []));
      const effectiveCategoryWeights = calculateEffectiveCategoryCourseWeights(gradingCategories);
      const gradeBreakdown = calculateGradeBreakdown(gradingCategories.map(category => ({
        id: category.id, parentId: category.parentId, weight: category.weight, conversionBase: category.conversionBase,
        assessments: category.assessments.map(assessment => ({
          title: assessment.title, dueDate: assessment.dueDate, maxScore: assessment.maxScore, weight: assessment.weight,
          scores: scoresByItem.has(assessment.id) ? [scoresByItem.get(assessment.id)!] : []
        }))
      })));
      const percent = gradeBreakdown.totalPercent;
      const equivalent = equivalentFromBands(gradeBreakdown.rawTotalPercent, enrollment.subject.gradeBands);
      const pathFor = (categoryId: string): string => {
        const names: string[] = []; let current = categoryById.get(categoryId);
        const seen = new Set<string>();
        while (current && !seen.has(current.id)) { seen.add(current.id); names.unshift(current.name); current = current.parentId ? categoryById.get(current.parentId) : undefined; }
        return names.join(" / ");
      };
      const leafCategories = gradingCategories.filter(category => !parents.has(category.id));
      const itemCount = allItems.length;
      const recordedCount = allItems.filter(item => {
        const score = scoresByItem.get(item.id);
        return score && (score.points !== null || !!score.remark);
      }).length;
      const categories = summaryOnly ? [] : leafCategories.map(category => {
        const weight = category.weight;
        const parent = category.parentId ? categoryById.get(category.parentId) : null;
        return {
          id: category.id, name: pathFor(category.id), weight,
          effectiveWeight: effectiveCategoryWeights.get(category.id) ?? null,
          conversionBase: parent?.conversionBase ?? category.conversionBase,
          assessments: category.assessments.map(item => ({
            id: item.id, title: item.title,
            points: scoresByItem.get(item.id)?.points ?? null,
            remark: scoresByItem.get(item.id)?.remark ?? null,
            lateAsAbsent: converted.has(item.id),
            maxScore: item.maxScore, weight: item.weight, dueDate: item.dueDate
          }))
        };
      });
      return { id: enrollment.id, code: subject.code, title: subject.title, term: subject.term, academicYear: subject.academicYear, teacher: subject.teacher.fullName, status: subject.gradeStatus, submittedAt: subject.submittedAt, verifiedAt: subject.verifiedAt, percent, finalGrade: enrollment.finalGradeOverride ?? equivalent.finalGrade, remarks: enrollment.remarks || equivalent.remarks,
        itemCount, recordedCount,
        classId: subject.classId, schedule: subject.schedule,
        attendanceSummary: attendance,
        attendanceWarning: attendance.percent !== null && attendance.percent >= HIGH_RISK_ABSENCE_PERCENT ? attendance : null,
        droppingWarning: droppingAbsenceStreak(days, id => scoresByItem.get(id), converted),
        categories,
        gradeBands: summaryOnly ? [] : subject.gradeBands.map(band => ({
          minPercent: band.minPercent, finalGrade: band.finalGrade, remarks: band.remarks
        }))
      };
    });
    if (enrollmentId && grades.length === 0) return NextResponse.json({ error: "This class is not available to your account." }, { status: 404 });
    return NextResponse.json(enrollmentId ? { grade: grades[0] } : { grades }, { headers: { "Cache-Control": "private, no-store" } });
    });
  } catch (cause) {
    if (cause instanceof SchoolPrincipalContextError) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    throw cause;
  }
}
