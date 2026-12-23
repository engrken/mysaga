import { NextResponse } from "next/server";
import { z } from "zod";
import { requireRole } from "@/lib/auth";
import { prisma } from "@/lib/prisma";

export const dynamic = "force-dynamic";
const headers = { "Cache-Control": "private, no-store" };
const receiptSchema = z.object({
  announcementId: z.string().trim().min(1).max(128),
  doNotShowAgain: z.boolean()
});

export async function GET(request: Request) {
  const student = await requireRole("STUDENT");
  if (!student || student.isDemo) {
    return NextResponse.json({ error: "Unauthorized." }, { status: 401, headers });
  }

  const now = new Date();
  const params = new URL(request.url).searchParams;
  const sinceRaw = params.get("since");
  const since = sinceRaw ? new Date(sinceRaw) : null;
  if (sinceRaw && (!since || !Number.isFinite(since.getTime()))) {
    return NextResponse.json({ error: "The notification cursor is invalid." }, { status: 400, headers });
  }

  const announcements = await prisma.schoolAnnouncement.findMany({
    where: {
      schoolId: student.schoolId,
      status: "PUBLISHED",
      publishAt: { lte: now },
      ...(since ? {
        AND: [{
          OR: [{ updatedAt: { gte: since } }, { publishAt: { gte: since } }]
        }]
      } : {}),
      OR: [{ expiresAt: null }, { expiresAt: { gt: now } }],
      receipts: {
        none: {
          schoolId: student.schoolId,
          studentId: student.id,
          doNotShowAgain: true
        }
      }
    },
    orderBy: [{ isImportant: "desc" }, { isPinned: "desc" }, { publishAt: "desc" }, { createdAt: "desc" }],
    take: 25,
    include: { author: { select: { id: true, fullName: true, isSchoolAdmin: true } } }
  });

  return NextResponse.json({
    announcements,
    serverNow: now.toISOString()
  }, { headers });
}

export async function POST(request: Request) {
  const student = await requireRole("STUDENT");
  if (!student || student.isDemo) {
    return NextResponse.json({ error: "Unauthorized." }, { status: 401, headers });
  }

  const parsed = receiptSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: "The announcement preference is invalid." }, { status: 400, headers });
  }

  const now = new Date();
  const announcement = await prisma.schoolAnnouncement.findFirst({
    where: {
      id: parsed.data.announcementId,
      schoolId: student.schoolId,
      status: "PUBLISHED",
      publishAt: { lte: now },
      OR: [{ expiresAt: null }, { expiresAt: { gt: now } }]
    },
    select: { id: true }
  });
  if (!announcement) {
    return NextResponse.json({ error: "Announcement not found." }, { status: 404, headers });
  }

  const receipt = await prisma.schoolAnnouncementReceipt.upsert({
    where: {
      schoolId_announcementId_studentId: {
        schoolId: student.schoolId,
        announcementId: announcement.id,
        studentId: student.id
      }
    },
    update: { doNotShowAgain: parsed.data.doNotShowAgain },
    create: {
      schoolId: student.schoolId,
      announcementId: announcement.id,
      studentId: student.id,
      doNotShowAgain: parsed.data.doNotShowAgain
    },
    select: { announcementId: true, doNotShowAgain: true, updatedAt: true }
  });

  return NextResponse.json({ receipt }, { headers });
}
