import { NextResponse } from "next/server";
import { z } from "zod";
import { requireRole } from "@/lib/auth";
import { prisma } from "@/lib/prisma";

export const dynamic = "force-dynamic";
const headers = { "Cache-Control": "private, no-store" };
type Context = { params: Promise<{ announcementId: string }> };
const schema = z.object({
  title: z.string().trim().min(3).max(160),
  body: z.string().trim().min(1).max(12000),
  status: z.enum(["DRAFT", "PUBLISHED", "ARCHIVED"]),
  isPinned: z.boolean(),
  publishAt: z.iso.datetime({ offset: true }).nullable().optional(),
  expiresAt: z.iso.datetime({ offset: true }).nullable().optional()
});

function allowed(user: { isDemo: boolean; isSchoolAdmin: boolean; canManageSchoolAnnouncements: boolean }) {
  return !user.isDemo && (user.isSchoolAdmin || user.canManageSchoolAnnouncements);
}

export async function PATCH(request: Request, context: Context) {
  const teacher = await requireRole("TEACHER");
  if (!teacher) return NextResponse.json({ error: "Unauthorized." }, { status: 401, headers });
  if (!allowed(teacher)) return NextResponse.json({ error: "You are not authorized to manage school-wide announcements." }, { status: 403, headers });
  const { announcementId } = await context.params;
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Check the announcement details and dates." }, { status: 400, headers });
  const existing = await prisma.announcement.findFirst({
    where: { id: announcementId, schoolId: teacher.schoolId, subjectId: null },
    select: { id: true, publishAt: true }
  });
  if (!existing) return NextResponse.json({ error: "School announcement not found." }, { status: 404, headers });
  const publishAt = parsed.data.status === "DRAFT" ? null :
    parsed.data.publishAt ? new Date(parsed.data.publishAt) :
    existing.publishAt ?? new Date();
  const expiresAt = parsed.data.expiresAt ? new Date(parsed.data.expiresAt) : null;
  if (expiresAt && publishAt && expiresAt <= publishAt) {
    return NextResponse.json({ error: "The expiration date must be later than the publish date." }, { status: 400, headers });
  }
  const announcement = await prisma.announcement.update({
    where: { id: announcementId },
    data: {
      title: parsed.data.title,
      body: parsed.data.body,
      status: parsed.data.status,
      isPinned: parsed.data.isPinned,
      publishAt,
      expiresAt
    }
  });
  return NextResponse.json({ announcement }, { headers });
}

export async function DELETE(_request: Request, context: Context) {
  const teacher = await requireRole("TEACHER");
  if (!teacher) return NextResponse.json({ error: "Unauthorized." }, { status: 401, headers });
  if (!allowed(teacher)) return NextResponse.json({ error: "You are not authorized to manage school-wide announcements." }, { status: 403, headers });
  const { announcementId } = await context.params;
  const result = await prisma.announcement.deleteMany({
    where: { id: announcementId, schoolId: teacher.schoolId, subjectId: null }
  });
  if (!result.count) return NextResponse.json({ error: "School announcement not found." }, { status: 404, headers });
  return NextResponse.json({ ok: true }, { headers });
}
