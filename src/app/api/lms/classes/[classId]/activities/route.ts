import { DeleteObjectCommand, HeadObjectCommand } from "@aws-sdk/client-s3";
import { NextResponse } from "next/server";
import { z } from "zod";
import { requireRole } from "@/lib/auth";
import { SchoolPrincipalContextError, withSchoolPrincipalContextTransaction, withSchoolSessionReadContextTransaction } from "@/lib/tenant-context";
import { readJsonBodyLimited, RequestBodyTooLargeError } from "@/lib/request-body";
import { isCrossOriginMutation } from "@/lib/request-origin";
import { activityHeaders, sanitizeLessonHtml } from "@/lib/class-activities";
import { CONTENT_IMAGE_MIME_TYPES, extractContentImageIds, normalizeContentImageUrls } from "@/lib/content-images";
import { verifyContentImageDrafts } from "@/lib/content-image-storage";
import { assertActivitiesActionAllowed, assertActivitiesPublishEnabled, assertActivitiesWritable } from "@/lib/activity-feature-flags";
import { validDriveLink, validExternalStorageLink } from "@/lib/drive-link";
import { getGoogleDriveFile, googleDriveAccessToken } from "@/lib/google-drive";
import { grantClassMaterialDriveAccess } from "@/lib/google-drive-permissions";
import { reconcileGoogleDrivePermissionEntitlements } from "@/lib/google-drive-permission-lifecycle";
import { validateActivityTotalPoints, validateLessonDraft } from "@/lib/lms-workspace";
import { getR2BucketName, getR2Client } from "@/lib/r2";
import {
  createLmsQuizRuntimeSettings,
  validateQuizQuestion,
  LmsQuizEngineError,
  type LmsQuestionRecord
} from "@/lib/lms-quiz-engine";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const contentImageSchema = z.object({
  id: z.string().uuid(),
  fileKey: z.string().trim().min(1).max(1024),
  name: z.string().trim().min(1).max(255),
  fileType: z.enum(CONTENT_IMAGE_MIME_TYPES),
  sizeBytes: z.number().int().positive().max(5 * 1024 * 1024)
});

const id = z.string().trim().min(1).max(128);
const MAX_LMS_ACTIVITY_REQUEST_BYTES = 2 * 1024 * 1024;
const nullableDate = z.iso.datetime({ offset: true }).nullable();
const attachmentSchema = z.object({
  name: z.string().trim().min(1).max(255),
  url: z.string().trim().max(2048).optional().default(""),
  fileKey: z.string().trim().min(1).max(1024).nullable().optional(),
  driveFileId: z.string().trim().min(5).max(256).nullable().optional(),
  storageProvider: z.enum(["CLOUDFLARE_R2", "GOOGLE_DRIVE", "EXTERNAL_LINK"]).optional(),
  fileType: z.string().trim().min(1).max(120),
  sizeBytes: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER)
});
const lessonSchema = z.object({
  body: z.string().max(500000),
  media: z.object({
    sourceType: z.enum(["YOUTUBE", "VIMEO", "MP4_URL", "EMBED_CODE"]),
    sourceUrl: z.string().trim().max(2048),
    durationSeconds: z.number().int().min(0).max(36000).nullable(),
    posterUrl: z.string().trim().max(2048)
  }).nullable(),
  attachments: z.array(attachmentSchema).max(40),
  contentImages: z.array(contentImageSchema).max(40).default([]),
  isPreview: z.boolean(),
  isLocked: z.boolean(),
  prerequisiteLessonId: id.nullable(),
  completionTrigger: z.enum(["MANUAL", "SCROLL_90", "VIDEO_COMPLETE"])
});
const quizSettingsSchema = z.object({
  timeLimitSeconds: z.number().int().min(60).max(36000).nullable(),
  hideTimer: z.boolean(),
  displayMode: z.enum(["SINGLE", "FULL_PAGE"]),
  allowBacktracking: z.boolean(),
  questionPoolSize: z.number().int().min(1).max(50).nullable(),
  randomizeQuestions: z.boolean(),
  shuffleChoices: z.boolean(),
  feedbackMode: z.enum(["AFTER_SUBMIT", "INSTANT_REVEAL", "RETRY"]),
  releaseAnswers: z.boolean().default(false),
  maxAttempts: z.number().int().min(1).max(20),
  passPercent: z.number().min(0).max(100),
  partialCredit: z.boolean(),
  defaultNegativeMarking: z.number().min(0).max(1)
});
const questionSchema = z.object({
  id,
  type: z.enum([
    "SINGLE_CHOICE", "MULTIPLE_CHOICE", "TRUE_FALSE", "FILL_BLANK", "SHORT_ANSWER",
    "ESSAY", "MATCHING", "ORDERING", "IMAGE_CHOICE", "IMAGE_MARKING", "RANGE_SLIDER"
  ]),
  prompt: z.string().trim().min(1).max(12000),
  points: z.number().positive().max(100000),
  learningTopic: z.string().trim().max(100).optional(),
  learningObjective: z.string().trim().max(240).optional(),
  negativeMarking: z.number().min(0).max(1000).optional(),
  options: z.array(z.object({ id, label: z.string().max(2000), imageUrl: z.string().url().max(2048).optional() })).optional(),
  correctOptionIds: z.array(id).optional(),
  correctAnswers: z.array(z.string().max(1000)).optional(),
  caseSensitive: z.boolean().optional(),
  acceptedAnswers: z.array(z.string().max(1000)).optional(),
  gradingMode: z.enum(["AUTO", "MANUAL"]).optional(),
  minCharacters: z.number().int().min(0).max(20000).optional(),
  maxCharacters: z.number().int().min(1).max(20000).optional(),
  leftItems: z.array(z.object({ id, label: z.string().max(2000) })).optional(),
  rightItems: z.array(z.object({ id, label: z.string().max(2000) })).optional(),
  correctPairs: z.record(z.string(), id).optional(),
  items: z.array(z.object({ id, label: z.string().max(2000) })).optional(),
  correctOrder: z.array(id).optional(),
  imageUrl: z.string().url().max(2048).optional(),
  markers: z.array(z.object({ id, x: z.number().min(0).max(100), y: z.number().min(0).max(100), label: z.string().max(200).optional() })).optional(),
  tolerancePercent: z.number().min(0).max(50).optional(),
  min: z.number().finite().optional(),
  max: z.number().finite().optional(),
  step: z.number().positive().optional(),
  correctValue: z.number().finite().optional(),
  tolerance: z.number().min(0).optional(),
  explanation: z.string().max(5000).optional(),
  media: z.object({ kind: z.enum(["IMAGE", "AUDIO", "VIDEO"]), url: z.string().url().max(2048), alt: z.string().max(500).optional() }).optional()
});
const inputSchema = z.object({
  activityId: id.optional(),
  moduleId: id.nullable().optional(),
  moduleTitle: z.string().trim().min(1).max(160).default("Course materials"),
  moduleDescription: z.string().max(4000).nullable().optional(),
  type: z.enum(["QUIZ", "LESSON"]),
  title: z.string().trim().min(1).max(160),
  orderIndex: z.number().int().min(0).max(10000).default(0),
  publish: z.boolean().default(false),
  practice: z.boolean().default(false),
  categoryId: id.nullable().optional(),
  itemWeight: z.number().positive().max(100).nullable().optional(),
  availableAt: nullableDate.optional(),
  dueAt: nullableDate.optional(),
  gradingMethod: z.enum(["HIGHEST", "AVERAGE", "FIRST", "LAST"]).default("HIGHEST"),
  quiz: z.object({
    settings: quizSettingsSchema,
    questions: z.array(questionSchema).min(1).max(50).superRefine((questions, context) => {
      const seen = new Set<string>();
      questions.forEach((question, index) => {
        if (seen.has(question.id)) {
          context.addIssue({
            code: "custom",
            path: [index, "id"],
            message: "Quiz question IDs must be unique."
          });
        }
        seen.add(question.id);
      });
    })
  }).optional(),
  lesson: lessonSchema.optional()
}).superRefine((input, context) => {
  if (input.type === "QUIZ" && !input.quiz) {
    context.addIssue({ code: "custom", path: ["quiz"], message: "Quiz settings and questions are required." });
  }
  if (input.type === "LESSON" && !input.lesson) {
    context.addIssue({ code: "custom", path: ["lesson"], message: "Lesson content is required." });
  }
  if (input.type === "LESSON" && (input.categoryId || input.itemWeight !== undefined)) {
    context.addIssue({ code: "custom", path: ["categoryId"], message: "Lessons do not create gradebook assessments." });
  }
  if (input.availableAt && input.dueAt && new Date(input.availableAt) >= new Date(input.dueAt)) {
    context.addIssue({ code: "custom", path: ["dueAt"], message: "The deadline must be after the opening date." });
  }
  if (input.type === "LESSON" && input.dueAt) {
    context.addIssue({ code: "custom", path: ["dueAt"], message: "Lesson activities do not have submission deadlines." });
  }
  if (input.type === "LESSON" && input.lesson?.completionTrigger === "VIDEO_COMPLETE" &&
      input.lesson.media?.sourceType !== "MP4_URL") {
    context.addIssue({
      code: "custom",
      path: ["lesson", "media"],
      message: "Video-complete tracking currently requires an MP4 URL. For embedded YouTube or Vimeo videos, use the manual or 90% scroll completion trigger."
    });
  }
});

