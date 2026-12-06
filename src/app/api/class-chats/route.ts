import { NextResponse } from "next/server";
import { getSession } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { googleChatAccessToken, googleChatRequest } from "@/lib/google-chat";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const cacheHeaders = { "Cache-Control": "private, no-store" };

function trustedSpaceUri(value: string | null | undefined) {
  if (!value) return null;
  try {
    const url = new URL(value);
    if (url.protocol !== "https:" || !["chat.google.com", "mail.google.com"].includes(url.hostname)) return null;
    return url.toString();
  } catch {
    return null;
  }
}


async function addChatSummaries<T extends { subjectId: string }>(classes: T[], userId: string) {
  return Promise.all(classes.map(async item => {
    const read = await prisma.classChatReadReceipt.findUnique({
      where: { subjectId_userId: { subjectId: item.subjectId, userId } },
      select: { lastReadAt: true }
    });
    const [latest, unreadCount] = await Promise.all([
      prisma.classChatMessage.findFirst({
        where: { subjectId: item.subjectId },
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        select: { text: true, fileName: true, createdAt: true }
      }),
      prisma.classChatMessage.count({
        where: {
          subjectId: item.subjectId,
          authorId: { not: userId },
          ...(read?.lastReadAt ? { createdAt: { gt: read.lastReadAt } } : {})
        }
      })
    ]);
    const preview = latest?.text?.trim() || (latest?.fileName ? "📎 Attachment" : "No messages yet");
    return {
      ...item,
      lastMessage: preview.length > 96 ? preview.slice(0, 93) + "…" : preview,
      lastMessageAt: latest?.createdAt.toISOString() ?? null,
      unreadCount
    };
  }));
}

function summarizeMemberships(statuses: Array<{ status: string }>) {
  return statuses.reduce<Record<string, number>>((summary, item) => {
    summary[item.status] = (summary[item.status] || 0) + 1;
    return summary;
  }, {});
}

export async function GET() {
  const user = await getSession();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401, headers: cacheHeaders });

  if (user.role === "TEACHER") {
    const where = {
      schoolId: user.schoolId,
      teacherId: user.id,
      subject: { is: { schoolId: user.schoolId, teacherId: user.id } }
    };
    let spaces = await prisma.googleChatSpace.findMany({
      where,
      orderBy: [{ createdAt: "desc" }],
      select: {
        id: true,
        spaceName: true,
        spaceUri: true,
        displayName: true,
        externalUserAllowed: true,
        subject: {
          select: {
            id: true,
            classId: true,
            code: true,
            title: true,
            term: true,
            academicYear: true,
            _count: { select: { enrollments: true } },
            googleChatMemberships: { select: { status: true } }
          }
        }
      }
    });

    // Existing Spaces were linked before SAGA stored Google's canonical
    // spaceUri. Resolve those once using the owning teacher's existing token.
    const missingUris = spaces.filter(item => !trustedSpaceUri(item.spaceUri));
    if (missingUris.length) {
      const connection = await prisma.googleChatConnection.findUnique({
        where: { schoolId_teacherId: { schoolId: user.schoolId, teacherId: user.id } }
      });
      if (connection) {
        try {
          const token = await googleChatAccessToken(connection);
          await Promise.allSettled(missingUris.map(async item => {
            const remote = await googleChatRequest<{ spaceUri?: string }>(token, item.spaceName);
            const spaceUri = trustedSpaceUri(remote.spaceUri);
            if (spaceUri) {
              await prisma.googleChatSpace.update({
                where: { id: item.id },
                data: { spaceUri }
              });
            }
          }));
          spaces = await prisma.googleChatSpace.findMany({
            where,
            orderBy: [{ createdAt: "desc" }],
            select: {
              id: true,
              spaceName: true,
              spaceUri: true,
              displayName: true,
              externalUserAllowed: true,
              subject: {
                select: {
                  id: true,
                  classId: true,
                  code: true,
                  title: true,
                  term: true,
                  academicYear: true,
                  _count: { select: { enrollments: true } },
                  googleChatMemberships: { select: { status: true } }
                }
              }
            }
          });
        } catch {
          // A temporarily unavailable Google token should not hide linked classes.
        }
      }
    }

    const teacherClasses = spaces.map(item => ({
        subjectId: item.subject.id,
        classId: item.subject.classId,
        code: item.subject.code,
        title: item.subject.title,
        term: item.subject.term,
        academicYear: item.subject.academicYear,
        displayName: item.displayName,
        spaceUri: trustedSpaceUri(item.spaceUri),
        externalUserAllowed: item.externalUserAllowed,
        rosterCount: item.subject._count.enrollments,
        membershipCounts: summarizeMemberships(item.subject.googleChatMemberships)
      }));
    return NextResponse.json({
      role: "TEACHER",
      classes: await addChatSummaries(teacherClasses, user.id)
    }, { headers: cacheHeaders });
  }

  if (user.role === "STUDENT") {
    const records = await prisma.enrollment.findMany({
      where: {
        subject: {
          schoolId: user.schoolId,
          googleChatSpace: { isNot: null }
        },
        OR: [
          { studentUserId: user.id },
          ...(user.studentNumber ? [{
            studentUserId: null,
            studentNumber: { equals: user.studentNumber.trim(), mode: "insensitive" as const }
          }] : [])
        ]
      },
      orderBy: [{ subject: { academicYear: "desc" } }, { subject: { code: "asc" } }],
      select: {
        googleChatMembership: { select: { status: true } },
        subject: {
          select: {
            id: true,
            classId: true,
            code: true,
            title: true,
            term: true,
            academicYear: true,
            _count: { select: { enrollments: true } },
            googleChatSpace: {
              select: {
                displayName: true,
                spaceUri: true,
                externalUserAllowed: true
              }
            }
          }
        }
      }
    });

    const uniqueClasses = new Map<string, {
      subjectId: string;
      classId: string | null;
      code: string;
      title: string;
      term: string;
      academicYear: string;
      displayName: string;
      spaceUri: string | null;
      externalUserAllowed: boolean;
      membershipStatus: string | null;
      rosterCount: number;
    }>();
    for (const record of records) {
      const space = record.subject.googleChatSpace;
      if (!space || uniqueClasses.has(record.subject.id)) continue;
      uniqueClasses.set(record.subject.id, {
        subjectId: record.subject.id,
        classId: record.subject.classId,
        code: record.subject.code,
        title: record.subject.title,
        term: record.subject.term,
        academicYear: record.subject.academicYear,
        displayName: space.displayName,
        spaceUri: trustedSpaceUri(space.spaceUri),
        externalUserAllowed: space.externalUserAllowed,
        membershipStatus: record.googleChatMembership?.status ?? null,
        rosterCount: record.subject._count.enrollments
      });
    }

    return NextResponse.json({ role: "STUDENT", classes: await addChatSummaries([...uniqueClasses.values()], user.id) }, { headers: cacheHeaders });
  }

  return NextResponse.json({ error: "Unauthorized" }, { status: 403, headers: cacheHeaders });
}
