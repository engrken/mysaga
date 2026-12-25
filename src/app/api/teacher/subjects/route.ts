import { NextResponse } from "next/server";
import { z } from "zod";
import { requireRole } from "@/lib/auth";
import type { Prisma } from "@/generated/prisma/client";
import { Prisma } from "@/generated/prisma/client";
import { SchoolPrincipalContextError, withSchoolContextTransaction, withSchoolPrincipalContextTransaction } from "@/lib/tenant-context";
import { SAMPLE_GRADE_BANDS } from "@/lib/grades";
import { SchoolPrincipalContextError, withSchoolContextTransaction, withSchoolPrincipalContextTransaction } from "@/lib/tenant-context";
import { SCHOOL_PLAN_LIMITS } from "@/lib/plans";
import { provisionGoogleChatSpaceForSubject } from "@/lib/google-chat-provisioning";

function withTeacherSchoolTransaction<TResult>(
  teacher: { id: string; schoolId: string; isDemo: boolean },
  operation: (transaction: Prisma.TransactionClient) => Promise<TResult>
): Promise<TResult> {
  return teacher.isDemo
    ? withSchoolContextTransaction(teacher.schoolId, operation)
    : withSchoolPrincipalContextTransaction({
        id: teacher.id,
        schoolId: teacher.schoolId,
        role: "TEACHER",
        isDemo: teacher.isDemo
      }, operation);
}

const schema = z.object({ classId: z.string().trim().max(40).optional().transform(value => value || null), code: z.string().trim().min(1).max(30), title: z.string().trim().min(2).max(160), term: z.string().trim().min(1).max(40), academicYear: z.string().trim().min(4).max(20), schedule: z.string().trim().max(4000).optional(), courseYear: z.string().trim().max(80).optional(), courseProgram: z.string().trim().max(120).optional(), yearLevel: z.string().trim().max(40).optional(), section: z.string().trim().max(40).optional() });
export async function GET(request: Request) {
  const teacher = await requireRole("TEACHER");
  if (!teacher) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const params = new URL(request.url).searchParams;
  const academicYear = params.get("academicYear")?.trim();
  const term = params.get("term")?.trim();

  const operation = (tx: Prisma.TransactionClient) => tx.subject.findMany({
    where: {
      teacherId: teacher.id,
      schoolId: teacher.schoolId,
      ...(academicYear && /^\\d{4}-\\d{4}$/.test(academicYear) ? { academicYear } : {}),
      ...(term ? { term: term === "3rd Trimester" ? { in: ["3rd Trimester", "3rd Semester"] } : term } : {})
    },
    orderBy: [{ academicYear: "desc" }, { code: "asc" }],
    include: { _count: { select: { enrollments: true } } }
  });

  try {
    const subjects = await (teacher.isDemo
      ? withSchoolContextTransaction(teacher.schoolId, operation)
      : withSchoolPrincipalContextTransaction({
          id: teacher.id,
          schoolId: teacher.schoolId,
          role: "TEACHER",
          isDemo: teacher.isDemo
        }, operation));
    return NextResponse.json({ subjects });
  } catch (cause) {
    if (cause instanceof SchoolPrincipalContextError) {
      return NextResponse.json({ error: "Your teacher access is no longer active." }, { status: 403 });
    }
    throw cause;
  }
}
export async function POST(request: Request) {
  const teacher = await requireRole("TEACHER");
  if (!teacher) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const parsed = schema.safeParse(await request.json());
  if (!parsed.success) return NextResponse.json({ error: "Complete the subject details." }, { status: 400 });

  try {
    const result = await withTeacherSchoolTransaction(teacher, async tx => {
      if (parsed.data.classId && await tx.subject.findFirst({
        where: { schoolId: teacher.schoolId, classId: { equals: parsed.data.classId, mode: "insensitive" } },
        select: { id: true }
      })) return { kind: "class-id-taken" as const };

      const school = await tx.school.findUnique({ where: { id: teacher.schoolId }, select: { plan: true } });
      const classCount = await tx.subject.count({
        where: { schoolId: teacher.schoolId, academicYear: parsed.data.academicYear }
      });
      const classLimit = SCHOOL_PLAN_LIMITS[school?.plan || "FREE"].classes;
      if (classCount >= classLimit) return { kind: "plan-limit" as const, classLimit };

      const subject = await tx.subject.create({
        data: {
          ...parsed.data,
          term: parsed.data.term === "Trimester" ? "3rd Semester" : parsed.data.term,
          schoolId: teacher.schoolId,
          teacherId: teacher.id,
          gradeBands: { create: SAMPLE_GRADE_BANDS.map((band, sortOrder) => ({ ...band, sortOrder })) }
        }
      });
      await tx.auditEvent.create({
        data: { actorId: teacher.id, action: "created", entity: "subject", entityId: subject.id }
      });
      return { kind: "created" as const, subject };
    });

    if (result.kind === "class-id-taken") {
      return NextResponse.json({ error: "That Class ID is already used in this school." }, { status: 409 });
    }
    if (result.kind === "plan-limit") {
      return NextResponse.json({
        error: `Your school plan allows ${result.classLimit} classes. Upgrade the school plan to add another class.`
      }, { status: 402 });
    }

    let googleChatProvisioning: unknown;
    try {
      googleChatProvisioning = await provisionGoogleChatSpaceForSubject({
        schoolId: teacher.schoolId, teacherId: teacher.id, subjectId: result.subject.id
      });
    } catch {
      // Google Chat is optional. A provider outage never rolls back SAGA class creation.
      googleChatProvisioning = { provisioned: false, reason: "provider-unavailable" };
    }
    return NextResponse.json({ subject: result.subject, googleChatProvisioning }, { status: 201 });
  } catch (cause) {
    if (cause instanceof SchoolPrincipalContextError) {
      return NextResponse.json({ error: "Your teacher access is no longer active." }, { status: 403 });
    }
    throw cause;
  }
}