class ContentImageValidationError extends Error {}

const reply = (body: unknown, status = 200) =>
  NextResponse.json(body, { status, headers: activityHeaders });
const error = (message: string, status = 400) => reply({ error: message }, status);

function jsonValue(value: unknown) {
  return JSON.parse(JSON.stringify(value));
}

function normalizeQuestion(question: z.infer<typeof questionSchema>, index: number, defaultNegativeMarking: number): LmsQuestionRecord {
  const {
    id: questionId, type, prompt, points, negativeMarking,
    learningTopic, learningObjective, explanation, media, ...config
  } = question;
  const configJson = {
    ...config,
    ...(learningTopic ? { learningTopic } : {}),
    ...(learningObjective ? { learningObjective } : {}),
    ...(negativeMarking !== undefined || defaultNegativeMarking > 0
      ? { negativeMarking: negativeMarking ?? defaultNegativeMarking } : {}),
    ...(explanation ? { explanation } : {}),
    ...(media ? { media } : {})
  };
  return {
    id: questionId,
    questionType: type,
    prompt,
    points,
    orderIndex: index,
    configJson: jsonValue(configJson)
  };
}

async function verifyLessonAttachments(
  classId: string,
  teacherId: string,
  schoolId: string,
  attachments: z.infer<typeof attachmentSchema>[],
  driveConnection: Parameters<typeof googleDriveAccessToken>[0] | null,
  persistTokenUpdate: NonNullable<Parameters<typeof googleDriveAccessToken>[1]>
) {
  const verified: Array<{
    fileName: string;
    fileKey: string | null;
    fileUrl: string | null;
    driveFileId: string | null;
    storageProvider: "CLOUDFLARE_R2" | "GOOGLE_DRIVE" | "EXTERNAL_LINK";
    fileType: string;
    fileSize: bigint;
  }> = [];

  for (const attachment of attachments) {
    if (attachment.driveFileId) {
      if (!driveConnection || attachment.fileKey || !attachment.url || !validDriveLink(attachment.url)) {
        throw new Error("Reconnect Google Drive and upload this class attachment again.");
      }
      const file = await getGoogleDriveFile(driveConnection, attachment.driveFileId, persistTokenUpdate);
      const properties = file.appProperties ?? {};
      if (
        properties.sagaSchoolId !== schoolId ||
        properties.sagaClassId !== classId ||
        properties.sagaTeacherId !== teacherId ||
        file.id !== attachment.driveFileId ||
        file.mimeType !== attachment.fileType ||
        Number(file.size) !== attachment.sizeBytes
      ) {
        throw new Error("A Google Drive attachment could not be verified for this teacher and class.");
      }
      verified.push({
        fileName: file.name,
        fileKey: null,
        fileUrl: file.webViewLink || "https://drive.google.com/file/d/" + encodeURIComponent(file.id) + "/view",
        driveFileId: file.id,
        storageProvider: "GOOGLE_DRIVE",
        fileType: file.mimeType,
        fileSize: BigInt(attachment.sizeBytes)
      });
      continue;
    }

    if (attachment.url && validExternalStorageLink(attachment.url)) {
      if (attachment.fileKey) {
        throw new Error("A lesson attachment cannot contain both an external link and an R2 file key.");
      }
      verified.push({
        fileName: attachment.name,
        fileKey: null,
        fileUrl: attachment.url,
        driveFileId: null,
        storageProvider: "EXTERNAL_LINK",
        fileType: attachment.fileType,
        fileSize: BigInt(attachment.sizeBytes)
      });
      continue;
    }
    if (!attachment.fileKey || attachment.url) {
      throw new Error("Upload each lesson file to private R2 storage or provide an HTTPS download link from Google Drive, OneDrive, Dropbox, Box, MEGA, or another supported file host.");
    }
    const prefix = "lms-lessons/" + classId + "/" + teacherId + "-";
    if (attachment.fileKey.includes("..") || attachment.fileKey.includes("\\") || !attachment.fileKey.startsWith(prefix)) {
      throw new Error("A lesson attachment does not belong to this teacher and class.");
    }
    const object = await getR2Client().send(new HeadObjectCommand({
      Bucket: getR2BucketName(), Key: attachment.fileKey
    }));
    if (object.ContentLength !== attachment.sizeBytes || object.ContentType !== attachment.fileType) {
      throw new Error("A lesson attachment could not be verified. Upload the file again.");
    }
    verified.push({
      fileName: attachment.name,
      fileKey: attachment.fileKey,
      fileUrl: null,
      driveFileId: null,
      storageProvider: "CLOUDFLARE_R2",
      fileType: attachment.fileType,
      fileSize: BigInt(attachment.sizeBytes)
    });
  }
  return verified;
}

