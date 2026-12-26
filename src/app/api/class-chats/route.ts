import { NextResponse } from "next/server";
import { getSession } from "@/lib/auth";
import { SchoolPrincipalContextError, withSchoolPrincipalContextTransaction } from "@/lib/tenant-context";
import { googleChatAccessToken, googleChatRequest } from "@/lib/google-chat";
import { academicPeriodPrismaFilter } from "@/lib/academic-period";
import { hasApprovedGoogleChatScopes } from "@/lib/google-chat-scopes";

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


function summarizeMemberships(statuses: Array<{ status: string }>) {
  return statuses.reduce<Record<string, number>>((summary, item) => {
    summary[item.status] = (summary[item.status] || 0) + 1;
    return summary;
  }, {});
}

export async function GET(request: Request) {
  const user = await getSession();
  if (!user || user.isDemo) return NextResponse.json({ error: "Unauthorized" }, { status: 401, headers: cacheHeaders });

  const searchParams = new URL(request.url).searchParams;
  const academicYear = searchParams.get("academicYear")?.trim() ?? "";
  const term = searchParams.get("term")?.trim() ?? "";
  if (!academicYear || !term) {
    return NextResponse.json({ error: "Select an academic year and term." }, { status: 400, headers: cacheHeaders });
  }
  const periodFilter = academicPeriodPrismaFilter(academicYear, term);

  try {
    if (user.role === "TEACHER") {
      const principal = { id: user.id, schoolId: user.schoolId, role: "TEACHER" as const, isDemo: user.isDemo };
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

      let subjects = await withSchoolPrincipalContextTransaction(principal, tx =>
        tx.subject.findMany({
          where: { schoolId: user.schoolId, teacherId: user.id, ...periodFilter },
          orderBy: [{ academicYear: "desc" }, { term: "desc" }, { code: "asc" }],
          select: subjectSelect
        })
      );

      // Resolve legacy Space URIs through Google outside the database transaction.
      // Only persist a provider URI after the tenant transaction rechecks ownership.
      const missingUris = subjects.filter(item => item.googleChatSpace && !trustedSpaceUri(item.googleChatSpace.spaceUri));
      if (missingUris.length) {
        const connection = await withSchoolPrincipalContextTransaction(principal, tx =>
          tx.googleChatConnection.findUnique({
            where: { schoolId_teacherId: { schoolId: user.schoolId, teacherId: user.id } }
          })
        );

        if (connection && hasApprovedGoogleChatScopes(connection.scopes)) {
          let updates: Array<{ id: string; subjectId: string; spaceUri: string }> = [];
          try {
            const token = await googleChatAccessToken(connection);
            const resolved = await Promise.allSettled(missingUris.map(async item => {
              const space = item.googleChatSpace;
              if (!space) return null;
              const remote = await googleChatRequest<{ spaceUri?: string }>(token, space.spaceName);
              const spaceUri = trustedSpaceUri(remote.spaceUri);
              return spaceUri ? { id: space.id, subjectId: item.id, spaceUri } : null;
            }));
            updates = resolved.flatMap(result =>
              result.status === "fulfilled" && result.value ? [result.value] : []
            );
          } catch {
            // Provider outages must not hide SAGA class conversations.
          }

          if (updates.length) {
            await withSchoolPrincipalContextTransaction(principal, async tx => {
              for (const update of updates) {
                await tx.googleChatSpace.updateMany({
                  where: {
                    id: update.id,
                    subjectId: update.subjectId,
                    schoolId: user.schoolId,
                    teacherId: user.id
                  },
                  data: { spaceUri: update.spaceUri }
                });
              }
            });
            subjects = await withSchoolPrincipalContextTransaction(principal, tx =>
              tx.subject.findMany({
                where: { schoolId: user.schoolId, teacherId: user.id, ...periodFilter },
                orderBy: [{ academicYear: "desc" }, { term: "desc" }, { code: "asc" }],
                select: subjectSelect
              })
            );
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
          displayName: space?.displayName ?? "Google Chat Space not linked",
          spaceUri: trustedSpaceUri(space?.spaceUri),
          spaceLinked: Boolean(space),
          externalUserAllowed: space?.externalUserAllowed ?? true,
          rosterCount: item._count.enrollments,
          membershipCounts: summarizeMemberships(space ? item.googleChatMemberships : [])
        };
      });
      return NextResponse.json({ role: "TEACHER", classes: teacherClasses }, { headers: cacheHeaders });
    }

    if (user.role === "STUDENT") {
      const principal = { id: user.id, schoolId: user.schoolId, role: "STUDENT" as const, isDemo: user.isDemo };
      const records = await withSchoolPrincipalContextTransaction(principal, tx =>
        tx.enrollment.findMany({
          where: {
            subject: {
              schoolId: user.schoolId,
              ...periodFilter
            },
            OR: [
              { studentUserId: user.id },
              ...(user.studentNumber?.trim() ? [{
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
        })
      );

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

      return NextResponse.json({ role: "STUDENT", classes: [...uniqueClasses.values()] }, { headers: cacheHeaders });
    }

    return NextResponse.json({ error: "Unauthorized" }, { status: 403, headers: cacheHeaders });
  } catch (cause) {
    if (cause instanceof SchoolPrincipalContextError) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401, headers: cacheHeaders });
    }
    throw cause;
  }
}
