import { NextResponse } from "next/server";
import { z } from "zod";
import { getSession, requireRole } from "@/lib/auth";
import { SchoolPrincipalContextError, withSchoolPrincipalContextTransaction } from "@/lib/tenant-context";
import { readJsonBodyLimited, RequestBodyTooLargeError } from "@/lib/request-body";
import { prisma } from "@/lib/prisma";

export const dynamic = "force-dynamic";
const MAX_ANNOUNCEMENT_REQUEST_BYTES = 96 * 1024;
const headers = { "Cache-Control": "private, no-store" };
const dateSchema = z.iso.datetime({ offset: true }).nullable().optional();
const schema = z.object({
  title: z.string().trim().min(3).max(160),
  body: z.string().trim().min(1).max(12000),
  status: z.enum(["DRAFT", "PUBLISHED", "ARCHIVED"]).default("PUBLISHED"),
  isPinned: z.boolean().default(false),
  publishAt: dateSchema,
  expiresAt: dateSchema
});

function resolveDates(input: z.infer<typeof schema>) {
  const publishAt = input.status === "DRAFT" ? null : input.publishAt ? new Date(input.publishAt) : new Date();
  const expiresAt = input.expiresAt ? new Date(input.expiresAt) : null;
  if (expiresAt && publishAt && expiresAt <= publishAt) return { error: "The expiration date must be later than the publish date." } as const;
  return { publishAt, expiresAt } as const;
}

export async function GET() {
  const user = await getSession();
  if (!user || user.isDemo || (user.role !== "TEACHER" && user.role !== "STUDENT")) {
    return NextResponse.json({ error: "Unauthorized." }, { status: 401, headers });
  }
  const now = new Date();
  const published = {
    status: "PUBLISHED" as const,
    publishAt: { lte: now },
    OR: [{ expiresAt: null }, { expiresAt: { gt: now } }]
  };
  const announcements = await prisma.schoolAnnouncement.findMany({
    where: {
      schoolId: user.schoolId,
      ...(user.role === "TEACHER" && (user.isSchoolAdmin || user.isTenantManager)
        ? {}
        : { OR: [published, { authorId: user.id }] })
    },
    orderBy: [{ isPinned: "desc" }, { publishAt: "desc" }, { createdAt: "desc" }],
    include: { author: { select: { id: true, fullName: true, role: true, isSchoolAdmin: true } } }
  });
  return NextResponse.json({
    announcements: announcements.filter(item =>
      item.status !== "PUBLISHED" || (item.publishAt && item.publishAt <= now && (!item.expiresAt || item.expiresAt > now))
    )
  }, { headers });
}

export async function POST(request: Request) {
  const teacher = await requireRole("TEACHER");
  if (!teacher || teacher.isDemo) return NextResponse.json({ error: "Unauthorized." }, { status: 401, headers });
  let rawBody: unknown;
  try {
    rawBody = await readJsonBodyLimited(request, MAX_ANNOUNCEMENT_REQUEST_BYTES);
  } catch (cause) {
    const tooLarge = cause instanceof RequestBodyTooLargeError;
    return NextResponse.json({
      error: tooLarge ? "The announcement request is too large." : "Enter an announcement title and message, then review its publication and expiration dates."
    }, { status: tooLarge ? 413 : 400, headers });
  }
  const parsed = schema.safeParse(rawBody);
  if (!parsed.success) return NextResponse.json({ error: "Enter an announcement title and message, then review its publication and expiration dates." }, { status: 400, headers });
  const dates = resolveDates(parsed.data);
  if ("error" in dates) return NextResponse.json({ error: dates.error }, { status: 400, headers });
  try {
    const announcement = await withSchoolPrincipalContextTransaction({
      id: teacher.id,
      schoolId: teacher.schoolId,
      role: "TEACHER",
      sessionVersion: teacher.sessionVersion,
      isDemo: teacher.isDemo
    }, async tx => {
      const created = await tx.schoolAnnouncement.create({
        data: {
          schoolId: teacher.schoolId,
          authorId: teacher.id,
          title: parsed.data.title,
          body: parsed.data.body,
          status: parsed.data.status,
          isPinned: parsed.data.isPinned,
          publishAt: dates.publishAt,
          expiresAt: dates.expiresAt
        },
        include: { author: { select: { id: true, fullName: true, role: true, isSchoolAdmin: true } } }
      });
      await tx.auditEvent.create({
        data: { actorId: teacher.id, action: "created school-wide announcement", entity: "school-announcement", entityId: created.id }
      });
      return created;
    });
    return NextResponse.json({ announcement }, { status: 201, headers });
  } catch (cause) {
    if (cause instanceof SchoolPrincipalContextError) return NextResponse.json({ error: "Your school account is no longer active. Sign in again." }, { status: 401, headers });
    throw cause;
  }
}