export async function GET(request: Request, context: { params: Promise<{ classId: string }> }) {
  const teacher = await requireRole("TEACHER");
  if (!teacher) return error("Unauthorized.", 401);
  const { classId } = await context.params;
  const attemptId = new URL(request.url).searchParams.get("attemptId")?.trim() || "";
  if (attemptId.length > 160) return error("Invalid quiz attempt.");

  try {
    const snapshot = await withSchoolSessionReadContextTransaction({
      id: teacher.id, schoolId: teacher.schoolId, role: "TEACHER",
      sessionVersion: teacher.sessionVersion, isDemo: teacher.isDemo
    }, async tx => {
      const subject = await tx.subject.findFirst({
        where: { id: classId, teacherId: teacher.id, schoolId: teacher.schoolId },
        select: { id: true, gradeStatus: true }
      });
      if (!subject) return null;

      const modules = await tx.lmsModule.findMany({
        where: { classId },
        orderBy: [{ orderIndex: "asc" }, { createdAt: "asc" }],
        include: {
          activities: {
            orderBy: [{ orderIndex: "asc" }, { createdAt: "asc" }],
            include: {
              quiz: {
                include: {
                  _count: { select: { attempts: true } },
                  questions: { orderBy: [{ orderIndex: "asc" }, { id: "asc" }] },
                  attempts: {
                    ...(attemptId ? { where: { id: attemptId } } : {}),
                    orderBy: [{ startedAt: "desc" }],
                    take: attemptId ? 1 : 200,
                    include: {
                      student: { select: { id: true, fullName: true, studentNumber: true } },
                      enrollment: { select: { id: true, studentName: true, studentNumber: true } },
                      responses: { orderBy: [{ answeredAt: "asc" }] }
                    }
                  }
                }
              },
              lesson: {
                include: {
                  _count: { select: { progress: true } },
                  attachments: { orderBy: [{ createdAt: "asc" }] }
                }
              },
              assessment: {
                select: {
                  scores: {
                    where: { OR: [
                      { points: { not: null }, remark: null },
                      { points: { not: null }, remark: { not: "EXCUSED" } },
                      { remark: { in: ["PRESENT", "LATE", "ABSENT", "DID_NOT_SUBMIT"] } }
                    ] },
                    select: { id: true }
                  }
                }
              }
            }
          }
        }
      });
      return { gradeStatus: subject.gradeStatus, modules };
    });
    if (!snapshot) return error("Class not found.", 404);
    const serializableModules = snapshot.modules.map(module => ({
      ...module,
      activities: module.activities.map(({ assessment, ...activity }) => ({
        ...activity,
        assessedScoreCount: assessment?.scores.length ?? 0,
        studentAttemptCount: activity.quiz?._count.attempts ?? 0,
        lessonProgressCount: activity.lesson?._count.progress ?? 0,
        lesson: activity.lesson ? {
          ...activity.lesson,
          attachments: activity.lesson.attachments.filter(file => !file.fileKey?.startsWith("content-images/lms/")).map(file => ({
            ...file, fileSize: Number(file.fileSize)
          }))
        } : null
      }))
    }));
    return reply({ gradeStatus: snapshot.gradeStatus, modules: serializableModules });
  } catch (cause) {
    if (cause instanceof SchoolPrincipalContextError) return error("Unauthorized.", 401);
    throw cause;
  }
}

