import { NextResponse } from "next/server";
import { z } from "zod";
import { requireRole } from "@/lib/auth";
import { isCrossOriginMutation } from "@/lib/request-origin";
import { readJsonBodyLimited, RequestBodyTooLargeError } from "@/lib/request-body";
import { SchoolPrincipalContextError, withSchoolPrincipalContextTransaction } from "@/lib/tenant-context";

type Context = { params: Promise<{ announcementId: string }> };
const MAX_ANNOUNCEMENT_REQUEST_BYTES = 16 * 1024;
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
  if (isCrossOriginMutation(request)) return NextResponse.json({ error: "Cross-origin announcement changes are not allowed." }, { status: 403 });
  const teacher = await requireRole("TEACHER");
  if (!teacher) return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  if (teacher.isDemo) return NextResponse.json({ error: "The public demo is read-only." }, { status: 403 });
  let rawBody: unknown;
  try {
    rawBody = await readJsonBodyLimited(request, MAX_ANNOUNCEMENT_REQUEST_BYTES);
  } catch (cause) {
    const tooLarge = cause instanceof RequestBodyTooLargeError;
    return NextResponse.json({ error: tooLarge ? "The announcement request is too large." : "Check the announcement details and publication dates." }, { status: tooLarge ? 413 : 400 });
  }
  const parsed = schema.safeParse(rawBody);
  if (!parsed.success) return NextResponse.json({ error: "Check the announcement details and publication dates." }, { status: 400 });
  const { announcementId } = await context.params;
  const publishAtInput = parsed.data.publishAt ? new Date(parsed.data.publishAt) : null;
  const expiresAt = parsed.data.expiresAt ? new Date(parsed.data.expiresAt) : null;

  try {
    const result = await withSchoolPrincipalContextTransaction({
      id: teacher.id, schoolId: teacher.schoolId, role: "TEACHER",
      sessionVersion: teacher.sessionVersion, isDemo: teacher.isDemo
    }, async tx => {
      const existing = await tx.announcement.findFirst({
        where: { id: announcementId, schoolId: teacher.schoolId, authorId: teacher.id,
          subject: { schoolId: teacher.schoolId, teacherId: teacher.id } },
        select: { id: true, publishAt: true }
      });
      if (!existing) return { kind: "missing" as const };
      const publishAt = parsed.data.status === "DRAFT" ? null : publishAtInput ?? existing.publishAt ?? new Date();
      if (expiresAt && publishAt && expiresAt <= publishAt) return { kind: "invalid-dates" as const };
      const announcement = await tx.announcement.update({
        where: { id: existing.id },
        data: { title: parsed.data.title, body: parsed.data.body, status: parsed.data.status,
          isPinned: parsed.data.isPinned, publishAt, expiresAt }
      });
      return { kind: "updated" as const, announcement };
    });
    if (result.kind === "missing") return NextResponse.json({ error: "Announcement not found." }, { status: 404 });
    if (result.kind === "invalid-dates") return NextResponse.json({ error: "The expiration date must be later than the publish date." }, { status: 400 });
    return NextResponse.json({ announcement: result.announcement }, { headers: { "Cache-Control": "private, no-store" } });
  } catch (cause) {
    if (cause instanceof SchoolPrincipalContextError) return NextResponse.json({ error: "Your school session changed. Sign in again." }, { status: 401 });
    throw cause;
  }
}

export async function DELETE(request: Request, context: Context) {
  if (isCrossOriginMutation(request)) return NextResponse.json({ error: "Cross-origin announcement changes are not allowed." }, { status: 403 });
  const teacher = await requireRole("TEACHER");
  if (!teacher) return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  if (teacher.isDemo) return NextResponse.json({ error: "The public demo is read-only." }, { status: 403 });
  const { announcementId } = await context.params;
  try {
    const deleted = await withSchoolPrincipalContextTransaction({
      id: teacher.id, schoolId: teacher.schoolId, role: "TEACHER",
      sessionVersion: teacher.sessionVersion, isDemo: teacher.isDemo
    }, async tx => {
      const existing = await tx.announcement.findFirst({
        where: { id: announcementId, schoolId: teacher.schoolId, authorId: teacher.id,
          subject: { schoolId: teacher.schoolId, teacherId: teacher.id } },
        select: { id: true }
      });
      if (!existing) return false;
      await tx.announcement.delete({ where: { id: existing.id } });
      return true;
    });
    if (!deleted) return NextResponse.json({ error: "Announcement not found." }, { status: 404 });
    return NextResponse.json({ ok: true });
  } catch (cause) {
    if (cause instanceof SchoolPrincipalContextError) return NextResponse.json({ error: "Your school session changed. Sign in again." }, { status: 401 });
    throw cause;
  }
}
