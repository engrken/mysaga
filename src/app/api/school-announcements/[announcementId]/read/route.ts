import { NextResponse } from "next/server";
import { getSession } from "@/lib/auth";
import { prisma } from "@/lib/prisma";

export const dynamic = "force-dynamic";
type Context = { params: Promise<{ announcementId: string }> };

export async function POST(_request: Request, context: Context) {
  const user = await getSession();
  if (!user || !["TEACHER", "STUDENT"].includes(user.role)) {
    return NextResponse.json({ error: "Unauthorized." }, { status: 401, headers: { "Cache-Control": "private, no-store" } });
  }
  const { announcementId } = await context.params;
  const announcement = await prisma.announcement.findFirst({
    where: {
      id: announcementId,
      schoolId: user.schoolId,
      subjectId: null,
      status: "PUBLISHED",
      publishAt: { lte: new Date() },
      OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }]
    },
    select: { id: true }
  });
  if (!announcement) return NextResponse.json({ error: "School announcement not found." }, { status: 404 });
  const read = await prisma.announcementRead.upsert({
    where: { announcementId_studentId: { announcementId, studentId: user.id } },
    create: { announcementId, studentId: user.id },
    update: { readAt: new Date() },
    select: { readAt: true }
  });
  return NextResponse.json({ readAt: read.readAt.toISOString() }, { headers: { "Cache-Control": "private, no-store" } });
}