export async function POST(request: Request, context: { params: Promise<{ classId: string }> }) {
  if (isCrossOriginMutation(request)) return error("Cross-origin mutation is not allowed.", 403);
  const teacher = await requireRole("TEACHER");
  if (!teacher) return error("Unauthorized.", 401);
  if (teacher.isDemo) return error("Demo teacher accounts are read-only.", 423);
  if (!assertActivitiesWritable("teacher")) {
    return error("LMS editing is disabled while Activities are in read-only mode.", 423);
  }

  let requestBody: unknown;
  try {
    requestBody = await readJsonBodyLimited(request, MAX_LMS_ACTIVITY_REQUEST_BYTES);
  } catch (cause) {
    if (cause instanceof RequestBodyTooLargeError) return error("The LMS activity request exceeds the 2 MB limit.", 413);
    return error("Invalid JSON request body.", 400);
  }
  const parsed = inputSchema.safeParse(requestBody);
  if (!parsed.success) return error("Check the LMS activity settings and try again.");
  const input = parsed.data;
  if (!assertActivitiesActionAllowed(input.publish ? "publish" : "draft")) {
    return error("Publishing is disabled while Activities are in exploration mode. Save this item as a draft instead.", 423);
  }
  if (input.publish && !assertActivitiesPublishEnabled()) {
    return error("LMS publishing is disabled by the Production release setting. You can still save a draft.", 423);
  }
  const { classId } = await context.params;

  const principal = {
    id: teacher.id,
    schoolId: teacher.schoolId,
    role: "TEACHER" as const,
    sessionVersion: teacher.sessionVersion,
    isDemo: teacher.isDemo
  };
  const persistDriveTokenUpdate: NonNullable<Parameters<typeof googleDriveAccessToken>[1]> = async (connection, update) => {
    const persisted = await withSchoolPrincipalContextTransaction(principal, tx =>
      tx.googleDriveConnection.updateMany({
        where: {
          id: connection.id,
          schoolId: teacher.schoolId,
          teacherId: teacher.id,
          encryptedRefreshToken: connection.encryptedRefreshToken,
          encryptedAccessToken: connection.encryptedAccessToken,
          accessTokenExpiresAt: connection.accessTokenExpiresAt
        },
        data: update
      })
    );
    if (persisted.count !== 1) {
      throw new Error("The Google Drive connection changed while refreshing its token. Reconnect Google Drive and try again.");
    }
  };
  const prerequisiteId = input.lesson?.prerequisiteLessonId ?? null;
  const hasManagedDriveFiles = input.type === "LESSON" &&
    input.lesson!.attachments.some(file => Boolean(file.driveFileId));

  try {
    const preflight = await withSchoolSessionReadContextTransaction(principal, async tx => {
      const subject = await tx.subject.findFirst({
        where: { id: classId, teacherId: teacher.id, schoolId: teacher.schoolId },
        select: { id: true, gradeStatus: true }
      });
      if (!subject) return { kind: "missing" as const };
      if (subject.gradeStatus !== "DRAFT") return { kind: "locked" as const };
      if (prerequisiteId) {
        const prerequisite = await tx.lmsLesson.findFirst({
          where: { id: prerequisiteId, activity: { module: { classId } } },
          select: { id: true }
        });
        if (!prerequisite) return { kind: "prerequisite" as const };
      }
      const driveConnection = hasManagedDriveFiles
        ? await tx.googleDriveConnection.findUnique({
            where: { schoolId_teacherId: { schoolId: teacher.schoolId, teacherId: teacher.id } }
          })
        : null;
      return { kind: "ready" as const, driveConnection };
    });
    if (preflight.kind === "missing") return error("Class not found.", 404);
    if (preflight.kind === "locked") return error("Recall the class record to Draft before changing LMS activities.", 409);
    if (preflight.kind === "prerequisite") return error("Choose a prerequisite lesson from this class.", 400);

    if (input.type === "LESSON" && input.lesson) {
      const lessonAttachments = input.lesson.attachments.map((file, index) => ({
        id: `attachment-${index + 1}`,
        name: file.name,
        url: file.url ?? "",
        fileType: file.fileType,
        sizeBytes: file.sizeBytes,
        extension: file.name.split(".").pop()?.toLowerCase() ?? "",
        fileKey: file.fileKey ?? null,
        driveFileId: file.driveFileId ?? null,
        storageProvider: file.storageProvider
      }));
      const lessonError = validateLessonDraft(
        input.title,
        input.lesson.body,
        lessonAttachments,
        Boolean(input.lesson.media?.sourceUrl.trim())
      );
      if (lessonError) return error(lessonError);
    }

    const verifiedAttachments = input.type === "LESSON"
      ? await verifyLessonAttachments(classId, teacher.id, teacher.schoolId, input.lesson!.attachments, preflight.kind === "ready" ? preflight.driveConnection : null, persistDriveTokenUpdate)
      : [];
    let verifiedContentImages: Awaited<ReturnType<typeof verifyContentImageDrafts>> = [];
    if (input.type === "LESSON") {
      try {
        verifiedContentImages = await verifyContentImageDrafts(
          classId, teacher.id, "LMS_LESSON", input.lesson!.contentImages
        );
      } catch (cause) {
        return error(cause instanceof Error ? cause.message : "One or more Content Canvas images could not be verified.", 422);
      }
    }

    const preparedQuestions = input.type === "QUIZ"
      ? input.quiz!.questions.map((question, index) =>
        normalizeQuestion(question, index, input.quiz!.settings.defaultNegativeMarking))
      : [];
    const quizSettings = input.type === "QUIZ" && input.quiz ? createLmsQuizRuntimeSettings({
      timeLimitMinutes: input.quiz.settings.timeLimitSeconds === null ? null : input.quiz.settings.timeLimitSeconds / 60,
      hideTimer: input.quiz.settings.hideTimer,
      displayMode: input.quiz.settings.displayMode === "FULL_PAGE" ? "FULL" : "SINGLE",
      preventBacktracking: input.quiz.settings.displayMode !== "FULL_PAGE" && !input.quiz.settings.allowBacktracking,
      randomizeQuestions: input.quiz.settings.randomizeQuestions,
      shuffleChoices: input.quiz.settings.shuffleChoices,
      questionPoolSize: input.quiz.settings.questionPoolSize,
      feedbackMode: input.quiz.settings.feedbackMode === "INSTANT_REVEAL" ? "INSTANT" : input.quiz.settings.feedbackMode === "RETRY" ? "RETRY" : "DEFAULT",
      passThresholdPercent: input.quiz.settings.passPercent,
      partialCredit: input.quiz.settings.partialCredit,
      maxAttempts: input.quiz.settings.maxAttempts,
      negativeMarkingFactor: input.quiz!.settings.defaultNegativeMarking
    }) : null;

    if (input.type === "QUIZ") {
      preparedQuestions.forEach(validateQuizQuestion);
      if (input.quiz!.settings.questionPoolSize !== null &&
          input.quiz!.settings.questionPoolSize > preparedQuestions.length) {
        return error("The question-pool size cannot exceed the number of questions.");
      }
    }
    const scoreValidation = validateActivityTotalPoints(input.type, preparedQuestions);
    if (!scoreValidation.valid) return error("The quiz must have a positive total score.");
    const maxScore = scoreValidation.totalPoints ?? 0;

    let lessonR2KeysToDelete: string[] = [];
    let unusedContentImageKeys: string[] = [];
    const result = await withSchoolPrincipalContextTransaction(principal, async tx => {
      const locked = await tx.$queryRaw<Array<{ gradeStatus: string }>>`
        SELECT "gradeStatus" FROM "Subject"
        WHERE id = ${classId} AND "teacherId" = ${teacher.id} AND "schoolId" = ${teacher.schoolId}
        FOR UPDATE`;
      if (!locked.length) return { success: false as const, failure: "Class not found.", status: 404 };
      if (locked[0].gradeStatus !== "DRAFT") {
        return { failure: "Recall the class record to Draft before changing LMS activities.", status: 409 as const };
      }
      if (prerequisiteId) {
        const prerequisite = await tx.lmsLesson.findFirst({
          where: { id: prerequisiteId, activity: { module: { classId } } },
          select: { id: true }
        });
        if (!prerequisite) return { failure: "Choose a prerequisite lesson from this class.", status: 400 as const };
      }

      const activity = input.activityId
        ? await tx.lmsActivity.findFirst({
            where: { id: input.activityId, module: { classId } },
            include: { quiz: { include: {
              attempts: { select: { id: true }, take: 1 },
              questions: { select: { id: true, questionType: true, points: true } }
            } } }
          })
        : null;
      if (input.activityId && !activity) return { success: false as const, failure: "LMS activity not found.", status: 404 };
      if (activity && activity.type !== input.type) {
        return { failure: "The learning-item type cannot be changed after the item is created.", status: 409 as const };
      }
      const practice = input.type === "LESSON" || input.practice;
      const hasPriorAttempts = Boolean(activity?.quiz?.attempts.length);
      if (hasPriorAttempts && activity?.quiz) {
        await tx.$queryRaw<Array<{ id: string }>>`
          SELECT id FROM "LmsQuiz" WHERE id = ${activity.quiz.id} FOR UPDATE`;
        const existingQuestions = activity.quiz.questions;
        const existingById = new Map(existingQuestions.map(question => [question.id, question]));
        const questionStructureChanged =
          new Set(preparedQuestions.map(question => question.id)).size !== preparedQuestions.length ||
          preparedQuestions.length !== existingQuestions.length ||
          preparedQuestions.some(question => {
            const existing = existingById.get(question.id);
            return !existing ||
              existing.questionType !== question.questionType ||
              Math.abs(existing.points - question.points) > 1e-8;
          });
        if (questionStructureChanged) {
          return { failure: "This quiz has student attempts. You can revise question wording, choices, answer keys, and explanations, but keep the same question count, types, and point values. Create a separate quiz for structural changes.", status: 409 as const };
        }
        const previousMaxScore = existingQuestions.reduce((sum, question) => sum + question.points, 0);
        if (Math.abs(previousMaxScore - maxScore) > 1e-8) {
          return { failure: "The quiz total score cannot change after student attempts exist.", status: 409 as const };
        }
        const nextCategoryId = input.practice ? null : input.categoryId ?? null;
        const nextItemWeight = input.practice ? null : input.itemWeight ?? null;
        if (activity.practice !== practice ||
            activity.categoryId !== nextCategoryId ||
            Number(activity.itemWeight ?? 0) !== Number(nextItemWeight ?? 0)) {
          return { failure: "Practice status, Record Scores category, and item weight cannot change after student attempts exist.", status: 409 as const };
        }
        if (activity.quiz.gradingMethod !== input.gradingMethod) {
          return { failure: "The Record Scores attempt aggregation method cannot change after student attempts exist.", status: 409 as const };
        }
        if (activity.isPublished && !input.publish) {
          return { failure: "Save this revision without changing publication status. Use the separate Unpublish action when you intentionally need to pause student access.", status: 409 as const };
        }
      }

      let courseModule = input.moduleId
        ? await tx.lmsModule.findFirst({ where: { id: input.moduleId, classId }, select: { id: true, isPublished: true } })
        : null;
      if (input.moduleId && !courseModule) return { failure: "Course module not found in this class.", status: 404 as const };
      if (!courseModule && activity) {
        courseModule = await tx.lmsModule.findFirst({ where: { id: activity.moduleId, classId }, select: { id: true, isPublished: true } });
      }
      if (!courseModule) {
        courseModule = await tx.lmsModule.findFirst({
          where: { classId, title: input.moduleTitle },
          select: { id: true, isPublished: true }
        });
      }
      if (!courseModule) {
        courseModule = await tx.lmsModule.create({
          data: { classId, title: input.moduleTitle, description: input.moduleDescription ?? null, isPublished: input.publish },
          select: { id: true, isPublished: true }
        });
      } else if (input.publish && !courseModule.isPublished) {
        await tx.lmsModule.update({ where: { id: courseModule.id }, data: { isPublished: true } });
      }

      if (activity?.assessmentId && activity.practice !== practice) {
        return { failure: "Practice status cannot be changed on an existing Record Scores item. Create a new learning item instead.", status: 409 as const };
      }
      let assessmentId: string | null = activity?.assessmentId ?? null;
      if (input.type === "QUIZ" && !practice && (input.publish || assessmentId)) {
        if (!input.categoryId) return { failure: "Choose an assessment category before publishing a graded quiz.", status: 400 as const };
        const category = await tx.gradeCategory.findFirst({
          where: { id: input.categoryId, subjectId: classId, children: { none: {} } },
          select: { id: true, assessments: { select: { id: true, weight: true } } }
        });
        if (!category) return { failure: "Choose a valid leaf assessment category from this class.", status: 400 as const };
        if (category.assessments.filter(item => item.id !== assessmentId)
          .some(item => (item.weight === null) !== ((input.itemWeight ?? null) === null))) {
          return { failure: "Match this quiz's item weighting to the existing assessments in the selected category.", status: 400 as const };
        }
        const assessmentData = {
          subjectId: classId,
          categoryId: category.id,
          title: input.title,
          maxScore,
          weight: input.itemWeight ?? null,
          dueDate: input.dueAt ? new Date(input.dueAt) : null
        };
        if (assessmentId) {
          await tx.assessment.update({ where: { id: assessmentId }, data: assessmentData });
        } else if (input.publish) {
          const assessment = await tx.assessment.create({ data: assessmentData, select: { id: true } });
          assessmentId = assessment.id;
        }
      }

      const activityData = {
        moduleId: courseModule.id,
        type: input.type,
        title: input.title,
        orderIndex: input.orderIndex,
        isPublished: input.publish,
        practice,
        categoryId: input.type === "QUIZ" && !practice ? input.categoryId ?? null : null,
        itemWeight: input.type === "QUIZ" && !practice ? input.itemWeight ?? null : null,
        availableAt: input.availableAt ? new Date(input.availableAt) : null,
        dueAt: input.type === "QUIZ" && input.dueAt ? new Date(input.dueAt) : null,
        assessmentId
      };
      const savedActivity = activity
        ? await tx.lmsActivity.update({ where: { id: activity.id }, data: activityData, select: { id: true } })
        : await tx.lmsActivity.create({ data: activityData, select: { id: true } });

      let quizId: string | null = null;
      if (input.type === "QUIZ" && quizSettings) {
        const existingQuiz = await tx.lmsQuiz.findUnique({ where: { activityId: savedActivity.id }, select: { id: true } });
        const quizData = {
          ...quizSettings,
          releaseAnswers: input.quiz!.settings.releaseAnswers,
          maxAttempts: quizSettings.maxAttempts,
          gradingMethod: input.gradingMethod
        };
        const savedQuiz = existingQuiz
          ? await tx.lmsQuiz.update({ where: { id: existingQuiz.id }, data: quizData, select: { id: true } })
          : await tx.lmsQuiz.create({ data: { activityId: savedActivity.id, ...quizData }, select: { id: true } });
        quizId = savedQuiz.id;
        if (hasPriorAttempts) {
          for (const question of preparedQuestions) {
            await tx.lmsQuizQuestion.update({
              where: { id: question.id },
              data: {
                questionType: question.questionType as never,
                prompt: question.prompt,
                points: question.points,
                orderIndex: question.orderIndex,
                configJson: question.configJson as never
              }
            });
          }
        } else {
          await tx.lmsQuizQuestion.deleteMany({ where: { quizId: savedQuiz.id } });
          await tx.lmsQuizQuestion.createMany({
            data: preparedQuestions.map(question => ({
              id: question.id,
              quizId: savedQuiz.id,
              questionType: question.questionType as never,
              prompt: question.prompt,
              points: question.points,
              orderIndex: question.orderIndex,
              configJson: question.configJson as never
            }))
          });
        }
      }

      if (input.type === "LESSON" && input.lesson) {
        const lesson = input.lesson;
        const normalizedLessonBody = normalizeContentImageUrls(lesson.body, "LMS_LESSON");
        const contentImageIds = extractContentImageIds(normalizedLessonBody);
        if (contentImageIds.length > 40) {
          throw new ContentImageValidationError("A lesson can contain up to 40 inline Canvas images.");
        }
        const submittedImageById = new Map(verifiedContentImages.map(image => [image.id, image]));
        const existingLesson = await tx.lmsLesson.findUnique({ where: { activityId: savedActivity.id }, select: { id: true } });
        const existingInlineImages = existingLesson && contentImageIds.length
          ? await tx.lmsLessonAttachment.findMany({
              where: {
                lessonId: existingLesson.id,
                id: { in: contentImageIds },
                storageProvider: "CLOUDFLARE_R2",
                fileKey: { startsWith: "content-images/lms/" + classId + "/" + teacher.id + "/" }
              },
              select: { id: true, fileKey: true, fileName: true, fileType: true, fileSize: true }
            })
          : [];
        const existingImageIds = new Set(existingInlineImages.map(image => image.id));
        if (contentImageIds.some(imageId => !submittedImageById.has(imageId) && !existingImageIds.has(imageId))) {
          throw new ContentImageValidationError("One or more Content Canvas images are not attached to this lesson. Reinsert the image and save again.");
        }
        const usedContentImages = verifiedContentImages.filter(image => contentImageIds.includes(image.id) && !existingImageIds.has(image.id));
        unusedContentImageKeys = verifiedContentImages.filter(image => !contentImageIds.includes(image.id)).map(image => image.fileKey);
        const lessonData = {
          content: sanitizeLessonHtml(normalizedLessonBody),
          videoType: lesson.media?.sourceType ?? null,
          videoUrl: lesson.media?.sourceUrl || null,
          videoDuration: lesson.media?.durationSeconds ?? null,
          videoPosterUrl: lesson.media?.posterUrl || null,
          isPreview: lesson.isPreview,
          isLocked: lesson.isLocked,
          completionTrigger: lesson.completionTrigger,
          prerequisiteId
        };
        const savedLesson = existingLesson
          ? await tx.lmsLesson.update({ where: { id: existingLesson.id }, data: lessonData, select: { id: true } })
          : await tx.lmsLesson.create({ data: { activityId: savedActivity.id, ...lessonData }, select: { id: true } });
        const previousAttachments = await tx.lmsLessonAttachment.findMany({
          where: { lessonId: savedLesson.id, storageProvider: "CLOUDFLARE_R2", fileKey: { not: null } },
          select: { fileKey: true }
        });
        const contentImageRows = [
          ...existingInlineImages.map(file => ({
            id: file.id, lessonId: savedLesson.id, fileName: file.fileName, fileKey: file.fileKey,
            fileUrl: null, driveFileId: null, storageProvider: "CLOUDFLARE_R2" as const,
            fileType: file.fileType, fileSize: file.fileSize
          })),
          ...usedContentImages.filter(file => !existingImageIds.has(file.id)).map(file => ({
            id: file.id, lessonId: savedLesson.id, fileName: file.fileName, fileKey: file.fileKey,
            fileUrl: null, driveFileId: null, storageProvider: "CLOUDFLARE_R2" as const,
            fileType: file.fileType, fileSize: file.fileSize
          }))
        ];
        const retainedR2Keys = new Set(verifiedAttachments
          .filter(file => file.storageProvider === "CLOUDFLARE_R2" && file.fileKey)
          .map(file => file.fileKey as string)
          .concat(contentImageRows.map(file => file.fileKey as string)));
        lessonR2KeysToDelete = previousAttachments
          .map(file => file.fileKey)
          .filter((value): value is string => !!value && !retainedR2Keys.has(value));
        await tx.lmsLessonAttachment.deleteMany({ where: { lessonId: savedLesson.id } });
        if (verifiedAttachments.length) {
          await tx.lmsLessonAttachment.createMany({
            data: verifiedAttachments.map(file => ({ lessonId: savedLesson.id, ...file }))
          });
        }
        if (contentImageRows.length) {
          await tx.lmsLessonAttachment.createMany({ data: contentImageRows });
        }
      }

      await tx.auditEvent.create({
        data: {
          actorId: teacher.id,
          entity: "lms-activity",
          entityId: savedActivity.id,
          action: hasPriorAttempts
            ? "revised LMS quiz content for future attempts; existing attempt snapshots and scores preserved"
            : input.publish ? "published LMS lesson or quiz" : "saved LMS lesson or quiz draft"
        }
      });
      return { activityId: savedActivity.id, quizId, isPublished: input.publish, moduleId: courseModule.id };
    });

    if ("failure" in result && result.failure) return error(result.failure, result.status ?? 400);

    let publishedDriveFileIds: string[] = [];
    // Do not share Drive files while an LMS lesson is still a draft. Grant exact
    // reader permissions only after the LMS activity and its module are published.
    if ("isPublished" in result && result.isPublished) {
      try {
        const driveAccess = await withSchoolSessionReadContextTransaction(principal, async tx => {
          const published = await tx.lmsActivity.findFirst({
            where: {
              id: result.activityId,
              isPublished: true,
              module: {
                classId,
                isPublished: true
              },
              OR: [{ availableAt: null }, { availableAt: { lte: new Date() } }]
            },
            select: {
              lesson: {
                select: {
                  attachments: {
                    where: { storageProvider: "GOOGLE_DRIVE", driveFileId: { not: null } },
                    select: { driveFileId: true }
                  }
                }
              }
            }
          });
          const driveConnection = await tx.googleDriveConnection.findUnique({
            where: { schoolId_teacherId: { schoolId: teacher.schoolId, teacherId: teacher.id } }
          });
          return { published, driveConnection };
        });
        const { published, driveConnection } = driveAccess;
        const driveFiles = published?.lesson?.attachments ?? [];
        publishedDriveFileIds = driveFiles.flatMap(file => file.driveFileId ? [file.driveFileId] : []);
        if (driveFiles.length && driveConnection) {
          const accessToken = await googleDriveAccessToken(driveConnection, persistDriveTokenUpdate);
          await grantClassMaterialDriveAccess({
            accessToken,
            files: driveFiles.flatMap(attachment =>
              attachment.driveFileId
                ? [{ fileId: attachment.driveFileId, lmsActivityId: result.activityId }]
                : []
            ),
            schoolId: teacher.schoolId,
            subjectId: classId,
            teacherId: teacher.id,
            ownerGoogleSubject: driveConnection.googleSubject
          });
        }
      } catch (cause) {
        console.error("Published LMS lesson Drive access provisioning deferred:", cause);
        // No public link is created. A subsequent student Google sign-in retries ACL sync.
      }
    }

    try {
      const cleanup = await reconcileGoogleDrivePermissionEntitlements({
        schoolId: teacher.schoolId,
        subjectId: classId,
        lmsActivityId: result.activityId,
        purpose: "CLASS_MATERIAL",
        ...(result.isPublished ? { fileIdsToKeep: publishedDriveFileIds } : {})
      });
      if (cleanup.pending) console.error("LMS lesson Drive permission cleanup pending:", cleanup.pending);
    } catch (cause) {
      console.error("LMS lesson Drive permission cleanup deferred:", cause);
    }

    if (lessonR2KeysToDelete.length || unusedContentImageKeys.length) {
      const keysToDelete = [...new Set([...lessonR2KeysToDelete, ...unusedContentImageKeys])];
      const cleanup = await Promise.allSettled(keysToDelete.map(Key =>
        getR2Client().send(new DeleteObjectCommand({ Bucket: getR2BucketName(), Key }))
      ));
      cleanup.forEach((entry, index) => {
        if (entry.status === "rejected") {
          console.error("Replaced LMS lesson R2 attachment cleanup failed:", keysToDelete[index], entry.reason);
        }
      });
    }
    return reply(result, input.publish ? 201 : 200);
  } catch (cause) {
    if (cause instanceof SchoolPrincipalContextError) return error("Unauthorized.", 401);
    if (cause instanceof ContentImageValidationError) return error(cause.message, 422);
    if (cause instanceof LmsQuizEngineError) return error(cause.message, cause.statusCode);
    const message = cause instanceof Error ? cause.message : "";
    console.error("LMS activity persistence failed:", message);
    return error("The LMS activity could not be saved. Review the lesson attachment and quiz configuration, then try again.", 500);
  }
}


