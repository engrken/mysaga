import { NextResponse } from "next/server";
import { requireRole } from "@/lib/auth";
import type { Prisma } from "@/generated/prisma/client";
import { SchoolPrincipalContextError, withSchoolContextTransaction, withSchoolPrincipalContextTransaction } from "@/lib/tenant-context";
import { activityEnrollmentIdentity, activityHeaders, sanitizeLessonHtml } from "@/lib/class-activities";
import { estimateReadMinutes } from "@/lib/lms-workspace";
import { buildSubmittedAssessmentKeys, hasSubmittedAssessment, type SubmittedAssessmentRow } from "@/lib/student-lms-submission-status";
import { buildLmsStudentTopicInsights, type LmsStudentTopicObservation } from "@/lib/lms-student-insights";

export const dynamic = "force-dynamic";
const reply = (body: unknown, status = 200) =>
  NextResponse.json(body, { status, headers: { ...activityHeaders, "Cache-Control": "private, no-store" } });
const error = (message: string, status = 400) => reply({ error: message }, status);

export async function GET(request: Request) {
  const student = await requireRole("STUDENT");
  if (!student) return error("Unauthorized.", 401);
  const operation = async (tx: Prisma.TransactionClient) => {

  const { searchParams } = new URL(request.url);
  const subjectId = searchParams.get("subjectId")?.trim() || null;
  const academicYear = searchParams.get("academicYear")?.trim() || null;
  const term = searchParams.get("term")?.trim() || null;
  const includeSubmissionStatus = searchParams.get("includeSubmissionStatus") === "1";
  if (academicYear && !/^\d{4}-\d{4}$/.test(academicYear)) return error("Choose a valid academic year.");
  const enrollments = await tx.enrollment.findMany({
    where: {
      OR: activityEnrollmentIdentity(student),
      subject: {
        schoolId: student.schoolId,
        ...(subjectId ? { id: subjectId } : {}),
        ...(academicYear ? { academicYear } : {}),
        ...(term ? { term: term === "3rd Trimester" ? { in: ["3rd Trimester", "3rd Semester"] } : term } : {})
      }
    },
    orderBy: { id: "asc" },
    take: 300,
    select: {
      id: true,
      subjectId: true,
      studentUserId: true,
      subject: {
        select: {
          id: true, code: true, title: true, term: true, academicYear: true, isPublished: true,
          teacher: { select: { fullName: true } }
        }
      }
    }
  });
  const bySubject = new Map<string, typeof enrollments[number]>();
  for (const row of enrollments) {
    if (!bySubject.has(row.subjectId) || row.studentUserId === student.id) bySubject.set(row.subjectId, row);
  }
  if (subjectId && !bySubject.has(subjectId)) return error("Class not found.", 404);
  const subjectIds = [...bySubject.keys()];
  if (!subjectIds.length) return reply({ classes: [], modules: [] });

  const modules = await tx.lmsModule.findMany({
    where: { classId: { in: subjectIds }, isPublished: true },
    orderBy: [{ classId: "asc" }, { orderIndex: "asc" }, { createdAt: "asc" }],
    include: {
      subject: {
        select: {
          id: true, code: true, title: true, term: true, academicYear: true, isPublished: true,
          teacher: { select: { fullName: true } }
        }
      },
      activities: {
        where: {
          isPublished: true,
          OR: [{ availableAt: null }, { availableAt: { lte: new Date() } }]
        },
        orderBy: [{ orderIndex: "asc" }, { createdAt: "asc" }],
        include: {
          quiz: {
            include: {
              attempts: {
                where: { studentId: student.id },
                orderBy: [{ attemptNumber: "desc" }],
                take: 20,
                select: {
                  id: true, attemptNumber: true, startedAt: true, submittedAt: true,
                  scoreRaw: true, scoreMax: true, scorePercent: true, isPassed: true,
                  status: true, isLate: true,
                  questionSnapshot: true,
                  responses: { select: { questionId: true, pointsEarned: true } }
                }
              }
            }
          },
          lesson: {
            include: {
              attachments: { orderBy: [{ createdAt: "asc" }] },
              progress: {
                where: { studentId: student.id },
                take: 1,
                select: { id: true, isCompleted: true, completedAt: true, lastScrollPosition: true }
              },
              prerequisite: {
                include: {
                  progress: {
                    where: { studentId: student.id },
                    take: 1,
                    select: { isCompleted: true }
                  }
                }
              }
            }
          }
        }
      }
    }
  });

  const submittedAssessmentKeys = new Set<string>();
  if (includeSubmissionStatus) {
    const candidateAssessmentIds = [...new Set(modules.flatMap(module =>
      module.activities.map(activity => activity.assessmentId).filter((id): id is string => Boolean(id))
    ))];

    if (candidateAssessmentIds.length) {
      const enrollmentIds = enrollments.map(row => row.id);
      const subjectIdByEnrollmentId = new Map(enrollments.map(row => [row.id, row.subjectId]));
      const visibleClassActivityStatuses: ("OPEN" | "CLOSED")[] = ["OPEN", "CLOSED"];
      const enrolledActivityScope = {
        assessmentId: { in: candidateAssessmentIds },
        subjectId: { in: subjectIds },
        status: { in: visibleClassActivityStatuses },
        OR: [{ publishAt: null }, { publishAt: { lte: new Date() } }]
      };

      const [assignmentSubmissions, legacyQuizAttempts] = await Promise.all([
        tx.activitySubmission.findMany({
          where: {
            enrollmentId: { in: enrollmentIds },
            offline: false,
            activity: enrolledActivityScope
          },
          select: {
            enrollmentId: true,
            activity: { select: { assessmentId: true, subjectId: true } }
          }
        }),
        tx.quizAttempt.findMany({
          where: {
            enrollmentId: { in: enrollmentIds },
            submittedAt: { not: null },
            activity: enrolledActivityScope
          },
          select: {
            enrollmentId: true,
            activity: { select: { assessmentId: true, subjectId: true } }
          }
        })
      ]);

      for (const key of buildSubmittedAssessmentKeys(
        [...assignmentSubmissions, ...legacyQuizAttempts],
        subjectIdByEnrollmentId
      )) {
        submittedAssessmentKeys.add(key);
      }
    }
  }
  const topicObservations: LmsStudentTopicObservation[] = [];
  for (const module of modules) {
    for (const activity of module.activities) {
      if (!activity.quiz) continue;
      const scoreVisible = module.subject.isPublished || activity.practice;
      if (!scoreVisible) continue;

      for (const attempt of activity.quiz.attempts) {
        if (attempt.status !== "SUBMITTED" || !attempt.submittedAt || attempt.scorePercent === null) continue;
        const snapshot = Array.isArray(attempt.questionSnapshot) ? attempt.questionSnapshot : [];
        const responsesByQuestion = new Map(attempt.responses.map(response => [response.questionId, response]));

        for (const value of snapshot) {
          if (!value || typeof value !== "object" || Array.isArray(value)) continue;
          const question = value as Record<string, unknown>;
          const questionId = typeof question.id === "string" ? question.id : "";
          const pointsPossible = typeof question.points === "number" ? question.points : NaN;
          const config = question.configJson && typeof question.configJson === "object" &&
            !Array.isArray(question.configJson)
            ? question.configJson as Record<string, unknown> : {};
          const topic = typeof config.learningTopic === "string" ? config.learningTopic.trim() : "";
          const objective = typeof config.learningObjective === "string" ? config.learningObjective.trim() : "";
          const response = responsesByQuestion.get(questionId);
          if (!questionId || !topic || !response || response.pointsEarned === null ||
              !Number.isFinite(pointsPossible) || pointsPossible <= 0 ||
              !Number.isFinite(response.pointsEarned)) continue;

          topicObservations.push({
            topic,
            objective: objective || null,
            pointsEarned: response.pointsEarned,
            pointsPossible,
            attemptId: attempt.id,
            quizId: activity.quiz.id,
            moduleTitle: module.title,
            classCode: module.subject.code
          });
        }
      }
    }
  }
  const learningTopicInsights = buildLmsStudentTopicInsights(topicObservations);

  const classRows = [...bySubject.values()].map(row => row.subject);
  const mappedModules = modules.map(module => ({
    id: module.id,
    classId: module.classId,
    title: module.title,
    description: module.description,
    orderIndex: module.orderIndex,
    subject: module.subject,
    activities: module.activities.map(activity => ({
      id: activity.id,
      type: activity.type,
      title: activity.title,
      orderIndex: activity.orderIndex,
      practice: activity.practice,
      availableAt: activity.availableAt,
      dueAt: activity.dueAt,
      hasSubmission: hasSubmittedAssessment(submittedAssessmentKeys, module.classId, activity.assessmentId),
      quiz: activity.quiz ? {
        id: activity.quiz.id,
        maxAttempts: activity.quiz.maxAttempts,
        attempts: activity.quiz.attempts.map(attempt => ({
          id: attempt.id,
          attemptNumber: attempt.attemptNumber,
          startedAt: attempt.startedAt,
          submittedAt: attempt.submittedAt,
          status: attempt.status,
          isLate: attempt.isLate,
          isPassed: (module.subject.isPublished || activity.practice) ? attempt.isPassed : null,
          scoreRaw: (module.subject.isPublished || activity.practice) ? attempt.scoreRaw : null,
          scoreMax: (module.subject.isPublished || activity.practice) ? attempt.scoreMax : null,
          scorePercent: (module.subject.isPublished || activity.practice) ? attempt.scorePercent : null
        }))
      } : null,
      lesson: activity.lesson ? (() => {
        const prerequisiteCompleted = !!activity.lesson.prerequisite?.progress[0]?.isCompleted;
        const isLocked = activity.lesson.isLocked && !activity.lesson.isPreview &&
          (!activity.lesson.prerequisiteId || !prerequisiteCompleted);
        return {
          id: activity.lesson.id,
          title: activity.title,
          slug: activity.title.toLowerCase().trim().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, ""),
          moduleId: module.id,
          orderIndex: activity.orderIndex,
          // Never return the body, media, or attachments for a locked lesson.
          body: isLocked ? "" : sanitizeLessonHtml(activity.lesson.content),
          estimatedReadMinutes: isLocked ? 0 : estimateReadMinutes(activity.lesson.content),
          media: !isLocked && activity.lesson.videoType && activity.lesson.videoUrl ? {
            sourceType: activity.lesson.videoType,
            sourceUrl: activity.lesson.videoUrl,
            durationSeconds: activity.lesson.videoDuration,
            posterUrl: activity.lesson.videoPosterUrl ?? ""
          } : null,
          attachments: isLocked ? [] : activity.lesson.attachments.filter(file => !file.fileKey?.startsWith("content-images/lms/")).map(file => ({
            id: file.id,
            name: file.fileName,
            url: file.storageProvider === "CLOUDFLARE_R2"
              ? "/api/lms/lesson-attachments/" + encodeURIComponent(file.id) + "/download"
              : file.fileUrl ?? "",
            fileKey: null,
            storageProvider: file.storageProvider,
            fileType: file.fileType,
            sizeBytes: Number(file.fileSize),
            extension: file.fileName.split(".").pop()?.toLowerCase() ?? ""
          })),
          isPreview: activity.lesson.isPreview,
          isLocked,
          prerequisiteLessonId: activity.lesson.prerequisiteId,
          completionTrigger: activity.lesson.completionTrigger,
          progress: activity.lesson.progress[0] ?? null
        };
      })() : null
    }))
  }));

  return reply({ classes: classRows, modules: mappedModules, learningTopicInsights });

  };
  try {
    return await (student.isDemo
      ? withSchoolContextTransaction(student.schoolId, operation)
      : withSchoolPrincipalContextTransaction({
          id: student.id,
          schoolId: student.schoolId,
          role: "STUDENT",
          isDemo: student.isDemo
        }, operation));
  } catch (cause) {
    if (cause instanceof SchoolPrincipalContextError) return error("Class not found or not available to this student.", 404);
    throw cause;
  }
}