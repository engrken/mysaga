import { NextResponse } from "next/server";
import { z } from "zod";
import { requireRole } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { SAMPLE_GRADE_BANDS } from "@/lib/grades";
import { SCHOOL_PLAN_LIMITS } from "@/lib/plans";
import { provisionGoogleChatSpaceForSubject } from "@/lib/google-chat-provisioning";
import { isCrossOriginMutation } from "@/lib/request-origin";
import { readJsonBodyLimited, RequestBodyTooLargeError } from "@/lib/request-body";
import { SchoolPrincipalContextError, withSchoolPrincipalContextTransaction, withSchoolSessionReadContextTransaction } from "@/lib/tenant-context";

const MAX_SUBJECT_REQUEST_BYTES = 32 * 1024;
const schema = z.object({ classId: z.string().trim().max(40).optional().transform(value => value || null), code: z.string().trim().min(1).max(30), title: z.string().trim().min(2).max(160), term: z.string().trim().min(1).max(40), academicYear: z.string().trim().min(4).max(20), schedule: z.string().trim().max(4000).optional(), courseYear: z.string().trim().max(80).optional(), courseProgram: z.string().trim().max(120).optional(), yearLevel: z.string().trim().max(40).optional(), section: z.string().trim().max(40).optional() });

function mutationError(cause: unknown) {
  if (cause instanceof SchoolPrincipalContextError) {
    return NextResponse.json({ error: "Your school account is no longer active. Sign in again." }, { status: 401 });
  }
  throw cause;
}

async function boundedJson(request: Request) {
  try {
    return { body: await readJsonBodyLimited(request, MAX_SUBJECT_REQUEST_BYTES), status: 200 };
  } catch (cause) {
    return { body: null, status: cause instanceof RequestBodyTooLargeError ? 413 : 400 };
  }
}

export async function GET(request: Request) {
  const teacher = await requireRole("TEACHER");
  if (!teacher) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  try {
    const params = new URL(request.url).searchParams;
    const academicYear = params.get("academicYear")?.trim();
    const term = params.get("term")?.trim();
    const subjects = await withSchoolSessionReadContextTransaction({
      id: teacher.id, schoolId: teacher.schoolId, role: "TEACHER",
      sessionVersion: teacher.sessionVersion, isDemo: teacher.isDemo
    }, tx => tx.subject.findMany({
    where: { teacherId: teacher.id, schoolId: teacher.schoolId,
      ...(academicYear && /^\d{4}-\d{4}$/.test(academicYear) ? { academicYear } : {}),
      ...(term ? { term: term === "3rd Trimester" ? { in: ["3rd Trimester", "3rd Semester"] } : term } : {}) },
    orderBy: [{ academicYear: "desc" }, { code: "asc" }],
    include: { _count: { select: { enrollments: true } } }
    }));
    return NextResponse.json({ subjects });
  } catch (cause) {
    if (cause instanceof SchoolPrincipalContextError) return NextResponse.json({ error: "Your school account is no longer active. Sign in again." }, { status: 401 });
    throw cause;
  }
}

