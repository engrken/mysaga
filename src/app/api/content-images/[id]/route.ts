import { GetObjectCommand, HeadObjectCommand } from "@aws-sdk/client-s3";
import { NextResponse } from "next/server";
import { getSession } from "@/lib/auth";
import { SchoolPrincipalContextError, withSchoolPrincipalContextTransaction } from "@/lib/tenant-context";
import { activityEnrollmentIdentity, activityHeaders, isPublicationDue } from "@/lib/class-activities";
import {
  CONTENT_IMAGE_MIME_TYPES,
  contentImageObjectKey,
  type ContentImagePurpose,
  isContentImageMimeType
} from "@/lib/content-images";
import { getR2BucketName, getR2Client, sanitizeR2FileName } from "@/lib/r2";
import { withPortalFileDeliveryTelemetry } from "@/lib/portal-performance";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const reply = (message: string, status: number) =>
  NextResponse.json({ error: message }, { status, headers: activityHeaders });

function imageResponse(bytes: Uint8Array, contentType: string, fileName: string) {
  const responseBody = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
  return new Response(responseBody, {
    status: 200,
    headers: {
      "Content-Type": contentType,
      "Content-Disposition": 'inline; filename="' + sanitizeR2FileName(fileName) + '"',
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
      "Referrer-Policy": "no-referrer",
      "Cross-Origin-Resource-Policy": "same-origin",
      "Content-Security-Policy": "default-src 'none'; script-src 'none'; object-src 'none'"
    }
  });
}

async function loadImage(key: string, expectedType?: string | null) {
  const bucket = getR2BucketName();
  const client = getR2Client();
  const head = await client.send(new HeadObjectCommand({ Bucket: bucket, Key: key }));
  const contentType = head.ContentType ?? expectedType ?? "";
  if (!head.ContentLength || head.ContentLength > 5 * 1024 * 1024 ||
      !isContentImageMimeType(contentType) || (expectedType && contentType !== expectedType)) {
    return null;
  }
  const object = await client.send(new GetObjectCommand({ Bucket: bucket, Key: key }));
  if (!object.Body || object.ContentType !== contentType) return null;
  const bytes = await object.Body.transformToByteArray();
  if (bytes.byteLength !== head.ContentLength) return null;
  return { bytes, contentType };
}

