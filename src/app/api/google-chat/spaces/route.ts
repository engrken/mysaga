import { NextResponse } from "next/server";
import { getSession } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { academicPeriodPrismaFilter } from "@/lib/academic-period";

export const dynamic = "force-dynamic";
const headers = { "Cache-Control": "private, no-store" };

function trustedSpaceUri(value: string | null | undefined) {
  if (!value) return null;
  try {
    const url = new URL(value);
    if (url.protocol !== "https:" || url.hostname !== "chat.google.com") return null;
    return url.toString();
  } catch { return null; }
}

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
  const period = academicPeriodPrismaFilter(academicYear, term);
  if (user.role === "TEACHER") {
    const subjects = await prisma.subject.findMany({
      where: { schoolId: user.schoolId, teacherId: user.id, ...period },
      orderBy: [{ academicYear: "desc" }, { term: "desc" }, { code: "asc" }],
      select: {
        id: true, classId: true, code: true, title: true, term: true, academicYear: true,
        googleChatSpace: { select: { displayName: true, spaceUri: true, externalUserAllowed: true } },
        _count: { select: { enrollments: true } }
      }
    });
    return NextResponse.json({
      role: "TEACHER",
      classes: subjects.map(item => ({
        subjectId: item.id, classId: item.classId, code: item.code, title: item.title,
        term: item.term, academicYear: item.academicYear, rosterCount: item._count.enrollments,
        spaceLinked: Boolean(item.googleChatSpace),
        displayName: item.googleChatSpace?.displayName ?? null,
        spaceUri: trustedSpaceUri(item.googleChatSpace?.spaceUri),
        externalUserAllowed: item.googleChatSpace?.externalUserAllowed ?? false
      }))
    }, { headers });
  }

  const identity = [
    { studentUserId: user.id },
    ...(user.studentNumber ? [{ studentUserId: null, studentNumber: { equals: user.studentNumber.trim(), mode: "insensitive" as const } }] : [])
  ];
  const enrollments = await prisma.enrollment.findMany({
    where: { subject: { schoolId: user.schoolId, ...period }, OR: identity },
    orderBy: [{ subject: { academicYear: "desc" } }, { subject: { code: "asc" } }],
    select: {
      subject: {
        select: {
          id: true, classId: true, code: true, title: true, term: true, academicYear: true,
          googleChatSpace: { select: { displayName: true, spaceUri: true, externalUserAllowed: true } }
        }
      }
    }
  });
  const unique = new Map<string, {
    subjectId: string; classId: string | null; code: string; title: string;
    term: string; academicYear: string; spaceLinked: boolean; displayName: string | null;
    spaceUri: string | null; externalUserAllowed: boolean;
  }>();
  for (const { subject } of enrollments) {
    if (unique.has(subject.id)) continue;
    unique.set(subject.id, {
      subjectId: subject.id, classId: subject.classId, code: subject.code, title: subject.title,
      term: subject.term, academicYear: subject.academicYear,
      spaceLinked: Boolean(subject.googleChatSpace), displayName: subject.googleChatSpace?.displayName ?? null,
      spaceUri: trustedSpaceUri(subject.googleChatSpace?.spaceUri),
      externalUserAllowed: subject.googleChatSpace?.externalUserAllowed ?? false
    });
  }
  return NextResponse.json({ role: "STUDENT", classes: [...unique.values()] }, { headers });
}
