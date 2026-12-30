import { randomUUID } from "node:crypto";
import { DeleteObjectCommand, HeadObjectCommand } from "@aws-sdk/client-s3";
import { NextResponse } from "next/server";
import { z } from "zod";
import { Prisma } from "@/generated/prisma/client";
import {
  activityRubricSchema, createActivityRubricEvaluation, stableActivityRubricString, validateActivityRubric
} from "@/lib/activity-rubric";
import { requireRole } from "@/lib/auth";
import { SchoolPrincipalContextError, withSchoolPrincipalContextTransaction, withSchoolSessionReadContextTransaction } from "@/lib/tenant-context";
import { prisma } from "@/lib/prisma";
import { activityTopicSchema, activityHeaders, questionSchema, quizSnapshotSchema, lessonPagesSchema, sanitizeLessonHtml, gradeQuizAnswers, QuizAnswer } from "@/lib/class-activities";
import { CONTENT_IMAGE_MIME_TYPES, extractContentImageIds, normalizeContentImageUrls } from "@/lib/content-images";
import { verifyContentImageDrafts } from "@/lib/content-image-storage";
import { validDriveLink, validExternalStorageLink } from "@/lib/drive-link";
import { getGoogleDriveFile, googleDriveAccessToken } from "@/lib/google-drive";
import { grantClassMaterialDriveAccess } from "@/lib/google-drive-permissions";
import { reconcileGoogleDrivePermissionEntitlements } from "@/lib/google-drive-permission-lifecycle";
import { getR2BucketName, getR2Client } from "@/lib/r2";
import { assertActivitiesActionAllowed, assertActivitiesPublishEnabled, assertActivitiesWritable } from "@/lib/activity-feature-flags";
import { buildQuizStatistics } from "@/lib/activity-statistics";
import { validateActivityTotalPoints, validateLessonDraft } from "@/lib/lms-workspace";
import { readJsonBodyLimited, RequestBodyTooLargeError } from "@/lib/request-body";
import { isCrossOriginMutation } from "@/lib/request-origin";

const classActivityAttachmentSchema = z.object({
  name: z.string().trim().min(1).max(255),
  url: z.string().trim().max(2048).optional().default(""),
  fileKey: z.string().trim().min(1).max(1024).nullable().optional(),
  driveFileId: z.string().trim().min(5).max(256).nullable().optional(),
  storageProvider: z.enum(["CLOUDFLARE_R2", "GOOGLE_DRIVE", "EXTERNAL_LINK"]),
  fileType: z.string().trim().min(1).max(255),
  sizeBytes: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER)
});

const contentImageSchema = z.object({
  id: z.string().uuid(),
  fileKey: z.string().trim().min(1).max(1024),
  name: z.string().trim().min(1).max(255),
  fileType: z.enum(CONTENT_IMAGE_MIME_TYPES),
  sizeBytes: z.number().int().positive().max(5 * 1024 * 1024)
});

const id = z.string().trim().min(1).max(128);
const MAX_ACTIVITY_REQUEST_BYTES = 1024 * 1024;
const MAX_ACTIVITY_DELETE_REQUEST_BYTES = 2048;
const inputSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("bank"), question: questionSchema, topic: activityTopicSchema.optional() }),
  z.object({ action: z.literal("tag-question"), questionId: id, topic: activityTopicSchema }),
  z.object({
    action: z.literal("draft"), subjectId: id, activityId: id.optional(),
    kind: z.enum(["QUIZ", "ASSIGNMENT", "RESOURCE", "LESSON"]), title: z.string().trim().min(1).max(120)
      .refine(title => !title.toLowerCase().startsWith("attendance ·")),
    instructions: z.string().trim().max(24000).refine(value =>
      sanitizeLessonHtml(value).replace(/<[^>]*>/g, "").replace(/&(?:nbsp|amp|lt|gt|quot|#39);/gi, "x").length <= 8000,
      "Instructions cannot exceed 8,000 text characters."
    ),
    practice: z.boolean(), categoryId: id.nullable(), dueAt: z.iso.datetime({ offset: true }).nullable(),
    maxScore: z.number().min(0).max(100000),
    gradingMode: z.enum(["POINTS", "RUBRIC"]).optional().default("POINTS"),
    rubric: activityRubricSchema.nullable().optional(),
    itemWeight: z.number().positive().max(100).nullable(),
    questionIds: z.array(id).max(50),
    inlineQuestions: z.array(questionSchema).max(50).default([]),
    topic: activityTopicSchema.optional(),
    materialUrl: z.string().trim().max(2048).nullable().optional(),
    attachments: z.array(classActivityAttachmentSchema).max(40).default([]),
    inlineImages: z.array(contentImageSchema).max(40).default([]),
    availableAt: z.iso.datetime({ offset: true }).nullable().optional(),
    timeLimitMinutes: z.number().int().min(1).max(360).nullable().optional(),
    attemptsAllowed: z.number().int().min(1).max(10).optional(),
    gradingMethod: z.enum(["HIGHEST", "AVERAGE", "FIRST", "LAST"]).optional(),
    releaseGrade: z.boolean().optional(),
    releaseAnswers: z.boolean().optional(),
    lessonPages: z.array(z.unknown()).max(50).optional()
  }),
  z.object({ action: z.literal("open"), subjectId: id, activityId: id,
    publishAt: z.iso.datetime({ offset: true }).nullable().optional() }),
  z.object({ action: z.literal("reschedule"), subjectId: id, activityId: id,
    publishAt: z.iso.datetime({ offset: true }).nullable() }),
  z.object({ action: z.literal("close"), subjectId: id, activityId: id }),
  z.object({ action: z.literal("unpublish"), subjectId: id, activityId: id }),
  z.object({ action: z.literal("grade"), subjectId: id, activityId: id, submissionId: id,
    points: z.number().min(0).max(100000), feedback: z.string().trim().max(4000) }),
  z.object({ action: z.literal("grade-rubric"), subjectId: id, activityId: id, submissionId: id,
    criterionScores: z.array(z.object({ criterionId: id, levelId: id, comment: z.string().max(1000).default("") })).min(1).max(20),
    feedback: z.string().trim().max(4000) }),
  z.object({ action: z.literal("offline-grade"), subjectId: id, activityId: id, enrollmentId: id,
    points: z.number().min(0).max(100000), feedback: z.string().trim().max(4000) }),
  z.object({ action: z.literal("offline-grade-rubric"), subjectId: id, activityId: id, enrollmentId: id,
    criterionScores: z.array(z.object({ criterionId: id, levelId: id, comment: z.string().max(1000).default("") })).min(1).max(20),
    feedback: z.string().trim().max(4000) }),
  z.object({ action: z.literal("grade-quiz"), subjectId: id, activityId: id, attemptId: id,
    questionPoints: z.record(z.string().max(128), z.number().min(0).max(100000)),
    feedback: z.string().trim().max(4000) })
]);

const reply = (body: unknown, status = 200) => NextResponse.json(body, { status, headers: activityHeaders });
const error = (message: string, status = 400) => reply({ error: message }, status);
function serializeClassActivityAttachment(file: {
  id: string;
  storageProvider: "CLOUDFLARE_R2" | "GOOGLE_DRIVE" | "EXTERNAL_LINK";
  fileKey: string | null;
  fileUrl: string | null;
  driveFileId: string | null;
  fileName: string;
  fileSize: bigint;
  mimeType: string;
}) {
  return {
    id: file.id,
    name: file.fileName,
    url: file.storageProvider === "CLOUDFLARE_R2"
      ? "/api/activities/materials/download?attachmentId=" + encodeURIComponent(file.id)
      : file.fileUrl ?? "",
    fileType: file.mimeType,
    sizeBytes: Number(file.fileSize),
    extension: file.fileName.split(".").pop()?.toLowerCase() ?? "",
    fileKey: file.fileKey,
    driveFileId: file.driveFileId,
    storageProvider: file.storageProvider
  };
}

