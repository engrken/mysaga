import { ATTENDANCE_MARKS } from "@/lib/attendance";
import { NextResponse } from "next/server";
import { randomUUID } from "node:crypto";
import { Prisma } from "@/generated/prisma/client";
import { z } from "zod";
import { requireRole } from "@/lib/auth";
import { scheduleWeekdays, weekdayFromDate } from "@/lib/schedule-days";
import { addStudentDisplayNames, sortRosterBySurname } from "@/lib/student-name-sort";
import { isCrossOriginMutation } from "@/lib/request-origin";
import { readJsonBodyLimited, RequestBodyTooLargeError } from "@/lib/request-body";
import {
  SchoolPrincipalContextError,
  withSchoolPrincipalContextTransaction,
  withSchoolSessionReadContextTransaction
} from "@/lib/tenant-context";

type Context = { params: Promise<{ subjectId: string }> };

const sessionSchema = z.object({
  date: z.string().regex(/^\\d{4}-\\d{2}-\\d{2}$/),
  categoryId: z.string().min(1),
  attendanceType: z.enum(["FACE_TO_FACE", "ONLINE"]),
  reason: z.string().trim().max(120).optional()
});

const marksSchema = z.object({
  changes: z.array(z.object({
    enrollmentId: z.string().min(1),
    assessmentId: z.string().min(1),
    remark: z.enum(ATTENDANCE_MARKS).nullable()
  })).min(1).max(50)
});

const SESSION_BODY_LIMIT = 4 * 1024;
const MARKS_BODY_LIMIT = 16 * 1024;

function unauthorized() {
  return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
}

async function readMutationBody(request: Request, maxBytes: number) {
  try {
    return { body: await readJsonBodyLimited(request, maxBytes), response: null };
  } catch (cause) {
    const tooLarge = cause instanceof RequestBodyTooLargeError;
    return {
      body: null,
      response: NextResponse.json(
        { error: tooLarge ? "The attendance request is too large." : "Invalid attendance request." },
        { status: tooLarge ? 413 : 400 }
      )
    };
  }
}

/**
 * Lightweight attendance workspace: avoid fetching every assessment score,
 * grade history, and calculating every final grade just to open attendance.
 * All reads, including directory-name enrichment, share one generation-bound
 * school-session transaction.
 */
