import { NextResponse } from "next/server";
import { requireRole } from "@/lib/auth";
import { SchoolPrincipalContextError, withSchoolPrincipalContextTransaction } from "@/lib/tenant-context";
import { activityHeaders } from "@/lib/class-activities";
import { deriveSubmissionStatus, type SubmissionStatus } from "@/lib/submission-monitoring";

export const dynamic = "force-dynamic";

const reply = (body: unknown, status = 200) =>
  NextResponse.json(body, { status, headers: { ...activityHeaders, "Cache-Control": "private, no-store" } });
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
  studentName: string;
  studentNumber: string | null;
  submittedAt: string;
  status: SubmissionStatus;
  revision: number;
  attemptNumber: number | null;
  score: number | null;
  maxScore: number | null;
  isLate: boolean;
};

const sources: Source[] = ["ACTIVITY_SUBMISSION", "LEGACY_QUIZ_ATTEMPT", "LMS_QUIZ_ATTEMPT"];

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
    b.id.localeCompare(a.id) ||
    b.source.localeCompare(a.source);
}

function activityStatusFilter(status: string) {
  if (status === "CLOSED") return { status: "CLOSED" as const };
  if (status === "ALL") return {};
  return { status: { not: "CLOSED" as const } };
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
  const teacher = await requireRole("TEACHER");
  if (!teacher) return error("Unauthorized.", 401);

  const params = new URL(request.url).searchParams;
  const classId = params.get("classId")?.trim() || "";
  const academicYear = params.get("academicYear")?.trim() || "";
  const term = params.get("term")?.trim() || "";
  const status = params.get("status") || "ALL";
  const rawLimit = Number(params.get("limit") || 20);
  const limit = Number.isInteger(rawLimit) ? Math.min(50, Math.max(1, rawLimit)) : 20;
  const rawCursor = params.get("cursor");
  const cursor = parseCursor(rawCursor);

  if (academicYear && !/^\d{4}-\d{4}$/.test(academicYear)) return error("Choose a valid academic year.");
  if (term.length > 80 || classId.length > 160) return error("Invalid submission filter.");
  if (!["ALL", "AWAITING_REVIEW", "GRADED", "RESUBMITTED", "CLOSED"].includes(status)) {
    return error("Choose a valid submission status.");
  }
  if (rawCursor && !cursor) return error("The submission page cursor is invalid.");

  const subjectFilter = {
    teacherId: teacher.id,
    schoolId: teacher.schoolId,
    ...(classId ? { id: classId } : {}),
    ...(academicYear ? { academicYear } : {}),
    ...(term ? { term: term === "3rd Semester" ? { in: ["3rd Semester", "3rd Trimester"] } : term } : {})
  };
  const activityFilter = { subject: subjectFilter, ...activityStatusFilter(status) };
  const take = limit + 1;

  let loaded;
  try {
    loaded = await withSchoolPrincipalContextTransaction({
      id: teacher.id,
      schoolId: teacher.schoolId,
      role: "TEACHER"
    }, async tx => {
    const [classes, activitySubmissions, legacyQuizAttempts, lmsQuizAttempts] = await Promise.all([
      tx.subject.findMany({
        where: { teacherId: teacher.id, schoolId: teacher.schoolId },
        orderBy: [{ academicYear: "desc" }, { term: "asc" }, { code: "asc" }],
        select: { id: true, code: true, title: true, academicYear: true, term: true }
      }),
      tx.activitySubmission.findMany({
        where: {
          offline: false,
          activity: activityFilter,
          ...submissionStatusFilter(status),
          ...cursorWhere(cursor, "ACTIVITY_SUBMISSION")
        },
        orderBy: [{ submittedAt: "desc" }, { id: "desc" }],
        take,
        select: {
          id: true, submittedAt: true, gradedAt: true, submissionCount: true, points: true,
          activity: {
            select: {
              id: true, title: true, kind: true, status: true, maxScore: true,
              subject: { select: { id: true, code: true, title: true, academicYear: true, term: true } }
            }
          },
          enrollment: { select: { studentName: true, studentNumber: true } }
        }
      }),
      tx.quizAttempt.findMany({
        where: {
          submittedAt: { not: null },
          activity: { ...activityFilter, kind: "QUIZ" },
          ...legacyQuizStatusFilter(status),
          ...cursorWhere(cursor, "LEGACY_QUIZ_ATTEMPT")
        },
        orderBy: [{ submittedAt: "desc" }, { id: "desc" }],
        take,
        select: {
          id: true, attemptNumber: true, submittedAt: true, gradedAt: true, points: true,
          activity: {
            select: {
              id: true, title: true, status: true, maxScore: true,
              subject: { select: { id: true, code: true, title: true, academicYear: true, term: true } }
            }
          },
          enrollment: { select: { studentName: true, studentNumber: true } }
        }
      }),
      status === "CLOSED" ? Promise.resolve([]) : tx.lmsQuizAttempt.findMany({
        where: {
          submittedAt: { not: null },
          quiz: { activity: { module: { subject: subjectFilter } } },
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
          id: true, attemptNumber: true, submittedAt: true, scoreRaw: true, scoreMax: true,
          status: true, isLate: true,
          student: { select: { fullName: true, studentNumber: true } },
          enrollment: { select: { studentName: true, studentNumber: true } },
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
      return { classes, activitySubmissions, legacyQuizAttempts, lmsQuizAttempts };
    });
  } catch (cause) {
    if (cause instanceof SchoolPrincipalContextError) return error("Unauthorized.", 401);
    throw cause;
  }
  const { classes, activitySubmissions, legacyQuizAttempts, lmsQuizAttempts } = loaded;

  if (classId && !classes.some(item => item.id === classId)) return error("Class not found.", 404);

  const rows: FeedRow[] = [
    ...activitySubmissions.map(row => ({
      id: row.id, source: "ACTIVITY_SUBMISSION" as const,
      activityId: row.activity.id, activityTitle: row.activity.title, activityType: row.activity.kind,
      classId: row.activity.subject.id, classCode: row.activity.subject.code, classTitle: row.activity.subject.title,
      academicYear: row.activity.subject.academicYear, term: row.activity.subject.term,
      studentName: row.enrollment.studentName, studentNumber: row.enrollment.studentNumber,
      submittedAt: row.submittedAt.toISOString(),
      status: deriveSubmissionStatus({
        closed: row.activity.status === "CLOSED", graded: row.gradedAt !== null, revision: row.submissionCount
      }),
      revision: row.submissionCount, attemptNumber: null, score: row.points, maxScore: row.activity.maxScore, isLate: false
    })),
    ...legacyQuizAttempts.flatMap(row => {
      if (!row.submittedAt) return [];
      return [{
        id: row.id, source: "LEGACY_QUIZ_ATTEMPT" as const,
        activityId: row.activity.id, activityTitle: row.activity.title, activityType: "QUIZ",
        classId: row.activity.subject.id, classCode: row.activity.subject.code, classTitle: row.activity.subject.title,
        academicYear: row.activity.subject.academicYear, term: row.activity.subject.term,
        studentName: row.enrollment.studentName, studentNumber: row.enrollment.studentNumber,
        submittedAt: row.submittedAt.toISOString(),
        status: deriveSubmissionStatus({
          closed: row.activity.status === "CLOSED", graded: row.gradedAt !== null, revision: row.attemptNumber
        }),
        revision: row.attemptNumber, attemptNumber: row.attemptNumber,
        score: row.points, maxScore: row.activity.maxScore, isLate: false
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
        studentName: row.enrollment?.studentName || row.student.fullName,
        studentNumber: row.enrollment?.studentNumber || row.student.studentNumber,
        submittedAt: row.submittedAt.toISOString(),
        status: deriveSubmissionStatus({ graded: row.status === "SUBMITTED", revision: row.attemptNumber }),
        revision: row.attemptNumber, attemptNumber: row.attemptNumber,
        score: row.scoreRaw, maxScore: row.scoreMax, isLate: row.isLate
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
}
