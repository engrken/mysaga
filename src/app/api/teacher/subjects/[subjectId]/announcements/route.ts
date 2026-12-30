import { NextResponse } from "next/server";
import { z } from "zod";
import { requireRole } from "@/lib/auth";
import { isCrossOriginMutation } from "@/lib/request-origin";
import { readJsonBodyLimited, RequestBodyTooLargeError } from "@/lib/request-body";
import { SchoolPrincipalContextError, withSchoolPrincipalContextTransaction, withSchoolSessionReadContextTransaction } from "@/lib/tenant-context";

type Context = { params: Promise<{ subjectId: string }> };
const MAX_SUBJECT_ANNOUNCEMENT_REQUEST_BYTES = 16 * 1024;
const dateSchema = z.iso.datetime({ offset: true }).nullable().optional();
const schema = z.object({
  title: z.string().trim().min(3).max(160),
  body: z.string().trim().min(1).max(12000),
  status: z.enum(["DRAFT", "PUBLISHED", "ARCHIVED"]).default("PUBLISHED"),
  isPinned: z.boolean().default(false),
  publishAt: dateSchema,
  expiresAt: dateSchema
});

function parseDates(input: z.infer<typeof schema>) {
  const publishAt = input.status === "DRAFT" ? null : input.publishAt ? new Date(input.publishAt) : new Date();
  const expiresAt = input.expiresAt ? new Date(input.expiresAt) : null;
  if (expiresAt && publishAt && expiresAt <= publishAt) return { error: "The expiration date must be later than the publish date." } as const;
  return { publishAt, expiresAt } as const;
}

export async function GET(_request: Request, context: Context) {
  const teacher = await requireRole("TEACHER");
  if (!teacher) return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  if (teacher.isDemo) return NextResponse.json({ error: "Announcements are unavailable in the read-only demo." }, { status: 403 });
  const { subjectId } = await context.params;
  try {
    const result = await withSchoolSessionReadContextTransaction({
      id: teacher.id, schoolId: teacher.schoolId, role: "TEACHER",
      sessionVersion: teacher.sessionVersion, isDemo: teacher.isDemo
    }, async tx => {
      const subject = await tx.subject.findFirst({
        where: { id: subjectId, schoolId: teacher.schoolId, teacherId: teacher.id },
        select: { id: true, _count: { select: { enrollments: true } } }
      });
      if (!subject) return null;
      const announcements = await tx.announcement.findMany({
        where: { schoolId: teacher.schoolId, subjectId, authorId: teacher.id },
        orderBy: [{ isPinned: "desc" }, { createdAt: "desc" }],
        include: { _count: { select: { reads: true } } }
      });
      return {
        announcements: announcements.map(({ _count, ...item }) => ({
          ...item, readCount: _count.reads, recipientCount: subject._count.enrollments
        }))
      };
    });
    if (!result) return NextResponse.json({ error: "Class not found." }, { status: 404 });
    return NextResponse.json(result, { headers: { "Cache-Control": "private, no-store" } });
  } catch (cause) {
    if (cause instanceof SchoolPrincipalContextError) return NextResponse.json({ error: "Your school session changed. Sign in again." }, { status: 401 });
    throw cause;
  }
}
export async function POST(request: Request, context: Context) {
  if (isCrossOriginMutation(request)) return NextResponse.json({ error: "Cross-origin announcement changes are not allowed." }, { status: 403 });
  const teacher = await requireRole("TEACHER");
  if (!teacher) return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  if (teacher.isDemo) return NextResponse.json({ error: "The public demo is read-only." }, { status: 403 });
  let rawBody: unknown;
  try {
    rawBody = await readJsonBodyLimited(request, MAX_SUBJECT_ANNOUNCEMENT_REQUEST_BYTES);
  } catch (cause) {
    const tooLarge = cause instanceof RequestBodyTooLargeError;
    return NextResponse.json({ error: tooLarge ? "The announcement request is too large." : "Enter a title and announcement message, then check the schedule and expiration dates." }, { status: tooLarge ? 413 : 400 });
  }
  const parsed = schema.safeParse(rawBody);
  if (!parsed.success) return NextResponse.json({ error: "Enter a title and announcement message, then check the schedule and expiration dates." }, { status: 400 });
  const { subjectId } = await context.params;
  const dates = parseDates(parsed.data);
  if ("error" in dates) return NextResponse.json({ error: dates.error }, { status: 400 });
  try {
    const result = await withSchoolPrincipalContextTransaction({
      id: teacher.id, schoolId: teacher.schoolId, role: "TEACHER",
      sessionVersion: teacher.sessionVersion, isDemo: teacher.isDemo
    }, async tx => {
      const subject = await tx.subject.findFirst({
        where: { id: subjectId, schoolId: teacher.schoolId, teacherId: teacher.id },
        select: { id: true }
      });
      if (!subject) return null;
      return tx.announcement.create({
        data: {
          schoolId: teacher.schoolId, subjectId, authorId: teacher.id,
          title: parsed.data.title, body: parsed.data.body, status: parsed.data.status,
          isPinned: parsed.data.isPinned, publishAt: dates.publishAt, expiresAt: dates.expiresAt
        }
      });
    });
    if (!result) return NextResponse.json({ error: "Class not found." }, { status: 404 });
    return NextResponse.json({ announcement: result }, { status: 201, headers: { "Cache-Control": "private, no-store" } });
  } catch (cause) {
    if (cause instanceof SchoolPrincipalContextError) return NextResponse.json({ error: "Your school session changed. Sign in again." }, { status: 401 });
    throw cause;
  }
}