const activityFields = {
  id: true, title: true, kind: true, instructions: true, topic: true, categoryId: true, assessmentId: true,
  status: true, questions: true, materialUrl: true, publishAt: true, availableAt: true, practice: true, maxScore: true, itemWeight: true, dueAt: true,
  gradingMode: true, rubric: true, rubricLockedAt: true,
  timeLimitMinutes: true, attemptsAllowed: true, gradingMethod: true, releaseGrade: true, releaseAnswers: true, lessonPages: true,
  attachments: { select: { id: true, storageProvider: true, fileKey: true, fileUrl: true, driveFileId: true, fileName: true, fileSize: true, mimeType: true, createdAt: true } },
  _count: { select: { submissions: true, quizAttempts: true } }
} as const;

async function verifyClassActivityAttachments(
  subjectId: string,
  teacherId: string,
  schoolId: string,
  attachments: z.infer<typeof classActivityAttachmentSchema>[],
  driveConnection: Awaited<ReturnType<typeof prisma.googleDriveConnection.findUnique>>
) {
  const verified: Array<{
    storageProvider: "CLOUDFLARE_R2" | "GOOGLE_DRIVE" | "EXTERNAL_LINK";
    fileKey: string | null;
    fileUrl: string | null;
    driveFileId: string | null;
    fileName: string;
    fileSize: bigint;
    mimeType: string;
  }> = [];

  for (const attachment of attachments) {
    if (attachment.storageProvider === "EXTERNAL_LINK") {
      if (!validExternalStorageLink(attachment.url)) {
        throw new Error("Use an HTTPS sharing/download link from a supported file-storage provider.");
      }
      verified.push({
        storageProvider: "EXTERNAL_LINK", fileKey: null, fileUrl: attachment.url,
        driveFileId: null, fileName: attachment.name, fileSize: BigInt(attachment.sizeBytes),
        mimeType: attachment.fileType
      });
      continue;
    }
    if (attachment.storageProvider === "GOOGLE_DRIVE") {
      if (!driveConnection || !attachment.driveFileId || !validDriveLink(attachment.url) || attachment.fileKey) {
        throw new Error("Reconnect Google Drive and upload this class material again.");
      }
      const file = await getGoogleDriveFile(driveConnection, attachment.driveFileId);
      const properties = file.appProperties ?? {};
      if (
        file.id !== attachment.driveFileId ||
        properties.sagaSchoolId !== schoolId ||
        properties.sagaClassId !== subjectId ||
        properties.sagaTeacherId !== teacherId ||
        properties.sagaPurpose !== "class-activity-material" ||
        file.mimeType !== attachment.fileType ||
        Number(file.size) !== attachment.sizeBytes
      ) throw new Error("A Google Drive material could not be verified for this class and teacher.");
      verified.push({
        storageProvider: "GOOGLE_DRIVE", fileKey: null,
        fileUrl: file.webViewLink || "https://drive.google.com/file/d/" + encodeURIComponent(file.id) + "/view",
        driveFileId: file.id, fileName: file.name, fileSize: BigInt(attachment.sizeBytes),
        mimeType: file.mimeType
      });
      continue;
    }

    const prefix = "activity-materials/" + subjectId + "/" + teacherId + "-";
    if (!attachment.fileKey || attachment.url || attachment.fileKey.includes("..") ||
        attachment.fileKey.includes("\\") || !attachment.fileKey.startsWith(prefix)) {
      throw new Error("A class material does not belong to this teacher and class.");
    }
    const object = await getR2Client().send(new HeadObjectCommand({
      Bucket: getR2BucketName(), Key: attachment.fileKey
    }));
    if (object.ContentLength !== attachment.sizeBytes || object.ContentType !== attachment.fileType) {
      throw new Error("A class material could not be verified. Upload it again.");
    }
    verified.push({
      storageProvider: "CLOUDFLARE_R2", fileKey: attachment.fileKey, fileUrl: null,
      driveFileId: null, fileName: attachment.name, fileSize: BigInt(attachment.sizeBytes),
      mimeType: attachment.fileType
    });
  }
  return verified;
}