export async function GET(_request: Request, context: Context) {
  const teacher = await requireRole("TEACHER");
  if (!teacher) return unauthorized();
  const { subjectId } = await context.params;

  try {
    const result = await withSchoolSessionReadContextTransaction({
      id: teacher.id,
      schoolId: teacher.schoolId,
      role: "TEACHER",
      sessionVersion: teacher.sessionVersion,
      isDemo: teacher.isDemo
    }, async tx => {
      const subject = await tx.subject.findFirst({
        where: { id: subjectId, teacherId: teacher.id, schoolId: teacher.schoolId },
        select: {
          id: true, schoolId: true, teacherId: true, code: true, classId: true,
          title: true, term: true, academicYear: true, schedule: true, courseYear: true,
          isPublished: true, gradeStatus: true, submittedAt: true, verifiedAt: true,
          categories: {
            orderBy: { sortOrder: "asc" },
            select: { id: true, parentId: true, name: true, weight: true, conversionBase: true, sortOrder: true }
          },
          gradeBands: { select: { id: true, minPercent: true, finalGrade: true, remarks: true, sortOrder: true } },
          assessments: {
            where: { title: { startsWith: "Attendance ·" } },
            orderBy: { createdAt: "asc" },
            select: { id: true, categoryId: true, title: true, maxScore: true, weight: true,
              dueDate: true, scheduleOverrideReason: true, attendanceType: true }
          },
          enrollments: {
            orderBy: { studentName: "asc" },
            select: {
              id: true, studentName: true, studentNumber: true, studentUserId: true,
              remarks: true, finalGradeOverride: true,
              scores: {
                where: { assessment: { subjectId, title: { startsWith: "Attendance ·" } } },
                select: { assessmentId: true, points: true, remark: true }
              }
            }
          }
        }
      });
      if (!subject) return null;
      const studentNumbers = [...new Set(subject.enrollments.flatMap(enrollment =>
        enrollment.studentNumber?.trim() ? [enrollment.studentNumber.trim()] : []
      ))];
      const directoryNames = studentNumbers.length ? await tx.studentDirectory.findMany({
        where: { schoolId: subject.schoolId, studentNumber: { in: studentNumbers, mode: "insensitive" } },
        select: { studentNumber: true, firstName: true, middleName: true, lastName: true }
      }) : [];
      return {
        subject: {
          ...subject,
          enrollments: addStudentDisplayNames(sortRosterBySurname(subject.enrollments, directoryNames), directoryNames)
            .map(enrollment => ({ ...enrollment, finalPercent: null }))
        }
      };
    });
    if (!result) return NextResponse.json({ error: "Class not found." }, { status: 404 });
    return NextResponse.json(result, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    if (error instanceof SchoolPrincipalContextError) return unauthorized();
    throw error;
  }
}

/**
 * Fast path for adding a meeting. The subject/category/schedule checks, row
 * lock, assessment/score creation and audit event share one signed principal
 * transaction, so a revoked session or grade-state transition cannot race it.
 */
export async function POST(request: Request, context: Context) {
  if (isCrossOriginMutation(request)) {
    return NextResponse.json({ error: "Cross-origin request rejected." }, { status: 403 });
  }
  const teacher = await requireRole("TEACHER");
  if (!teacher) return unauthorized();
  const parsedBody = await readMutationBody(request, SESSION_BODY_LIMIT);
  if (parsedBody.response) return parsedBody.response;
  const parsed = sessionSchema.safeParse(parsedBody.body);
  if (!parsed.success) return NextResponse.json({ error: "Choose a valid attendance date and type." }, { status: 400 });

  const { subjectId } = await context.params;
  const { date, categoryId, attendanceType } = parsed.data;
  const meetingDate = new Date(\`\${date}T00:00:00.000Z\`);
  if (!Number.isFinite(meetingDate.getTime()) || meetingDate.toISOString().slice(0, 10) !== date) {
    return NextResponse.json({ error: "Choose a valid class date." }, { status: 400 });
  }

  try {
    const result = await withSchoolPrincipalContextTransaction({
      id: teacher.id,
      schoolId: teacher.schoolId,
      role: "TEACHER",
      sessionVersion: teacher.sessionVersion,
      isDemo: teacher.isDemo
    }, async tx => {
      const subject = await tx.subject.findFirst({
        where: { id: subjectId, teacherId: teacher.id, schoolId: teacher.schoolId },
        select: {
          gradeStatus: true, schedule: true,
          categories: { select: { id: true, name: true, parentId: true } },
          assessments: {
            where: { OR: [
              { title: { startsWith: "Attendance ·" }, dueDate: meetingDate },
              { categoryId }
            ] },
            select: { id: true, categoryId: true, weight: true, title: true, dueDate: true, sortOrder: true }
          },
          enrollments: { select: { id: true } }
        }
      });
      if (!subject) return { error: "Class not found.", status: 404 as const };
      if (subject.gradeStatus !== "DRAFT") {
        return { error: "Recall this submitted grade record to Draft before recording attendance.", status: 409 as const };
      }

      const category = subject.categories.find(item => item.id === categoryId);
      if (!category || !category.name.toLocaleLowerCase().includes("attendance") ||
          subject.categories.some(item => item.parentId === categoryId)) {
        return { error: "Choose an Attendance leaf category.", status: 400 as const };
      }
      const weekday = weekdayFromDate(date);
      const scheduledDays = scheduleWeekdays(subject.schedule);
      if (weekday === null || !scheduledDays.length) {
        return { error: "Set a valid class schedule before adding attendance.", status: 400 as const };
      }
      const reason = parsed.data.reason || null;
      if (!scheduledDays.includes(weekday) && (!reason || reason.length < 4)) {
        return { error: "A make-up class reason is required outside scheduled days.", status: 400 as const };
      }
      if (subject.assessments.some(item =>
        item.title.toLocaleLowerCase().startsWith("attendance ·") &&
        item.dueDate?.toISOString().slice(0, 10) === date
      )) {
        return { error: "An attendance day already exists for this date.", status: 409 as const };
      }
      if (subject.assessments.some(item => item.categoryId === categoryId && item.weight !== null)) {
        return {
          error: "This category uses individual item weights. Configure the attendance category before adding a meeting.",
          status: 400 as const
        };
      }

      await tx.$queryRaw\`SELECT id FROM "Subject" WHERE id = \${subjectId} AND "teacherId" = \${teacher.id} AND "schoolId" = \${teacher.schoolId} FOR UPDATE\`;
      const currentSubject = await tx.subject.findFirst({
        where: { id: subjectId, teacherId: teacher.id, schoolId: teacher.schoolId },
        select: { gradeStatus: true }
      });
      if (!currentSubject || currentSubject.gradeStatus !== "DRAFT") {
        return {
          error: "The class grade record was submitted before the attendance day could be created. Recall it to Draft before editing attendance.",
          status: 409 as const
        };
      }

      const assessment = await tx.assessment.create({
        data: {
          subjectId, categoryId, title: \`Attendance · \${date}\`, maxScore: 1, weight: null,
          dueDate: meetingDate, scheduleOverrideReason: reason, attendanceType,
          sortOrder: Math.max(-1, ...subject.assessments.filter(item => item.categoryId === categoryId).map(item => item.sortOrder)) + 1
        }
      });
      if (subject.enrollments.length) {
        await tx.score.createMany({
          data: subject.enrollments.map(enrollment => ({
            enrollmentId: enrollment.id, assessmentId: assessment.id, points: null, remark: "PRESENT"
          }))
        });
      }
      await tx.auditEvent.create({
        data: { actorId: teacher.id, action: "created attendance day", entity: "assessment", entityId: assessment.id }
      });
      return { assessment };
    });

    if ("error" in result) return NextResponse.json({ error: result.error }, { status: result.status });
    return NextResponse.json({ assessment: result.assessment }, { status: 201 });
  } catch (error) {
    if (error instanceof SchoolPrincipalContextError) return unauthorized();
    throw error;
  }
}

/**
 * Save a small batch of attendance marks in one HTTP request and one
 * transaction. Every selected enrollment and attendance assessment is checked
 * under the same generation-bound principal lock as the parameterized upsert.
 */
export async function PUT(request: Request, context: Context) {
  if (isCrossOriginMutation(request)) {
    return NextResponse.json({ error: "Cross-origin request rejected." }, { status: 403 });
  }
  const teacher = await requireRole("TEACHER");
  if (!teacher) return unauthorized();
  const parsedBody = await readMutationBody(request, MARKS_BODY_LIMIT);
  if (parsedBody.response) return parsedBody.response;
  const parsed = marksSchema.safeParse(parsedBody.body);
  if (!parsed.success) return NextResponse.json({ error: "Invalid attendance changes." }, { status: 400 });

  const { subjectId } = await context.params;
  const changes = parsed.data.changes;
  const keys = changes.map(change => \`\${change.enrollmentId}:\${change.assessmentId}\`);
  if (new Set(keys).size !== keys.length) {
    return NextResponse.json({ error: "Duplicate attendance entries in a batch." }, { status: 400 });
  }
  const enrollmentIds = [...new Set(changes.map(change => change.enrollmentId))];
  const assessmentIds = [...new Set(changes.map(change => change.assessmentId))];

  try {
    const result = await withSchoolPrincipalContextTransaction({
      id: teacher.id,
      schoolId: teacher.schoolId,
      role: "TEACHER",
      sessionVersion: teacher.sessionVersion,
      isDemo: teacher.isDemo
    }, async tx => {
      const subject = await tx.subject.findFirst({
        where: { id: subjectId, teacherId: teacher.id, schoolId: teacher.schoolId },
        select: {
          gradeStatus: true,
          enrollments: { where: { id: { in: enrollmentIds } }, select: { id: true } },
          assessments: {
            where: { id: { in: assessmentIds }, title: { startsWith: "Attendance ·" } },
            select: { id: true }
          }
        }
      });
      if (!subject) return { error: "Class not found.", status: 404 as const };
      if (subject.gradeStatus !== "DRAFT") {
        return { error: "Recall this submitted grade record to Draft before editing attendance.", status: 409 as const };
      }
      if (subject.enrollments.length !== enrollmentIds.length || subject.assessments.length !== assessmentIds.length) {
        return { error: "One or more attendance cells do not belong to this class.", status: 400 as const };
      }

      // Serialize this batch against grade finalization and all other score writes.
      await tx.$queryRaw\`SELECT id FROM "Subject" WHERE id = \${subjectId} AND "teacherId" = \${teacher.id} AND "schoolId" = \${teacher.schoolId} FOR UPDATE\`;
      const currentSubject = await tx.subject.findFirst({
        where: { id: subjectId, teacherId: teacher.id, schoolId: teacher.schoolId },
        select: { gradeStatus: true }
      });
      if (!currentSubject || currentSubject.gradeStatus !== "DRAFT") {
        return {
          error: "The class grade record was submitted before attendance changes could be saved. Recall it to Draft before editing attendance.",
          status: 409 as const
        };
      }

      // Keep one parameterized SQL upsert for the batch; do not fan out one
      // Prisma write per student.
      const values = changes.map(change =>
        Prisma.sql\`(\${randomUUID()}, \${change.enrollmentId}, \${change.assessmentId}, NULL, \${change.remark}, CURRENT_TIMESTAMP)\`
      );
      await tx.$executeRaw(Prisma.sql\`
        INSERT INTO "Score" ("id", "enrollmentId", "assessmentId", "points", "remark", "updatedAt")
        VALUES \${Prisma.join(values)}
        ON CONFLICT ("enrollmentId", "assessmentId") DO UPDATE SET
          "points" = NULL,
          "remark" = EXCLUDED."remark",
          "updatedAt" = CURRENT_TIMESTAMP
      \`);
      await tx.auditEvent.createMany({
        data: changes.map(change => ({
          actorId: teacher.id,
          action: \`updated attendance \${change.remark || "NOT_MARKED"}\`,
          entity: "score",
          entityId: \`\${change.enrollmentId}:\${change.assessmentId}\`
        }))
      });
      return { ok: true as const };
    });

    if ("error" in result) return NextResponse.json({ error: result.error }, { status: result.status });
    return NextResponse.json({ ok: true, saved: changes.length });
  } catch (error) {
    if (error instanceof SchoolPrincipalContextError) return unauthorized();
    throw error;
  }
}
