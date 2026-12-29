import { NextResponse } from "next/server";
import { z } from "zod";
import { requireRole } from "@/lib/auth";
import { readJsonBodyLimited, RequestBodyTooLargeError } from "@/lib/request-body";
import { prisma } from "@/lib/prisma";
import { SchoolPrincipalContextError, withSchoolPrincipalContextInTransaction, withSchoolPrincipalContextTransaction } from "@/lib/tenant-context";
import { activitiesExplorationOnly, assertActivitiesWritable } from "@/lib/activity-feature-flags";
import {
  activityEnrollmentIdentity, activityHeaders, gradeQuizAnswers, QuizAnswer,
  quizSnapshotSchema, sanitizeLessonHtml, isPublicationDue, filterStudentActivityAttachments
} from "@/lib/class-activities";


const MAX_STUDENT_ACTIVITY_REQUEST_BYTES = 2 * 1024 * 1024;
const submissionSchema = z.object({
  action: z.enum(["start-quiz", "submit-quiz"]).optional(),
  activityId: z.string().min(1).max(128),
  attemptId: z.string().min(1).max(128).optional(),
  answers: z.record(z.string().max(128), z.union([z.number().int(), z.string().max(12000)])).optional(),
  text: z.string().trim().max(12000).optional(),
});
const reply = (body: unknown, status = 200) => NextResponse.json(body, { status, headers: activityHeaders });
const error = (message: string, status = 400) => reply({ error: message }, status);


async function withStudentSchoolContext<TResult>(
  student: { id: string; schoolId: string; sessionVersion: number },
  operation: (transaction: import("@/generated/prisma/client").Prisma.TransactionClient) => Promise<TResult>
): Promise<{ ok: true; value: TResult } | { ok: false }> {
  try {
    const value = await withSchoolPrincipalContextTransaction({
      id: student.id,
      schoolId: student.schoolId,
      role: "STUDENT",
      sessionVersion: student.sessionVersion
    }, operation);
    return { ok: true, value };
  } catch (cause) {
    if (cause instanceof SchoolPrincipalContextError) return { ok: false };
    throw cause;
  }
}

function aggregateQuizScore(scores: number[], method: string) {
  if (!scores.length) return 0;
  if (method === "FIRST") return scores[0];
  if (method === "LAST") return scores[scores.length - 1];
  if (method === "AVERAGE") return scores.reduce((sum, score) => sum + score, 0) / scores.length;
  return Math.max(...scores);
}