export async function GET(request: Request) {
  const teacher = await requireRole("TEACHER");
  if (!teacher) return error("Unauthorized.", 401);
  try {
    return await withSchoolSessionReadContextTransaction({ id: teacher.id, schoolId: teacher.schoolId, role: "TEACHER", sessionVersion: teacher.sessionVersion, isDemo: teacher.isDemo }, async tx => {
      const subjectScope = { teacherId: teacher.id, schoolId: teacher.schoolId };
  const { searchParams } = new URL(request.url);
  const subjectId = searchParams.get("subjectId");
  const activityId = searchParams.get("activityId");
  if (searchParams.get("view") === "recent") {
    const rows = await tx.activitySubmission.findMany({
      where: { activity: { subject: subjectScope } },
      orderBy: [{ updatedAt: "desc" }, { id: "desc" }], take: 10,
      select: { id: true, updatedAt: true, gradedAt: true, enrollment: { select: { studentName: true } },
        activity: { select: { id: true, title: true, subject: { select: { id: true, code: true, title: true } } } } }
    });
    return reply({ submissions: rows });
  }
  if (!subjectId) return error("Choose a class.");
  const subject = await tx.subject.findFirst({ where: { id: subjectId, ...subjectScope }, select: { id: true } });
  if (!subject) return error("Class not found.", 404);
  if (searchParams.get("view") === "stats") {
    if (!activityId) return error("Choose a quiz.", 400);
    const activity = await tx.classActivity.findFirst({
      where: { id: activityId, subjectId, kind: "QUIZ", subject: subjectScope },
      select: { title: true, questions: true, maxScore: true, gradingMethod: true }
    });
    if (!activity) return error("Quiz not found.", 404);
    const attempts = await tx.quizAttempt.findMany({
      where: { activityId, submittedAt: { not: null } },
      orderBy: [{ enrollmentId: "asc" }, { attemptNumber: "asc" }],
      select: { enrollmentId: true, answers: true, points: true, manualGrades: true, gradedAt: true }
    });
    return reply(buildQuizStatistics(activity.title, quizSnapshotSchema.parse(activity.questions),
      attempts, activity.gradingMethod, activity.maxScore));
  }
  if (activityId) {
    const activity = await tx.classActivity.findFirst({
      where: { id: activityId, subjectId }, select: { id: true }
    });
    if (!activity) return error("Activity not found.", 404);
    const cursor = searchParams.get("cursor");
    const submissionId = searchParams.get("submissionId");
    if (cursor && !await tx.activitySubmission.findFirst({ where: { id: cursor, activityId }, select: { id: true } })) {
      return error("Invalid submission page.");
    }
    const rows = await tx.activitySubmission.findMany({
      where: { activityId, ...(submissionId ? { id: submissionId } : {}) },
      orderBy: { id: "asc" }, take: submissionId ? 1 : 31,
      ...(!submissionId && cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
      select: { id: true, text: true, driveUrl: true, files: true, storageProvider: true, fileUrl: true,
        fileName: true, fileSize: true, mimeType: true, points: true, feedback: true,
        offline: true, submittedAt: true, gradedAt: true,
        rubricEvaluations: { orderBy: { gradedAt: "desc" }, take: 1,
          select: { rubricSnapshot: true, criteria: true, totalPoints: true, maximumPoints: true, feedback: true, gradedAt: true } },
        attachments: { select: { id: true, storageProvider: true, fileUrl: true,
          fileName: true, fileSize: true, mimeType: true, createdAt: true } },
        enrollment: { select: { id: true, studentName: true, studentNumber: true } } }
    });
    const [roster, quizAttempts] = await Promise.all([
      tx.enrollment.findMany({ where: { subjectId }, orderBy: { studentName: "asc" },
        select: { id: true, studentName: true, studentNumber: true } }),
      tx.quizAttempt.findMany({ where: { activityId, submittedAt: { not: null } }, orderBy: [{ enrollmentId: "asc" }, { attemptNumber: "desc" }],
        select: { id: true, enrollmentId: true, attemptNumber: true, answers: true, points: true, manualGrades: true, feedback: true,
          startedAt: true, submittedAt: true, gradedAt: true, enrollment: { select: { studentName: true, studentNumber: true } } } })
    ]);
    return reply({ submissions: rows.slice(0, 30).map(row => ({
      ...row,
      // Sanitize again at the teacher delivery boundary so legacy submissions are safe to render as Canvas HTML.
      text: row.text ? sanitizeLessonHtml(row.text) : null,
      rubricEvaluation: row.gradedAt ? row.rubricEvaluations[0] ?? null : null,
      rubricEvaluations: undefined,
      fileUrl: row.storageProvider === "CLOUDFLARE_R2" ? null : row.fileUrl,
      attachments: row.attachments.map(file => ({ ...file,
        fileUrl: file.storageProvider === "CLOUDFLARE_R2" ? null : file.fileUrl,
        fileSize: Number(file.fileSize)
      }))
    })), nextCursor: !submissionId && rows.length > 30 ? rows[29].id : null, roster, quizAttempts });
  }
  const topic = searchParams.get("topic");
  if (topic && topic.length > 100) return error("Invalid topic.");
  const [activities, bank, topics] = await Promise.all([
    tx.classActivity.findMany({ where: { subjectId }, orderBy: { createdAt: "desc" }, take: 50, select: activityFields }),
    tx.bankQuestion.findMany({ where: { teacherId: teacher.id, ...(topic === "" ? { topic: null } : topic ? { topic: { equals: topic, mode: "insensitive" } } : {}) }, orderBy: { createdAt: "desc" }, take: 200,
      select: { id: true, prompt: true, topic: true, type: true, answerText: true, points: true } }),
    tx.bankQuestion.groupBy({ by: ["topic"], where: { teacherId: teacher.id, topic: { not: null } }, orderBy: { topic: "asc" } })
  ]);
  const assessmentIds = activities.flatMap(activity => activity.assessmentId ? [activity.assessmentId] : []);
  const scoredRows = assessmentIds.length ? await tx.score.groupBy({
    by: ["assessmentId"],
    where: {
      assessmentId: { in: assessmentIds },
      OR: [
  { points: { not: null }, remark: null },
  { points: { not: null }, remark: { not: "EXCUSED" } },
  { remark: { in: ["PRESENT", "LATE", "ABSENT", "DID_NOT_SUBMIT"] } }
]
    },
    _count: { _all: true }
  }) : [];
  const scoreCountByAssessment = new Map(scoredRows.map(row => [row.assessmentId, row._count._all]));
  return reply({ activities: activities.map(activity => ({
    ...activity,
    assessedScoreCount: activity.assessmentId ? scoreCountByAssessment.get(activity.assessmentId) ?? 0 : 0,
    instructions: sanitizeLessonHtml(activity.instructions),
    attachments: activity.attachments.filter(file => !file.fileKey?.startsWith("content-images/activity/")).map(serializeClassActivityAttachment)
  })), bank,
    topics: [...new Map(topics.map(({topic}) => [topic!.toLowerCase(), topic])).values()] });
    });
  } catch (cause) {
    if (cause instanceof SchoolPrincipalContextError) return error("Your school account is no longer active. Sign in again.", 401);
    console.error("Teacher activity read failed:", cause);
    return error("Could not load class activities.", 500);
  }
}

export async function POST(request: Request) {
  if (isCrossOriginMutation(request)) return error("Cross-origin class activity changes are not allowed.", 403);
  const teacher = await requireRole("TEACHER");
  if (!teacher) return error("Unauthorized.", 401);
  if (!assertActivitiesWritable("teacher")) return error("Class Activities is in read-only beta mode.", 423);
  let rawBody: unknown;
  try {
    rawBody = await readJsonBodyLimited(request, MAX_ACTIVITY_REQUEST_BYTES);
  } catch (cause) {
    const tooLarge = cause instanceof RequestBodyTooLargeError;
    return error(tooLarge ? "The class activity request is too large." : "Check the activity settings and try again.", tooLarge ? 413 : 400);
  }
  const parsed = inputSchema.safeParse(rawBody);
  if (!parsed.success) return error("Check the activity settings and try again.");
  const input = parsed.data;
  if ((input.action === "open" || input.action === "reschedule") && !assertActivitiesPublishEnabled()) {
    return error("Publishing is disabled during exploration mode.", 423);
  }
  if (!assertActivitiesActionAllowed(input.action)) {
    return error("Exploration mode only allows saving drafts and managing the question bank. Publishing, submissions, grading, and changes to opened activities are disabled.", 423);
  }
  if (input.action === "tag-question" || input.action === "bank") {
    try {
      const result = await withSchoolPrincipalContextTransaction({
        id: teacher.id, schoolId: teacher.schoolId, role: "TEACHER",
        sessionVersion: teacher.sessionVersion, isDemo: teacher.isDemo
      }, async tx => input.action === "tag-question"
        ? { updated: await tx.bankQuestion.updateMany({
            where: { id: input.questionId, teacherId: teacher.id },
            data: { topic: input.topic || null }
          }) }
        : { question: await tx.bankQuestion.create({
            data: { teacherId: teacher.id, topic: input.topic || null, ...input.question },
            select: { id: true, prompt: true, options: true, answer: true }
          }) });
      if ("question" in result) return reply({ question: result.question }, 201);
      return result.updated.count ? reply({ ok: true }) : error("Question not found.", 404);
    } catch (cause) {
      if (cause instanceof SchoolPrincipalContextError) return error("Your school account is no longer active. Sign in again.", 401);
      throw cause;
    }
  }

  let verifiedActivityAttachments: Awaited<ReturnType<typeof verifyClassActivityAttachments>> = [];
  let verifiedInlineImages: Awaited<ReturnType<typeof verifyContentImageDrafts>> = [];
  if (input.action === "draft") {
    try {
      const driveConnection = input.attachments.some(file => file.storageProvider === "GOOGLE_DRIVE" && file.driveFileId)
        ? await withSchoolPrincipalContextTransaction({
            id: teacher.id, schoolId: teacher.schoolId, role: "TEACHER",
            sessionVersion: teacher.sessionVersion, isDemo: teacher.isDemo
          }, tx => tx.googleDriveConnection.findUnique({
            where: { schoolId_teacherId: { schoolId: teacher.schoolId, teacherId: teacher.id }
          }))
        : null;
      verifiedActivityAttachments = await verifyClassActivityAttachments(
        input.subjectId, teacher.id, teacher.schoolId, input.attachments, driveConnection
      );
      verifiedInlineImages = await verifyContentImageDrafts(
        input.subjectId, teacher.id, "CLASS_ACTIVITY", input.inlineImages
      );
    } catch (cause) {
      return error(cause instanceof Error ? cause.message : "One or more class materials could not be verified.", 422);
    }
  }

  let previousR2KeysToDelete: string[] = [];
  let unusedInlineImageKeys: string[] = [];
  let response: NextResponse;
  try {
    response = await withSchoolPrincipalContextTransaction({
      id: teacher.id, schoolId: teacher.schoolId, role: "TEACHER",
      sessionVersion: teacher.sessionVersion, isDemo: teacher.isDemo
    }, async tx => {
    const locked = await tx.$queryRaw<Array<{ gradeStatus: string }>>`
      SELECT "gradeStatus" FROM "Subject"
      WHERE id = ${input.subjectId} AND "teacherId" = ${teacher.id} AND "schoolId" = ${teacher.schoolId}
      FOR UPDATE`;
    if (!locked.length) return error("Class not found.", 404);
    const activity = input.activityId ? await tx.classActivity.findFirst({
      where: { id: input.activityId, subjectId: input.subjectId }
    }) : null;
    if (input.activityId && !activity) return error("Activity not found.", 404);
    if (input.action === "draft" && activity?.kind === "QUIZ") {
      const attempts = await tx.quizAttempt.count({ where: { activityId: activity.id } });
      if (attempts > 0) {
        return error("This quiz already has student attempts. Its questions are locked to protect the existing responses and grades; create a new quiz for revised questions.", 409);
      }
    }

    if (input.action === "unpublish") {
      if (locked[0].gradeStatus !== "DRAFT") {
        return error("Recall the class record to Draft before moving learning items to Draft.", 409);
      }
      if (activity?.status !== "OPEN") return error("Only published learning items can be moved to Draft.", 409);
      await tx.classActivity.update({
        where: { id: activity.id },
        data: { status: "DRAFT", openedAt: null, publishAt: null }
      });
      await tx.auditEvent.create({
        data: {
          actorId: teacher.id,
          entity: "activity",
          entityId: activity.id,
          action: "returned published class activity to draft"
        }
      });
      return reply({ ok: true });
    }

    if (input.action === "close") {
      if (activity?.status !== "OPEN") return error("Open the activity before closing it.", 409);
      if (activity.publishAt && activity.publishAt > new Date()) return error("Change or publish the scheduled activity before closing it.", 409);
      await tx.classActivity.update({ where: { id: activity.id }, data: activity.kind === "RESOURCE" ? { status: "DRAFT", openedAt: null, publishAt: null } : { status: "CLOSED" } });
      return reply({ ok: true });
    }
    if (input.action === "reschedule" && activity) {
      const now = new Date();
      if (activity.status !== "OPEN" || !activity.publishAt || activity.publishAt <= now) {
        return error("Only an activity awaiting scheduled publication can be rescheduled.", 409);
      }
      const submissions = await tx.activitySubmission.count({ where: { activityId: activity.id } });
      const attempts = await tx.quizAttempt.count({ where: { activityId: activity.id } });
      if (submissions || attempts) return error("This scheduled activity already has student work and can no longer be rescheduled.", 409);
      const publishAt = input.publishAt ? new Date(input.publishAt) : null;
      if (publishAt && publishAt <= now) return error("Choose a future publication time or publish now.");
      if (activity.dueAt && activity.dueAt <= (publishAt ?? now)) return error("Publication must be scheduled before the activity deadline.");
      await tx.classActivity.update({ where: { id: activity.id }, data: { publishAt } });
      await tx.auditEvent.create({ data: { actorId: teacher.id, entity: "activity", entityId: activity.id,
        action: publishAt ? "rescheduled class activity publication" : "published scheduled class activity immediately" } });
      return reply({ ok: true, publishAt });
    }
    if (input.action === "open" && activity?.status === "OPEN") return reply({ ok: true, assessmentId: activity.assessmentId });
    if (locked[0].gradeStatus !== "DRAFT") return error("Recall the class record to draft before making this change.", 409);

    if (input.action === "draft") {
      if (activity?.status === "CLOSED") return error("Submissions were closed by the teacher. Closed learning items cannot be edited.", 409);
      if (activity && activity.kind !== input.kind) return error("The learning-item type cannot be changed after the item is created.", 409);
      const practice = input.kind === "RESOURCE" || input.kind === "LESSON" || input.practice;
      const gradingMode = input.kind === "ASSIGNMENT" ? input.gradingMode : "POINTS";
      const rubricValidation = gradingMode === "RUBRIC" ? validateActivityRubric(input.rubric) : null;
      if (gradingMode === "RUBRIC" && (!rubricValidation || !rubricValidation.valid)) {
        return error(rubricValidation && !rubricValidation.valid
          ? rubricValidation.message : "Configure at least one valid rubric before saving this assignment.");
      }
      const rubric = rubricValidation?.valid ? rubricValidation.rubric : null;
      const maxScore = gradingMode === "RUBRIC" && rubricValidation?.valid
        ? rubricValidation.maximumPoints : input.maxScore;
      if (activity && input.kind === "ASSIGNMENT" && (
        (activity.gradingMode ?? "POINTS") !== gradingMode ||
        stableActivityRubricString(activity.rubric ?? null) !== stableActivityRubricString(rubric)
      )) {
        if (activity.rubricLockedAt) {
          return error("This rubric was already published and is locked. Create a new assignment to use different criteria or performance levels.", 409);
        }
        const [submissionCount, recordedScoreCount] = await Promise.all([
          tx.activitySubmission.count({ where: { activityId: activity.id } }),
          activity.assessmentId ? tx.score.count({ where: { assessmentId: activity.assessmentId } }) : Promise.resolve(0)
        ]);
        if (submissionCount > 0 || recordedScoreCount > 0) {
          return error("This rubric is locked because student work or gradebook marks already exist. Create a new assignment to change its criteria or performance levels.", 409);
        }
      }
      if (activity?.assessmentId && activity.practice !== practice) {
        return error("Practice status cannot be changed on an existing Record Scores item. Create a new learning item instead.", 409);
      }
      const lessonPages = input.kind === "LESSON"
        ? lessonPagesSchema.parse(input.lessonPages).map(page => ({ ...page, content: normalizeContentImageUrls(page.content, "CLASS_ACTIVITY") }))
        : null;
      const normalizedInstructions = normalizeContentImageUrls(input.instructions, "CLASS_ACTIVITY");
      const contentImageIds = extractContentImageIds([
        normalizedInstructions,
        ...(lessonPages ?? []).map(page => page.content)
      ].join(" "));
      if (contentImageIds.length > 40) return error("A learning item can contain up to 40 inline Canvas images.", 422);
      const submittedImageById = new Map(verifiedInlineImages.map(image => [image.id, image]));
      const existingInlineImages = activity && contentImageIds.length
        ? await tx.classActivityAttachment.findMany({
            where: {
              activityId: activity.id,
              id: { in: contentImageIds },
              storageProvider: "CLOUDFLARE_R2",
              fileKey: { startsWith: "content-images/activity/" + input.subjectId + "/" + teacher.id + "/" }
            },
            select: { id: true, fileKey: true, fileName: true, fileSize: true, mimeType: true }
          })
        : [];
      const existingImageIds = new Set(existingInlineImages.map(image => image.id));
      if (contentImageIds.some(imageId => !submittedImageById.has(imageId) && !existingImageIds.has(imageId))) {
        return error("One or more Content Canvas images are not attached to this learning item. Reinsert the image and save again.", 422);
      }
      const usedInlineImages = verifiedInlineImages.filter(image => contentImageIds.includes(image.id) && !existingImageIds.has(image.id));
      unusedInlineImageKeys = verifiedInlineImages.filter(image => !contentImageIds.includes(image.id)).map(image => image.fileKey);
      if (input.kind === "LESSON") {
        const lessonError = validateLessonDraft(input.title, lessonPages?.map(page => page.content).join(" ") ?? "");
        if (lessonError) return error(lessonError);
      }
      if (input.kind === "ASSIGNMENT" && maxScore <= 0) {
        return error("Assignments must have positive maximum points.");
      }
      if (!practice && input.categoryId && !await tx.gradeCategory.findFirst({
        where: { id: input.categoryId, subjectId: input.subjectId, children: { none: {} } }, select: { id: true }
      })) return error("Choose an assessment category from this class.");
      if (input.materialUrl && !validExternalStorageLink(input.materialUrl)) {
        return error("Use an HTTPS sharing link from Google Drive, OneDrive, Dropbox, or another supported file-storage provider.");
      }

      const availableAt = input.availableAt ? new Date(input.availableAt) : null;
      const dueAt = input.dueAt ? new Date(input.dueAt) : null;
      if (availableAt && dueAt && availableAt >= dueAt) return error("The deadline must be after the opening date.");
      const ordered = [...new Set(input.questionIds)];
      const questions = input.kind === "QUIZ" ? await tx.bankQuestion.findMany({ where: {
        id: { in: ordered }, teacherId: teacher.id
      }, select: { id: true, prompt: true, options: true, answer: true, type: true, answerText: true, points: true } }) : [];
      if (input.kind === "QUIZ" && questions.length !== ordered.length) return error("Choose questions from your own question bank.");
      if (input.kind === "QUIZ" && ordered.length + input.inlineQuestions.length > 50) return error("A quiz can contain up to 50 questions.");
      const snapshot = input.kind === "QUIZ" ? [
        ...ordered.flatMap(questionId => questions.filter(question => question.id === questionId)
          .map(question => ({ ...question }))),
        ...input.inlineQuestions.map(question => ({ ...question, id: `inline-${randomUUID()}` }))
      ] : [];
      const scoreValidation = validateActivityTotalPoints(input.kind, snapshot);
      if (!scoreValidation.valid) return error("The quiz must have a positive total score.");
      if (activity?.assessmentId && !practice) {
        if (!input.categoryId) return error("Choose an assessment category for this Record Scores item.");
        const linkedCategory = await tx.gradeCategory.findFirst({
          where: { id: input.categoryId, subjectId: input.subjectId, children: { none: {} } },
          select: { id: true, assessments: { select: { id: true, weight: true } } }
        });
        if (!linkedCategory) return error("Choose an existing assessment category in this class.");
        if (linkedCategory.assessments.filter(item => item.id !== activity.assessmentId)
          .some(item => (item.weight === null) !== ((input.itemWeight ?? null) === null))) {
          return error("Match the class category's item weighting before saving this learning item.");
        }
        await tx.assessment.update({
          where: { id: activity.assessmentId },
          data: {
            categoryId: linkedCategory.id,
            title: input.title,
            maxScore: input.kind === "QUIZ" ? snapshot.reduce((sum, question) => sum + question.points, 0) : maxScore,
            weight: input.itemWeight ?? null,
            dueDate: ["RESOURCE", "LESSON"].includes(input.kind) ? null : dueAt
          }
        });
      }

      const data = {
        subjectId: input.subjectId, kind: input.kind, title: input.title, instructions: sanitizeLessonHtml(normalizedInstructions),
        practice, categoryId: practice ? null : input.categoryId, topic: input.topic || null,
        status: "DRAFT" as const, openedAt: null, publishAt: null,
        dueAt: ["RESOURCE", "LESSON"].includes(input.kind) ? null : dueAt, availableAt,
        materialUrl: input.kind !== "QUIZ" ? input.materialUrl || null : null,
        itemWeight: !practice && input.categoryId ? input.itemWeight : null,
        maxScore: input.kind === "QUIZ" ? snapshot.reduce((sum, question) => sum + question.points, 0)
          : ["RESOURCE", "LESSON"].includes(input.kind) ? 0 : maxScore,
        gradingMode,
        rubric: rubric ? rubric as Prisma.InputJsonValue : Prisma.DbNull,
        questions: snapshot, lessonPages: lessonPages?.map(page => ({ ...page, content: sanitizeLessonHtml(page.content) })) ?? undefined,
        timeLimitMinutes: input.kind === "QUIZ" ? input.timeLimitMinutes ?? null : null,
        attemptsAllowed: input.kind === "QUIZ" ? input.attemptsAllowed ?? 1 : 1,
        gradingMethod: input.kind === "QUIZ" ? input.gradingMethod ?? "HIGHEST" : "HIGHEST",
        releaseGrade: input.kind === "QUIZ" ? input.releaseGrade ?? true : true,
        releaseAnswers: input.kind === "QUIZ" ? input.releaseAnswers ?? false : false
      };
      if (activity?.status === "OPEN") {
        await tx.auditEvent.create({ data: {
          actorId: teacher.id, entity: "activity", entityId: activity.id,
          action: "returned published class activity to draft for editing"
        } });
      }
      const saved = activity
        ? await tx.classActivity.update({ where: { id: activity.id }, data, select: { id: true } })
        : await tx.classActivity.create({ data, select: { id: true } });
      const previousFiles = await tx.classActivityAttachment.findMany({
        where: { activityId: saved.id, storageProvider: "CLOUDFLARE_R2", fileKey: { not: null } },
        select: { fileKey: true }
      });
      await tx.classActivityAttachment.deleteMany({ where: { activityId: saved.id } });
      if (verifiedActivityAttachments.length) {
        await tx.classActivityAttachment.createMany({
          data: verifiedActivityAttachments.map(file => ({ activityId: saved.id, ...file }))
        });
      }
      const contentImageRows = [
        ...existingInlineImages.map(file => ({
          id: file.id, activityId: saved.id, storageProvider: "CLOUDFLARE_R2" as const,
          fileKey: file.fileKey, fileUrl: null, driveFileId: null, fileName: file.fileName,
          fileSize: file.fileSize, mimeType: file.mimeType
        })),
        ...usedInlineImages.filter(file => !existingImageIds.has(file.id)).map(file => ({
          id: file.id, activityId: saved.id, storageProvider: "CLOUDFLARE_R2" as const,
          fileKey: file.fileKey, fileUrl: null, driveFileId: null, fileName: file.fileName,
          fileSize: file.fileSize, mimeType: file.fileType
        }))
      ];
      if (contentImageRows.length) {
        await tx.classActivityAttachment.createMany({ data: contentImageRows });
      }
      const retainedKeys = new Set(verifiedActivityAttachments
        .filter(file => file.storageProvider === "CLOUDFLARE_R2" && file.fileKey)
        .map(file => file.fileKey as string)
        .concat(contentImageRows.map(file => file.fileKey as string)));
      previousR2KeysToDelete = previousFiles
        .map(file => file.fileKey)
        .filter((value): value is string => !!value && !retainedKeys.has(value));
      const savedActivity = await tx.classActivity.findUnique({ where: { id: saved.id }, select: activityFields });
      return reply({ activity: savedActivity ? {
        ...savedActivity,
        attachments: savedActivity.attachments.filter(file => !file.fileKey?.startsWith("content-images/activity/")).map(serializeClassActivityAttachment)
      } : null });
    }
    if (input.action === "open" && activity) {
      if (activity.status !== "DRAFT") return error("This activity is already closed.", 409);
      const now = new Date();
      const publishAt = input.publishAt ? new Date(input.publishAt) : null;
      if (publishAt && publishAt <= now) return error("Choose a future publication time or publish now.");
      if (activity.dueAt && activity.dueAt <= (publishAt ?? now)) return error("Publication must be scheduled before the activity deadline.");
      if (activity.kind === "ASSIGNMENT" && activity.gradingMode === "RUBRIC") {
        const rubricCheck = validateActivityRubric(activity.rubric, true);
        if (!rubricCheck.valid) return error(rubricCheck.message, 409);
        if (Math.abs(rubricCheck.maximumPoints - activity.maxScore) > 0.000001) {
          return error("The assignment maximum score does not match the published rubric total. Save the rubric again before publishing.", 409);
        }
      }
      if (activity.kind === "QUIZ") {
        const questions = quizSnapshotSchema.parse(activity.questions);
        if (!validateActivityTotalPoints("QUIZ", questions).valid) {
          return error("The quiz must have a positive total score.");
        }
      }
      if (activity.kind === "RESOURCE" && !activity.materialUrl && !activity.instructions &&
          !(await tx.classActivityAttachment.count({ where: { activityId: activity.id } }))) {
        return error("Add resource content, a supported file-storage link, or at least one attachment before publishing.");
      }
      if (activity.kind === "LESSON") {
        const pages = lessonPagesSchema.safeParse(activity.lessonPages);
        if (!pages.success) return error("Add at least one valid lesson page before publishing.");
        const lessonError = validateLessonDraft(activity.title, pages.data.map(page => page.content).join(" "));
        if (lessonError) return error(lessonError);
      }
      let assessmentId: string | null = activity.assessmentId;
      if (!activity.practice) {
        if (!activity.categoryId) return error("Choose an assessment category before opening a graded activity.");
        const category = await tx.gradeCategory.findFirst({
          where: { id: activity.categoryId, subjectId: input.subjectId, children: { none: {} } },
          select: { id: true, assessments: { select: { id: true, weight: true } } }
        });
        if (!category) return error("Choose an existing assessment category in the activity’s draft.", 409);
        if (category.assessments.filter(item => item.id !== activity.assessmentId)
          .some(item => (item.weight === null) !== (activity.itemWeight === null))) {
          return error("Match the class category’s item weighting before opening this activity.");
        }
        const assessmentData = {
          subjectId: input.subjectId, categoryId: category.id, title: activity.title,
          maxScore: activity.maxScore, weight: activity.itemWeight, dueDate: activity.dueAt
        };
        if (activity.assessmentId) {
          await tx.assessment.update({ where: { id: activity.assessmentId }, data: assessmentData });
        } else {
          const assessment = await tx.assessment.create({ data: assessmentData, select: { id: true } });
          assessmentId = assessment.id;
        }
      }
      await tx.classActivity.update({ where: { id: activity.id },
        data: {
          status: "OPEN", openedAt: now, publishAt, assessmentId,
          ...(activity.kind === "ASSIGNMENT" && activity.gradingMode === "RUBRIC"
            ? { rubricLockedAt: activity.rubricLockedAt ?? now } : {})
        } });
      await tx.auditEvent.create({ data: { actorId: teacher.id, entity: "activity", entityId: activity.id,
        action: publishAt ? "scheduled class activity publication" : "published class activity" } });
      return reply({ ok: true, assessmentId, publishAt });
    }
    if (input.action === "offline-grade" && activity) {
      if (activity.kind !== "ASSIGNMENT" || activity.status === "DRAFT") return error("This assignment cannot receive an offline grade.");
      if (activity.gradingMode === "RUBRIC") return error("Use rubric grading for this assignment.", 409);
      if (input.points > activity.maxScore) return error("Score exceeds the maximum points.");
      const enrollment = await tx.enrollment.findFirst({ where: { id: input.enrollmentId, subjectId: input.subjectId }, select: { id: true } });
      if (!enrollment) return error("Student is not enrolled in this class.", 404);
      const existing = await tx.activitySubmission.findUnique({
        where: { activityId_enrollmentId: { activityId: activity.id, enrollmentId: enrollment.id } }, select: { id: true }
      });
      if (existing) return error("A submission or offline grade is already recorded for this student.", 409);
      const now = new Date();
      const submission = await tx.activitySubmission.create({ data: {
        activityId: activity.id, enrollmentId: enrollment.id, offline: true,
        points: input.points, feedback: input.feedback, gradedAt: now, submittedAt: now
      }, select: { id: true } });
      if (activity.assessmentId) {
        const cell = { enrollmentId: enrollment.id, assessmentId: activity.assessmentId };
        await tx.score.upsert({ where: { enrollmentId_assessmentId: cell },
          create: { ...cell, points: input.points }, update: { points: input.points, remark: null } });
      }
      await tx.auditEvent.create({ data: { actorId: teacher.id, entity: "activity-submission", entityId: submission.id,
        action: "recorded offline assignment grade" } });
      return reply({ ok: true, submissionId: submission.id }, 201);
    }
    if (input.action === "grade-quiz" && activity) {
      if (activity.kind !== "QUIZ" || activity.status === "DRAFT") return error("This quiz cannot be graded here.");
      const questions = quizSnapshotSchema.parse(activity.questions);
      const essays = questions.filter(question => question.type === "ESSAY");
      if (!essays.length || essays.some(question => input.questionPoints[question.id] === undefined ||
          input.questionPoints[question.id] > question.points) ||
          Object.keys(input.questionPoints).some(key => !essays.some(question => question.id === key))) {
        return error("Enter a valid score for every essay question.");
      }
      const attempt = await tx.quizAttempt.findFirst({ where: {
        id: input.attemptId, activityId: activity.id, enrollment: { subjectId: input.subjectId }, submittedAt: { not: null }
      }, select: { id: true, enrollmentId: true, answers: true } });
      if (!attempt) return error("Quiz attempt not found.", 404);
      const automatic = gradeQuizAnswers(questions, (attempt.answers ?? {}) as Record<string, QuizAnswer>);
      const points = automatic.autoGradedPoints + Object.values(input.questionPoints).reduce((a, b) => a + b, 0);
      const now = new Date();
      await tx.quizAttempt.update({ where: { id: attempt.id }, data: {
        manualGrades: input.questionPoints, feedback: input.feedback, points, gradedAt: now
      } });
      if (activity.assessmentId) {
        const rows = await tx.quizAttempt.findMany({ where: {
          activityId: activity.id, enrollmentId: attempt.enrollmentId, gradedAt: { not: null }
        }, orderBy: { attemptNumber: "asc" }, select: { points: true } });
        const scores = rows.map(row => row.points ?? 0);
        const score = activity.gradingMethod === "FIRST" ? scores[0]
          : activity.gradingMethod === "LAST" ? scores[scores.length - 1]
          : activity.gradingMethod === "AVERAGE" ? scores.reduce((a, b) => a + b, 0) / scores.length : Math.max(...scores);
        const cell = { enrollmentId: attempt.enrollmentId, assessmentId: activity.assessmentId };
        await tx.score.upsert({ where: { enrollmentId_assessmentId: cell },
          create: { ...cell, points: score }, update: { points: score, remark: null } });
      }
      return reply({ ok: true, points });
    }
    if (input.action === "grade" && activity) {
      if (activity.kind !== "ASSIGNMENT" || activity.status === "DRAFT") return error("This activity cannot be graded here.");
      if (activity.gradingMode === "RUBRIC") return error("Use rubric grading for this assignment.", 409);
      if (input.points > activity.maxScore) return error("Score exceeds the maximum points.");
      const submission = await tx.activitySubmission.findFirst({
        where: { id: input.submissionId, activityId: activity.id, enrollment: { subjectId: input.subjectId } },
        select: { id: true, enrollmentId: true, points: true, feedback: true }
      });
      if (!submission) return error("Submission not found.", 404);
      if (submission.points === input.points && submission.feedback === input.feedback) return reply({ ok: true });
      await tx.activitySubmission.update({ where: { id: submission.id },
        data: { points: input.points, feedback: input.feedback, gradedAt: new Date() } });
      if (activity.assessmentId) {
        const cell = { enrollmentId: submission.enrollmentId, assessmentId: activity.assessmentId };
        await tx.score.upsert({ where: { enrollmentId_assessmentId: cell },
          create: { ...cell, points: input.points }, update: { points: input.points, remark: null } });
      }
      await tx.auditEvent.create({ data: { actorId: teacher.id, entity: "activity-submission", entityId: submission.id,
        action: `graded assignment: ${submission.points ?? "ungraded"} → ${input.points}` } });
      return reply({ ok: true });
    }
    if (input.action === "grade-rubric" && activity) {
      if (activity.kind !== "ASSIGNMENT" || activity.status === "DRAFT" || activity.gradingMode !== "RUBRIC") {
        return error("This assignment is not configured for rubric grading.", 409);
      }
      const rubricCheck = validateActivityRubric(activity.rubric, true);
      if (!rubricCheck.valid) return error(rubricCheck.message, 409);
      if (Math.abs(rubricCheck.maximumPoints - activity.maxScore) > 0.000001) {
        return error("The rubric total no longer matches this assignment's gradebook maximum.", 409);
      }
      const submission = await tx.activitySubmission.findFirst({
        where: { id: input.submissionId, activityId: activity.id, enrollment: { subjectId: input.subjectId } },
        select: { id: true, enrollmentId: true, points: true }
      });
      if (!submission) return error("Submission not found.", 404);
      let evaluation;
      try {
        evaluation = createActivityRubricEvaluation(
          rubricCheck.rubric, input.criterionScores, input.feedback, new Date().toISOString()
        );
      } catch (cause) {
        return error(cause instanceof Error ? cause.message : "The rubric evaluation is incomplete.", 422);
      }
      const gradedAt = new Date(evaluation.gradedAt);
      await tx.activitySubmission.update({ where: { id: submission.id },
        data: { points: evaluation.totalPoints, feedback: evaluation.feedback, gradedAt } });
      await tx.activityRubricEvaluation.create({ data: {
        submissionId: submission.id,
        rubricSnapshot: evaluation.rubricSnapshot as Prisma.InputJsonValue,
        criteria: evaluation.criteria as Prisma.InputJsonValue,
        totalPoints: evaluation.totalPoints,
        maximumPoints: evaluation.maximumPoints,
        feedback: evaluation.feedback
      } });
      if (activity.assessmentId) {
        const cell = { enrollmentId: submission.enrollmentId, assessmentId: activity.assessmentId };
        await tx.score.upsert({ where: { enrollmentId_assessmentId: cell },
          create: { ...cell, points: evaluation.totalPoints },
          update: { points: evaluation.totalPoints, remark: null } });
      }
      await tx.auditEvent.create({ data: {
        actorId: teacher.id, entity: "activity-submission", entityId: submission.id,
        action: `graded assignment with rubric: ${submission.points ?? "ungraded"} → ${evaluation.totalPoints}`
      } });
      return reply({ ok: true, points: evaluation.totalPoints, maximumPoints: evaluation.maximumPoints });
    }
    if (input.action === "offline-grade-rubric" && activity) {
      if (activity.kind !== "ASSIGNMENT" || activity.status === "DRAFT" || activity.gradingMode !== "RUBRIC") {
        return error("This assignment is not available for offline rubric grading.", 409);
      }
      const rubricCheck = validateActivityRubric(activity.rubric, true);
      if (!rubricCheck.valid) return error(rubricCheck.message, 409);
      if (Math.abs(rubricCheck.maximumPoints - activity.maxScore) > 0.000001) {
        return error("The rubric total no longer matches this assignment's gradebook maximum.", 409);
      }
      const enrollment = await tx.enrollment.findFirst({
        where: { id: input.enrollmentId, subjectId: input.subjectId }, select: { id: true }
      });
      if (!enrollment) return error("Student is not enrolled in this class.", 404);
      const existing = await tx.activitySubmission.findUnique({
        where: { activityId_enrollmentId: { activityId: activity.id, enrollmentId: enrollment.id } },
        select: { id: true }
      });
      if (existing) return error("A submission or offline grade is already recorded for this student.", 409);
      let evaluation;
      try {
        evaluation = createActivityRubricEvaluation(
          rubricCheck.rubric, input.criterionScores, input.feedback, new Date().toISOString()
        );
      } catch (cause) {
        return error(cause instanceof Error ? cause.message : "The rubric evaluation is incomplete.", 422);
      }
      const gradedAt = new Date(evaluation.gradedAt);
      const submission = await tx.activitySubmission.create({ data: {
        activityId: activity.id, enrollmentId: enrollment.id, offline: true,
        points: evaluation.totalPoints, feedback: evaluation.feedback, gradedAt, submittedAt: gradedAt
      }, select: { id: true } });
      await tx.activityRubricEvaluation.create({ data: {
        submissionId: submission.id,
        rubricSnapshot: evaluation.rubricSnapshot as Prisma.InputJsonValue,
        criteria: evaluation.criteria as Prisma.InputJsonValue,
        totalPoints: evaluation.totalPoints,
        maximumPoints: evaluation.maximumPoints,
        feedback: evaluation.feedback
      } });
      if (activity.assessmentId) {
        const cell = { enrollmentId: enrollment.id, assessmentId: activity.assessmentId };
        await tx.score.upsert({ where: { enrollmentId_assessmentId: cell },
          create: { ...cell, points: evaluation.totalPoints },
          update: { points: evaluation.totalPoints, remark: null } });
      }
      await tx.auditEvent.create({ data: {
        actorId: teacher.id, entity: "activity-submission", entityId: submission.id,
        action: "recorded offline assignment grade with rubric"
      } });
      return reply({ ok: true, submissionId: submission.id, points: evaluation.totalPoints }, 201);
    }
    return error("Unsupported activity change.");
    });
  } catch (cause) {
    if (cause instanceof SchoolPrincipalContextError) return error("Your school session changed. Sign in again.", 401);
    throw cause;
  }

  // A saved edit returns an activity to Draft; retire its previous class-material grants.
  if (input.action === "draft" && input.activityId && response.status < 400) {
    try {
      const cleanup = await reconcileGoogleDrivePermissionEntitlements({
        schoolId: teacher.schoolId,
        subjectId: input.subjectId,
        activityId: input.activityId,
        purpose: "CLASS_MATERIAL"
      });
      if (cleanup.pending) console.error("Class activity Drive permission cleanup pending:", cleanup.pending);
    } catch (cause) {
      console.error("Class activity Drive permission cleanup deferred:", cause);
    }
  }

  // Grant Drive readers only after the learning item is published, never while it is a draft.
  const publishAccessActivityId = input.action === "open"
    ? input.activityId
    : input.action === "reschedule" && !input.publishAt
      ? input.activityId
      : null;
  if (publishAccessActivityId && response.status < 400) {
    try {
      const accessNow = new Date();
      const published = await withSchoolPrincipalContextTransaction({
        id: teacher.id, schoolId: teacher.schoolId, role: "TEACHER", sessionVersion: teacher.sessionVersion, isDemo: teacher.isDemo
      }, tx => tx.classActivity.findFirst({
        where: {
          id: publishAccessActivityId,
          subjectId: input.subjectId,
          status: "OPEN",
          AND: [
            { OR: [{ publishAt: null }, { publishAt: { lte: accessNow } }] },
            { OR: [{ availableAt: null }, { availableAt: { lte: accessNow } }] }
          ]
        },
        select: {
          attachments: {
            where: { storageProvider: "GOOGLE_DRIVE", driveFileId: { not: null } },
            select: { driveFileId: true }
          }
        }
      }));
      const driveConnection = await withSchoolPrincipalContextTransaction({
        id: teacher.id, schoolId: teacher.schoolId, role: "TEACHER", sessionVersion: teacher.sessionVersion, isDemo: teacher.isDemo
      }, tx => tx.googleDriveConnection.findUnique({
        where: { schoolId_teacherId: { schoolId: teacher.schoolId, teacherId: teacher.id } }
      }));
      if (published?.attachments.length && driveConnection) {
        const accessToken = await googleDriveAccessToken(driveConnection);
        await grantClassMaterialDriveAccess({
          accessToken,
          files: published.attachments.flatMap(attachment =>
            attachment.driveFileId
              ? [{ fileId: attachment.driveFileId, activityId: publishAccessActivityId }]
              : []
          ),
          schoolId: teacher.schoolId,
          subjectId: input.subjectId,
          teacherId: teacher.id,
          ownerGoogleSubject: driveConnection.googleSubject
        });
      }
    } catch (cause) {
      console.error("Published class material Drive access provisioning deferred:", cause);
      // Published content stays available in SAGA, but no public Drive permission is created.
      // Student Google sign-in retries published-material synchronization.
    }
  }

  // Delete replaced private objects only after the database transaction commits.
  for (const oldKey of [...new Set([...previousR2KeysToDelete, ...unusedInlineImageKeys])]) {
    try {
      await getR2Client().send(new DeleteObjectCommand({ Bucket: getR2BucketName(), Key: oldKey }));
    } catch (cause) {
      console.error("Removed class activity R2 material could not be deleted:", cause);
    }
  }
  return response;
}


export async function DELETE(request: Request) {
  if (isCrossOriginMutation(request)) return error("Cross-origin class activity changes are not allowed.", 403);
  const teacher = await requireRole("TEACHER");
  if (!teacher) return error("Unauthorized.", 401);
  if (teacher.isDemo) return error("Demo teacher accounts are read-only.", 423);
  if (!assertActivitiesWritable("teacher")) return error("Class Activities is in read-only beta mode.", 423);
  if (!assertActivitiesActionAllowed("draft")) return error("Draft management is disabled in the current Activities mode.", 423);

  let rawBody: unknown;
  try {
    rawBody = await readJsonBodyLimited(request, MAX_ACTIVITY_DELETE_REQUEST_BYTES);
  } catch (cause) {
    const tooLarge = cause instanceof RequestBodyTooLargeError;
    return error(tooLarge ? "The draft removal request is too large." : "Choose a valid learning-item draft to remove.", tooLarge ? 413 : 400);
  }
  const parsed = z.object({ subjectId: id, activityId: id }).safeParse(rawBody);
  if (!parsed.success) return error("Choose a valid learning-item draft to remove.");

  const { subjectId, activityId } = parsed.data;
  let deletedR2Keys: string[] = [];
  let response: NextResponse;
  try {
    response = await withSchoolPrincipalContextTransaction({
      id: teacher.id, schoolId: teacher.schoolId, role: "TEACHER",
      sessionVersion: teacher.sessionVersion, isDemo: teacher.isDemo
    }, async tx => {
    const locked = await tx.$queryRaw<Array<{ gradeStatus: string }>>`
      SELECT "gradeStatus" FROM "Subject"
      WHERE id = ${subjectId} AND "teacherId" = ${teacher.id} AND "schoolId" = ${teacher.schoolId}
      FOR UPDATE`;
    if (!locked.length) return error("Class not found.", 404);
    if (locked[0].gradeStatus !== "DRAFT") {
      return error("Recall the class record to Draft before removing learning items.", 409);
    }

    const activity = await tx.classActivity.findFirst({
      where: { id: activityId, subjectId },
      select: {
        id: true,
        status: true,
        assessmentId: true,
        attachments: {
          where: { storageProvider: "CLOUDFLARE_R2", fileKey: { not: null } },
          select: { fileKey: true }
        },
        _count: { select: { submissions: true, quizAttempts: true } }
      }
    });
    if (!activity) return error("Learning item not found.", 404);
    if (activity.status !== "DRAFT") return error("Only draft learning items can be removed.", 409);
    const assessedScoreCount = activity.assessmentId
      ? await tx.score.count({
          where: {
            assessmentId: activity.assessmentId,
            OR: [
  { points: { not: null }, remark: null },
  { points: { not: null }, remark: { not: "EXCUSED" } },
  { remark: { in: ["PRESENT", "LATE", "ABSENT", "DID_NOT_SUBMIT"] } }
]
          }
        })
      : 0;
    if (assessedScoreCount > 0) {
      return error(`Cannot delete this learning item: ${assessedScoreCount} student(s) already have recorded assessment scores. Keep it as Draft to preserve its Record Scores history.`, 409);
    }
    if (activity._count.submissions || activity._count.quizAttempts) {
      return error("Cannot delete this learning item because students have already submitted work or attempted its quiz. Keep it as Draft to preserve those records.", 409);
    }

    deletedR2Keys = activity.attachments
      .map(file => file.fileKey)
      .filter((value): value is string => !!value);
    await tx.classActivity.delete({ where: { id: activity.id } });
    await tx.auditEvent.create({
      data: {
        actorId: teacher.id,
        entity: "activity",
        entityId: activity.id,
        action: "removed class learning draft"
      }
    });
    return reply({ ok: true });
    });
  } catch (cause) {
    if (cause instanceof SchoolPrincipalContextError) return error("Your school session changed. Sign in again.", 401);
    throw cause;
  }

  if (response.status < 400) {
    try {
      const cleanup = await reconcileGoogleDrivePermissionEntitlements({
        schoolId: teacher.schoolId,
        entitlementKey: `class-activity:${activityId}`,
        purpose: "CLASS_MATERIAL"
      });
      if (cleanup.pending) console.error("Deleted class activity Drive permission cleanup pending:", cleanup.pending);
    } catch (cause) {
      console.error("Deleted class activity Drive permission cleanup deferred:", cause);
    }
  }

  for (const fileKey of deletedR2Keys) {
    try {
      await getR2Client().send(new DeleteObjectCommand({ Bucket: getR2BucketName(), Key: fileKey }));
    } catch (cause) {
      console.error("Deleted class activity R2 material could not be removed:", cause);
    }
  }
  return response;
}
