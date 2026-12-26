import { NextResponse } from "next/server";
import { z } from "zod";
import type { Prisma } from "@/generated/prisma/client";
import { requireRole } from "@/lib/auth";
import { SchoolPrincipalContextError, withSchoolPrincipalContextTransaction } from "@/lib/tenant-context";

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

async function findManagerScope(tx: Prisma.TransactionClient, teacher: {
  id: string; schoolId: string; isSchoolAdmin: boolean; isTenantManager: boolean;
}) {
  const account = await tx.user.findFirst({
    where: { id: teacher.id, schoolId: teacher.schoolId, role: "TEACHER", disabledAt: null },
    select: { isSchoolAdmin: true }
  });
  if (!account) return null;
  return { id: teacher.id, isSchoolAdmin: account.isSchoolAdmin, isTenantManager: teacher.isTenantManager };
}

export async function PATCH(request: Request, context: Context) {
  const teacher = await requireRole("TEACHER");
  if (!teacher || teacher.isDemo) return NextResponse.json({ error: "Unauthorized." }, { status: 401, headers });
  const { announcementId } = await context.params;
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Check the announcement title, message, status, and dates." }, { status: 400, headers });
  const principal = { id: teacher.id, schoolId: teacher.schoolId, role: "TEACHER" as const, isDemo: teacher.isDemo };

  try {
    const result = await withSchoolPrincipalContextTransaction(principal, async tx => {
      const manager = await findManagerScope(tx, teacher);
      if (!manager) return null;
      const existing = await tx.schoolAnnouncement.findFirst({
        where: { id: announcementId, schoolId: teacher.schoolId },
        select: { id: true, authorId: true, publishAt: true }
      });
      if (!existing || !canManage(manager, existing.authorId)) return null;

      const publishAt = parsed.data.status === "DRAFT"
        ? null
        : parsed.data.publishAt ? new Date(parsed.data.publishAt) : existing.publishAt ?? new Date();
      const expiresAt = parsed.data.expiresAt ? new Date(parsed.data.expiresAt) : null;
      if (expiresAt && publishAt && expiresAt <= publishAt) {
        return { invalidDates: true as const };
      }

      const where = {
        id: announcementId,
        schoolId: teacher.schoolId,
        ...(manager.isSchoolAdmin || manager.isTenantManager ? {} : { authorId: teacher.id })
      };
      const updated = await tx.schoolAnnouncement.updateMany({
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
      const announcement = await tx.schoolAnnouncement.findFirst({
        where: { id: announcementId, schoolId: teacher.schoolId },
        include: { author: { select: { id: true, fullName: true, role: true, isSchoolAdmin: true } } }
      });
      if (!announcement) return null;
      await tx.auditEvent.create({
        data: { actorId: teacher.id, action: "updated school-wide announcement", entity: "school-announcement", entityId: announcementId }
      });
      return { announcement };
    });
    if (!result) return NextResponse.json({ error: "Announcement not found." }, { status: 404, headers });
    if ("invalidDates" in result) {
      return NextResponse.json({ error: "The expiration date must be later than the publish date." }, { status: 400, headers });
    }
    return NextResponse.json({ announcement: result.announcement }, { headers });
  } catch (cause) {
    if (cause instanceof SchoolPrincipalContextError) {
      return NextResponse.json({ error: "Your school access is no longer active. Sign in again." }, { status: 401, headers });
    }
    throw cause;
  }
}

export async function DELETE(_request: Request, context: Context) {
  const teacher = await requireRole("TEACHER");
  if (!teacher || teacher.isDemo) return NextResponse.json({ error: "Unauthorized." }, { status: 401, headers });
  const { announcementId } = await context.params;
  const principal = { id: teacher.id, schoolId: teacher.schoolId, role: "TEACHER" as const, isDemo: teacher.isDemo };

  try {
    const deleted = await withSchoolPrincipalContextTransaction(principal, async tx => {
      const manager = await findManagerScope(tx, teacher);
      if (!manager) return false;
      const existing = await tx.schoolAnnouncement.findFirst({
        where: { id: announcementId, schoolId: teacher.schoolId },
        select: { id: true, authorId: true }
      });
      if (!existing || !canManage(manager, existing.authorId)) return false;

      const where = {
        id: announcementId,
        schoolId: teacher.schoolId,
        ...(manager.isSchoolAdmin || manager.isTenantManager ? {} : { authorId: teacher.id })
      };
      const removed = await tx.schoolAnnouncement.deleteMany({ where });
      if (removed.count !== 1) return false;
      await tx.auditEvent.create({
        data: { actorId: teacher.id, action: "deleted school-wide announcement", entity: "school-announcement", entityId: announcementId }
      });
      return true;
    });
    if (!deleted) return NextResponse.json({ error: "Announcement not found." }, { status: 404, headers });
    return NextResponse.json({ ok: true }, { headers });
  } catch (cause) {
    if (cause instanceof SchoolPrincipalContextError) {
      return NextResponse.json({ error: "Your school access is no longer active. Sign in again." }, { status: 401, headers });
    }
    throw cause;
  }
}