export async function GET(request: Request) {
  const student = await requireRole("STUDENT");
  if (!student) return error("Unauthorized.", 401);
  const { searchParams } = new URL(request.url);
  const classId = searchParams.get("subjectId");
  const activityId = searchParams.get("activityId");
  const academicYear = searchParams.get("academicYear")?.trim();
  const term = searchParams.get("term")?.trim();
  if (academicYear && !/^\d{4}-\d{4}$/.test(academicYear)) return error("Choose a valid academic year.");
  const now = new Date();
  const access = await withStudentSchoolContext(student, async tx => {
    const enrollments = await tx.enrollment.findMany({
    where: { OR: activityEnrollmentIdentity(student), subject: { schoolId: student.schoolId,
      ...(academicYear ? { academicYear } : {}),
      ...(term ? { term: term === "3rd Trimester" ? { in: ["3rd Trimester", "3rd Semester"] } : term } : {}) } },
    orderBy: { id: "asc" }, take: 200,
    select: { id: true, subjectId: true, studentUserId: true,
      subject: { select: { id: true, code: true, title: true, term: true, academicYear: true,
        isPublished: true, gradeStatus: true, teacher: { select: { fullName: true } } } } }
  });
  const enrollmentByClass = new Map<string, typeof enrollments[number]>();
  for (const row of enrollments) {
    if (!enrollmentByClass.has(row.subjectId) || row.studentUserId === student.id) enrollmentByClass.set(row.subjectId, row);
  }
  const enrollmentIds = [...enrollmentByClass.values()].map(row => row.id);
  const subjectIds = classId ? [classId] : [...enrollmentByClass.keys()];
  const [rows, nextScheduled] = await Promise.all([
    tx.classActivity.findMany({
      where: {
        subjectId: { in: subjectIds },
        status: { in: ["OPEN", "CLOSED"] },
        AND: [
          { OR: [{ publishAt: null }, { publishAt: { lte: now } }] },
          ...(activityId ? [{ OR: [{ availableAt: null }, { availableAt: { lte: now } }] }] : [])
        ],
        ...(activityId ? { id: activityId } : {})
      },
      orderBy: [{ openedAt: "desc" }, { id: "desc" }], take: classId ? 50 : 20,
      select: {
      id: true, title: true, kind: true, topic: true, publishAt: true, availableAt: true, subjectId: true, status: true,
      maxScore: true, practice: true, dueAt: true, timeLimitMinutes: true, attemptsAllowed: true,
      gradingMode: true, rubric: true,
      releaseGrade: true, releaseAnswers: true,
      ...(activityId ? { questions: true, instructions: true, materialUrl: true, lessonPages: true } : {}),
      attachments: { select: { id: true, storageProvider: true, fileKey: true, fileUrl: true, fileName: true, fileSize: true, mimeType: true } },
      submissions: { where: { enrollmentId: { in: enrollmentIds } },
        select: { id: true, text: true, driveUrl: true, files: true, storageProvider: true, fileUrl: true,
          fileName: true, fileSize: true, mimeType: true, offline: true, submittedAt: true,
          attachments: { select: { id: true, storageProvider: true, fileUrl: true,
            fileName: true, fileSize: true, mimeType: true, createdAt: true } },
          points: true, feedback: true, gradedAt: true,
          rubricEvaluations: { orderBy: { gradedAt: "desc" }, take: 1,
            select: { rubricSnapshot: true, criteria: true, totalPoints: true, maximumPoints: true, feedback: true, gradedAt: true } }
        } },
      quizAttempts: { where: { enrollmentId: { in: enrollmentIds } },
        orderBy: { attemptNumber: "desc" }, select: { id: true, attemptNumber: true, startedAt: true,
          submittedAt: true, points: true, feedback: true, gradedAt: true } }
      }
    }),
    subjectIds.length ? tx.classActivity.findFirst({
      where: { subjectId: { in: subjectIds }, status: "OPEN", publishAt: { gt: now } },
      orderBy: { publishAt: "asc" }, select: { publishAt: true }
    }) : Promise.resolve(null)
    ]);
    return { enrollmentByClass, rows, nextScheduled };
  });
  if (!access.ok) return error("Unauthorized.", 401);
  const { enrollmentByClass, rows, nextScheduled } = access.value;
  if (classId && !enrollmentByClass.has(classId)) return error("Class not found.", 404);
  if (activityId && !rows.length) return error("Activity not found.", 404);
  const activities = rows.map(({ submissions, quizAttempts, questions, lessonPages, attachments, ...row }) => {
    const enrollment = enrollmentByClass.get(row.subjectId)!;
    const subject = enrollment.subject;
    const submission = submissions[0];
    const release = (subject.isPublished || row.practice) && row.releaseGrade;
    const attempts = quizAttempts.map(attempt => ({
      id: attempt.id, attemptNumber: attempt.attemptNumber, startedAt: attempt.startedAt,
      submittedAt: attempt.submittedAt, graded: attempt.gradedAt !== null,
      points: release ? attempt.points : null, feedback: release ? attempt.feedback : null
    }));
    return {
      ...row, subject,
      attachments: filterStudentActivityAttachments(attachments, row.availableAt, now)
        .filter(file => !file.fileKey?.startsWith("content-images/activity/")).map(file => ({
          id: file.id,
          name: file.fileName,
          url: file.storageProvider === "CLOUDFLARE_R2"
            ? "/api/activities/materials/download?attachmentId=" + encodeURIComponent(file.id)
            : file.fileUrl ?? "",
          storageProvider: file.storageProvider,
          fileType: file.mimeType,
          sizeBytes: Number(file.fileSize),
          extension: file.fileName.split(".").pop()?.toLowerCase() ?? ""
        })),
      instructions: typeof row.instructions === "string" ? sanitizeLessonHtml(row.instructions) : "",
      questions: activityId && row.kind === "QUIZ" && questions
        ? quizSnapshotSchema.parse(questions).map(question => ({
            id: question.id, type: question.type, prompt: question.prompt,
            options: question.options, points: question.points,
            ...(release && row.releaseAnswers ? { answer: question.answer, answerText: question.answerText } : {})
          })) : undefined,
      lessonPages: activityId && row.kind === "LESSON" && Array.isArray(lessonPages)
        ? (lessonPages as Array<{ id: string; title: string; content: string; nextPageId?: string | null; branches?: { label: string; targetPageId: string }[] }>)
            .map(page => ({ ...page, content: sanitizeLessonHtml(page.content) })) : undefined,
      attempts, attemptsRemaining: Math.max(0, row.attemptsAllowed - attempts.length),
      submission: submission ? {
        id: submission.id,
        text: submission.text, driveUrl: submission.driveUrl, files: submission.files, offline: submission.offline,
        storageProvider: submission.storageProvider,
        fileUrl: submission.storageProvider === "CLOUDFLARE_R2" ? null : submission.fileUrl,
        fileName: submission.fileName, fileSize: submission.fileSize, mimeType: submission.mimeType,
        attachments: submission.attachments.map(file => ({ ...file,
          fileUrl: file.storageProvider === "CLOUDFLARE_R2" ? null : file.fileUrl,
          fileSize: Number(file.fileSize)
        })),
        submittedAt: submission.submittedAt, graded: submission.gradedAt !== null,
        points: release ? submission.points : null,
        feedback: release ? submission.feedback : null,
        rubricEvaluation: release && submission.gradedAt && row.gradingMode === "RUBRIC"
          ? submission.rubricEvaluations[0] ?? null : null
      } : null
    };
  });
  return reply({
    activities,
    classes: [...enrollmentByClass.values()].map(({ subject }) => subject),
    nextPublishAt: nextScheduled?.publishAt ?? null
  });
}

