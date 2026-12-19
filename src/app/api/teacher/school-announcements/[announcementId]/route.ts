import { NextResponse } from "next/server";
import { z } from "zod";
import { requireRole } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { isCommunicationsUatEnabledForUser } from "@/lib/communications-uat";

type Context = { params: Promise<{ announcementId: string }> };
const headers = { "Cache-Control": "private, no-store" };
const dateSchema = z.iso.datetime({ offset: true }).nullable().optional();
const schema = z.object({
  title: z.string().trim().min(3).max(160),
  body: z.string().trim().min(1).max(12000),
  status: z.enum(["DRAFT", "PUBLISHED", "ARCHIVED"]),
  isPinned: z.boolean(),
  publishAt: dateSchema,
  expiresAt: dateSchema
});

function canManage(user: { id: string; isSchoolAdmin: boolean; isTenantManager: boolean }, authorId: string) {
  return user.isSchoolAdmin || user.isTenantManager || user.id === authorId;
}

export async function PATCH(request: Request, context: Context) {
  const teacher = await requireRole("TEACHER");
  if (!teacher) return NextResponse.json({ error: "Unauthorized." }, { status: 401, headers });
  if (!isCommunicationsUatEnabledForUser(teacher)) return NextResponse.json({ error: "Not found." }, { status: 404, headers });
  const { announcementId } = await context.params;
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Check the announcement title, message, status, and dates." }, { status: 400, headers });
  const existing = await prisma.schoolAnnouncement.findFirst({
    where: { id: announcementId, schoolId: teacher.schoolId },
    select: { id: true, authorId: true, publishAt: true }
  });
  if (!existing || !canManage(teacher, existing.authorId)) return NextResponse.json({ error: "Announcement not found." }, { status: 404, headers });
  const publishAt = parsed.data.status === "DRAFT" ? null : parsed.data.publishAt ? new Date(parsed.data.publishAt) : existing.publishAt ?? new Date();
  const expiresAt = parsed.data.expiresAt ? new Date(parsed.data.expiresAt) : null;
  if (expiresAt && publishAt && expiresAt <= publishAt) return NextResponse.json({ error: "The expiration date must be later than the publish date." }, { status: 400, headers });
  const announcement = await prisma.schoolAnnouncement.update({
    where: { id: announcementId },
    data: { title: parsed.data.title, body: parsed.data.body, status: parsed.data.status, isPinned: parsed.data.isPinned, publishAt, expiresAt },
    include: { author: { select: { id: true, fullName: true, role: true, isSchoolAdmin: true } } }
  });
  await prisma.auditEvent.create({
    data: { actorId: teacher.id, action: "updated school-wide announcement", entity: "school-announcement", entityId: announcementId }
  });
  return NextResponse.json({ announcement }, { headers });
}

export async function DELETE(_request: Request, context: Context) {
  const teacher = await requireRole("TEACHER");
  if (!teacher) return NextResponse.json({ error: "Unauthorized." }, { status: 401, headers });
  if (!isCommunicationsUatEnabledForUser(teacher)) return NextResponse.json({ error: "Not found." }, { status: 404, headers });
  const { announcementId } = await context.params;
  const existing = await prisma.schoolAnnouncement.findFirst({
    where: { id: announcementId, schoolId: teacher.schoolId },
    select: { id: true, authorId: true }
  });
  if (!existing || !canManage(teacher, existing.authorId)) return NextResponse.json({ error: "Announcement not found." }, { status: 404, headers });
  await prisma.$transaction([
    prisma.auditEvent.create({ data: { actorId: teacher.id, action: "deleted school-wide announcement", entity: "school-announcement", entityId: announcementId } }),
    prisma.schoolAnnouncement.delete({ where: { id: announcementId } })
  ]);
  return NextResponse.json({ ok: true }, { headers });
}