const visibilitySchema = z.object({
  subjectIds: z.array(z.string().min(1)).min(1).max(200),
  isPublished: z.boolean()
});

export async function PATCH(request: Request) {
  const teacher = await requireRole("TEACHER");
  if (!teacher) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const parsed = visibilitySchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Select valid classes and a visibility setting." }, { status: 400 });
  const ids = [...new Set(parsed.data.subjectIds)];

  try {
    const result = await withTeacherSchoolTransaction(teacher, async tx => {
      const owned = await tx.subject.findMany({
        where: { id: { in: ids }, teacherId: teacher.id, schoolId: teacher.schoolId },
        select: { id: true, isPublished: true }
      });
      if (owned.length !== ids.length) return { kind: "not-owned" as const };

      const changed = owned.filter(subject => subject.isPublished !== parsed.data.isPublished).map(subject => subject.id);
      if (changed.length) {
        await tx.subject.updateMany({
          where: { id: { in: changed }, teacherId: teacher.id, schoolId: teacher.schoolId },
          data: { isPublished: parsed.data.isPublished }
        });
        await tx.auditEvent.createMany({
          data: changed.map(id => ({
            actorId: teacher.id,
            entity: "subject",
            entityId: id,
            action: parsed.data.isPublished ? "made student grades visible" : "hid student grades"
          }))
        });
      }
      return { kind: "updated" as const, count: changed.length };
    });
    if (result.kind === "not-owned") {
      return NextResponse.json({ error: "A selected class was not found or is not yours." }, { status: 403 });
    }
    return NextResponse.json({ ok: true, updated: result.count }, { headers: { "Cache-Control": "no-store" } });
  } catch (cause) {
    if (cause instanceof SchoolPrincipalContextError) {
      return NextResponse.json({ error: "Your teacher access is no longer active." }, { status: 403 });
    }
    throw cause;
  }
}