export async function POST(request: Request) {
  if (isCrossOriginMutation(request)) return NextResponse.json({ error: "Cross-origin class changes are not allowed." }, { status: 403 });
  const teacher = await requireRole("TEACHER");
  if (!teacher) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const bounded = await boundedJson(request);
  if (bounded.status !== 200) return NextResponse.json({ error: bounded.status === 413 ? "The subject request is too large." : "Complete the subject details." }, { status: bounded.status });
  const parsed = schema.safeParse(bounded.body);
  if (!parsed.success) return NextResponse.json({ error: "Complete the subject details." }, { status: 400 });

  try {
    const result = await withSchoolPrincipalContextTransaction({
      id: teacher.id, schoolId: teacher.schoolId, role: "TEACHER",
      sessionVersion: teacher.sessionVersion, isDemo: teacher.isDemo
    }, async tx => {
      if (parsed.data.classId && await tx.subject.findFirst({
        where: { schoolId: teacher.schoolId, classId: { equals: parsed.data.classId, mode: "insensitive" } },
        select: { id: true }
      })) return { kind: "duplicate-class-id" as const };

      const school = await tx.school.findUnique({ where: { id: teacher.schoolId }, select: { plan: true } });
      if (!school) return { kind: "missing-school" as const };
      const classCount = await tx.subject.count({ where: { schoolId: teacher.schoolId, academicYear: parsed.data.academicYear } });
      const classLimit = SCHOOL_PLAN_LIMITS[school.plan || "FREE"].classes;
      if (classCount >= classLimit) return { kind: "class-limit" as const, classLimit };

      const subject = await tx.subject.create({
        data: {
          ...parsed.data,
          term: parsed.data.term === "Trimester" ? "3rd Semester" : parsed.data.term,
          schoolId: teacher.schoolId,
          teacherId: teacher.id,
          gradeBands: { create: SAMPLE_GRADE_BANDS.map((band, sortOrder) => ({ ...band, sortOrder })) }
        }
      });
      await tx.auditEvent.create({ data: { actorId: teacher.id, action: "created", entity: "subject", entityId: subject.id } });
      return { kind: "created" as const, subject };
    });

    if (result.kind === "duplicate-class-id") return NextResponse.json({ error: "That Class ID is already used in this school." }, { status: 409 });
    if (result.kind === "missing-school") return NextResponse.json({ error: "School not found." }, { status: 404 });
    if (result.kind === "class-limit") return NextResponse.json({ error: `Your school plan allows ${result.classLimit} classes. Upgrade the school plan to add another class.` }, { status: 402 });

    let googleChatProvisioning: unknown;
    try {
      googleChatProvisioning = await provisionGoogleChatSpaceForSubject({
        schoolId: teacher.schoolId, teacherId: teacher.id, subjectId: result.subject.id
      });
    } catch {
      googleChatProvisioning = { provisioned: false, reason: "provider-unavailable" };
    }
    return NextResponse.json({ subject: result.subject, googleChatProvisioning }, { status: 201 });
  } catch (cause) {
    return mutationError(cause);
  }
}

const visibilitySchema = z.object({
  subjectIds: z.array(z.string().min(1).max(128)).min(1).max(200),
  isPublished: z.boolean()
});

export async function PATCH(request: Request) {
  if (isCrossOriginMutation(request)) return NextResponse.json({ error: "Cross-origin class changes are not allowed." }, { status: 403 });
  const teacher = await requireRole("TEACHER");
  if (!teacher) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const bounded = await boundedJson(request);
  if (bounded.status !== 200) return NextResponse.json({ error: bounded.status === 413 ? "The visibility request is too large." : "Select valid classes and a visibility setting." }, { status: bounded.status });
  const parsed = visibilitySchema.safeParse(bounded.body);
  if (!parsed.success) return NextResponse.json({ error: "Select valid classes and a visibility setting." }, { status: 400 });
  const ids = [...new Set(parsed.data.subjectIds)];

  try {
    const outcome = await withSchoolPrincipalContextTransaction({
      id: teacher.id, schoolId: teacher.schoolId, role: "TEACHER",
      sessionVersion: teacher.sessionVersion, isDemo: teacher.isDemo
    }, async tx => {
      const owned = await tx.subject.findMany({
        where: { id: { in: ids }, teacherId: teacher.id, schoolId: teacher.schoolId },
        select: { id: true, isPublished: true }
      });
      if (owned.length !== ids.length) return { kind: "forbidden" as const };
      const changed = owned.filter(subject => subject.isPublished !== parsed.data.isPublished).map(subject => subject.id);
      if (changed.length) {
        await tx.subject.updateMany({
          where: { id: { in: changed }, teacherId: teacher.id, schoolId: teacher.schoolId },
          data: { isPublished: parsed.data.isPublished }
        });
        await tx.auditEvent.createMany({
          data: changed.map(id => ({
            actorId: teacher.id, entity: "subject", entityId: id,
            action: parsed.data.isPublished ? "made student grades visible" : "hid student grades"
          }))
        });
      }
      return { kind: "updated" as const, updated: changed.length };
    });
    if (outcome.kind === "forbidden") return NextResponse.json({ error: "A selected class was not found or is not yours." }, { status: 403 });
    return NextResponse.json({ ok: true, updated: outcome.updated }, { headers: { "Cache-Control": "no-store" } });
  } catch (cause) {
    return mutationError(cause);
  }
}
