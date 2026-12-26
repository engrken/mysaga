import { NextResponse } from "next/server";
import { requireRole } from "@/lib/auth";
import { SchoolPrincipalContextError, withSchoolPrincipalContextTransaction } from "@/lib/tenant-context";
import { activityHeaders, activityEnrollmentIdentity } from "@/lib/class-activities";
import { deriveSubmissionStatus, type SubmissionStatus } from "@/lib/submission-monitoring";

export const dynamic = "force-dynamic";

const reply = (body: unknown, status = 200) => NextResponse.json(body, {
  status, headers: { ...activityHeaders, "Cache-Control": "private, no-store" }
});
const error = (message: string, status = 400) => reply({ error: message }, status);

type Source = "ACTIVITY_SUBMISSION" | "LEGACY_QUIZ_ATTEMPT" | "LMS_QUIZ_ATTEMPT";
type Cursor = { at: Date; id: string; source: Source };
type FeedRow = {
  id: string;
  source: Source;
  activityId: string;
  activityTitle: string;
  activityType: string;
  classId: string;
  classCode: string;
  classTitle: string;
  academicYear: string;
  term: string;
  submittedAt: string;
  status: SubmissionStatus;
  revision: number;
  attemptNumber: number | null;
  isLate: boolean;
};

const sources: Source[] = ["ACTIVITY_SUBMISSION", "LEGACY_QUIZ_ATTEMPT", "LMS_QUIZ_ATTEMPT"];
const validStatuses = ["ALL", "AWAITING_REVIEW", "GRADED", "RESUBMITTED", "CLOSED"] as const;

function parseCursor(value: string | null): Cursor | null {
  if (!value) return null;
  const [rawDate, id, source, ...extra] = value.split("|");
  const at = rawDate ? new Date(rawDate) : null;
  if (!at || Number.isNaN(at.getTime()) || !id || id.length > 160 ||
      !source || !sources.includes(source as Source) || extra.length) return null;
  return { at, id, source: source as Source };
}

function cursorWhere(cursor: Cursor | null, source: Source) {
  if (!cursor) return {};
  const afterSameId = source < cursor.source
    ? { AND: [{ submittedAt: cursor.at }, { id: cursor.id }] }
    : null;
  return {
    OR: [
      { submittedAt: { lt: cursor.at } },
      { AND: [{ submittedAt: cursor.at }, { id: { lt: cursor.id } }] },
      ...(afterSameId ? [afterSameId] : [])
    ]
  };
}

function compareRows(a: FeedRow, b: FeedRow) {
  return Date.parse(b.submittedAt) - Date.parse(a.submittedAt) ||
    b.id.localeCompare(a.id) || b.source.localeCompare(a.source);
}

function submissionStatusFilter(status: string) {
  if (status === "AWAITING_REVIEW") return { gradedAt: null, submissionCount: 1 };
  if (status === "GRADED") return { gradedAt: { not: null } };
  if (status === "RESUBMITTED") return { gradedAt: null, submissionCount: { gt: 1 } };
  return {};
}

function legacyQuizStatusFilter(status: string) {
  if (status === "AWAITING_REVIEW") return { gradedAt: null, attemptNumber: 1 };
  if (status === "GRADED") return { gradedAt: { not: null } };
  if (status === "RESUBMITTED") return { gradedAt: null, attemptNumber: { gt: 1 } };
  return {};
}

