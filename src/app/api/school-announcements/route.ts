import { NextResponse } from "next/server";
import { z } from "zod";
import { getSession, requireRole } from "@/lib/auth";
import { prisma } from "@/lib/prisma";

export const dynamic = "force-dynamic";
const headers = { "Cache-Control": "private, no-store" };
const schema = z.object({
  title: z.string().trim().min(3).max(160),
  body: z.string().trim().min(1).max(12000),
  status: z.enum(["DRAFT", "PUBLISHED", "ARCHIVED"]).default("PUBLISHED"),
  isPinned: z.boolean().default(false),
  publishAt: z.iso.datetime({ offset: true }).nullable().optional(),
  expiresAt: z.iso.datetime({ offset: true }).nullable().optional()
});

function canManage(user: { role: string; isDemo: boolean; isSchoolAdmin: boolean; canManageSchoolAnnouncements: boolean }) {
  return user.role === "TEACHER" && !user.isDemo && (user.isSchoolAdmin || user.canManageSchoolAnnouncements);
}

export async function GET() {
  const user = await getSession();
  if (!user || !["TEACHER", "STUDENT"].includes(user.role)) {
    return NextResponse.json({ error: "Unauthorized." }, { status: 401, headers });
  }
  const manager = canManage(user);
  const now = new Date();
  const announcements = await prisma.announcement.findMany({
    where: {
      schoolId: user.schoolId,
      subjectId: null,
      ...(manager ? {} : {
        status: "PUBLISHED",
        publishAt: { lte: now },
        OR: [{ expiresAt: null }, { expiresAt: { gt: now } }]
      })
    },
    orderBy: [{ isPinned: "desc" }, { publishAt: "desc" }, { createdAt: "desc" }],
    include: {
      author: { select: { id: true, fullName: true, role: true } },
      reads: { where: { studentId: user.id }, select: { readAt: true }, take: 1 }
    },
    take: 100
  });
  return NextResponse.json({
    canManage: manager,
    announcements: announcements.map(({ reads, ...item }) => ({
      ...item,
      readAt: reads[0]?.readAt ?? null
    }))
  }, { headers });
}

export async function POST(request: Request) {
  const teacher = await requireRole("TEACHER");
  if (!teacher) return NextResponse.json({ error: "Unauthorized." }, { status: 401, headers });
  if (!canManage(teacher)) return NextResponse.json({ error: "A school administrator must authorize you to publish school-wide announcements." }, { status: 403, headers });
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Check the announcement title, Markdown content, and dates." }, { status: 400, headers });
  const publishAt = parsed.data.status === "DRAFT" ? null :
    parsed.data.publishAt ? new Date(parsed.data.publishAt) : new Date();
  const expiresAt = parsed.data.expiresAt ? new Date(parsed.data.expiresAt) : null;
  if (expiresAt && publishAt && expiresAt <= publishAt) {
    return NextResponse.json({ error: "The expiration date must be later than the publish date." }, { status: 400, headers });
  }
  const announcement = await prisma.announcement.create({
    data: {
      schoolId: teacher.schoolId,
      subjectId: null,
      authorId: teacher.id,
      title: parsed.data.title,
      body: parsed.data.body,
      status: parsed.data.status,
      isPinned: parsed.data.isPinned,
      publishAt,
      expiresAt
    },
    select: { id: true }
  });
  return NextResponse.json({ announcement }, { status: 201, headers });
}
