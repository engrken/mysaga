import { removeGoogleChatEnrollment, removeGoogleChatSubjectMembers, syncGoogleChatEnrollment } from "@/lib/google-chat";
import { SCHOOL_PLAN_LIMITS } from "@/lib/plans";
import { NextResponse } from "next/server";
import { z } from "zod";
import { requireRole } from "@/lib/auth";
import { isCrossOriginMutation } from "@/lib/request-origin";
import { readJsonBodyLimited, RequestBodyTooLargeError } from "@/lib/request-body";
import {
  SchoolPrincipalContextError,
  withSchoolPrincipalContextTransaction,
  withSchoolSessionReadContextTransaction
} from "@/lib/tenant-context";
import type { Prisma } from "@/generated/prisma/client";
import { calculateCategoryPercent, calculateFinal, calculateGradeBreakdown, equivalentFromBands, LECTURE_LAB_GRADING_TEMPLATE, LECTURE_ONLY_GRADING_TEMPLATE, LABORATORY_ONLY_GRADING_TEMPLATE, scaleGradingTemplateWeights, expectedChildAllocation, remainingChildAllocation, firstOverallocatedCategoryGroup, CLASS_REMARK_OPTIONS, normalizeRemark, isClassRemark } from "@/lib/grades";
import { scheduleWeekdays, weekdayFromDate } from "@/lib/schedule-days";
import { emailVerifiedGradeNotifications } from "@/lib/grade-verification-email";
import { addStudentDisplayNames, sortRosterBySurname } from "@/lib/student-name-sort";
import { reconcileGoogleDrivePermissionEntitlements } from "@/lib/google-drive-permission-lifecycle";
import { syncStudentClassMaterialDrivePermissions } from "@/lib/google-drive-permissions";

const SUBJECT_MUTATION_BODY_LIMIT = 512 * 1024;

async function readSubjectMutationBody(request: Request) {
  try {
    return { input: await readJsonBodyLimited(request, SUBJECT_MUTATION_BODY_LIMIT), response: null };
  } catch (cause) {
    const tooLarge = cause instanceof RequestBodyTooLargeError;
    return {
      input: null,
      response: NextResponse.json(
        { error: tooLarge ? "The class update request is too large." : "Invalid request." },
        { status: tooLarge ? 413 : 400 }
      )
    };
  }
}

type Context = { params: Promise<{ subjectId: string }> };

async function lockSubjectAndReadGradeStatus(tx: Prisma.TransactionClient, subjectId: string, teacherId: string, schoolId: string): Promise<"DRAFT" | "SUBMITTED" | "VERIFIED" | null> {
  await tx.$queryRaw`SELECT id FROM "Subject" WHERE id = ${subjectId} AND "teacherId" = ${teacherId} AND "schoolId" = ${schoolId} FOR UPDATE`;
  const current = await tx.subject.findFirst({
    where: { id: subjectId, teacherId, schoolId },
    select: { gradeStatus: true }
  });
  return current?.gradeStatus ?? null;
}

async function lockDraftSubject(tx: Prisma.TransactionClient, subjectId: string, teacherId: string, schoolId: string): Promise<boolean> {
  return (await lockSubjectAndReadGradeStatus(tx, subjectId, teacherId, schoolId)) === "DRAFT";
}
export async function GET(_request: Request, context: Context) {
  const teacher = await requireRole("TEACHER");
  if (!teacher) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const { subjectId } = await context.params;

  const subjectAndDirectory = await withSchoolSessionReadContextTransaction({
      id: teacher.id,
      schoolId: teacher.schoolId,
      role: "TEACHER",
      sessionVersion: teacher.sessionVersion,
      isDemo: teacher.isDemo
    }, async tx => {
      const subject = await tx.subject.findFirst({
        where: { id: subjectId, teacherId: teacher.id, schoolId: teacher.schoolId },
        include: {
          categories: { orderBy: { sortOrder: "asc" } },
          gradeBands: { orderBy: { sortOrder: "asc" } },
          assessments: {
            orderBy: [{ categoryId: "asc" }, { sortOrder: "asc" }, { createdAt: "asc" }],
            include: {
              activity: { select: { kind: true, topic: true, status: true, dueAt: true } },
              lmsActivity: { select: { type: true, isPublished: true, dueAt: true, module: { select: { title: true } } } }
            }
          },
          enrollments: {
            orderBy: { studentName: "asc" },
            include: {
              scores: { select: { assessmentId: true, points: true, remark: true } },
              _count: { select: { gradeChangeHistory: true } }
            }
          }
        }
      });
      if (!subject) return { subject: null, directoryNames: [] };
      const studentNumbers = [...new Set(subject.enrollments.flatMap(enrollment =>
        enrollment.studentNumber?.trim() ? [enrollment.studentNumber.trim()] : []
      ))];
      const directoryNames = studentNumbers.length ? await tx.studentDirectory.findMany({
        where: { schoolId: subject.schoolId, studentNumber: { in: studentNumbers, mode: "insensitive" } },
        select: { studentNumber: true, firstName: true, middleName: true, lastName: true }
      }) : [];
      return { subject, directoryNames };
  }).catch(error => {
    if (error instanceof SchoolPrincipalContextError) return null;
    throw error;
  });
  if (!subjectAndDirectory) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const { subject, directoryNames } = subjectAndDirectory;
  if (!subject) return NextResponse.json({ error: "Subject not found" }, { status: 404 });

  // Return teacher-entered allocations unchanged; validation is parent-budget aware.
  const categories = subject.categories;
  // Build the category tree once, then do O(1) score lookup by assessment.
  // Avoid scanning every score array for every category and assessment.
  const itemsByCategory = new Map<string, typeof subject.assessments>();
  for (const item of subject.assessments) {
    const items = itemsByCategory.get(item.categoryId) ?? [];
    items.push(item);
    itemsByCategory.set(item.categoryId, items);
  }
  const categoryTree = categories.map(category => ({
    id: category.id, parentId: category.parentId, weight: category.weight,
    conversionBase: category.conversionBase,
    assessments: itemsByCategory.get(category.id) ?? []
  }));
  const details = subject.enrollments.map(enrollment => {
    const marks = new Map(enrollment.scores.map(score => [score.assessmentId, score]));
    const finalPercent = calculateFinal(categoryTree.map(category => ({
      id: category.id, parentId: category.parentId, weight: category.weight, conversionBase: category.conversionBase,
      assessments: category.assessments.map(item => ({
        title: item.title, dueDate: item.dueDate, maxScore: item.maxScore, weight: item.weight,
        scores: marks.has(item.id) ? [marks.get(item.id)!] : []
      }))
    })));
    return { ...enrollment, gradeChangeCount: enrollment._count.gradeChangeHistory, finalPercent };
  });
  return NextResponse.json({
    subject: { ...subject, categories, enrollments: addStudentDisplayNames(sortRosterBySurname(details, directoryNames), directoryNames) }
  }, { headers: { "Cache-Control": "private, no-store" } });
}

const categoryValuesSchema = z.array(z.object({ id: z.string(), parentId: z.string().nullable().optional(), name: z.string().trim().min(1).max(80), weight: z.number().min(0).max(100), conversionBase: z.number().min(1).max(100), sortOrder: z.number().int().min(0).max(1000).optional() })).max(40);
const categorySchema = z.object({ categories: categoryValuesSchema.min(1) });
const newCategorySchema = z.object({ name: z.string().trim().min(1).max(80), parentId: z.string().nullable().optional(), weight: z.number().min(0).max(100).optional(), conversionBase: z.number().min(1).max(100).optional() });
const rosterSchema = z.object({ students: z.array(z.object({ studentName: z.string().trim().min(2).max(120), studentNumber: z.string().trim().max(40).optional() })).min(1).max(100) });
const enrollmentUpdateSchema = z.object({ updateEnrollment: z.object({ enrollmentId: z.string(), studentName: z.string().trim().min(2).max(120), studentNumber: z.string().trim().max(40).nullable().optional() }) });
const assessmentDateSchema = z.union([z.literal(""), z.iso.date(), z.iso.datetime({ offset: true })]);

function mixesAssessmentWeights(items: ReadonlyArray<{ weight?: number | null }>) {
  return items.some(item => item.weight != null) && items.some(item => item.weight == null);
}

