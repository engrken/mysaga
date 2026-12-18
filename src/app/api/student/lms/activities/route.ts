import { NextResponse } from "next/server";
import { requireRole } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { activityEnrollmentIdentity, activityHeaders, sanitizeLessonHtml } from "@/lib/class-activities";
import { estimateReadMinutes } from "@/lib/lms-workspace";

export const dynamic = "force-dynamic";
const reply = (body: unknown, status = 200) =>
  NextResponse.json(body, { status, headers: { ...activityHeaders, "Cache-Control": "private, no-store" } });
const error = (message: string, status = 400) => reply({ error: message }, status);

export async function GET(request: Request) {
  const student = await requireRole("STUDENT");
  if (!student) return error("Unauthorized.", 401);

  const { searchParams } = new URL(request.url);
  const subjectId = searchParams.get("subjectId")?.trim() || null;
  const academicYear = searchParams.get("academicYear")?.trim() || null;
  const term = searchParams.get("term")?.trim() || null;
  if (academicYear && !/^\d{4}-\d{4}$/.test(academicYear)) return error("Choose a valid academic year.");
  const enrollments = await prisma.enrollment.findMany({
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

  const modules = await prisma.lmsModule.findMany({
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
                  status: true, isLate: true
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

  const candidateAssessmentIds = [...new Set(modules.flatMap(module =>
    module.activities.map(activity => activity.assessmentId).filter((id): id is string => Boolean(id))
  ))];
  const enrollmentIds = [...bySubject.values()].map(row => row.id);
  const visibleClassActivityStatuses: ("OPEN" | "CLOSED")[] = ["OPEN", "CLOSED"];
  const enrolledActivityScope = {
    assessmentId: { in: candidateAssessmentIds },
    subjectId: { in: subjectIds },
    status: { in: visibleClassActivityStatuses },
    OR: [{ publishAt: null }, { publishAt: { lte: new Date() } }]
  };

  type SubmittedAssessmentRow = {
    enrollmentId: string;
    activity: { assessmentId: string | null; subjectId: string };
  };
  const noSubmittedAssessments: SubmittedAssessmentRow[] = [];
  const [assignmentSubmissions, legacyQuizAttempts] = await Promise.all([
      candidateAssessmentIds.length ? prisma.activitySubmission.findMany({
        where: {
          enrollmentId: { in: enrollmentIds },
          offline: false,
          activity: enrolledActivityScope
        },
        select: {
          enrollmentId: true,
          activity: { select: { assessmentId: true, subjectId: true } }
        }
      }) : Promise.resolve(noSubmittedAssessments),
      candidateAssessmentIds.length ? prisma.quizAttempt.findMany({
        where: {
          enrollmentId: { in: enrollmentIds },
          submittedAt: { not: null },
          activity: enrolledActivityScope
        },
        select: {
          enrollmentId: true,
          activity: { select: { assessmentId: true, subjectId: true } }
        }
      }) : Promise.resolve(noSubmittedAssessments)
    ]);

  // Keep the exact class enrollment in the key; a submission from another
  // enrolled class must never suppress a task in this class.
  const submittedAssessmentKeys = new Set<string>();
  for (const row of [...assignmentSubmissions, ...legacyQuizAttempts]) {
    if (row.activity.assessmentId) {
      submittedAssessmentKeys.add(
        JSON.stringify([row.activity.subjectId, row.enrollmentId, row.activity.assessmentId])
      );
    }
  }
  const enrollmentIdBySubject = new Map([...bySubject.entries()].map(([id, row]) => [id, row.id]));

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
      hasSubmission: !!activity.assessmentId && submittedAssessmentKeys.has(JSON.stringify([
        module.classId,
        enrollmentIdBySubject.get(module.classId) ?? "",
        activity.assessmentId
      ])),
      quiz: activity.quiz ? {
        id: activity.quiz.id,
        maxAttempts: activity.quiz.maxAttempts,
        attempts: activity.quiz.attempts.map(attempt => ({
          ...attempt,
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

  return reply({ classes: classRows, modules: mappedModules });
}