export async function PUT(request: Request, context: { params: Promise<{ classId: string }> }) {
  if (isCrossOriginMutation(request)) return error("Cross-origin mutation is not allowed.", 403);
  let payload: unknown;
  try {
    payload = await readJsonBodyLimited(request.clone(), MAX_LMS_ACTIVITY_REQUEST_BYTES);
  } catch (cause) {
    if (cause instanceof RequestBodyTooLargeError) return error("The LMS activity request exceeds the 2 MB limit.", 413);
    return error("Invalid JSON request body.", 400);
  }
  const parsed = z.object({ activityId: id }).safeParse(payload);
  if (!parsed.success) return error("An activity ID is required to update an existing LMS draft.");
  return POST(request, context);
}


export async function PATCH(request: Request, context: { params: Promise<{ classId: string }> }) {
  if (isCrossOriginMutation(request)) return error("Cross-origin mutation is not allowed.", 403);
  const teacher = await requireRole("TEACHER");
  if (!teacher) return error("Unauthorized.", 401);
  if (teacher.isDemo) return error("Demo teacher accounts are read-only.", 423);
  if (!assertActivitiesWritable("teacher")) {
    return error("LMS editing is disabled while Activities are in read-only mode.", 423);
  }
  if (!assertActivitiesActionAllowed("unpublish")) {
    return error("Moving published LMS items to Draft is disabled in the current Activities mode.", 423);
  }

  let requestBody: unknown;
  try {
    requestBody = await readJsonBodyLimited(request, 4096);
  } catch (cause) {
    if (cause instanceof RequestBodyTooLargeError) return error("The request exceeds the 4 KiB limit.", 413);
    return error("Invalid JSON request body.", 400);
  }
  const parsed = z.object({ activityId: id }).safeParse(requestBody);
  if (!parsed.success) return error("Choose a valid published LMS item to move to Draft.");
  const { classId } = await context.params;
  const principal = { id: teacher.id, schoolId: teacher.schoolId, role: "TEACHER" as const, sessionVersion: teacher.sessionVersion, isDemo: teacher.isDemo };

  try {
    const result = await withSchoolPrincipalContextTransaction(principal, async tx => {
      const locked = await tx.$queryRaw<Array<{ gradeStatus: string }>>`
        SELECT "gradeStatus" FROM "Subject"
        WHERE id = ${classId} AND "teacherId" = ${teacher.id} AND "schoolId" = ${teacher.schoolId}
        FOR UPDATE`;
      if (!locked.length) return { failure: "Class not found.", status: 404 as const };
      if (locked[0].gradeStatus !== "DRAFT") {
        return { failure: "Recall the class record to Draft before changing LMS items.", status: 409 as const };
      }

      const activity = await tx.lmsActivity.findFirst({
        where: { id: parsed.data.activityId, module: { classId } },
        select: { id: true, isPublished: true }
      });
      if (!activity) return { failure: "LMS activity not found.", status: 404 as const };
      if (!activity.isPublished) return { failure: "This learning item is already in Draft.", status: 409 as const };

      await tx.lmsActivity.update({ where: { id: activity.id }, data: { isPublished: false } });
      await tx.auditEvent.create({
        data: {
          actorId: teacher.id,
          entity: "lms-activity",
          entityId: activity.id,
          action: "returned published LMS activity to draft"
        }
      });
      return { success: true as const, activityId: activity.id };
    });

    if (!("success" in result) || !result.success) {
      return error(result.failure, result.status);
    }
    return reply({ ok: true, activityId: result.activityId });
  } catch (cause) {
    if (cause instanceof SchoolPrincipalContextError) return error("Unauthorized.", 401);
    const message = cause instanceof Error ? cause.message : "";
    console.error("LMS move-to-draft failed:", message);
    return error("The LMS learning item could not be moved to Draft. Try again or contact your school administrator.", 500);
  }
}