export async function GET(request: Request) {
  const student = await requireRole("STUDENT");
  if (!student) return error("Unauthorized.", 401);

  const params = new URL(request.url).searchParams;
  const classId = params.get("classId")?.trim() || "";
  const academicYear = params.get("academicYear")?.trim() || "";
  const term = params.get("term")?.trim() || "";
  const status = params.get("status") || "ALL";
  const rawLimit = Number(params.get("limit") || 8);
  const limit = Number.isInteger(rawLimit) ? Math.min(50, Math.max(1, rawLimit)) : 8;
  const rawCursor = params.get("cursor");
  const cursor = parseCursor(rawCursor);

  if (academicYear && !/^\d{4}-\d{4}$/.test(academicYear)) return error("Choose a valid academic year.");
  if (term.length > 80 || classId.length > 160) return error("Invalid submission filter.");
  if (!(validStatuses as readonly string[]).includes(status)) return error("Choose a valid submission status.");
  if (rawCursor && !cursor) return error("The submission page cursor is invalid.");

  const principal = { id: student.id, schoolId: student.schoolId, role: "STUDENT" as const };
  try {
    return await withSchoolPrincipalContextTransaction(principal, async tx => {
  // Identity alternatives preserve compatibility with roster-linked accounts
  // and existing classes that were linked before studentUserId was populated.
  const enrollments = await tx.enrollment.findMany({
    where: {
      OR: activityEnrollmentIdentity(student),
      subject: { schoolId: student.schoolId }
    },
    orderBy: [{ subject: { academicYear: "desc" } }, { subject: { term: "asc" } }, { id: "asc" }],
    take: 1000,
    select: {
      id: true,
      subjectId: true,
      subject: { select: { id: true, code: true, title: true, academicYear: true, term: true } }
    }
  });

  const classes = [...new Map(enrollments.map(row => [row.subject.id, {
    id: row.subject.id, code: row.subject.code, title: row.subject.title,
    academicYear: row.subject.academicYear, term: row.subject.term
  }])).values()].sort((a, b) =>
    b.academicYear.localeCompare(a.academicYear) || a.term.localeCompare(b.term) || a.code.localeCompare(b.code)
  );
  if (classId && !classes.some(item => item.id === classId)) return error("Class not found.", 404);

  const thirdTermAliases = term === "3rd Semester" || term === "3rd Trimester";
  const matchingEnrollments = enrollments.filter(row =>
    (!classId || row.subjectId === classId) &&
    (!academicYear || row.subject.academicYear === academicYear) &&
    (!term || (thirdTermAliases
      ? ["3rd Semester", "3rd Trimester"].includes(row.subject.term)
      : row.subject.term === term))
  );
  const enrollmentIds = [...new Set(matchingEnrollments.map(row => row.id))];
  const subjectIds = [...new Set(matchingEnrollments.map(row => row.subjectId))];
  const subjectFilter = { id: { in: subjectIds }, schoolId: student.schoolId };
  const take = limit + 1;
  const publishedAt = new Date();
  const allowedActivityStatuses: ("OPEN" | "CLOSED")[] = status === "CLOSED"
    ? ["CLOSED"]
    : status === "ALL" ? ["OPEN", "CLOSED"] : ["OPEN"];
  const publishedClassActivities = subjectIds.length ? await tx.classActivity.findMany({
    where: {
      subjectId: { in: subjectIds },
      status: { in: allowedActivityStatuses },
      OR: [{ publishAt: null }, { publishAt: { lte: publishedAt } }]
    },
    select: { id: true }
  }) : [];
  const publishedClassActivityIds = publishedClassActivities.map(activity => activity.id);

  const [activitySubmissions, legacyQuizAttempts, lmsQuizAttempts] = await Promise.all([
    publishedClassActivityIds.length ? tx.activitySubmission.findMany({
      where: {
        enrollmentId: { in: enrollmentIds },
        activityId: { in: publishedClassActivityIds },
        offline: false,
        ...submissionStatusFilter(status),
        ...cursorWhere(cursor, "ACTIVITY_SUBMISSION")
      },
      orderBy: [{ submittedAt: "desc" }, { id: "desc" }],
      take,
      select: {
        id: true, submittedAt: true, gradedAt: true, submissionCount: true,
        activity: {
          select: {
            id: true, title: true, kind: true, status: true,
            subject: { select: { id: true, code: true, title: true, academicYear: true, term: true } }
          }
        }
      }
    }) : Promise.resolve([]),
    publishedClassActivityIds.length ? tx.quizAttempt.findMany({
      where: {
        enrollmentId: { in: enrollmentIds },
        activityId: { in: publishedClassActivityIds },
        submittedAt: { not: null },
        ...legacyQuizStatusFilter(status),
        ...cursorWhere(cursor, "LEGACY_QUIZ_ATTEMPT")
      },
      orderBy: [{ submittedAt: "desc" }, { id: "desc" }],
      take,
      select: {
        id: true, attemptNumber: true, submittedAt: true, gradedAt: true,
        activity: {
          select: {
            id: true, title: true, status: true,
            subject: { select: { id: true, code: true, title: true, academicYear: true, term: true } }
          }
        }
      }
    }) : Promise.resolve([]),
    status === "CLOSED" || !subjectIds.length ? Promise.resolve([]) : tx.lmsQuizAttempt.findMany({
      where: {
        studentId: student.id,
        submittedAt: { not: null },
        quiz: { activity: { isPublished: true, module: { isPublished: true, subject: subjectFilter } } },
        ...(status === "AWAITING_REVIEW"
          ? { status: "NEEDS_MANUAL_GRADING", attemptNumber: 1 }
          : status === "RESUBMITTED"
            ? { status: "NEEDS_MANUAL_GRADING", attemptNumber: { gt: 1 } }
            : status === "GRADED" ? { status: "SUBMITTED" } : {}),
        ...cursorWhere(cursor, "LMS_QUIZ_ATTEMPT")
      },
      orderBy: [{ submittedAt: "desc" }, { id: "desc" }],
      take,
      select: {
        id: true, attemptNumber: true, submittedAt: true, status: true, isLate: true,
        quiz: {
          select: {
            activity: {
              select: {
                id: true, title: true, type: true,
                module: {
                  select: {
                    subject: { select: { id: true, code: true, title: true, academicYear: true, term: true } }
                  }
                }
              }
            }
          }
        }
      }
    })
  ]);

  const rows: FeedRow[] = [
    ...activitySubmissions.map(row => ({
      id: row.id, source: "ACTIVITY_SUBMISSION" as const,
      activityId: row.activity.id, activityTitle: row.activity.title, activityType: row.activity.kind,
      classId: row.activity.subject.id, classCode: row.activity.subject.code, classTitle: row.activity.subject.title,
      academicYear: row.activity.subject.academicYear, term: row.activity.subject.term,
      submittedAt: row.submittedAt.toISOString(),
      status: deriveSubmissionStatus({
        closed: row.activity.status === "CLOSED", graded: row.gradedAt !== null, revision: row.submissionCount
      }),
      revision: row.submissionCount, attemptNumber: null, isLate: false
    })),
    ...legacyQuizAttempts.flatMap(row => {
      if (!row.submittedAt) return [];
      return [{
        id: row.id, source: "LEGACY_QUIZ_ATTEMPT" as const,
        activityId: row.activity.id, activityTitle: row.activity.title, activityType: "QUIZ",
        classId: row.activity.subject.id, classCode: row.activity.subject.code, classTitle: row.activity.subject.title,
        academicYear: row.activity.subject.academicYear, term: row.activity.subject.term,
        submittedAt: row.submittedAt.toISOString(),
        status: deriveSubmissionStatus({
          closed: row.activity.status === "CLOSED", graded: row.gradedAt !== null, revision: row.attemptNumber
        }),
        revision: row.attemptNumber, attemptNumber: row.attemptNumber, isLate: false
      }];
    }),
    ...lmsQuizAttempts.flatMap(row => {
      if (!row.submittedAt) return [];
      const activity = row.quiz.activity;
      const subject = activity.module.subject;
      return [{
        id: row.id, source: "LMS_QUIZ_ATTEMPT" as const,
        activityId: activity.id, activityTitle: activity.title, activityType: "LMS_QUIZ",
        classId: subject.id, classCode: subject.code, classTitle: subject.title,
        academicYear: subject.academicYear, term: subject.term,
        submittedAt: row.submittedAt.toISOString(),
        status: deriveSubmissionStatus({ graded: row.status === "SUBMITTED", revision: row.attemptNumber }),
        revision: row.attemptNumber, attemptNumber: row.attemptNumber, isLate: row.isLate
      }];
    })
  ];

  rows.sort(compareRows);
  const page = rows.slice(0, limit);
  const hasMore = rows.length > limit;
  const last = page[page.length - 1];

  return reply({
    submissions: page,
    nextCursor: hasMore && last ? `${last.submittedAt}|${last.id}|${last.source}` : null,
    classes
  });
    });
  } catch (cause) {
    if (cause instanceof SchoolPrincipalContextError) return error("Unauthorized.", 401);
    throw cause;
  }
}
