import { NextResponse } from "next/server";
import { z } from "zod";
import { requireRole } from "@/lib/auth";
import { SchoolPrincipalContextError, withSchoolPrincipalContextTransaction } from "@/lib/tenant-context";

type Context = { params: Promise<{ announcementId: string }> };
const dateSchema = z.iso.datetime({ offset: true }).nullable().optional();
const schema = z.object({
  title: z.string().trim().min(3).max(160),
  body: z.string().trim().min(1).max(12000),
  status: z.enum(["DRAFT", "PUBLISHED", "ARCHIVED"]),
  isPinned: z.boolean(),
  publishAt: dateSchema,
  expiresAt: dateSchema
});

export async function PATCH(request: Request, context: Context) {
  const teacher = await requireRole("TEACHER");
  if (!teacher) return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  if (teacher.isDemo) return NextResponse.json({ error: "The public demo is read-only." }, { status: 403 });
  const { announcementId } = await context.params;
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Check the announcement details and publication dates." }, { status: 400 });

  const principal = { id: teacher.id, schoolId: teacher.schoolId, role: "TEACHER" as const, isDemo: teacher.isDemo };
  try {
    const announcement = await withSchoolPrincipalContextTransaction(principal, async tx => {
      const where = {
        id: announcementId,
        schoolId: teacher.schoolId,
        authorId: teacher.id,
        subject: { schoolId: teacher.schoolId, teacherId: teacher.id }
      };
      const existing = await tx.announcement.findFirst({
        where,
        select: { id: true, publishAt: true }
      });
      if (!existing) return null;

      const publishAt = parsed.data.status === "DRAFT"
        ? null
        : parsed.data.publishAt ? new Date(parsed.data.publishAt) : existing.publishAt ?? new Date();
      const expiresAt = parsed.data.expiresAt ? new Date(parsed.data.expiresAt) : null;
      if (expiresAt && publishAt && expiresAt <= publishAt) {
        return { invalidDates: true as const };
      }

      const updated = await tx.announcement.updateMany({
        where,
        data: {
          title: parsed.data.title,
          body: parsed.data.body,
          status: parsed.data.status,
          isPinned: parsed.data.isPinned,
          publishAt,
          expiresAt
        }
      });
      if (updated.count !== 1) return null;
      return tx.announcement.findFirst({ where });
    });
    if (!announcement) return NextResponse.json({ error: "Announcement not found." }, { status: 404 });
    if ("invalidDates" in announcement) {
      return NextResponse.json({ error: "The expiration date must be later than the publish date." }, { status: 400 });
    }
    return NextResponse.json({ announcement }, { headers: { "Cache-Control": "private, no-store" } });
  } catch (cause) {
    if (cause instanceof SchoolPrincipalContextError) {
      return NextResponse.json({ error: "Your school access is no longer active. Sign in again." }, { status: 401 });
    }
    throw cause;
  }
}

export async function DELETE(_request: Request, context: Context) {
  const teacher = await requireRole("TEACHER");
  if (!teacher) return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  if (teacher.isDemo) return NextResponse.json({ error: "The public demo is read-only." }, { status: 403 });
  const { announcementId } = await context.params;
  const principal = { id: teacher.id, schoolId: teacher.schoolId, role: "TEACHER" as const, isDemo: teacher.isDemo };

  try {
    const deleted = await withSchoolPrincipalContextTransaction(principal, async tx => {
      const result = await tx.announcement.deleteMany({
        where: {
          id: announcementId,
          schoolId: teacher.schoolId,
          authorId: teacher.id,
          subject: { schoolId: teacher.schoolId, teacherId: teacher.id }
        }
      });
      return result.count === 1;
    });
    if (!deleted) return NextResponse.json({ error: "Announcement not found." }, { status: 404 });
    return NextResponse.json({ ok: true }, { headers: { "Cache-Control": "private, no-store" } });
  } catch (cause) {
    if (cause instanceof SchoolPrincipalContextError) {
      return NextResponse.json({ error: "Your school access is no longer active. Sign in again." }, { status: 401 });
    }
    throw cause;
  }
}
