import { NextResponse } from "next/server";
import { getSession } from "@/lib/auth";
import { academicPeriodPrismaFilter } from "@/lib/academic-period";
import { SchoolPrincipalContextError, withSchoolPrincipalContextTransaction } from "@/lib/tenant-context";

export const dynamic = "force-dynamic";
const headers = { "Cache-Control": "private, no-store" };

function classSummary(subject: {
  id: string; classId: string | null; code: string; title: string; term: string; academicYear: string;
  enrollments?: Array<{ id: string }>;
  teacher?: { fullName: string } | null;
  _count: { enrollments: number };
  classChatMessages: Array<{ id: string; text: string; createdAt: Date; authorId: string; author: { fullName: string; role: string } }>;
  classChatReadReceipts: Array<{ lastReadAt: Date }>;
}, userId: string) {
  const last = subject.classChatMessages[0] ?? null;
  const lastRead = subject.classChatReadReceipts[0]?.lastReadAt ?? new Date(0);
  return {
    subjectId: subject.id,
    classId: subject.classId,
    code: subject.code,
    title: subject.title,
    term: subject.term,
    academicYear: subject.academicYear,
    teacherName: subject.teacher?.fullName ?? "",
    rosterCount: subject._count.enrollments,
    lastMessage: last ? {
      text: last.text,
      authorId: last.authorId,
      authorName: last.author.fullName,
      authorRole: last.author.role,
      createdAt: last.createdAt.toISOString()
    } : null,
    hasUnread: Boolean(last && last.authorId !== userId && last.createdAt > lastRead)
  };
}

const chatSelect = (userId: string) => ({
  id: true, classId: true, code: true, title: true, term: true, academicYear: true,
  teacher: { select: { fullName: true } },
  _count: { select: { enrollments: true } },
  classChatMessages: {
    orderBy: [{ createdAt: "desc" as const }, { id: "desc" as const }],
    take: 1,
    select: {
      id: true, text: true, createdAt: true, authorId: true,
      author: { select: { fullName: true, role: true } }
    }
  },
  classChatReadReceipts: { where: { userId }, take: 1, select: { lastReadAt: true } }
});

export async function GET(request: Request) {
  const user = await getSession();
  if (!user || user.isDemo || (user.role !== "TEACHER" && user.role !== "STUDENT")) {
    return NextResponse.json({ error: "Unauthorized." }, { status: 401, headers });
  }
  const params = new URL(request.url).searchParams;
  const academicYear = params.get("academicYear")?.trim() ?? "";
  const term = params.get("term")?.trim() ?? "";
  if (!academicYear || !term) return NextResponse.json({ error: "Select an academic year and term." }, { status: 400, headers });
  const period = academicPeriodPrismaFilter(academicYear, term);

  try {
    if (user.role === "TEACHER") {
      const principal = { id: user.id, schoolId: user.schoolId, role: "TEACHER" as const, isDemo: user.isDemo };
      const subjects = await withSchoolPrincipalContextTransaction(principal, tx =>
        tx.subject.findMany({
          where: { schoolId: user.schoolId, teacherId: user.id, ...period },
          select: chatSelect(user.id),
          orderBy: [{ academicYear: "desc" }, { term: "desc" }, { code: "asc" }]
        })
      );
      return NextResponse.json({
        role: "TEACHER",
        classes: subjects.map(subject => classSummary(subject, user.id))
      }, { headers });
    }

    const principal = { id: user.id, schoolId: user.schoolId, role: "STUDENT" as const, isDemo: user.isDemo };
    const identity = [
      { studentUserId: user.id },
      ...(user.studentNumber?.trim() ? [{
        studentUserId: null,
        studentNumber: { equals: user.studentNumber.trim(), mode: "insensitive" as const }
      }] : [])
    ];
    const subjects = await withSchoolPrincipalContextTransaction(principal, tx =>
      tx.subject.findMany({
        where: {
          schoolId: user.schoolId,
          ...period,
          enrollments: { some: { OR: identity } }
        },
        select: chatSelect(user.id),
        orderBy: [{ academicYear: "desc" }, { term: "desc" }, { code: "asc" }]
      })
    );
    return NextResponse.json({
      role: "STUDENT",
      classes: subjects.map(subject => classSummary(subject, user.id))
    }, { headers });
  } catch (cause) {
    if (cause instanceof SchoolPrincipalContextError) {
      return NextResponse.json({ error: "Unauthorized." }, { status: 401, headers });
    }
    throw cause;
  }
}