const assessmentSchema = z.object({ categoryId: z.string(), title: z.string().trim().min(1).max(120), maxScore: z.number().positive().max(100000), weight: z.number().min(0).max(100).nullable().optional(), dueDate: assessmentDateSchema.optional(), scheduleOverrideReason: z.string().trim().max(120).optional(), attendanceType: z.enum(["FACE_TO_FACE", "ONLINE"]).nullable().optional() });
const assessmentUpdatesSchema = z.object({ assessmentItems: z.array(z.object({ id: z.string(), categoryId: z.string(), title: z.string().trim().min(1).max(120), maxScore: z.number().positive().max(100000), weight: z.number().min(0).max(100).nullable(), dueDate: assessmentDateSchema.nullable().optional(), scheduleOverrideReason: z.string().trim().max(120).nullable().optional(), attendanceType: z.enum(["FACE_TO_FACE", "ONLINE"]).nullable().optional(), sortOrder: z.number().int().min(0).max(1000).optional() })).min(1).max(200) });
const remarkSchema = z.object({ enrollmentId: z.string(), remark: z.string().trim().max(40).nullable() });
const gradeChangeSchema = z.object({ gradeChange: z.object({ enrollmentId: z.string(), finalGrade: z.string().trim().min(1).max(12), remarks: z.string().trim().max(40), reason: z.string().trim().min(10).max(500), confirmRegistrarResubmission: z.literal(true) }) });
const verifyGradesSchema = z.object({ verifyGrades: z.literal(true), expectedSubmittedAt: z.union([z.iso.datetime({ offset: true }), z.null()]), sendEmailNotifications: z.boolean().optional() });
const copyGradingSchema = z.object({ copyGradingFromSubjectId: z.string() });
const bandsSchema = z.object({ gradeBands: z.array(z.object({ id: z.string().optional(), minPercent: z.number().min(0).max(100), finalGrade: z.string().trim().min(1).max(12), remarks: z.string().trim().min(1).max(40) })).min(2).max(30) });
const subjectDetailsSchema = z.object({ updateSubject: z.object({ classId: z.string().trim().max(40).nullable().transform(value => value || null), code: z.string().trim().min(1).max(30), title: z.string().trim().min(2).max(160), term: z.string().trim().min(1).max(40), academicYear: z.string().trim().min(4).max(20), schedule: z.string().trim().max(4000).nullable(), courseYear: z.string().trim().max(80).nullable(), courseProgram: z.string().trim().max(120).nullable().optional(), yearLevel: z.string().trim().max(40).nullable().optional(), section: z.string().trim().max(40).nullable().optional() }) });
export async function PATCH(request: Request, context: Context) {
  if (isCrossOriginMutation(request)) {
    return NextResponse.json({ error: "Cross-origin request rejected." }, { status: 403 });
  }
  const teacher = await requireRole("TEACHER"); if (!teacher) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const { subjectId } = await context.params;
  const parsedBody = await readSubjectMutationBody(request);
  if (parsedBody.response) return parsedBody.response;
  const input = parsedBody.input;
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    return NextResponse.json({ error: "Invalid request." }, { status: 400 });
  }
  if ("updateSubject" in input) {
    const parsed = subjectDetailsSchema.safeParse(input);
    if (!parsed.success) return NextResponse.json({ error: "Check the Class ID and class details." }, { status: 400 });
    const details = parsed.data.updateSubject;
    if (details.term === "Trimester") details.term = "3rd Semester";
    try {
      const result = await withSchoolPrincipalContextTransaction({
        id: teacher.id,
        schoolId: teacher.schoolId,
        role: "TEACHER",
        sessionVersion: teacher.sessionVersion,
        isDemo: teacher.isDemo
      }, async tx => {
        // Serialize same-school Class ID assignments, then lock and recheck
        // the target subject before applying the update.
        await tx.$queryRaw`SELECT id FROM "School" WHERE id = ${teacher.schoolId} FOR UPDATE`;
        await tx.$queryRaw`SELECT id FROM "Subject" WHERE id = ${subjectId} AND "teacherId" = ${teacher.id} AND "schoolId" = ${teacher.schoolId} FOR UPDATE`;
        const current = await tx.subject.findFirst({
          where: { id: subjectId, teacherId: teacher.id, schoolId: teacher.schoolId },
          select: { id: true, gradeStatus: true }
        });
        if (!current) return { ok: false as const, reason: "missing" as const };
        if (current.gradeStatus !== "DRAFT") return { ok: false as const, reason: "locked" as const };
        if (details.classId && await tx.subject.findFirst({
          where: {
            schoolId: teacher.schoolId,
            id: { not: subjectId },
            classId: { equals: details.classId, mode: "insensitive" }
          },
          select: { id: true }
        })) return { ok: false as const, reason: "duplicate" as const };
        await tx.subject.update({ where: { id: subjectId }, data: details });
        await tx.auditEvent.create({
          data: {
            actorId: teacher.id,
            action: "updated class identity, schedule, or course details",
            entity: "subject",
            entityId: subjectId
          }
        });
        return { ok: true as const };
      });
      if (!result.ok) {
        if (result.reason === "missing") return NextResponse.json({ error: "Subject not found" }, { status: 404 });
        if (result.reason === "duplicate") return NextResponse.json({ error: "That Class ID is already used in this school." }, { status: 409 });
        return NextResponse.json({ error: "Recall submitted grades before editing class details." }, { status: 409 });
      }
    } catch (error) {
      if (error instanceof SchoolPrincipalContextError) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
      throw error;
    }
    return NextResponse.json({ ok: true });
  }
  if ("saveGradeSheetComponents" in input) {
    const parsed = z.object({
      saveGradeSheetComponents: z.array(z.object({
        // A nested category path can legitimately exceed the old 40-character cap.
        name: z.string().trim().min(1).max(4000),
        percentage: z.number().min(0).max(100)
      })).min(1).max(30),
      saveAsDefault: z.boolean().optional().default(false)
    }).safeParse(input);
    if (!parsed.success) return NextResponse.json({ error: "Select between 1 and 30 valid grading components." }, { status: 400 });
    const components = parsed.data.saveGradeSheetComponents;
    if (new Set(components.map(item => item.name.toLocaleLowerCase())).size !== components.length) return NextResponse.json({ error: "Component categories must be unique." }, { status: 400 });
    try {
      const saved = await withSchoolPrincipalContextTransaction({
        id: teacher.id,
        schoolId: teacher.schoolId,
        role: "TEACHER",
        sessionVersion: teacher.sessionVersion,
        isDemo: teacher.isDemo
      }, async tx => {
        await tx.$queryRaw`SELECT id FROM "Subject" WHERE id = ${subjectId} AND "teacherId" = ${teacher.id} AND "schoolId" = ${teacher.schoolId} FOR UPDATE`;
        const current = await tx.subject.findFirst({
          where: { id: subjectId, teacherId: teacher.id, schoolId: teacher.schoolId },
          select: { id: true, gradeStatus: true }
        });
        if (!current) return "missing" as const;
        if (current.gradeStatus !== "DRAFT") return "locked" as const;
        await tx.subject.update({
          where: { id: subjectId },
          data: { gradeSheetComponents: JSON.stringify(components) }
        });
        if (parsed.data.saveAsDefault) {
          await tx.user.update({
            where: { id: teacher.id },
            data: { defaultGradeSheetComponents: JSON.stringify(components) }
          });
        }
        await tx.auditEvent.create({
          data: {
            actorId: teacher.id,
            action: parsed.data.saveAsDefault ? "saved class grading-sheet components as the teacher default" : "updated grading sheet display components",
            entity: "subject",
            entityId: subjectId
          }
        });
        return "saved" as const;
      });
      if (saved === "missing") return NextResponse.json({ error: "Subject not found." }, { status: 404 });
      if (saved === "locked") return NextResponse.json({ error: "Recall submitted grades before changing grading-sheet components." }, { status: 409 });
    } catch (error) {
      if (error instanceof SchoolPrincipalContextError) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
      throw error;
    }
    return NextResponse.json({
      ok: true,
      gradeSheetComponents: components,
      ...(parsed.data.saveAsDefault ? { defaultGradeSheetComponents: components } : {})
    }, { headers: { "Cache-Control": "no-store" } });
  }
  if ("setStudentVisibility" in input) {
    const parsed = z.object({ setStudentVisibility: z.boolean() }).safeParse(input);
    if (!parsed.success) return NextResponse.json({ error: "Choose visible or hidden." }, { status: 400 });
    const visible = parsed.data.setStudentVisibility;
    try {
      const result = await withSchoolPrincipalContextTransaction({
        id: teacher.id,
        schoolId: teacher.schoolId,
        role: "TEACHER",
        sessionVersion: teacher.sessionVersion,
        isDemo: teacher.isDemo
      }, async tx => {
        await tx.$queryRaw`SELECT id FROM "Subject" WHERE id = ${subjectId} AND "teacherId" = ${teacher.id} AND "schoolId" = ${teacher.schoolId} FOR UPDATE`;
        const current = await tx.subject.findFirst({
          where: { id: subjectId, teacherId: teacher.id, schoolId: teacher.schoolId },
          select: { id: true, isPublished: true }
        });
        if (!current) return false;
        if (current.isPublished !== visible) {
          await tx.subject.update({ where: { id: subjectId }, data: { isPublished: visible } });
          await tx.auditEvent.create({
            data: {
              actorId: teacher.id,
              entity: "subject",
              entityId: subjectId,
              action: visible ? "made student grades visible" : "hid student grades"
            }
          });
        }
        return true;
      });
      if (!result) return NextResponse.json({ error: "Subject not found" }, { status: 404 });
    } catch (error) {
      if (error instanceof SchoolPrincipalContextError) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
      throw error;
    }
    return NextResponse.json({ ok: true, isPublished: visible }, { headers: { "Cache-Control": "no-store" } });
  }
  if ("gradeChange" in input) {
    const parsed = gradeChangeSchema.safeParse(input);
    if (!parsed.success) {
      return NextResponse.json({ error: "Choose a valid grade and remark, enter a reason of at least 10 characters, and confirm Registrar resubmission." }, { status: 400 });
    }
    const change = parsed.data.gradeChange;
    const normalizedChangeRemark = change.remarks === "AUTO" ? "AUTO" : normalizeRemark(change.remarks);
    const allowedRemarks = new Set(["AUTO", ...CLASS_REMARK_OPTIONS.map(option => option.value)]);
    if (!allowedRemarks.has(normalizedChangeRemark)) {
      return NextResponse.json({ error: "Choose a grade and remark from this class's grading scale." }, { status: 400 });
    }
    const requestedFinalGradeOverride = change.finalGrade === "AUTO" ? null : change.finalGrade;
    const requestedRemarks = normalizedChangeRemark === "AUTO" ? null : normalizedChangeRemark;

    try {
      const saved = await withSchoolPrincipalContextTransaction({
        id: teacher.id,
        schoolId: teacher.schoolId,
        role: "TEACHER",
        sessionVersion: teacher.sessionVersion,
        isDemo: teacher.isDemo
      }, async tx => {
        await tx.$queryRaw`SELECT id FROM "Subject" WHERE id = ${subjectId} AND "teacherId" = ${teacher.id} AND "schoolId" = ${teacher.schoolId} FOR UPDATE`;
        const currentSubject = await tx.subject.findFirst({
          where: { id: subjectId, teacherId: teacher.id, schoolId: teacher.schoolId },
          select: {
            id: true,
            gradeStatus: true,
            submittedAt: true,
            categories: { select: { id: true, parentId: true, weight: true, conversionBase: true } },
            gradeBands: { select: { finalGrade: true } },
            assessments: {
              select: { id: true, categoryId: true, title: true, dueDate: true, maxScore: true, weight: true }
            }
          }
        });
        if (!currentSubject) return { ok: false as const, reason: "state" as const };
        if (currentSubject.gradeStatus !== "SUBMITTED" && currentSubject.gradeStatus !== "VERIFIED") {
          return { ok: false as const, reason: "state" as const };
        }
        const allowedGrades = new Set(["AUTO", ...currentSubject.gradeBands.map(band => band.finalGrade)]);
        if (!allowedGrades.has(change.finalGrade)) {
          return { ok: false as const, reason: "invalid-grade" as const };
        }
        const currentEnrollment = await tx.enrollment.findFirst({
          where: { id: change.enrollmentId, subjectId },
          select: {
            id: true,
            finalGradeOverride: true,
            remarks: true,
            scores: { select: { assessmentId: true, points: true, remark: true } }
          }
        });
        if (!currentEnrollment) return { ok: false as const, reason: "enrollment" as const };

        const calculatedBreakdown = calculateGradeBreakdown(currentSubject.categories.map(category => ({
          id: category.id,
          parentId: category.parentId,
          weight: category.weight,
          conversionBase: category.conversionBase,
          assessments: currentSubject.assessments
            .filter(item => item.categoryId === category.id)
            .map(item => ({
              title: item.title,
              dueDate: item.dueDate,
              maxScore: item.maxScore,
              weight: item.weight,
              scores: currentEnrollment.scores.filter(score => score.assessmentId === item.id)
            }))
        })));
        const automatic = equivalentFromBands(calculatedBreakdown.rawTotalPercent, currentSubject.gradeBands);
        const previousFinalGrade = currentEnrollment.finalGradeOverride ?? automatic.finalGrade;
        const previousRemarks = normalizeRemark(currentEnrollment.remarks ?? automatic.remarks);
        const nextFinalGrade = requestedFinalGradeOverride ?? automatic.finalGrade;
        const nextRemarks = requestedRemarks ?? normalizeRemark(automatic.remarks);
        if (previousFinalGrade === nextFinalGrade && previousRemarks === nextRemarks) {
          return { ok: false as const, reason: "unchanged" as const };
        }

        const nextSubmittedAt = new Date(Math.max(
          Date.now(),
          (currentSubject.submittedAt?.getTime() ?? 0) + 1
        ));
        const enrollmentUpdate = await tx.enrollment.updateMany({
          where: { id: currentEnrollment.id, subjectId },
          data: { finalGradeOverride: requestedFinalGradeOverride, remarks: requestedRemarks }
        });
        if (!enrollmentUpdate.count) return { ok: false as const, reason: "enrollment" as const };
        await tx.subject.update({
          where: { id: subjectId },
          data: { gradeStatus: "SUBMITTED", submittedAt: nextSubmittedAt, verifiedAt: null }
        });
        await tx.gradeVerificationEmailDelivery.updateMany({
          where: { subjectId, status: { in: ["PENDING", "FAILED"] } },
          data: {
            status: "SKIPPED",
            lastError: "The grade record was amended; this prior verification notice was superseded. A new notice becomes available after Registrar re-verification."
          }
        });
        await tx.gradeChangeHistory.create({
          data: {
            enrollmentId: currentEnrollment.id,
            actorId: teacher.id,
            previousFinalGrade,
            previousRemarks,
            newFinalGrade: nextFinalGrade,
            newRemarks: nextRemarks,
            reason: change.reason
          }
        });
        await tx.auditEvent.create({
          data: {
            actorId: teacher.id,
            action: `amended submitted grade from ${previousFinalGrade ?? "—"} to ${nextFinalGrade ?? "—"} and returned the class record to Registrar review: ${change.reason}`,
            entity: "enrollment",
            entityId: currentEnrollment.id
          }
        });
        return { ok: true as const, submittedAt: nextSubmittedAt };
      });
      if (!saved.ok) {
        if (saved.reason === "unchanged") {
          return NextResponse.json({ error: "The selected grade and remark match the current record." }, { status: 400 });
        }
        if (saved.reason === "enrollment") {
          return NextResponse.json({ error: "Student roster record not found in this class. Refresh the class record and try again." }, { status: 404 });
        }
        if (saved.reason === "invalid-grade") {
          return NextResponse.json({ error: "Choose a grade from this class's grading scale." }, { status: 400 });
        }
        return NextResponse.json({ error: "The class record changed before this correction could be saved. Refresh the record and try again." }, { status: 409 });
      }
      return NextResponse.json({
        ok: true,
        gradeStatus: "SUBMITTED",
        submittedAt: saved.submittedAt,
        verifiedAt: null,
        registrarResubmissionRequired: true
      });
    } catch (error) {
      if (error instanceof SchoolPrincipalContextError) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
      throw error;
    }
  }
  if ("recallGrades" in input) {
    if (input.recallGrades !== true) return NextResponse.json({ error: "Confirm recall of the submitted grades." }, { status: 400 });
    try {
      const recalled = await withSchoolPrincipalContextTransaction({
        id: teacher.id,
        schoolId: teacher.schoolId,
        role: "TEACHER",
        sessionVersion: teacher.sessionVersion,
        isDemo: teacher.isDemo
      }, async tx => {
        const currentStatus = await lockSubjectAndReadGradeStatus(tx, subjectId, teacher.id, teacher.schoolId);
        if (!currentStatus || currentStatus === "DRAFT") return false;
        await tx.subject.update({
          where: { id: subjectId },
          data: { gradeStatus: "DRAFT", isPublished: false, submittedAt: null, verifiedAt: null }
        });
        await tx.auditEvent.create({
          data: {
            actorId: teacher.id,
            action: "recalled submitted grades to draft",
            entity: "subject",
            entityId: subjectId
          }
        });
        return true;
      });
      if (!recalled) return NextResponse.json({ error: "This class status changed before it could be recalled. Refresh and try again." }, { status: 409 });
      return NextResponse.json({ ok: true, gradeStatus: "DRAFT" });
    } catch (error) {
      if (error instanceof SchoolPrincipalContextError) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
      throw error;
    }
  }
  if ("deleteSubject" in input) {
    if (input.deleteSubject !== true) return NextResponse.json({ error: "Confirm class deletion." }, { status: 400 });
    const subject = await withSchoolSessionReadContextTransaction({
      id: teacher.id,
      schoolId: teacher.schoolId,
      role: "TEACHER",
      sessionVersion: teacher.sessionVersion,
      isDemo: teacher.isDemo
    }, tx => tx.subject.findFirst({
      where: { id: subjectId, teacherId: teacher.id, schoolId: teacher.schoolId },
      select: { id: true, gradeStatus: true, classId: true, code: true }
    })).catch(error => {
      if (error instanceof SchoolPrincipalContextError) return null;
      throw error;
    });
    if (!subject) return NextResponse.json({ error: "Subject not found." }, { status: 404 });
    if (subject.gradeStatus !== "DRAFT") return NextResponse.json({ error: "Recall submitted grades before deleting this class." }, { status: 409 });

    // Reconcile external permissions while the entitlement rows still exist;
    // cascading the class first would discard the ownership evidence needed
    // to revoke provider-side grants safely.
    const driveCleanup = await reconcileGoogleDrivePermissionEntitlements({ schoolId: teacher.schoolId, subjectId });
    if (driveCleanup.pending) return NextResponse.json({
      error: "Reconnect the original Google Drive account(s) before deleting this class so SAGA can safely reconcile all tracked file permissions.",
      driveAccessCleanupPending: driveCleanup.pending
    }, { status: 502 });
    const chatCleanup = await removeGoogleChatSubjectMembers(subjectId, teacher.schoolId);
    if (!chatCleanup.ok) return NextResponse.json({
      error: "Could not remove all students from the linked Google Chat Space. Reconnect Google Chat and retry."
    }, { status: 502 });

    try {
      const deleted = await withSchoolPrincipalContextTransaction({
        id: teacher.id,
        schoolId: teacher.schoolId,
        role: "TEACHER",
        sessionVersion: teacher.sessionVersion,
        isDemo: teacher.isDemo
      }, async tx => {
        if (!await lockDraftSubject(tx, subjectId, teacher.id, teacher.schoolId)) return false;
        await tx.auditEvent.create({
          data: {
            actorId: teacher.id,
            action: `deleted draft class ${subject.classId || subject.code}`,
            entity: "subject",
            entityId: subjectId
          }
        });
        const result = await tx.subject.deleteMany({
          where: { id: subjectId, teacherId: teacher.id, schoolId: teacher.schoolId, gradeStatus: "DRAFT" }
        });
        return result.count > 0;
      });
      if (!deleted) return NextResponse.json({
        error: "The class was submitted before it could be deleted. Refresh the record; recall it to Draft before deleting."
      }, { status: 409 });
      return NextResponse.json({ ok: true, deleted: true });
    } catch (error) {
      if (error instanceof SchoolPrincipalContextError) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
      throw error;
    }
  }
  if ("submitGrades" in input) {
    if (input.submitGrades !== true) return NextResponse.json({ error: "Confirm grade submission." }, { status: 400 });
    const now = new Date();
    try {
      const submitted = await withSchoolPrincipalContextTransaction({
        id: teacher.id,
        schoolId: teacher.schoolId,
        role: "TEACHER",
        sessionVersion: teacher.sessionVersion,
        isDemo: teacher.isDemo
      }, async tx => {
        await tx.$queryRaw`SELECT id FROM "Subject" WHERE id = ${subjectId} AND "teacherId" = ${teacher.id} AND "schoolId" = ${teacher.schoolId} FOR UPDATE`;
        const subject = await tx.subject.findFirst({
          where: { id: subjectId, teacherId: teacher.id, schoolId: teacher.schoolId },
          select: {
            id: true,
            gradeStatus: true,
            categories: { select: { id: true, parentId: true, name: true, weight: true } },
            assessments: { select: { id: true, categoryId: true, weight: true } },
            enrollments: {
              select: {
                id: true,
                remarks: true,
                scores: { select: { assessmentId: true, points: true, remark: true } }
              }
            }
          }
        });
        if (!subject) return { error: "Subject not found.", status: 404 as const };
        if (subject.gradeStatus !== "DRAFT") {
          return { error: "Only a Draft class record can be submitted. Recall the record to Draft before making further changes.", status: 409 as const };
        }
        if (!subject.categories.length || !subject.assessments.length || !subject.enrollments.length) {
          return { error: "Add grading categories, assessment items, and students before submitting grades.", status: 400 as const };
        }
        const gradingCategories = subject.categories;
        const parents = new Set(gradingCategories.map(category => category.parentId ?? "root"));
        for (const parentKey of parents) {
          const siblings = gradingCategories.filter(category => (category.parentId ?? "root") === parentKey);
          const parentId = parentKey === "root" ? null : parentKey;
          const expected = expectedChildAllocation(parentId, gradingCategories);
          const total = siblings.reduce((sum, category) => sum + category.weight, 0);
          if (Math.abs(total - expected) > 0.01) {
            return {
              error: parentId
                ? `Subcategory allocations total ${total.toFixed(2)}%, but must equal the parent allocation of ${expected}% before submission.`
                : `Top-level course groups total ${total.toFixed(2)}%, but must equal 100% before submission.`,
              status: 400 as const
            };
          }
        }
        const leaves = gradingCategories.filter(category => !gradingCategories.some(child => child.parentId === category.id));
        for (const category of leaves) {
          const items = subject.assessments.filter(item => item.categoryId === category.id);
          if (category.weight > 0 && !items.length) {
            return { error: `Add at least one assessment item to ${category.name} before submission.`, status: 400 as const };
          }
          if (items.some(item => item.weight !== null) &&
            (items.some(item => item.weight === null) ||
              Math.abs(items.reduce((sum, item) => sum + (item.weight ?? 0), 0) - 100) > 0.01)) {
            return { error: `Assessment item weights in ${category.name} must total exactly 100%.`, status: 400 as const };
          }
        }
        const missingScores = subject.enrollments.filter(enrollment =>
          !enrollment.remarks && subject.assessments.some(item =>
            !enrollment.scores.some(score => score.assessmentId === item.id && (score.points !== null || !!score.remark))
          )
        ).length;
        if (missingScores) {
          return {
            error: `${missingScores} student record(s) have missing assessment scores. Enter a score or set an item status such as Excused, Absent, or Did not submit.`,
            status: 400 as const
          };
        }

        const openActivities = await tx.classActivity.count({
          where: { subjectId, practice: false, status: "OPEN" }
        });
        if (openActivities) return { error: "Close all graded activities and refresh the class record before submitting grades.", status: 409 as const };
        const [pendingAssignments, pendingLegacyQuizAttempts, pendingLmsQuizAttempts] = await Promise.all([
          tx.activitySubmission.count({
            where: { gradedAt: null, offline: false, activity: { subjectId, kind: "ASSIGNMENT", practice: false } }
          }),
          tx.quizAttempt.count({
            where: { submittedAt: { not: null }, gradedAt: null, activity: { subjectId, kind: "QUIZ", practice: false } }
          }),
          tx.lmsQuizAttempt.count({
            where: { status: "NEEDS_MANUAL_GRADING", quiz: { activity: { practice: false, module: { classId: subjectId } } } }
          })
        ]);
        const pendingReviewCount = pendingAssignments + pendingLegacyQuizAttempts + pendingLmsQuizAttempts;
        if (pendingReviewCount) {
          return { error: `${pendingReviewCount} non-practice assignment or quiz ${pendingReviewCount === 1 ? "submission is" : "submissions are"} awaiting teacher review. Complete grading before submitting the class grade record.`, status: 409 as const, pendingReviewCount };
        }
        const result = await tx.subject.updateMany({
          where: { id: subjectId, teacherId: teacher.id, schoolId: teacher.schoolId, gradeStatus: "DRAFT" },
          data: { gradeStatus: "SUBMITTED", submittedAt: now, verifiedAt: null }
        });
        if (!result.count) return { error: "The class grade record changed while you were submitting. Refresh and review it again.", status: 409 as const };
        await tx.auditEvent.create({
          data: {
            actorId: teacher.id,
            action: "submitted class grade record; student visibility unchanged",
            entity: "subject",
            entityId: subjectId
          }
        });
        return { ok: true as const };
      });
      if ("error" in submitted) {
        return NextResponse.json({
          error: submitted.error,
          ...("pendingReviewCount" in submitted ? { pendingReviewCount: submitted.pendingReviewCount } : {})
        }, { status: submitted.status });
      }
      return NextResponse.json({ ok: true, gradeStatus: "SUBMITTED", submittedAt: now, verifiedAt: null });
    } catch (error) {
      if (error instanceof SchoolPrincipalContextError) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
      throw error;
    }
  }
  if ("verifyGrades" in input) {
    const parsed = verifyGradesSchema.safeParse(input);
    if (!parsed.success) {
      return NextResponse.json({
        error: "Confirm the latest submitted grade sheet and choose whether to email eligible students automatically."
      }, { status: 400 });
    }
    const expectedSubmittedAt = parsed.data.expectedSubmittedAt ? new Date(parsed.data.expectedSubmittedAt) : null;
    const now = new Date();
    try {
      const verified = await withSchoolPrincipalContextTransaction({
        id: teacher.id,
        schoolId: teacher.schoolId,
        role: "TEACHER",
        sessionVersion: teacher.sessionVersion,
        isDemo: teacher.isDemo
      }, async tx => {
        await tx.$queryRaw`SELECT id FROM "Subject" WHERE id = ${subjectId} AND "teacherId" = ${teacher.id} AND "schoolId" = ${teacher.schoolId} FOR UPDATE`;
        const currentSubject = await tx.subject.findFirst({
          where: { id: subjectId, teacherId: teacher.id, schoolId: teacher.schoolId },
          select: {
            id: true,
            gradeStatus: true,
            submittedAt: true,
            enrollments: { select: { id: true } }
          }
        });
        if (!currentSubject || currentSubject.gradeStatus !== "SUBMITTED") {
          return { ok: false as const, reason: "state" as const };
        }
        if ((currentSubject.submittedAt?.getTime() ?? null) !== (expectedSubmittedAt?.getTime() ?? null)) {
          return { ok: false as const, reason: "stale" as const };
        }
        const result = await tx.subject.updateMany({
          where: {
            id: subjectId,
            teacherId: teacher.id,
            schoolId: teacher.schoolId,
            gradeStatus: "SUBMITTED",
            submittedAt: currentSubject.submittedAt
          },
          data: { gradeStatus: "VERIFIED", verifiedAt: now }
        });
        if (!result.count) return { ok: false as const, reason: "state" as const };
        await tx.auditEvent.create({
          data: {
            actorId: teacher.id,
            action: "teacher confirmed official grades submitted to Registrar",
            entity: "subject",
            entityId: subjectId
          }
        });
        await tx.gradeVerificationEmailDelivery.createMany({
          data: currentSubject.enrollments.map(enrollment => ({
            subjectId,
            enrollmentId: enrollment.id,
            verificationAt: now
          })),
          skipDuplicates: true
        });
        return {
          ok: true as const,
          submittedAt: currentSubject.submittedAt,
          enrollmentCount: currentSubject.enrollments.length
        };
      });
      if (!verified.ok) {
        if (verified.reason === "stale") {
          return NextResponse.json({
            error: "This grade sheet was amended after the verification prompt opened. Refresh the class record, resubmit the corrected sheet through the Registrar, and confirm again."
          }, { status: 409 });
        }
        return NextResponse.json({
          error: "This class is no longer awaiting Registrar verification. Refresh the class record and try again."
        }, { status: 409 });
      }

      let emailSummary = {
        sent: 0, skipped: 0, failed: 0, pending: verified.enrollmentCount,
        configured: true, error: false, deferred: true
      };
      if (parsed.data.sendEmailNotifications !== false) {
        emailSummary = { ...emailSummary, deferred: false };
        try {
          const result = await emailVerifiedGradeNotifications({
            subjectId, teacherId: teacher.id, schoolId: teacher.schoolId, actorId: teacher.id
          });
          emailSummary = {
            sent: result.sent, skipped: result.skipped, failed: result.failed,
            pending: result.pending, configured: result.configured, error: false, deferred: false
          };
        } catch {
          emailSummary = {
            sent: 0, skipped: 0, failed: 0, pending: verified.enrollmentCount,
            configured: false, error: true, deferred: false
          };
        }
      }
      return NextResponse.json({
        ok: true,
        gradeStatus: "VERIFIED",
        submittedAt: verified.submittedAt,
        verifiedAt: now,
        emailNotifications: emailSummary
      });
    } catch (error) {
      if (error instanceof SchoolPrincipalContextError) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
      throw error;
    }
  }
  if (subject.gradeStatus !== "DRAFT") return NextResponse.json({ error: "This class record is locked after grade submission. Recall it to Draft before editing scores, remarks, assessment items, or grading setup." }, { status: 409 });
  if ("updateEnrollment" in input) {
    const parsed = enrollmentUpdateSchema.safeParse(input);
    if (!parsed.success) return NextResponse.json({ error: "Enter a valid student name and number." }, { status: 400 });
    const { enrollmentId, studentName, studentNumber } = parsed.data.updateEnrollment;
    const number = studentNumber?.trim().toUpperCase() || null;
    try {
      const result = await withSchoolPrincipalContextTransaction({
        id: teacher.id,
        schoolId: teacher.schoolId,
        role: "TEACHER",
        sessionVersion: teacher.sessionVersion,
        isDemo: teacher.isDemo
      }, async tx => {
        await tx.$queryRaw`SELECT id FROM "Subject" WHERE id = ${subjectId} AND "teacherId" = ${teacher.id} AND "schoolId" = ${teacher.schoolId} FOR UPDATE`;
        const currentSubject = await tx.subject.findFirst({
          where: { id: subjectId, teacherId: teacher.id, schoolId: teacher.schoolId },
          select: {
            id: true,
            gradeStatus: true,
            enrollments: { select: { id: true, studentName: true, studentNumber: true, studentUserId: true } }
          }
        });
        if (!currentSubject) return { error: "Subject not found.", status: 404 as const };
        if (currentSubject.gradeStatus !== "DRAFT") {
          return { error: "The roster or grade-record status changed. Recall the class to Draft and refresh before editing students.", status: 409 as const };
        }
        const enrollment = currentSubject.enrollments.find(item => item.id === enrollmentId);
        if (!enrollment) return { error: "Student roster record not found.", status: 404 as const };
        if (number && currentSubject.enrollments.some(item =>
          item.id !== enrollmentId && item.studentNumber?.toLocaleLowerCase() === number.toLocaleLowerCase()
        )) {
          return { error: "That student number is already in this class roster.", status: 409 as const };
        }
        const matchingStudent = number ? await tx.user.findFirst({
          where: { schoolId: teacher.schoolId, role: "STUDENT", disabledAt: null, studentNumber: number },
          select: {
            id: true,
            googleIdentity: { select: { googleSubject: true, googleEmail: true } }
          }
        }) : null;
        const updated = await tx.enrollment.updateMany({
          where: { id: enrollmentId, subjectId },
          data: { studentName, studentNumber: number, studentUserId: matchingStudent?.id ?? null }
        });
        if (!updated.count) return { error: "The roster or grade-record status changed. Recall the class to Draft and refresh before editing students.", status: 409 as const };
        await tx.auditEvent.create({
          data: {
            actorId: teacher.id,
            action: "updated class roster details",
            entity: "enrollment",
            entityId: enrollmentId
          }
        });
        const updatedRoster = currentSubject.enrollments.map(item => item.id === enrollmentId
          ? { ...item, studentName, studentNumber: number, studentUserId: matchingStudent?.id ?? null }
          : item);
        return {
          enrollment,
          matchingStudent,
          updatedRoster
        };
      });
      if ("error" in result) return NextResponse.json({ error: result.error }, { status: result.status });

      let driveAccessCleanupPending = false;
      if (result.enrollment.studentUserId && result.enrollment.studentUserId !== (result.matchingStudent?.id ?? null)) {
        try {
          const cleanup = await reconcileGoogleDrivePermissionEntitlements({
            schoolId: teacher.schoolId,
            subjectId,
            recipientUserId: result.enrollment.studentUserId,
            purpose: "CLASS_MATERIAL"
          });
          driveAccessCleanupPending = cleanup.pending > 0;
        } catch (cause) {
          console.error("Transferred student Drive permission cleanup deferred:", cause);
          driveAccessCleanupPending = true;
        }
      }
      if (result.matchingStudent?.googleIdentity) {
        try {
          await syncStudentClassMaterialDrivePermissions({
            studentId: result.matchingStudent.id,
            schoolId: teacher.schoolId,
            googleSubject: result.matchingStudent.googleIdentity.googleSubject,
            googleEmail: result.matchingStudent.googleIdentity.googleEmail
          });
        } catch (cause) {
          console.error("Newly linked student Drive material sync deferred:", cause);
        }
      }
      const rosterNumbers = [...new Set(result.updatedRoster.flatMap(item =>
        item.studentNumber?.trim() ? [item.studentNumber.trim()] : []
      ))];
      const directoryNames = rosterNumbers.length ? await withSchoolSessionReadContextTransaction({
        id: teacher.id,
        schoolId: teacher.schoolId,
        role: "TEACHER",
        sessionVersion: teacher.sessionVersion,
        isDemo: teacher.isDemo
      }, tx => tx.studentDirectory.findMany({
        where: { schoolId: teacher.schoolId, studentNumber: { in: rosterNumbers, mode: "insensitive" } },
        select: { studentNumber: true, firstName: true, middleName: true, lastName: true }
      })) : [];
      const enrollmentOrder = sortRosterBySurname(result.updatedRoster, directoryNames).map(item => item.id);
      const displayName = addStudentDisplayNames(
        result.updatedRoster.filter(item => item.id === enrollmentId),
        directoryNames
      )[0]?.displayName ?? studentName;
      return NextResponse.json({
        ok: true,
        studentUserId: result.matchingStudent?.id ?? null,
        displayName,
        enrollmentOrder,
        driveAccessCleanupPending
      });
    } catch (error) {
      if (error instanceof SchoolPrincipalContextError) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
      throw error;
    }
  }
  if ("deleteEnrollmentId" in input) {
    const enrollmentId = z.string().safeParse(input.deleteEnrollmentId);
    if (!enrollmentId.success) return NextResponse.json({ error: "Choose a student roster record to remove." }, { status: 400 });

    // Google Chat membership is cascade-linked to Enrollment. Remove it while
    // the enrollment exists and hold the Subject lock so Submit cannot win.
    // If the DB transaction fails, restore the provider membership.
    let chatRemovalEnrollmentId: string | null = null;
    const restoreGoogleChatMembership = async () => {
      if (!chatRemovalEnrollmentId) return;
      try {
        const restored = await syncGoogleChatEnrollment(chatRemovalEnrollmentId, teacher.schoolId);
        if (!restored.synced && restored.reason !== "not-configured") {
          console.error("Google Chat roster membership restoration deferred:", restored.reason);
        }
      } catch (cause) {
        console.error("Google Chat roster membership restoration failed:", cause);
      }
    };

    let deleted: { ok: true; studentUserId: string | null } | { ok: false; reason: "state" | "enrollment" | "chat" };
    try {
      deleted = await withSchoolPrincipalContextTransaction({
        id: teacher.id,
        schoolId: teacher.schoolId,
        role: "TEACHER",
        sessionVersion: teacher.sessionVersion,
        isDemo: teacher.isDemo
      }, async tx => {
        if (!await lockDraftSubject(tx, subjectId, teacher.id, teacher.schoolId)) {
          return { ok: false as const, reason: "state" as const };
        }
        const currentEnrollment = await tx.enrollment.findFirst({
          where: { id: enrollmentId.data, subjectId },
          select: { id: true, studentUserId: true }
        });
        if (!currentEnrollment) return { ok: false as const, reason: "enrollment" as const };
        chatRemovalEnrollmentId = currentEnrollment.id;
        const chatRemoval = await removeGoogleChatEnrollment(currentEnrollment.id, teacher.schoolId);
        if (!chatRemoval.ok) return { ok: false as const, reason: "chat" as const };
        const result = await tx.enrollment.deleteMany({ where: { id: currentEnrollment.id, subjectId } });
        if (!result.count) return { ok: false as const, reason: "enrollment" as const };
        await tx.auditEvent.create({
          data: {
            actorId: teacher.id,
            action: "removed student and scores from class roster",
            entity: "enrollment",
            entityId: currentEnrollment.id
          }
        });
        return { ok: true as const, studentUserId: currentEnrollment.studentUserId };
      });
    } catch (cause) {
      await restoreGoogleChatMembership();
      if (cause instanceof SchoolPrincipalContextError) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
      throw cause;
    }
    if (!deleted.ok) {
      await restoreGoogleChatMembership();
      if (deleted.reason === "chat") return NextResponse.json({ error: "Could not remove this student from the linked Google Chat Space. Reconnect Google Chat and retry." }, { status: 502 });
      if (deleted.reason === "enrollment") return NextResponse.json({ error: "Student roster record not found. Refresh the class roster and try again." }, { status: 404 });
      return NextResponse.json({ error: "The class was submitted before this roster change could finish. Refresh and recall the class to Draft before retrying." }, { status: 409 });
    }

    let driveAccessCleanupPending = false;
    if (deleted.studentUserId) {
      try {
        const cleanup = await reconcileGoogleDrivePermissionEntitlements({
          schoolId: teacher.schoolId,
          subjectId,
          recipientUserId: deleted.studentUserId,
          purpose: "CLASS_MATERIAL"
        });
        driveAccessCleanupPending = cleanup.pending > 0;
      } catch (cause) {
        console.error("Withdrawn student Drive permission cleanup deferred:", cause);
        driveAccessCleanupPending = true;
      }
    }
    return NextResponse.json({ ok: true, driveAccessCleanupPending });
  }
  if ("copyGradingFromSubjectId" in input) {
    const parsed = copyGradingSchema.safeParse(input);
    if (!parsed.success) return NextResponse.json({ error: "Choose a class grading setup to copy." }, { status: 400 });
    const sourceSubjectId = parsed.data.copyGradingFromSubjectId;
    if (sourceSubjectId === subjectId) return NextResponse.json({ error: "Choose a different class." }, { status: 400 });
    try {
      const copied = await withSchoolPrincipalContextTransaction({
        id: teacher.id,
        schoolId: teacher.schoolId,
        role: "TEACHER",
        sessionVersion: teacher.sessionVersion,
        isDemo: teacher.isDemo
      }, async tx => {
        // Lock both classes in deterministic ID order so source grading setup
        // cannot change during copy and reciprocal copies do not invert locks.
        await tx.$queryRaw`SELECT id FROM "Subject" WHERE id IN (${subjectId}, ${sourceSubjectId}) AND "schoolId" = ${teacher.schoolId} ORDER BY id FOR UPDATE`;
        const target = await tx.subject.findFirst({
          where: { id: subjectId, teacherId: teacher.id, schoolId: teacher.schoolId },
          select: {
            id: true,
            gradeStatus: true,
            academicYear: true,
            assessments: { select: { id: true } }
          }
        });
        if (!target) return { error: "Subject not found.", status: 404 as const };
        if (target.gradeStatus !== "DRAFT") {
          return { error: "Recall submitted grades before replacing this class grading setup.", status: 409 as const };
        }
        if (target.assessments.length > 0) {
          return { error: "Copy the grading setup before adding assessments; this class already has assessments.", status: 409 as const };
        }
        const source = await tx.subject.findFirst({
          where: { id: sourceSubjectId, teacherId: teacher.id, schoolId: teacher.schoolId },
          select: {
            id: true,
            code: true,
            academicYear: true,
            categories: {
              orderBy: { sortOrder: "asc" },
              select: { id: true, parentId: true, name: true, weight: true, conversionBase: true, sortOrder: true }
            },
            gradeBands: {
              orderBy: { sortOrder: "asc" },
              select: { minPercent: true, finalGrade: true, remarks: true, sortOrder: true }
            }
          }
        });
        if (!source) return { error: "Source class not found.", status: 404 as const };
        if (source.academicYear !== target.academicYear) {
          return { error: "Choose a source class from the same academic year.", status: 409 as const };
        }
        await tx.gradeCategory.deleteMany({ where: { subjectId } });
        await tx.gradeBand.deleteMany({ where: { subjectId } });
        const categoryIds = new Map<string, string>();
        const pending = [...source.categories];
        while (pending.length) {
          const index = pending.findIndex(category => !category.parentId || categoryIds.has(category.parentId));
          if (index < 0) throw new Error("The source grading structure contains a cycle.");
          const [category] = pending.splice(index, 1);
          const created = await tx.gradeCategory.create({
            data: {
              subjectId,
              parentId: category.parentId ? categoryIds.get(category.parentId) : null,
              name: category.name,
              weight: category.weight,
              conversionBase: category.conversionBase ?? 50,
              sortOrder: category.sortOrder
            }
          });
          categoryIds.set(category.id, created.id);
        }
        for (const band of source.gradeBands) {
          await tx.gradeBand.create({
            data: {
              subjectId,
              minPercent: band.minPercent,
              finalGrade: band.finalGrade,
              remarks: band.remarks,
              sortOrder: band.sortOrder
            }
          });
        }
        await tx.auditEvent.create({
          data: {
            actorId: teacher.id,
            action: `copied grading setup from ${source.code}`,
            entity: "subject",
            entityId: subjectId
          }
        });
        return { ok: true as const };
      });
      if ("error" in copied) return NextResponse.json({ error: copied.error }, { status: copied.status });
      return NextResponse.json({ ok: true });
    } catch (error) {
      if (error instanceof SchoolPrincipalContextError) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
      throw error;
    }
  }
  if (["LECTURE_ONLY", "LABORATORY_ONLY", "LECTURE_LAB", "LECTURE_LAB_60_40"].includes(input.gradingTemplate)) {
    const lectureOnly = input.gradingTemplate === "LECTURE_ONLY";
    const laboratoryOnly = input.gradingTemplate === "LABORATORY_ONLY";
    const legacyTemplate = input.gradingTemplate === "LECTURE_LAB_60_40";
    const lectureWeight = lectureOnly ? 100 : laboratoryOnly ? 0 : input.lectureWeight ?? (legacyTemplate ? 60 : undefined);
    const laboratoryWeight = laboratoryOnly ? 100 : lectureOnly ? 0 : input.laboratoryWeight ?? (legacyTemplate ? 40 : undefined);
    const validWeights = lectureOnly ? lectureWeight === 100 : laboratoryOnly ? laboratoryWeight === 100 :
      typeof lectureWeight === "number" && typeof laboratoryWeight === "number" &&
      lectureWeight >= 1 && laboratoryWeight >= 1 && Math.abs(lectureWeight + laboratoryWeight - 100) <= 0.01;
    if (typeof lectureWeight !== "number" || typeof laboratoryWeight !== "number" || !validWeights) {
      return NextResponse.json({ error: "Enter Lecture and Laboratory weights that total exactly 100%." }, { status: 400 });
    }
    const templateSource = lectureOnly ? LECTURE_ONLY_GRADING_TEMPLATE :
      laboratoryOnly ? LABORATORY_ONLY_GRADING_TEMPLATE : LECTURE_LAB_GRADING_TEMPLATE;
    const template = scaleGradingTemplateWeights(templateSource, { lecture: lectureWeight, laboratory: laboratoryWeight });

    try {
      const result = await withSchoolPrincipalContextTransaction({
        id: teacher.id,
        schoolId: teacher.schoolId,
        role: "TEACHER",
        sessionVersion: teacher.sessionVersion,
        isDemo: teacher.isDemo
      }, async tx => {
        const gradeStatus = await lockSubjectAndReadGradeStatus(tx, subjectId, teacher.id, teacher.schoolId);
        if (!gradeStatus) return { kind: "missing" as const };
        if (gradeStatus !== "DRAFT") return { kind: "locked" as const };

        // Read the category tree and assessment links only after the signed
        // principal generation and exact subject row have been locked.
        const subject = await tx.subject.findFirst({
          where: { id: subjectId, teacherId: teacher.id, schoolId: teacher.schoolId },
          select: {
            categories: {
              orderBy: { sortOrder: "asc" },
              select: { id: true, name: true, parentId: true }
            },
            assessments: {
              orderBy: [{ categoryId: "asc" }, { sortOrder: "asc" }, { createdAt: "asc" }],
              select: {
                id: true,
                title: true,
                categoryId: true,
                activity: { select: { id: true } }
              }
            }
          }
        });
        if (!subject) return { kind: "missing" as const };
        if (subject.assessments.some(item => item.activity)) return { kind: "activity" as const };

        const categoryById = new Map(subject.categories.map(category => [category.id, category]));
        const categoryPathFor = (categoryId: string) => {
          const path: string[] = [];
          let category = categoryById.get(categoryId);
          const visited = new Set<string>();
          while (category) {
            if (visited.has(category.id)) return null;
            visited.add(category.id);
            path.unshift(category.name);
            category = category.parentId ? categoryById.get(category.parentId) : undefined;
          }
          return path.join(" ").toLocaleLowerCase().replace(/[\s_-]+/g, " ");
        };
        const remap = subject.assessments.map(item => {
          const categoryPath = categoryPathFor(item.categoryId);
          if (categoryPath === null) return { assessmentId: item.id, title: item.title, key: null as string | null };
          const label = (categoryPath + " " + item.title.toLocaleLowerCase()).replace(/[\s_-]+/g, " ");
          const isLab = /\blab(?:oratory)?\b/.test(label);
          let key: string | null = null;
          if (isLab && /\b(?:exam|examination|test|practical)\b/.test(label)) key = "laboratory-exam";
          else if (isLab && /\b(?:exercise|activity|activities)\b/.test(label)) key = "laboratory-exercise";
          else if (isLab && /\b(?:mid\s*term|finals?)\b/.test(label)) key = "laboratory-exam";
          else if (/\bprelim(?:inary)?\b/.test(label)) key = "prelim";
          else if (/\bmid\s*term\b/.test(label)) key = "midterm";
          else if (/\bfinals?\b/.test(label)) key = "finals";
          else if (/self evaluation|self eval/.test(label)) key = "self-evaluation";
          else if (/\bquiz(?:zes)?\b|\bassignments?\b/.test(label)) key = "quizzes-assignments";
          else if (/\battendance\b|\bparticipation\b/.test(label)) key = "attendance-participation";
          return { assessmentId: item.id, title: item.title, key };
        });
        const templateKeys = new Set<string>(template.map(category => category.key));
        const unmapped = remap.filter(item => !item.key || !templateKeys.has(item.key));
        if (unmapped.length) return { kind: "unmapped" as const, titles: unmapped.map(item => item.title) };

        const oldCategoryIds = subject.categories.map(category => category.id);
        for (const category of subject.categories) {
          await tx.gradeCategory.update({
            where: { id: category.id },
            data: { name: "__template_replaced_" + category.id }
          });
        }
        const categoryIds = new Map<string, string>();
        const siblingOrder = new Map<string, number>();
        for (const category of template) {
          const parentId = category.parentKey ? categoryIds.get(category.parentKey) : null;
          if (category.parentKey && !parentId) throw new Error("Missing template parent: " + category.parentKey);
          const siblingKey = category.parentKey ?? "root";
          const sortOrder = siblingOrder.get(siblingKey) ?? 0;
          const created = await tx.gradeCategory.create({
            data: {
              subjectId,
              parentId: parentId ?? null,
              name: category.name,
              weight: category.weight,
              conversionBase: 70,
              sortOrder
            }
          });
          categoryIds.set(category.key, created.id);
          siblingOrder.set(siblingKey, sortOrder + 1);
        }
        for (const item of remap) {
          const categoryId = item.key ? categoryIds.get(item.key) : null;
          if (!categoryId) throw new Error("Missing template category for assessment: " + item.title);
          await tx.assessment.update({ where: { id: item.assessmentId }, data: { categoryId } });
        }
        if (oldCategoryIds.length) {
          await tx.gradeCategory.deleteMany({ where: { subjectId, id: { in: oldCategoryIds } } });
        }
        const action = lectureOnly ? "applied lecture-only grading template" :
          laboratoryOnly ? "applied laboratory-only grading template" :
          "applied Lecture " + lectureWeight + "% / Laboratory " + laboratoryWeight + "% grading template";
        await tx.auditEvent.create({
          data: { actorId: teacher.id, action, entity: "subject", entityId: subjectId }
        });
        return { kind: "applied" as const };
      });

      if (result.kind === "missing") return NextResponse.json({ error: "Subject not found" }, { status: 404 });
      if (result.kind === "locked") {
        return NextResponse.json({ error: "Recall this class to draft before changing its grading structure." }, { status: 409 });
      }
      if (result.kind === "activity") {
        return NextResponse.json({ error: "The grading template cannot be replaced after graded activities are opened." }, { status: 409 });
      }
      if (result.kind === "unmapped") {
        return NextResponse.json({
          error: "Could not safely place these assessment items: " + result.titles.join(", ") + ". Rename or move them to a clear grading category first; no changes were made."
        }, { status: 409 });
      }
      return NextResponse.json({ ok: true });
    } catch (error) {
      if (error instanceof SchoolPrincipalContextError) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
      throw error;
    }
  }
  if ("remark" in input) {
    const parsed = remarkSchema.safeParse(input);
    if (!parsed.success) return NextResponse.json({ error: "Choose a valid class remark." }, { status: 400 });
    const normalizedRemark = parsed.data.remark === null ? null : normalizeRemark(parsed.data.remark);
    if (normalizedRemark !== null && !isClassRemark(normalizedRemark)) {
      return NextResponse.json({ error: "Choose a valid class remark." }, { status: 400 });
    }
    try {
      const saved = await withSchoolPrincipalContextTransaction({
        id: teacher.id,
        schoolId: teacher.schoolId,
        role: "TEACHER",
        sessionVersion: teacher.sessionVersion,
        isDemo: teacher.isDemo
      }, async tx => {
        if (!await lockDraftSubject(tx, subjectId, teacher.id, teacher.schoolId)) return false;
        const enrollment = await tx.enrollment.findFirst({
          where: { id: parsed.data.enrollmentId, subjectId },
          select: { id: true }
        });
        if (!enrollment) return false;
        await tx.enrollment.update({
          where: { id: enrollment.id },
          data: { remarks: normalizedRemark }
        });
        await tx.auditEvent.create({
          data: {
            actorId: teacher.id,
            action: normalizedRemark ? `set student remark ${normalizedRemark}` : "cleared student remark",
            entity: "enrollment",
            entityId: enrollment.id
          }
        });
        return true;
      });
      if (!saved) return NextResponse.json({ error: "The class grade record was submitted or the roster changed. Recall it to Draft and refresh before changing remarks." }, { status: 409 });
      return NextResponse.json({ ok: true });
    } catch (error) {
      if (error instanceof SchoolPrincipalContextError) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
      throw error;
    }
  }
  if ("deleteCategoryId" in input) {
    const categoryId = z.string().safeParse(input.deleteCategoryId);
    if (!categoryId.success) return NextResponse.json({ error: "Choose a category to remove." }, { status: 400 });
    try {
      const result = await withSchoolPrincipalContextTransaction({
        id: teacher.id,
        schoolId: teacher.schoolId,
        role: "TEACHER",
        sessionVersion: teacher.sessionVersion,
        isDemo: teacher.isDemo
      }, async tx => {
        if (!await lockDraftSubject(tx, subjectId, teacher.id, teacher.schoolId)) {
          return { error: "The class was submitted before the category could be removed. Recall it to Draft and retry.", status: 409 as const };
        }
        const category = await tx.gradeCategory.findFirst({
          where: { id: categoryId.data, subjectId },
          select: {
            id: true,
            assessments: { select: { id: true } },
            children: { select: { id: true } }
          }
        });
        if (!category) return { error: "Category not found.", status: 404 as const };
        if (category.assessments.length || category.children.length) {
          return { error: "Move its assessment items and subcategories before removing it.", status: 409 as const };
        }
        await tx.gradeCategory.delete({ where: { id: category.id } });
        await tx.auditEvent.create({
          data: {
            actorId: teacher.id,
            action: "deleted empty grading category",
            entity: "grade-category",
            entityId: category.id
          }
        });
        return { ok: true as const };
      });
      if ("error" in result) return NextResponse.json({ error: result.error }, { status: result.status });
      return NextResponse.json({ ok: true });
    } catch (error) {
      if (error instanceof SchoolPrincipalContextError) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
      throw error;
    }
  }
  if ("deleteAssessmentId" in input) {
    const assessmentId = z.string().safeParse(input.deleteAssessmentId);
    if (!assessmentId.success) return NextResponse.json({ error: "Choose an assessment to remove." }, { status: 400 });
    try {
      const result = await withSchoolPrincipalContextTransaction({
        id: teacher.id,
        schoolId: teacher.schoolId,
        role: "TEACHER",
        sessionVersion: teacher.sessionVersion,
        isDemo: teacher.isDemo
      }, async tx => {
        if (!await lockDraftSubject(tx, subjectId, teacher.id, teacher.schoolId)) {
          return { error: "The class was submitted before the assessment could be removed. Recall it to Draft and retry.", status: 409 as const };
        }
        const assessment = await tx.assessment.findFirst({
          where: { id: assessmentId.data, subjectId },
          select: {
            id: true,
            activity: { select: { id: true } },
            lmsActivity: { select: { id: true } }
          }
        });
        if (!assessment) return { error: "Assessment not found.", status: 404 as const };
        if (assessment.activity || assessment.lmsActivity) {
          return {
            error: "This assessment is linked to a Learning Management item. Remove the learning item first so its submissions and gradebook scores remain consistent.",
            status: 409 as const
          };
        }
        const deleted = await tx.assessment.deleteMany({ where: { id: assessment.id, subjectId } });
        if (!deleted.count) return { error: "Assessment not found.", status: 404 as const };
        await tx.auditEvent.create({
          data: {
            actorId: teacher.id,
            action: "deleted assessment and its associated score records",
            entity: "assessment",
            entityId: assessment.id
          }
        });
        return { ok: true as const };
      });
      if ("error" in result) return NextResponse.json({ error: result.error }, { status: result.status });
      return NextResponse.json({ ok: true });
    } catch (error) {
      if (error instanceof SchoolPrincipalContextError) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
      throw error;
    }
  }
  if ("assessmentItems" in input) {
    const parsed = assessmentUpdatesSchema.safeParse(input);
    if (!parsed.success) {
      return NextResponse.json({ error: "Check assessment names, maximum points, and item weights." }, { status: 400 });
    }
    const items = parsed.data.assessmentItems;

    try {
      const result = await withSchoolPrincipalContextTransaction({
        id: teacher.id,
        schoolId: teacher.schoolId,
        role: "TEACHER",
        sessionVersion: teacher.sessionVersion,
        isDemo: teacher.isDemo
      }, async tx => {
        const gradeStatus = await lockSubjectAndReadGradeStatus(tx, subjectId, teacher.id, teacher.schoolId);
        if (!gradeStatus) return { error: "Subject not found.", status: 404 as const };
        if (gradeStatus !== "DRAFT") {
          return { error: "The class was submitted before assessment changes could be saved. Recall it to Draft and retry.", status: 409 as const };
        }

        // The complete assessment/category/score snapshot is loaded only
        // after the signed principal generation and subject row are locked.
        const subject = await tx.subject.findFirst({
          where: { id: subjectId, teacherId: teacher.id, schoolId: teacher.schoolId },
          select: {
            schedule: true,
            categories: { select: { id: true, name: true, parentId: true } },
            assessments: {
              orderBy: [{ categoryId: "asc" }, { sortOrder: "asc" }, { createdAt: "asc" }],
              select: {
                id: true,
                categoryId: true,
                title: true,
                maxScore: true,
                weight: true,
                dueDate: true,
                scheduleOverrideReason: true,
                attendanceType: true,
                sortOrder: true,
                activity: { select: { id: true } },
                lmsActivity: { select: { id: true, type: true } }
              }
            },
            enrollments: {
              select: {
                scores: { select: { assessmentId: true, points: true } }
              }
            }
          }
        });
        if (!subject) return { error: "Subject not found.", status: 404 as const };

        if (items.length !== subject.assessments.length ||
          new Set(items.map(item => item.id)).size !== items.length ||
          items.some(item => !subject.assessments.some(existing => existing.id === item.id))) {
          return { error: "The assessment list changed. Refresh and try again.", status: 409 as const };
        }
        if (items.some(item =>
          !subject.categories.some(category => category.id === item.categoryId) ||
          subject.categories.some(category => category.parentId === item.categoryId)
        )) {
          return { error: "Choose a leaf category for every assessment item.", status: 400 as const };
        }

        for (const item of items.filter(value => value.title.toLocaleLowerCase().startsWith("attendance ·"))) {
          const weekday = item.dueDate ? weekdayFromDate(item.dueDate.slice(0, 10)) : null;
          if (weekday === null) {
            return { error: "Choose a date for " + item.title + ".", status: 400 as const };
          }
          if (!subject.categories.some(category =>
            category.id === item.categoryId && category.name.toLocaleLowerCase().includes("attendance")
          )) {
            return { error: "Attendance days must use a category whose name includes Attendance.", status: 400 as const };
          }
          if (!scheduleWeekdays(subject.schedule).includes(weekday) &&
            (item.scheduleOverrideReason || "").trim().length < 4) {
            return {
              error: item.title + " is outside the class schedule. Add a make-up class reason or select a scheduled day.",
              status: 400 as const
            };
          }
        }

        const attendanceDates = items
          .filter(item => item.title.toLocaleLowerCase().startsWith("attendance ·"))
          .map(item => item.dueDate?.slice(0, 10));
        if (attendanceDates.some((date, index) => date && attendanceDates.indexOf(date) !== index)) {
          return { error: "Only one attendance day can be recorded per date.", status: 409 as const };
        }
        if (items.some(item => item.maxScore < Math.max(0, ...subject.enrollments.flatMap(enrollment =>
          enrollment.scores.filter(score => score.assessmentId === item.id).map(score => score.points ?? 0)
        )))) {
          return { error: "Perfect score cannot be lower than a score already entered.", status: 400 as const };
        }

        // An onBlur edit usually changes a single row. Do not send up to 200
        // identical UPDATE statements to the database on each edit.
        const existingById = new Map(subject.assessments.map(item => [item.id, item]));
        const changedWeightCategories = new Set<string>();
        for (const item of items) {
          const previous = existingById.get(item.id)!;
          if (item.categoryId !== previous.categoryId || (item.weight ?? null) !== previous.weight) {
            changedWeightCategories.add(item.categoryId);
            changedWeightCategories.add(previous.categoryId);
          }
        }
        for (const categoryId of changedWeightCategories) {
          if (mixesAssessmentWeights(items.filter(item => item.categoryId === categoryId))) {
            return {
              error: "Use item weights for every assessment in a category, or leave all item weights blank.",
              status: 400 as const
            };
          }
        }

        const changed = items.filter(item => {
          const previous = existingById.get(item.id)!;
          return item.categoryId !== previous.categoryId || item.title !== previous.title ||
            item.maxScore !== previous.maxScore || (item.weight ?? null) !== (previous.weight ?? null) ||
            (item.dueDate?.slice(0, 10) || null) !== (previous.dueDate?.toISOString().slice(0, 10) || null) ||
            (item.scheduleOverrideReason || null) !== (previous.scheduleOverrideReason || null) ||
            (item.attendanceType || null) !== (previous.attendanceType || null) ||
            (item.sortOrder !== undefined && item.sortOrder !== previous.sortOrder);
        });
        if (!changed.length) return { ok: true as const };

        // Validate linked LMS quiz score changes before writing anything.
        // Assessment ID is the stable one-to-one link; titles are display labels.
        const quizQuestionUpdates = new Map<string, Array<{ id: string; points: number }>>();
        for (const item of changed) {
          const previous = existingById.get(item.id)!;
          if (previous.lmsActivity?.type !== "QUIZ" || item.maxScore === previous.maxScore) continue;

          const quiz = await tx.lmsQuiz.findUnique({
            where: { activityId: previous.lmsActivity.id },
            select: {
              questionPoolSize: true,
              questions: { orderBy: { orderIndex: "asc" }, select: { id: true, points: true } },
              // Every attempt stores a scoreMax snapshot. Keep historical grades immutable.
              attempts: { select: { id: true }, take: 1 }
            }
          });
          if (!quiz || !quiz.questions.length) {
            return {
              error: "The linked LMS quiz has no editable questions. Update its questions in Learning Management before changing its perfect score.",
              status: 409 as const
            };
          }
          if (quiz.attempts.length) {
            return {
              error: "The linked LMS quiz already has a student attempt. Its perfect score can only be changed before the first attempt so previously recorded grades remain accurate.",
              status: 409 as const
            };
          }
          if (quiz.questionPoolSize !== null && quiz.questionPoolSize < quiz.questions.length) {
            return {
              error: "This LMS quiz uses a randomized question pool. Change its question points in Learning Management so every possible question set retains the intended perfect score.",
              status: 409 as const
            };
          }

          const currentTotal = quiz.questions.reduce((sum, question) => sum + question.points, 0);
          if (!Number.isFinite(currentTotal) || currentTotal <= 0) {
            return {
              error: "The linked LMS quiz has an invalid question-point total. Correct its question points before changing the perfect score.",
              status: 409 as const
            };
          }

          let allocated = 0;
          const scaled = quiz.questions.map((question, index) => {
            const points = index === quiz.questions.length - 1
              ? Number((item.maxScore - allocated).toFixed(6))
              : Number(((question.points / currentTotal) * item.maxScore).toFixed(6));
            if (index < quiz.questions.length - 1) allocated = Number((allocated + points).toFixed(6));
            return { id: question.id, points };
          });
          if (scaled.some(question => !Number.isFinite(question.points) || question.points < 0)) {
            return {
              error: "The requested perfect score cannot be distributed across the linked LMS quiz questions.",
              status: 409 as const
            };
          }
          quizQuestionUpdates.set(item.id, scaled);
        }

        for (const item of changed) {
          const previous = existingById.get(item.id)!;
          const nextDueDate = item.dueDate ? new Date(item.dueDate) : null;
          // The gradebook date input has no time control. Preserve the LMS time.
          if (nextDueDate && /^\d{4}-\d{2}-\d{2}$/.test(item.dueDate ?? "") && previous.dueDate) {
            nextDueDate.setUTCHours(
              previous.dueDate.getUTCHours(),
              previous.dueDate.getUTCMinutes(),
              previous.dueDate.getUTCSeconds(),
              previous.dueDate.getUTCMilliseconds()
            );
          }

          await tx.assessment.update({
            where: { id: item.id },
            data: {
              categoryId: item.categoryId,
              title: item.title,
              maxScore: item.maxScore,
              weight: item.weight,
              dueDate: nextDueDate,
              scheduleOverrideReason: item.scheduleOverrideReason || null,
              attendanceType: item.attendanceType || null,
              sortOrder: item.sortOrder ?? previous.sortOrder
            }
          });

          if (previous.activity) {
            await tx.classActivity.update({
              where: { id: previous.activity.id },
              data: {
                title: item.title,
                categoryId: item.categoryId,
                maxScore: item.maxScore,
                itemWeight: item.weight,
                dueAt: nextDueDate
              }
            });
          }

          if (previous.lmsActivity) {
            await tx.lmsActivity.update({
              where: { id: previous.lmsActivity.id },
              data: {
                title: item.title,
                categoryId: item.categoryId,
                itemWeight: item.weight,
                dueAt: nextDueDate
              }
            });
            for (const question of quizQuestionUpdates.get(item.id) ?? []) {
              await tx.lmsQuizQuestion.update({
                where: { id: question.id },
                data: { points: question.points }
              });
            }
          }
        }

        await tx.auditEvent.create({
          data: {
            actorId: teacher.id,
            action: "updated " + changed.length + " assessment item(s) and synchronized linked Learning Management items",
            entity: "subject",
            entityId: subjectId
          }
        });
        return { ok: true as const };
      });

      if ("error" in result) return NextResponse.json({ error: result.error }, { status: result.status });
      return NextResponse.json({ ok: true });
    } catch (error) {
      if (error instanceof SchoolPrincipalContextError) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
      throw error;
    }
  }
  if ("gradeBands" in input) {
    const parsed = bandsSchema.safeParse(input);
    if (!parsed.success) return NextResponse.json({ error: "Invalid final-grade scale." }, { status: 400 });
    const values = parsed.data.gradeBands;
    if (new Set(values.map(b => b.finalGrade)).size !== values.length || new Set(values.map(b => b.minPercent)).size !== values.length) {
      return NextResponse.json({ error: "Each grade and threshold must be unique." }, { status: 400 });
    }
    if (values.filter(b => b.minPercent === 0).length !== 1) {
      return NextResponse.json({ error: "Include exactly one grade band starting at 0%." }, { status: 400 });
    }
    try {
      const result = await withSchoolPrincipalContextTransaction({
        id: teacher.id,
        schoolId: teacher.schoolId,
        role: "TEACHER",
        sessionVersion: teacher.sessionVersion,
        isDemo: teacher.isDemo
      }, async tx => {
        if (!await lockDraftSubject(tx, subjectId, teacher.id, teacher.schoolId)) {
          return { error: "The class was submitted before the grade scale could be saved. Recall it to Draft and retry.", status: 409 as const };
        }
        const current = await tx.subject.findFirst({
          where: { id: subjectId, teacherId: teacher.id, schoolId: teacher.schoolId },
          select: { id: true, gradeBands: { select: { id: true } } }
        });
        if (!current) return { error: "Subject not found.", status: 404 as const };
        const currentIds = new Set(current.gradeBands.map(band => band.id));
        if (values.some(band => band.id && !band.id.startsWith("draft-") && !currentIds.has(band.id))) {
          return { error: "A grade band does not belong to this subject.", status: 400 as const };
        }
        const retainedIds = values.flatMap(band => band.id && !band.id.startsWith("draft-") ? [band.id] : []);
        for (const [index, band] of values.entries()) {
          const data = { minPercent: band.minPercent, finalGrade: band.finalGrade, remarks: band.remarks };
          if (band.id && !band.id.startsWith("draft-")) {
            await tx.gradeBand.update({ where: { id: band.id }, data });
          } else {
            await tx.gradeBand.create({ data: { ...data, subjectId, sortOrder: index } });
          }
        }
        await tx.gradeBand.deleteMany({
          where: { subjectId, ...(retainedIds.length ? { id: { notIn: retainedIds } } : {}) }
        });
        await tx.auditEvent.create({
          data: { actorId: teacher.id, action: "updated grade scale", entity: "subject", entityId: subjectId }
        });
        return { ok: true as const };
      });
      if ("error" in result) return NextResponse.json({ error: result.error }, { status: result.status });
      return NextResponse.json({ ok: true });
    } catch (error) {
      if (error instanceof SchoolPrincipalContextError) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
      throw error;
    }
  }
  if ("categories" in input) {
    const parsed = categorySchema.safeParse(input);
    if (!parsed.success) return NextResponse.json({ error: "Invalid grading categories." }, { status: 400 });
    const values = parsed.data.categories;
    if (new Set(values.map(category => category.id)).size !== values.length) {
      return NextResponse.json({ error: "Each grading category can only appear once in the update." }, { status: 400 });
    }
    if (new Set(values.map(category => category.name.toLocaleLowerCase())).size !== values.length) {
      return NextResponse.json({ error: "Category names must be unique within a class." }, { status: 400 });
    }

    try {
      const result = await withSchoolPrincipalContextTransaction({
        id: teacher.id,
        schoolId: teacher.schoolId,
        role: "TEACHER",
        sessionVersion: teacher.sessionVersion,
        isDemo: teacher.isDemo
      }, async tx => {
        const gradeStatus = await lockSubjectAndReadGradeStatus(tx, subjectId, teacher.id, teacher.schoolId);
        if (!gradeStatus) return { error: "Subject not found.", status: 404 as const };
        if (gradeStatus !== "DRAFT") {
          return { error: "The class was submitted before the grading path could be saved. Recall it to Draft and retry.", status: 409 as const };
        }
        const subject = await tx.subject.findFirst({
          where: { id: subjectId, teacherId: teacher.id, schoolId: teacher.schoolId },
          select: {
            categories: {
              orderBy: { sortOrder: "asc" },
              select: { id: true, name: true, parentId: true, weight: true, conversionBase: true, sortOrder: true }
            },
            assessments: { select: { id: true, categoryId: true } }
          }
        });
        if (!subject) return { error: "Subject not found.", status: 404 as const };

        const currentById = new Map(subject.categories.map(category => [category.id, category]));
        if (values.some(category => !currentById.has(category.id) ||
          (category.parentId && !values.some(parent => parent.id === category.parentId)))) {
          return { error: "A category or parent does not belong to this class.", status: 400 as const };
        }
        if (values.some(category => category.parentId &&
          subject.assessments.some(assessment => assessment.categoryId === category.parentId))) {
          return { error: "Move assessment items out of a category before nesting other categories under it.", status: 409 as const };
        }
        if (values.some(category => category.id === category.parentId)) {
          return { error: "A category cannot be its own parent.", status: 400 as const };
        }

        const byId = new Map(values.map(category => [category.id, category]));
        if (values.length !== subject.categories.length || subject.categories.some(category => !byId.has(category.id))) {
          return { error: "The grading category list changed. Refresh and try again.", status: 409 as const };
        }
        for (const category of values) {
          const ancestors = new Set([category.id]);
          let parentId = category.parentId ?? null;
          while (parentId) {
            if (ancestors.has(parentId)) {
              return { error: "Grading categories cannot contain a cycle.", status: 400 as const };
            }
            ancestors.add(parentId);
            parentId = byId.get(parentId)?.parentId ?? null;
          }
        }

        const parents = new Set(values.map(category => category.parentId ?? "root"));
        for (const parentKey of parents) {
          const siblings = values.filter(category => (category.parentId ?? "root") === parentKey);
          const total = siblings.reduce((sum, category) => sum + category.weight, 0);
          const parentId = parentKey === "root" ? null : parentKey;
          const expected = expectedChildAllocation(parentId, values);
          if (Math.abs(total - expected) > 0.01) {
            const parent = parentId ? byId.get(parentId) : null;
            const message = !parentId
              ? "Top-level course groups total " + total.toFixed(2) + "%, but must equal 100%."
              : "Children of " + (parent?.name ?? "Parent") + " total " + total.toFixed(2) +
                "%, but must equal the parent's configured allocation of " + expected + "%.";
            return { error: message, status: 400 as const };
          }
        }

        for (const category of values) {
          const existing = currentById.get(category.id)!;
          if ((category.parentId ?? null) !== (existing.parentId ?? null) &&
            subject.assessments.some(assessment => assessment.categoryId === existing.id)) {
            return { error: "Move assessments before changing a category that contains them.", status: 409 as const };
          }
        }

        const changed = values.filter(category => {
          const old = currentById.get(category.id)!;
          return (category.parentId ?? null) !== (old.parentId ?? null) ||
            category.name !== old.name ||
            category.weight !== old.weight ||
            category.conversionBase !== old.conversionBase ||
            (category.sortOrder !== undefined && category.sortOrder !== old.sortOrder);
        });
        for (const category of changed) {
          const existing = currentById.get(category.id)!;
          await tx.gradeCategory.update({
            where: { id: category.id },
            data: {
              parentId: category.parentId ?? null,
              name: category.name,
              weight: category.weight,
              conversionBase: category.conversionBase,
              sortOrder: category.sortOrder ?? existing.sortOrder
            }
          });
        }
        if (changed.length) {
          await tx.auditEvent.create({
            data: {
              actorId: teacher.id,
              action: "updated grading category structure, weights, or order",
              entity: "subject",
              entityId: subjectId
            }
          });
        }
        return { ok: true as const };
      });

      if ("error" in result) return NextResponse.json({ error: result.error }, { status: result.status });
      return NextResponse.json({ ok: true });
    } catch (error) {
      if (error instanceof SchoolPrincipalContextError) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
      throw error;
    }
  }

  return NextResponse.json({ error: "Unsupported update." }, { status: 400 });
}

