import { NextResponse } from "next/server";
import { z } from "zod";
import { requireRole } from "@/lib/auth";
import { SAMPLE_GRADE_BANDS } from "@/lib/grades";
import { SCHOOL_PLAN_LIMITS } from "@/lib/plans";
import { provisionGoogleChatSpaceForSubject } from "@/lib/google-chat-provisioning";
import {
  SchoolPrincipalContextError,
  withSchoolPrincipalContextTransaction
} from "@/lib/tenant-context";

const schema = z.object({
  classId: z.string().trim().max(40).optional().transform(value => value || null),
  code: z.string().trim().min(1).max(30),
  title: z.string().trim().min(2).max(160),
  term: z.string().trim().min(1).max(40),
  academicYear: z.string().trim().min(4).max(20),
  schedule: z.string().trim().max(4000).optional(),
  courseYear: z.string().trim().max(80).optional(),
  courseProgram: z.string().trim().max(120).optional(),
  yearLevel: z.string().trim().max(40).optional(),
  section: z.string().trim().max(40).optional()
});

const visibilitySchema = z.object({
  subjectIds: z.array(z.string().min(1)).min(1).max(200),
  isPublished: z.boolean()
});

function principalForTeacher(teacher: {
  id: string;
  schoolId: string;
  sessionVersion?: number;
  isDemo?: boolean;
}) {
  return {
    id: teacher.id,
    schoolId: teacher.schoolId,
    role: "TEACHER" as const,
    sessionVersion: teacher.sessionVersion,
    isDemo: Boolean(teacher.isDemo)
  };
}

function authFailure() {
  return NextResponse.json({ error: "Your school account or session changed. Sign in again." }, { status: 401 });
}

export async function GET(request: Request) {
  const teacher = await requireRole("TEACHER");
  if (!teacher) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const params = new URL(request.url).searchParams;
  const academicYear = params.get("academicYear")?.trim();
  const term = params.get("term")?.trim();

  try {
    const subjects = await withSchoolPrincipalContextTransaction(principalForTeacher(teacher), transaction =>
      transaction.subject.findMany({
        where: {
          teacherId: teacher.id,
          schoolId: teacher.schoolId,
          ...(academicYear && /^\d{4}-\d{4}$/.test(academicYear) ? { academicYear } : {}),
          ...(term ? { term: term === "3rd Trimester" ? { in: ["3rd Trimester", "3rd Semester"] } : term } : {})
        },
        orderBy: [{ academicYear: "desc" }, { code: "asc" }],
        include: { _count: { select: { enrollments: true } } }
      })
    );
    return NextResponse.json({ subjects }, { headers: { "Cache-Control": "private, no-store" } });
  } catch (cause) {
    if (cause instanceof SchoolPrincipalContextError) return authFailure();
    throw cause;
  }
}

export async function POST(request: Request) {
  const teacher = await requireRole("TEACHER");
  if (!teacher) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Complete the subject details." }, { status: 400 });

  try {
    const result = await withSchoolPrincipalContextTransaction(principalForTeacher(teacher), async transaction => {
      if (parsed.data.classId) {
        const existing = await transaction.subject.findFirst({
          where: {
            schoolId: teacher.schoolId,
            classId: { equals: parsed.data.classId, mode: "insensitive" }
          },
          select: { id: true }
        });
        if (existing) return { kind: "duplicate-class-id" as const };
      }

      const school = await transaction.school.findUnique({
        where: { id: teacher.schoolId },
        select: { plan: true }
      });
      const classCount = await transaction.subject.count({
        where: { schoolId: teacher.schoolId, academicYear: parsed.data.academicYear }
      });
      const classLimit = SCHOOL_PLAN_LIMITS[school?.plan || "FREE"].classes;
      if (classCount >= classLimit) return { kind: "class-limit" as const, classLimit };

      const subject = await transaction.subject.create({
        data: {
          ...parsed.data,
          term: parsed.data.term === "Trimester" ? "3rd Semester" : parsed.data.term,
          schoolId: teacher.schoolId,
          teacherId: teacher.id,
          gradeBands: {
            create: SAMPLE_GRADE_BANDS.map((band, sortOrder) => ({ ...band, sortOrder }))
          }
        }
      });
      await transaction.auditEvent.create({
        data: { actorId: teacher.id, action: "created", entity: "subject", entityId: subject.id }
      });
      return { kind: "created" as const, subject };
    });

    if (result.kind === "duplicate-class-id") {
      return NextResponse.json({ error: "That Class ID is already used in this school." }, { status: 409 });
    }
    if (result.kind === "class-limit") {
      return NextResponse.json({
        error: `Your school plan allows ${result.classLimit} classes. Upgrade the school plan to add another class.`
      }, { status: 402 });
    }

    let googleChatProvisioning: unknown;
    try {
      // Provider work is deliberately outside the committed database transaction.
      googleChatProvisioning = await provisionGoogleChatSpaceForSubject({
        schoolId: teacher.schoolId,
        teacherId: teacher.id,
        subjectId: result.subject.id
      });
    } catch {
      googleChatProvisioning = { provisioned: false, reason: "provider-unavailable" };
    }
    return NextResponse.json({ subject: result.subject, googleChatProvisioning }, { status: 201 });
  } catch (cause) {
    if (cause instanceof SchoolPrincipalContextError) return authFailure();
    throw cause;
  }
}

export async function PATCH(request: Request) {
  const teacher = await requireRole("TEACHER");
  if (!teacher) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const parsed = visibilitySchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Select valid classes and a visibility setting." }, { status: 400 });
  const ids = [...new Set(parsed.data.subjectIds)];

  try {
    const result = await withSchoolPrincipalContextTransaction(principalForTeacher(teacher), async transaction => {
      const owned = await transaction.subject.findMany({
        where: { id: { in: ids }, teacherId: teacher.id, schoolId: teacher.schoolId },
        select: { id: true, isPublished: true }
      });
      if (owned.length !== ids.length) return { kind: "not-owned" as const };

      const changed = owned
        .filter(subject => subject.isPublished !== parsed.data.isPublished)
        .map(subject => subject.id);
      if (changed.length) {
        await transaction.subject.updateMany({
          where: { id: { in: changed }, teacherId: teacher.id, schoolId: teacher.schoolId },
          data: { isPublished: parsed.data.isPublished }
        });
        await transaction.auditEvent.createMany({
          data: changed.map(id => ({
            actorId: teacher.id,
            entity: "subject",
            entityId: id,
            action: parsed.data.isPublished ? "made student grades visible" : "hid student grades"
          }))
        });
      }
      return { kind: "updated" as const, updated: changed.length };
    });
    if (result.kind === "not-owned") {
      return NextResponse.json({ error: "A selected class was not found or is not yours." }, { status: 403 });
    }
    return NextResponse.json({ ok: true, updated: result.updated }, { headers: { "Cache-Control": "no-store" } });
  } catch (cause) {
    if (cause instanceof SchoolPrincipalContextError) return authFailure();
    throw cause;
  }
}
