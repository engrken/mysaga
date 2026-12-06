import { NextResponse } from "next/server";
import { getSession } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { Prisma } from "@/generated/prisma/client";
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
  const subjectIds = [...new Set(classes.map(item => item.subjectId))];
  if (!subjectIds.length) return classes;

  const receipts = await prisma.classChatReadReceipt.findMany({
    where: { subjectId: { in: subjectIds }, userId },
    select: { subjectId: true, lastReadAt: true }
  });
  const receiptBySubject = new Map(receipts.map(item => [item.subjectId, item.lastReadAt]));

  const latestRows = await prisma.$queryRaw<Array<{
    subjectId: string; text: string; fileName: string | null; createdAt: Date; authorName: string;
  }>>(Prisma.sql`
    SELECT DISTINCT ON (message."subjectId")
      message."subjectId", message."text", message."fileName", message."createdAt",
      author."fullName" AS "authorName"
    FROM "ClassChatMessage" AS message
    JOIN "User" AS author ON author."id" = message."authorId"
    WHERE message."subjectId" IN (${Prisma.join(subjectIds)})
    ORDER BY message."subjectId" ASC, message."createdAt" DESC, message."id" DESC
  `);

  const unreadFilters = subjectIds.map(subjectId => {
    const lastReadAt = receiptBySubject.get(subjectId);
    return lastReadAt
      ? Prisma.sql`("subjectId" = ${subjectId} AND "authorId" <> ${userId} AND "createdAt" > ${lastReadAt})`
      : Prisma.sql`("subjectId" = ${subjectId} AND "authorId" <> ${userId})`;
  });
  const unreadRows = await prisma.$queryRaw<Array<{ subjectId: string; count: bigint }>>(Prisma.sql`
    SELECT "subjectId", COUNT(*) AS "count"
    FROM "ClassChatMessage"
    WHERE ${Prisma.join(unreadFilters, " OR ")}
    GROUP BY "subjectId"
  `);

  const latestBySubject = new Map(latestRows.map(item => [item.subjectId, item]));
  const unreadBySubject = new Map(unreadRows.map(item => [item.subjectId, Number(item.count)]));
  return classes.map(item => {
    const latest = latestBySubject.get(item.subjectId);
    const preview = latest?.text?.trim() || (latest?.fileName ? "📎 Attachment" : "No messages yet");
    return {
      ...item,
      lastMessage: preview.length > 96 ? preview.slice(0, 93) + "…" : preview,
      lastMessageAt: latest?.createdAt.toISOString() ?? null,
      lastMessageSender: latest?.authorName ?? null,
      unreadCount: unreadBySubject.get(item.subjectId) ?? 0
    };
  });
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
    const subjectSelect = {
      id: true,
      classId: true,
      code: true,
      title: true,
      term: true,
      academicYear: true,
      _count: { select: { enrollments: true } },
      googleChatMemberships: { select: { status: true } },
      googleChatSpace: {
        select: {
          id: true,
          spaceName: true,
          spaceUri: true,
          displayName: true,
          externalUserAllowed: true
        }
      }
    } as const;

    let subjects = await prisma.subject.findMany({
      where: { schoolId: user.schoolId, teacherId: user.id },
      orderBy: [{ academicYear: "desc" }, { term: "desc" }, { code: "asc" }],
      select: subjectSelect
    });

    // Resolve older linked Spaces whose canonical URI has not yet been stored.
    const missingUris = subjects.filter(item => item.googleChatSpace && !trustedSpaceUri(item.googleChatSpace.spaceUri));
    if (missingUris.length) {
      const connection = await prisma.googleChatConnection.findUnique({
        where: { schoolId_teacherId: { schoolId: user.schoolId, teacherId: user.id } }
      });
      if (connection) {
        try {
          const token = await googleChatAccessToken(connection);
          await Promise.allSettled(missingUris.map(async item => {
            const space = item.googleChatSpace;
            if (!space) return;
            const remote = await googleChatRequest<{ spaceUri?: string }>(token, space.spaceName);
            const spaceUri = trustedSpaceUri(remote.spaceUri);
            if (spaceUri) {
              await prisma.googleChatSpace.update({
                where: { id: space.id },
                data: { spaceUri }
              });
            }
          }));
          subjects = await prisma.subject.findMany({
            where: { schoolId: user.schoolId, teacherId: user.id },
            orderBy: [{ academicYear: "desc" }, { term: "desc" }, { code: "asc" }],
            select: subjectSelect
          });
        } catch {
          // A temporarily unavailable Google token should not hide SAGA class conversations.
        }
      }
    }

    const teacherClasses = subjects.map(item => {
      const space = item.googleChatSpace;
      return {
        subjectId: item.id,
        classId: item.classId,
        code: item.code,
        title: item.title,
        term: item.term,
        academicYear: item.academicYear,
        displayName: space?.displayName ?? "SAGA class conversation",
        spaceUri: trustedSpaceUri(space?.spaceUri),
        spaceLinked: Boolean(space),
        externalUserAllowed: space?.externalUserAllowed ?? true,
        rosterCount: item._count.enrollments,
        membershipCounts: summarizeMemberships(space ? item.googleChatMemberships : [])
      };
    });
    return NextResponse.json({
      role: "TEACHER",
      classes: await addChatSummaries(teacherClasses, user.id)
    }, { headers: cacheHeaders });
  }

  if (user.role === "STUDENT") {
    const records = await prisma.enrollment.findMany({
      where: {
        subject: {
          schoolId: user.schoolId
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
      spaceLinked: boolean;
      externalUserAllowed: boolean;
      membershipStatus: string | null;
      rosterCount: number;
    }>();
    for (const record of records) {
      const space = record.subject.googleChatSpace;
      if (uniqueClasses.has(record.subject.id)) continue;
      uniqueClasses.set(record.subject.id, {
        subjectId: record.subject.id,
        classId: record.subject.classId,
        code: record.subject.code,
        title: record.subject.title,
        term: record.subject.term,
        academicYear: record.subject.academicYear,
        displayName: space?.displayName ?? "SAGA class conversation",
        spaceUri: trustedSpaceUri(space?.spaceUri),
        spaceLinked: Boolean(space),
        externalUserAllowed: space?.externalUserAllowed ?? true,
        membershipStatus: record.googleChatMembership?.status ?? null,
        rosterCount: record.subject._count.enrollments
      });
    }

    return NextResponse.json({ role: "STUDENT", classes: await addChatSummaries([...uniqueClasses.values()], user.id) }, { headers: cacheHeaders });
  }

  return NextResponse.json({ error: "Unauthorized" }, { status: 403, headers: cacheHeaders });
}