export async function DELETE(request: Request, context: { params: Promise<{ classId: string }> }) {
  if (isCrossOriginMutation(request)) return error("Cross-origin mutation is not allowed.", 403);
  const teacher = await requireRole("TEACHER");
  if (!teacher) return error("Unauthorized.", 401);
  if (teacher.isDemo) return error("Demo teacher accounts are read-only.", 423);
  if (!assertActivitiesWritable("teacher")) {
    return error("LMS editing is disabled while Activities are in read-only mode.", 423);
  }
  if (!assertActivitiesActionAllowed("draft")) {
    return error("Removing LMS drafts is disabled in the current Activities mode.", 423);
  }

  let requestBody: unknown;
  try {
    requestBody = await readJsonBodyLimited(request, 4096);
  } catch (cause) {
    if (cause instanceof RequestBodyTooLargeError) return error("The request exceeds the 4 KiB limit.", 413);
    return error("Invalid JSON request body.", 400);
  }
  const parsed = z.object({ activityId: id }).safeParse(requestBody);
  if (!parsed.success) return error("Choose a valid LMS draft to remove.");
  const { classId } = await context.params;
  const principal = { id: teacher.id, schoolId: teacher.schoolId, role: "TEACHER" as const, sessionVersion: teacher.sessionVersion, isDemo: teacher.isDemo };
  const activityId = parsed.data.activityId;

  try {
    const result = await withSchoolPrincipalContextTransaction(principal, async tx => {
      const locked = await tx.$queryRaw<Array<{ gradeStatus: string }>>`
        SELECT "gradeStatus" FROM "Subject"
        WHERE id = ${classId} AND "teacherId" = ${teacher.id} AND "schoolId" = ${teacher.schoolId}
        FOR UPDATE`;
      if (!locked.length) return { failure: "Class not found.", status: 404 as const };
      if (locked[0].gradeStatus !== "DRAFT") {
        return { success: false as const, failure: "Recall the class record to Draft before removing LMS activities.", status: 409 };
      }

      const activity = await tx.lmsActivity.findFirst({
        where: { id: activityId, module: { classId } },
        select: {
          id: true,
          isPublished: true,
          assessmentId: true,
          quiz: { select: { _count: { select: { attempts: true } } } },
          lesson: { select: {
            _count: { select: { progress: true } },
            attachments: { select: { fileKey: true, storageProvider: true } }
          } }
        }
      });
      if (!activity) return { failure: "LMS activity not found.", status: 404 as const };
      if (activity.isPublished) {
        return { success: false as const, failure: "Move this published learning item to Draft before removing it.", status: 409 };
      }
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
        return {
          success: false as const,
          failure: `Cannot delete this learning item: ${assessedScoreCount} student(s) already have recorded assessment scores. Keep it as Draft to preserve its Record Scores history.`,
          status: 409
        };
      }
      const attemptCount = activity.quiz?._count.attempts ?? 0;
      if (attemptCount > 0) {
        return {
          success: false as const,
          failure: `Cannot delete this learning item: ${attemptCount} student quiz attempt(s) already exist. Keep it as Draft to preserve student responses and attempt history.`,
          status: 409
        };
      }
      const lessonProgressCount = activity.lesson?._count.progress ?? 0;
      if (lessonProgressCount > 0) {
        return {
          success: false as const,
          failure: `Cannot delete this learning item: ${lessonProgressCount} student lesson progress record(s) already exist. Keep it as Draft to preserve learning history.`,
          status: 409
        };
      }

      await tx.lmsActivity.delete({ where: { id: activity.id } });
      const fileKeys = activity.lesson?.attachments
        .filter(file => file.storageProvider === "CLOUDFLARE_R2" && file.fileKey)
        .map(file => file.fileKey as string) ?? [];
      return { success: true as const, activityId: activity.id, fileKeys };
    });

    if (!result.success) return error(result.failure, result.status);
    try {
      const cleanup = await reconcileGoogleDrivePermissionEntitlements({
        schoolId: teacher.schoolId,
        entitlementKey: `lms-activity:${result.activityId}`,
        purpose: "CLASS_MATERIAL"
      });
      if (cleanup.pending) console.error("Deleted LMS activity Drive permission cleanup pending:", cleanup.pending);
    } catch (cause) {
      console.error("Deleted LMS activity Drive permission cleanup deferred:", cause);
    }
    if (result.fileKeys.length) {
      const client = getR2Client();
      const bucket = getR2BucketName();
      const cleanup = await Promise.allSettled(result.fileKeys.map(Key =>
        client.send(new DeleteObjectCommand({ Bucket: bucket, Key }))
      ));
      cleanup.forEach((entry, index) => {
        if (entry.status === "rejected") {
          console.error("LMS draft R2 attachment cleanup failed:", result.fileKeys[index], entry.reason);
        }
      });
    }
    return reply({ ok: true, activityId: result.activityId });
  } catch (cause) {
    if (cause instanceof SchoolPrincipalContextError) return error("Unauthorized.", 401);
    const message = cause instanceof Error ? cause.message : "";
    console.error("LMS draft removal failed:", message);
    return error("The LMS draft could not be removed. Try again or contact your school administrator.", 500);
  }
}