export async function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  return withPortalFileDeliveryTelemetry("content-image-retrieval", async telemetry => {
    const user = await telemetry.measureStage("session", () => getSession());
    if (!user || (user.role !== "TEACHER" && user.role !== "STUDENT")) {
      return reply("Sign in to access this Content Canvas image.", 401);
    }
    telemetry.setRole(user.role);
    const { id } = await context.params;
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(id)) {
      return reply("Image not found.", 404);
    }

    const params = new URL(request.url).searchParams;
    const purposeValue = params.get("purpose");
    const tryLesson = purposeValue === "LMS_LESSON" || !purposeValue;
    const tryActivity = purposeValue === "CLASS_ACTIVITY" || !purposeValue;

    try {
      const lookup = await telemetry.measureStage("lookup", () =>
        withSchoolPrincipalContextTransaction({
          id: user.id,
          schoolId: user.schoolId,
          role: user.role
        }, async tx => {
          // New saved image URLs carry their table discriminator, so each request
          // performs only one attachment lookup. The fallback supports old/no-purpose
          // image URLs without changing their access rules.
          if (tryLesson) {
            const lessonImage = await tx.lmsLessonAttachment.findFirst({
              where: {
                id,
                storageProvider: "CLOUDFLARE_R2",
                fileKey: { not: null },
                fileType: { in: [...CONTENT_IMAGE_MIME_TYPES] },
                lesson: {
                  activity: {
                    type: "LESSON",
                    ...(user.role === "STUDENT" ? {
                      isPublished: true,
                      OR: [{ availableAt: null }, { availableAt: { lte: new Date() } }],
                      module: {
                        isPublished: true,
                        subject: {
                          schoolId: user.schoolId,
                          enrollments: { some: { OR: activityEnrollmentIdentity(user) } }
                        }
                      }
                    } : {
                      module: { subject: { schoolId: user.schoolId, teacherId: user.id } }
                    })
                  }
                }
              },
              select: {
                fileKey: true,
                fileName: true,
                fileType: true,
                lesson: {
                  select: {
                    isLocked: true,
                    isPreview: true,
                    prerequisiteId: true,
                    activity: {
                      select: {
                        module: { select: { subject: { select: { teacherId: true } } } }
                      }
                    }
                  }
                }
              }
            });

            if (lessonImage?.fileKey && !lessonImage.fileKey.includes("..") && !lessonImage.fileKey.includes("\\")) {
              if (user.role === "TEACHER" && lessonImage.lesson.activity.module.subject.teacherId !== user.id) {
                return { kind: "not-found" as const };
              }
              if (user.role === "STUDENT" && lessonImage.lesson.isLocked && !lessonImage.lesson.isPreview) {
                const prerequisiteId = lessonImage.lesson.prerequisiteId;
                if (!prerequisiteId) return { kind: "locked" as const };
                const progress = await tx.lmsLessonProgress.findUnique({
                  where: { studentId_lessonId: { studentId: user.id, lessonId: prerequisiteId } },
                  select: { isCompleted: true }
                });
                if (!progress?.isCompleted) return { kind: "prerequisite" as const };
              }
              return {
                kind: "file" as const,
                fileKey: lessonImage.fileKey!,
                fileName: lessonImage.fileName,
                expectedType: lessonImage.fileType
              };
            }
          }

          if (tryActivity) {
            const activityImage = await tx.classActivityAttachment.findFirst({
              where: {
                id,
                storageProvider: "CLOUDFLARE_R2",
                fileKey: { not: null },
                mimeType: { in: [...CONTENT_IMAGE_MIME_TYPES] },
                activity: {
                  ...(user.role === "STUDENT" ? { status: { in: ["OPEN", "CLOSED"] } } : {}),
                  subject: {
                    schoolId: user.schoolId,
                    ...(user.role === "TEACHER" ? { teacherId: user.id } : {})
                  }
                }
              },
              select: {
                fileKey: true,
                fileName: true,
                mimeType: true,
                activity: {
                  select: {
                    publishAt: true,
                    availableAt: true,
                    subjectId: true,
                    subject: { select: { teacherId: true } }
                  }
                }
              }
            });

            if (activityImage?.fileKey && !activityImage.fileKey.includes("..") && !activityImage.fileKey.includes("\\")) {
              if (user.role === "TEACHER" && activityImage.activity.subject.teacherId !== user.id) {
                return { kind: "not-found" as const };
              }
              if (user.role === "STUDENT") {
                const now = new Date();
                if (!isPublicationDue(activityImage.activity.publishAt, now) ||
                    (activityImage.activity.availableAt && activityImage.activity.availableAt > now)) {
                  return { kind: "not-found" as const };
                }
                const enrollment = await tx.enrollment.findFirst({
                  where: {
                    subjectId: activityImage.activity.subjectId,
                    OR: activityEnrollmentIdentity(user)
                  },
                  select: { id: true }
                });
                if (!enrollment) return { kind: "not-found" as const };
              }
              return {
                kind: "file" as const,
                fileKey: activityImage.fileKey!,
                fileName: activityImage.fileName,
                expectedType: activityImage.mimeType
              };
            }
          }

          // Before the learning item is saved, only its owning teacher can preview
          // an uploaded image. The object key is always derived server-side.
          if (user.role === "TEACHER") {
            const classId = params.get("classId") ?? "";
            if (classId && (purposeValue === "LMS_LESSON" || purposeValue === "CLASS_ACTIVITY")) {
              const subject = await tx.subject.findFirst({
                where: { id: classId, teacherId: user.id, schoolId: user.schoolId, gradeStatus: "DRAFT" },
                select: { id: true }
              });
              if (subject) {
                return {
                  kind: "file" as const,
                  fileKey: contentImageObjectKey(purposeValue as ContentImagePurpose, classId, user.id, id),
                  fileName: id,
                  expectedType: null
                };
              }
            }
          }

          return { kind: "not-found" as const };
        }).then(result => ({ kind: "data" as const, result })).catch(cause => {
          if (cause instanceof SchoolPrincipalContextError) return { kind: "unauthorized" as const };
          throw cause;
        })
      );

      if (lookup.kind === "unauthorized") {
        return reply("Sign in to access this Content Canvas image.", 401);
      }
      if (lookup.result.kind === "not-found") return reply("Image not found.", 404);
      if (lookup.result.kind === "locked") return reply("This lesson is locked.", 403);
      if (lookup.result.kind === "prerequisite") {
        return reply("Complete the prerequisite lesson before viewing this image.", 403);
      }

      if (lookup.result.kind !== "file") {
        return reply("Image not found.", 404);
      }
      const fileKey = lookup.result.fileKey;
      const fileName = lookup.result.fileName;
      if (typeof fileKey !== "string" || !fileKey || typeof fileName !== "string" || !fileName) {
        return reply("The image is temporarily unavailable.", 503);
      }
      const image = await telemetry.measureStage("provider", () =>
        loadImage(fileKey, lookup.result.expectedType)
      );
      return image
        ? imageResponse(image.bytes, image.contentType, fileName)
        : reply("The image is temporarily unavailable.", 503);
    } catch {
      return reply("The image is temporarily unavailable. Please try again.", 503);
    }
  });
}