export async function POST(request: Request) {
  const student = await requireRole("STUDENT");
  if (!student) return error("Unauthorized.", 401);
  if (student.isDemo) return error("Demo student accounts cannot create or submit quiz attempts.", 423);
  if (activitiesExplorationOnly || !assertActivitiesWritable("student")) return error("Student activity submissions are disabled during Activities exploration mode.", 423);
  let rawBody: unknown;
  try {
    rawBody = await readJsonBodyLimited(request, MAX_STUDENT_ACTIVITY_REQUEST_BYTES);
  } catch (cause) {
    const tooLarge = cause instanceof RequestBodyTooLargeError;
    return error(tooLarge ? "The activity submission request is too large." : "Check your submission and try again.", tooLarge ? 413 : 400);
  }
  const parsed = submissionSchema.safeParse(rawBody);
  if (!parsed.success) return error("Check your submission and try again.");
  const input = parsed.data;
  if (!input.action) return error("Assignment submissions now use the R2 submission endpoint.", 410);
  const now = new Date();
  const access = await withStudentSchoolContext(student, async tx => {
    const target = await tx.classActivity.findFirst({ where: {
    id: input.activityId, status: { not: "DRAFT" }, kind: "QUIZ",
    AND: [{ OR: [{ publishAt: null }, { publishAt: { lte: now } }] }],
    subject: { schoolId: student.schoolId, enrollments: { some: { OR: activityEnrollmentIdentity(student) } } }
  }, select: { id: true, subjectId: true, publishAt: true } });
  if (!target || !isPublicationDue(target.publishAt, now)) return { target: null, enrollment: null };
  const enrollmentRows = await tx.enrollment.findMany({
    where: { subjectId: target.subjectId, OR: activityEnrollmentIdentity(student) },
    orderBy: { id: "asc" }, select: { id: true, studentUserId: true }
  });
  const enrollment = enrollmentRows.find(row => row.studentUserId === student.id) ?? enrollmentRows[0] ?? null;
    return { target, enrollment };
  });
  if (!access.ok) return error("Unauthorized.", 401);
  const { target, enrollment } = access.value;
  if (!target) return error("Activity not found or not yet published.", 404);
  if (!enrollment) return error("Class enrollment not found.", 404);

  if (input.action === "start-quiz") {
    let started;
    try {
      started = await prisma.$transaction(async tx => withSchoolPrincipalContextInTransaction(tx, { id: student.id, schoolId: student.schoolId, role: "STUDENT", sessionVersion: student.sessionVersion }, async tx => {
      const lock = await tx.$queryRaw<Array<{ gradeStatus: string }>>`
        SELECT "gradeStatus" FROM "Subject" WHERE id = ${target.subjectId} AND "schoolId" = ${student.schoolId} FOR UPDATE`;
      const activity = await tx.classActivity.findFirst({ where: {
        id: target.id, subjectId: target.subjectId, kind: "QUIZ", status: "OPEN",
        AND: [{ OR: [{ publishAt: null }, { publishAt: { lte: new Date() } }] }]
      }, select: { id: true, publishAt: true, availableAt: true, dueAt: true, attemptsAllowed: true, practice: true } });
      if (!lock.length || !activity || !isPublicationDue(activity.publishAt)) return { error: "Quiz is not available.", status: 404 as const };
      const now = new Date();
      if (activity.availableAt && activity.availableAt > now) return { error: "Quiz has not opened yet.", status: 409 as const };
      if (activity.dueAt && activity.dueAt <= now) return { error: "The quiz deadline has passed.", status: 409 as const };
      if (!activity.practice && lock[0].gradeStatus !== "DRAFT") return { error: "The class record is closed for grading.", status: 409 as const };
      const pending = await tx.quizAttempt.findFirst({ where: {
        activityId: activity.id, enrollmentId: enrollment.id, submittedAt: null
      }, orderBy: { attemptNumber: "desc" } });
      if (pending) return { attempt: pending };
      const count = await tx.quizAttempt.count({ where: { activityId: activity.id, enrollmentId: enrollment.id } });
      if (count >= activity.attemptsAllowed) return { error: "You have used all allowed attempts.", status: 409 as const };
      const attempt = await tx.quizAttempt.create({ data: {
        activityId: activity.id, enrollmentId: enrollment.id, attemptNumber: count + 1
      } });
      return { attempt };
      }));
    } catch (cause) {
      if (cause instanceof SchoolPrincipalContextError) return error("Unauthorized.", 401);
      throw cause;
    }
    if ("error" in started && typeof started.error === "string") return error(started.error, started.status ?? 409);
    return reply({ attemptId: started.attempt.id, attemptNumber: started.attempt.attemptNumber,
      startedAt: started.attempt.startedAt }, 201);
  }
  const activityAccess = await withStudentSchoolContext(student, tx => tx.classActivity.findFirst({
    where: { id: target.id, subjectId: target.subjectId, status: "OPEN",
      AND: [{ OR: [{ publishAt: null }, { publishAt: { lte: now } }] }] },
    select: { id: true, kind: true, publishAt: true, dueAt: true, availableAt: true, timeLimitMinutes: true,
      questions: true, assessmentId: true, practice: true, gradingMethod: true, maxScore: true }
  }));
  if (!activityAccess.ok) return error("Unauthorized.", 401);
  const activity = activityAccess.value;
  if (!activity || !isPublicationDue(activity.publishAt, now)) return error("Activity is no longer accepting work.", 409);
  if (activity.availableAt && activity.availableAt > now) return error("This activity has not opened yet.", 409);
  if (activity.dueAt && activity.dueAt <= now) return error("The deadline has passed.", 409);

  if (input.action === "submit-quiz") {
    if (activity.kind !== "QUIZ" || !input.attemptId || !input.answers) return error("Quiz attempt details are missing.");
    const questions = quizSnapshotSchema.parse(activity.questions);
    const answerIds = Object.keys(input.answers);
    if (answerIds.length !== questions.length || questions.some(question => input.answers?.[question.id] === undefined)) {
      return error("Answer every question before submitting.");
    }
    for (const question of questions) {
      const value = input.answers[question.id];
      if (question.type === "ESSAY" || question.type === "SHORT_ANSWER") {
        if (typeof value !== "string") return error("Written answers must be text.");
      } else if (typeof value !== "number" || !Number.isInteger(value) ||
          (value !== -1 && (value < 0 || value >= question.options.length))) {
        return error("Choose a valid option for every answered multiple-choice question.");
      }
    }
    const grade = gradeQuizAnswers(questions, input.answers as Record<string, QuizAnswer>);
    let submitted;
    try {
      submitted = await prisma.$transaction(async tx => withSchoolPrincipalContextInTransaction(tx, { id: student.id, schoolId: student.schoolId, role: "STUDENT", sessionVersion: student.sessionVersion }, async tx => {
      // Match teacher close and official grade submission on the same class lock.
      const locked = await tx.$queryRaw<Array<{ gradeStatus: string }>>`
        SELECT "gradeStatus" FROM "Subject"
        WHERE id = ${target.subjectId} AND "schoolId" = ${student.schoolId}
        FOR UPDATE`;
      if (!locked.length) return { failure: "Class enrollment not found.", status: 404 as const };

      const transactionNow = new Date();
      const currentActivity = await tx.classActivity.findFirst({
        where: {
          id: activity.id,
          subjectId: target.subjectId,
          kind: "QUIZ",
          status: "OPEN",
          AND: [{ OR: [{ publishAt: null }, { publishAt: { lte: transactionNow } }] }]
        },
        select: {
          id: true, publishAt: true, availableAt: true, dueAt: true,
          timeLimitMinutes: true, assessmentId: true, practice: true, gradingMethod: true
        }
      });
      if (!currentActivity || !isPublicationDue(currentActivity.publishAt, transactionNow)) {
        return { failure: "This quiz is no longer open for submissions.", status: 409 as const };
      }
      if (currentActivity.availableAt && currentActivity.availableAt > transactionNow) {
        return { failure: "This quiz has not opened yet.", status: 409 as const };
      }
      if (currentActivity.dueAt && currentActivity.dueAt <= transactionNow) {
        return { failure: "The quiz deadline has passed.", status: 409 as const };
      }
      if (!currentActivity.practice && locked[0].gradeStatus !== "DRAFT") {
        return { failure: "The class grade record has been submitted or verified. This graded quiz is locked.", status: 409 as const };
      }

      const currentEnrollment = await tx.enrollment.findFirst({
        where: {
          id: enrollment.id,
          subjectId: target.subjectId,
          OR: activityEnrollmentIdentity(student)
        },
        select: { id: true }
      });
      if (!currentEnrollment) return { failure: "Class enrollment not found.", status: 404 as const };

      const attempt = await tx.quizAttempt.findFirst({
        where: {
          id: input.attemptId,
          activityId: currentActivity.id,
          enrollmentId: currentEnrollment.id,
          submittedAt: null
        },
        select: { id: true, startedAt: true, attemptNumber: true }
      });
      if (!attempt) return { failure: "This quiz attempt is no longer active.", status: 409 as const };
      if (currentActivity.timeLimitMinutes && transactionNow.getTime() >
        attempt.startedAt.getTime() + currentActivity.timeLimitMinutes * 60_000 + 30_000) {
        return { failure: "The time limit has expired. This attempt can no longer be submitted.", status: 409 as const };
      }

      const updated = await tx.quizAttempt.update({ where: { id: attempt.id }, data: {
        answers: input.answers, points: grade.autoGradedPoints,
        submittedAt: transactionNow, gradedAt: grade.manualGradingRequired ? null : transactionNow
      }, select: { id: true, attemptNumber: true, points: true, gradedAt: true } });

      if (!grade.manualGradingRequired && currentActivity.assessmentId) {
        const rows = await tx.quizAttempt.findMany({ where: {
          activityId: currentActivity.id, enrollmentId: currentEnrollment.id, gradedAt: { not: null }
        }, orderBy: { attemptNumber: "asc" }, select: { points: true } });
        const scores = rows.map(row => row.points ?? 0);
        const score = aggregateQuizScore(scores, currentActivity.gradingMethod);
        const cell = { enrollmentId: currentEnrollment.id, assessmentId: currentActivity.assessmentId };
        await tx.score.upsert({ where: { enrollmentId_assessmentId: cell },
          create: { ...cell, points: score }, update: { points: score, remark: null } });
      }
      return { attempt: updated, manualGrading: grade.manualGradingRequired };
      }));
    } catch (cause) {
      if (cause instanceof SchoolPrincipalContextError) return error("Unauthorized.", 401);
      throw cause;
    }
    if ("failure" in submitted) return error(submitted.failure ?? "Quiz submission could not be completed.", submitted.status ?? 409);
    return reply({
      ok: true,
      attemptId: submitted.attempt.id,
      attemptNumber: submitted.attempt.attemptNumber,
      points: submitted.attempt.gradedAt ? submitted.attempt.points : null,
      manualGrading: submitted.manualGrading
    }, 201);
  }

  return error("Assignment submissions must use the R2 submission endpoint.", 410);
}
