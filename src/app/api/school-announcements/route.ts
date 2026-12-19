import { NextResponse } from "next/server";
import { z } from "zod";
import { getSession, requireRole } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { isCommunicationsUatEnabledForUser } from "@/lib/communications-uat";

export const dynamic = "force-dynamic";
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
  if (!user || (user.role !== "TEACHER" && user.role !== "STUDENT")) {
    return NextResponse.json({ error: "Unauthorized." }, { status: 401, headers });
  }
  if (!isCommunicationsUatEnabledForUser(user)) return NextResponse.json({ error: "Not found." }, { status: 404, headers });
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
  if (!teacher) return NextResponse.json({ error: "Unauthorized." }, { status: 401, headers });
  if (!isCommunicationsUatEnabledForUser(teacher)) return NextResponse.json({ error: "Not found." }, { status: 404, headers });
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Enter an announcement title and message, then review its publication and expiration dates." }, { status: 400, headers });
  const dates = resolveDates(parsed.data);
  if ("error" in dates) return NextResponse.json({ error: dates.error }, { status: 400, headers });
  const announcement = await prisma.schoolAnnouncement.create({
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
  await prisma.auditEvent.create({
    data: { actorId: teacher.id, action: "created school-wide announcement", entity: "school-announcement", entityId: announcement.id }
  });
  return NextResponse.json({ announcement }, { status: 201, headers });
}
