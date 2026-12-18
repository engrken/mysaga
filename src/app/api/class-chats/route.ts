import { NextResponse } from "next/server";
import { getSession } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { academicPeriodPrismaFilter } from "@/lib/academic-period";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const headers = { "Cache-Control": "private, no-store" };

export async function GET(request: Request) {
  const user = await getSession();
  if (!user || !["TEACHER", "STUDENT"].includes(user.role)) {
    return NextResponse.json({ error: "Unauthorized." }, { status: 401, headers });
  }
  if (user.isDemo) return NextResponse.json({ role: user.role, classes: [] }, { headers });

  const params = new URL(request.url).searchParams;
  const academicYear = params.get("academicYear")?.trim() ?? "";
  const term = params.get("term")?.trim() ?? "";
  if (!/^\d{4}-\d{4}$/.test(academicYear) || !term) {
    return NextResponse.json({ error: "Select an academic year and term." }, { status: 400, headers });
  }
  const periodFilter = academicPeriodPrismaFilter(academicYear, term);

  if (user.role === "TEACHER") {
    const subjects = await prisma.subject.findMany({
      where: { schoolId: user.schoolId, teacherId: user.id, ...periodFilter },
      orderBy: [{ academicYear: "desc" }, { term: "desc" }, { code: "asc" }],
      select: {
        id: true, classId: true, code: true, title: true, term: true, academicYear: true,
        _count: { select: { enrollments: true, classChatMessages: true } }
      }
    });
    return NextResponse.json({
      role: "TEACHER",
      classes: subjects.map(item => ({
        subjectId: item.id, classId: item.classId, code: item.code, title: item.title,
        term: item.term, academicYear: item.academicYear, rosterCount: item._count.enrollments,
        messageCount: item._count.classChatMessages
      }))
    }, { headers });
  }

  const identity = [
    { studentUserId: user.id },
    ...(user.studentNumber ? [{ studentUserId: null, studentNumber: { equals: user.studentNumber.trim(), mode: "insensitive" as const } }] : [])
  ];
  const records = await prisma.enrollment.findMany({
    where: {
      subject: { schoolId: user.schoolId, ...periodFilter },
      OR: identity
    },
    orderBy: [{ subject: { academicYear: "desc" } }, { subject: { code: "asc" } }],
    select: {
      subject: {
        select: {
          id: true, classId: true, code: true, title: true, term: true, academicYear: true,
          _count: { select: { enrollments: true, classChatMessages: true } }
        }
      }
    }
  });
  const unique = new Map<string, {
    subjectId: string; classId: string | null; code: string; title: string; term: string;
    academicYear: string; rosterCount: number; messageCount: number;
  }>();
  for (const { subject } of records) {
    if (unique.has(subject.id)) continue;
    unique.set(subject.id, {
      subjectId: subject.id, classId: subject.classId, code: subject.code, title: subject.title,
      term: subject.term, academicYear: subject.academicYear,
      rosterCount: subject._count.enrollments, messageCount: subject._count.classChatMessages
    });
  }
  return NextResponse.json({ role: "STUDENT", classes: [...unique.values()] }, { headers });
}