export async function POST(request: Request, context: Context) {
  if (isCrossOriginMutation(request)) {
    return NextResponse.json({ error: "Cross-origin request rejected." }, { status: 403 });
  }
  const teacher = await requireRole("TEACHER"); if (!teacher) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  // Class creation paths do not need every historic score, grade correction
  // record or final-grade calculation. Fetch only the fields used below.
  const { subjectId } = await context.params;
  const parsedBody = await readSubjectMutationBody(request);
  if (parsedBody.response) return parsedBody.response;
  const input = parsedBody.input;
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    return NextResponse.json({ error: "Invalid request." }, { status: 400 });
  }
  if ("category" in input) {
    const parsed = newCategorySchema.safeParse(input.category);
    if (!parsed.success) return NextResponse.json({ error: "Provide a valid subcategory name and weight." }, { status: 400 });
    const parentId = parsed.data.parentId || null;
    const draft = "existingCategories" in input
      ? categoryValuesSchema.safeParse(input.existingCategories)
      : null;
    if (draft && !draft.success) {
      return NextResponse.json({ error: "Invalid pending grading edits. Check category names and percentages." }, { status: 400 });
    }

    try {
      const result = await withSchoolPrincipalContextTransaction({
        id: teacher.id,
        schoolId: teacher.schoolId,
        role: "TEACHER",
        sessionVersion: teacher.sessionVersion,
        isDemo: teacher.isDemo
      }, async tx => {
        await tx.$queryRaw`SELECT id FROM "Subject" WHERE id = ${subjectId} AND "teacherId" = ${teacher.id} AND "schoolId" = ${teacher.schoolId} FOR UPDATE`;
        const current = await tx.subject.findFirst({
          where: { id: subjectId, teacherId: teacher.id, schoolId: teacher.schoolId },
          select: {
            id: true,
            gradeStatus: true,
            categories: {
              orderBy: { sortOrder: "asc" },
              select: { id: true, parentId: true, name: true, weight: true, conversionBase: true, sortOrder: true }
            },
            assessments: { select: { categoryId: true } }
          }
        });
        if (!current) return { error: "Subject not found.", status: 404 as const };
        if (current.gradeStatus !== "DRAFT") {
          return { error: "The class was submitted before the category could be created. Recall it to Draft and retry.", status: 409 as const };
        }
        if (parentId && !current.categories.some(category => category.id === parentId)) {
          return { error: "Parent category not found.", status: 404 as const };
        }
        if (parentId && current.assessments.some(assessment => assessment.categoryId === parentId)) {
          return { error: "Move assessment items out of this category before adding subcategories.", status: 409 as const };
        }
        if (current.categories.length >= 40) {
          return { error: "This class already has the maximum of 40 grading categories.", status: 400 as const };
        }

        let existingCategories = current.categories.map(category => ({
          id: category.id,
          parentId: category.parentId,
          name: category.name,
          weight: category.weight,
          conversionBase: category.conversionBase
        }));
        if (draft?.success) {
          const ids = new Set(draft.data.map(category => category.id));
          const originalById = new Map(current.categories.map(category => [category.id, category]));
          if (draft.data.length !== current.categories.length || ids.size !== current.categories.length ||
            draft.data.some(category => !originalById.has(category.id))) {
            return { error: "The grading setup changed. Refresh the class before adding a subcategory.", status: 409 as const };
          }
          if (draft.data.some(category => (category.parentId ?? null) !== originalById.get(category.id)?.parentId)) {
            return { error: "Cannot change category parents while adding a subcategory.", status: 400 as const };
          }
          existingCategories = draft.data.map(category => ({ ...category, parentId: category.parentId ?? null }));
        }

        const names = [...existingCategories.map(item => item.name.toLocaleLowerCase()), parsed.data.name.toLocaleLowerCase()];
        if (new Set(names).size !== names.length) {
          return { error: "Category names must be unique within a class.", status: 409 as const };
        }
        const invalid = firstOverallocatedCategoryGroup(existingCategories);
        if (invalid) {
          const parentName = invalid.parentId ? existingCategories.find(item => item.id === invalid.parentId)?.name || "Parent" : "Course";
          return {
            error: `${parentName} is over-allocated (${invalid.allocated.toFixed(2)}% / ${invalid.expected.toFixed(2)}%). Adjust the weights before adding another category.`,
            status: 400 as const
          };
        }

        const remaining = remainingChildAllocation(parentId, existingCategories);
        const requested = parsed.data.weight ?? remaining;
        if (requested > remaining + 0.01) {
          return {
            error: `Only ${remaining.toFixed(2)}% remains ${parentId ? "within this parent" : "in the course total"}. Reduce the new subcategory weight or an existing allocation.`,
            status: 400 as const
          };
        }
        const siblings = existingCategories.filter(item => (item.parentId ?? null) === parentId);
        const parentBase = parentId ? existingCategories.find(item => item.id === parentId)?.conversionBase ?? 50 : 50;
        const originals = new Map(current.categories.map(item => [item.id, item]));
        for (const item of existingCategories) {
          const previous = originals.get(item.id)!;
          if (previous.name !== item.name || previous.weight !== item.weight || previous.conversionBase !== item.conversionBase) {
            await tx.gradeCategory.update({
              where: { id: item.id },
              data: { name: item.name, weight: item.weight, conversionBase: item.conversionBase }
            });
          }
        }
        const created = await tx.gradeCategory.create({
          data: {
            subjectId,
            parentId,
            name: parsed.data.name,
            weight: requested,
            conversionBase: parsed.data.conversionBase ?? parentBase,
            sortOrder: siblings.length
          }
        });
        await tx.auditEvent.create({
          data: {
            actorId: teacher.id,
            action: "created grading category and saved pending grading edits",
            entity: "grade-category",
            entityId: created.id
          }
        });
        return { category: created };
      });
      if ("error" in result) return NextResponse.json({ error: result.error }, { status: result.status });
      return NextResponse.json({ category: result.category }, { status: 201 });
    } catch (error) {
      if (error instanceof SchoolPrincipalContextError) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
      throw error;
    }
  }
  if ("students" in input) {
    const parsed = rosterSchema.safeParse(input);
    if (!parsed.success) return NextResponse.json({ error: "Provide one or more valid student names." }, { status: 400 });
    const normalized = parsed.data.students.map(student => ({
      studentName: student.studentName,
      studentNumber: student.studentNumber?.trim().toUpperCase() || null
    }));
    const allNumbers = normalized.flatMap(student => student.studentNumber ? [student.studentNumber] : []);
    if (new Set(allNumbers).size !== allNumbers.length) {
      return NextResponse.json({ error: "Student IDs must be unique within the imported roster." }, { status: 409 });
    }
    const numbers = [...new Set(allNumbers)];

    try {
      const result = await withSchoolPrincipalContextTransaction({
        id: teacher.id,
        schoolId: teacher.schoolId,
        role: "TEACHER",
        sessionVersion: teacher.sessionVersion,
        isDemo: teacher.isDemo
      }, async tx => {
        // Serialize school-wide seat accounting before locking the class.
        await tx.$queryRaw`SELECT id FROM "School" WHERE id = ${teacher.schoolId} FOR UPDATE`;
        await tx.$queryRaw`SELECT id FROM "Subject" WHERE id = ${subjectId} AND "teacherId" = ${teacher.id} AND "schoolId" = ${teacher.schoolId} FOR UPDATE`;
        const subject = await tx.subject.findFirst({
          where: { id: subjectId, teacherId: teacher.id, schoolId: teacher.schoolId },
          select: { id: true, gradeStatus: true, academicYear: true }
        });
        if (!subject) return { error: "Subject not found.", status: 404 as const };
        if (subject.gradeStatus !== "DRAFT") {
          return { error: "This class record is locked after grade submission. Recall it to Draft before adding students.", status: 409 as const };
        }
        const school = await tx.school.findUnique({ where: { id: teacher.schoolId }, select: { plan: true } });
        const rosterSeats = await tx.enrollment.count({
          where: { subject: { schoolId: teacher.schoolId, academicYear: subject.academicYear } }
        });
        const seatLimit = SCHOOL_PLAN_LIMITS[school?.plan || "FREE"].studentSeats;
        if (rosterSeats + parsed.data.students.length > seatLimit) {
          return {
            error: `Your school plan allows ${seatLimit} student-class seats. Upgrade the school plan to add more roster entries.`,
            status: 402 as const
          };
        }
        const existing = numbers.length ? await tx.enrollment.findMany({
          where: { subjectId, studentNumber: { in: numbers } },
          select: { studentNumber: true }
        }) : [];
        if (existing.length) {
          return {
            error: "A student ID already exists in this class roster. Remove the duplicate from the import.",
            status: 409 as const
          };
        }
        const matchingStudents = numbers.length ? await tx.user.findMany({
          where: { schoolId: teacher.schoolId, role: "STUDENT", studentNumber: { in: numbers } },
          select: { id: true, studentNumber: true }
        }) : [];
        const studentByNumber = new Map(matchingStudents.map(student => [student.studentNumber, student.id]));
        const rows = await tx.enrollment.createManyAndReturn({
          data: normalized.map(student => ({
            subjectId,
            studentName: student.studentName,
            studentNumber: student.studentNumber,
            studentUserId: student.studentNumber ? studentByNumber.get(student.studentNumber) ?? null : null
          }))
        });
        await tx.auditEvent.create({
          data: {
            actorId: teacher.id,
            action: `added ${rows.length} roster record(s)`,
            entity: "subject",
            entityId: subjectId
          }
        });
        return { rows };
      });
      if ("error" in result) return NextResponse.json({ error: result.error }, { status: result.status });
      for (const row of result.rows) {
        if (row.studentUserId) {
          try { await syncGoogleChatEnrollment(row.id, teacher.schoolId); }
          catch { /* Optional integration; roster import remains successful. */ }
        }
      }
      const rosterAndNames = await withSchoolSessionReadContextTransaction({
        id: teacher.id,
        schoolId: teacher.schoolId,
        role: "TEACHER",
        sessionVersion: teacher.sessionVersion,
        isDemo: teacher.isDemo
      }, async tx => {
        const updatedRoster = await tx.enrollment.findMany({
          where: { subject: { id: subjectId, teacherId: teacher.id, schoolId: teacher.schoolId } },
          select: { id: true, studentName: true, studentNumber: true }
        });
        const rosterNumbers = [...new Set(updatedRoster.flatMap(item =>
          item.studentNumber?.trim() ? [item.studentNumber.trim()] : []
        ))];
        const directoryNames = rosterNumbers.length ? await tx.studentDirectory.findMany({
          where: { schoolId: teacher.schoolId, studentNumber: { in: rosterNumbers, mode: "insensitive" } },
          select: { studentNumber: true, firstName: true, middleName: true, lastName: true }
        }) : [];
        return { updatedRoster, directoryNames };
      });
      const enrollmentOrder = sortRosterBySurname(rosterAndNames.updatedRoster, rosterAndNames.directoryNames).map(item => item.id);
      const displayEnrollments = addStudentDisplayNames(result.rows, rosterAndNames.directoryNames);
      return NextResponse.json({ count: result.rows.length, enrollments: displayEnrollments, enrollmentOrder }, { status: 201 });
    } catch (error) {
      if (error instanceof SchoolPrincipalContextError) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
      if (error && typeof error === "object" && "code" in error && error.code === "P2002") {
        return NextResponse.json({ error: "One or more student IDs are already enrolled in this class." }, { status: 409 });
      }
      throw error;
    }
  }
  const parsed = assessmentSchema.safeParse(input);
  if (!parsed.success) return NextResponse.json({ error: "Check assessment title, category and maximum score." }, { status: 400 });
  const isAttendance = parsed.data.title.toLocaleLowerCase().startsWith("attendance ·");
  if (isAttendance) {
    if (!parsed.data.attendanceType) return NextResponse.json({ error: "Choose Face-to-Face or Online for this attendance day." }, { status: 400 });
    const weekday = parsed.data.dueDate ? weekdayFromDate(parsed.data.dueDate.slice(0, 10)) : null;
    if (weekday === null) return NextResponse.json({ error: "Choose a valid date for this attendance day." }, { status: 400 });
  }

  try {
    const result = await withSchoolPrincipalContextTransaction({
      id: teacher.id,
      schoolId: teacher.schoolId,
      role: "TEACHER",
      sessionVersion: teacher.sessionVersion,
      isDemo: teacher.isDemo
    }, async tx => {
      await tx.$queryRaw`SELECT id FROM "Subject" WHERE id = ${subjectId} AND "teacherId" = ${teacher.id} AND "schoolId" = ${teacher.schoolId} FOR UPDATE`;
      const subject = await tx.subject.findFirst({
        where: { id: subjectId, teacherId: teacher.id, schoolId: teacher.schoolId },
        select: {
          id: true,
          gradeStatus: true,
          schedule: true,
          categories: { orderBy: { sortOrder: "asc" }, select: { id: true, parentId: true, name: true } },
          assessments: {
            select: { id: true, categoryId: true, title: true, weight: true, dueDate: true, sortOrder: true }
          },
          enrollments: { select: { id: true } }
        }
      });
      if (!subject) return { error: "Subject not found.", status: 404 as const };
      if (subject.gradeStatus !== "DRAFT") {
        return { error: "This class record is locked after grade submission. Recall it to Draft before adding assessments.", status: 409 as const };
      }
      const category = subject.categories.find(item => item.id === parsed.data.categoryId);
      if (!category) return { error: "Choose a category in this subject.", status: 400 as const };
      if (subject.categories.some(item => item.parentId === category.id)) {
        return { error: "Choose a leaf category for assessment items.", status: 400 as const };
      }
      if (isAttendance) {
        const weekday = parsed.data.dueDate ? weekdayFromDate(parsed.data.dueDate.slice(0, 10)) : null;
        if (weekday === null) return { error: "Choose a valid date for this attendance day.", status: 400 as const };
        if (!scheduleWeekdays(subject.schedule).length) {
          return { error: "Set the class schedule before adding attendance days.", status: 400 as const };
        }
        if (!category.name.toLocaleLowerCase().includes("attendance")) {
          return { error: "Choose a category whose name includes Attendance for attendance days.", status: 400 as const };
        }
        const matches = scheduleWeekdays(subject.schedule).includes(weekday);
        if (!matches && (parsed.data.scheduleOverrideReason || "").trim().length < 4) {
          return { error: "This date is outside the class schedule. Add a reason such as “Make-up class”.", status: 400 as const };
        }
        const duplicate = subject.assessments.some(item =>
          item.title.toLocaleLowerCase().startsWith("attendance ·") &&
          item.dueDate?.toISOString().slice(0, 10) === parsed.data.dueDate?.slice(0, 10)
        );
        if (duplicate) return { error: "An attendance day already exists for this date.", status: 409 as const };
      }
      const existingItems = subject.assessments.filter(item => item.categoryId === parsed.data.categoryId);
      if (mixesAssessmentWeights([...existingItems, parsed.data])) {
        return {
          error: "Match this category’s item weighting. Use weights for every assessment or leave all item weights blank.",
          status: 400 as const
        };
      }
      const created = await tx.assessment.create({
        data: {
          ...parsed.data,
          weight: parsed.data.weight ?? null,
          subjectId,
          sortOrder: Math.max(-1, ...existingItems.map(item => item.sortOrder)) + 1,
          dueDate: parsed.data.dueDate ? new Date(parsed.data.dueDate) : null,
          scheduleOverrideReason: parsed.data.scheduleOverrideReason || null,
          attendanceType: parsed.data.attendanceType || null
        }
      });
      if (isAttendance && subject.enrollments.length) {
        await tx.score.createMany({
          data: subject.enrollments.map(enrollment => ({
            enrollmentId: enrollment.id,
            assessmentId: created.id,
            points: null,
            remark: "PRESENT"
          }))
        });
      }
      await tx.auditEvent.create({
        data: { actorId: teacher.id, action: "created assessment", entity: "assessment", entityId: created.id }
      });
      return { assessment: created };
    });
    if ("error" in result) return NextResponse.json({ error: result.error }, { status: result.status });
    return NextResponse.json({ assessment: result.assessment }, { status: 201 });
  } catch (error) {
    if (error instanceof SchoolPrincipalContextError) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    throw error;
  }
}
