import { NextResponse } from "next/server";
import { requireRole } from "@/lib/auth";
import { SchoolPrincipalContextError, withSchoolPrincipalContextTransaction } from "@/lib/tenant-context";
import { isCrossOriginMutation } from "@/lib/request-origin";

type Context = { params: Promise<{ announcementId: string }> };

export async function POST(request: Request, context: Context) {
  if (isCrossOriginMutation(request)) return NextResponse.json({ error: "Cross-origin announcement updates are not allowed." }, { status: 403 });
  const student = await requireRole("STUDENT");
  if (!student) return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  if (student.isDemo) return NextResponse.json({ error: "The public demo is read-only." }, { status: 403 });

  const { announcementId } = await context.params;
  if (!announcementId || announcementId.length > 128) {
    return NextResponse.json({ error: "Announcement not found." }, { status: 404 });
  }
  const now = new Date();
  const enrollmentIdentity = [
    { studentUserId: student.id },
    ...(student.studentNumber ? [{ studentUserId: null, studentNumber: { equals: student.studentNumber.trim(), mode: "insensitive" as const } }] : [])
  ];

  try {
    const read = await withSchoolPrincipalContextTransaction({
      id: student.id,
      schoolId: student.schoolId,
      role: "STUDENT",
      sessionVersion: student.sessionVersion,
      isDemo: false
    }, async tx => {
      const announcement = await tx.announcement.findFirst({
        where: {
          id: announcementId,
          schoolId: student.schoolId,
          status: "PUBLISHED",
          publishAt: { lte: now },
          OR: [{ expiresAt: null }, { expiresAt: { gt: now } }],
          subject: { enrollments: { some: { OR: enrollmentIdentity } } }
        },
        select: { id: true }
      });
      if (!announcement) return null;

      return tx.announcementRead.upsert({
        where: { announcementId_studentId: { announcementId, studentId: student.id } },
        create: { announcementId, studentId: student.id },
        update: {}
      });
    });

    if (!read) return NextResponse.json({ error: "Announcement not found." }, { status: 404 });
    return NextResponse.json({ readAt: read.readAt }, { headers: { "Cache-Control": "private, no-store" } });
  } catch (cause) {
    if (cause instanceof SchoolPrincipalContextError) {
      return NextResponse.json({ error: "Your school account is no longer active. Sign in again." }, {
        status: 401,
        headers: { "Cache-Control": "private, no-store" }
      });
    }
    throw cause;
  }
}
