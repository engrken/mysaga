import { randomUUID } from "node:crypto";
import { PutObjectCommand } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { NextResponse } from "next/server";
import { z } from "zod";
import { requireRole } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { activitiesExplorationOnly, assertActivitiesWritable } from "@/lib/activity-feature-flags";
import { activityEnrollmentIdentity, activityHeaders, isPublicationDue } from "@/lib/class-activities";
import { checkAuthThrottle } from "@/lib/rate-limit";
import { createR2UploadIntent } from "@/lib/r2-upload-intents";
import { getR2BucketName, getR2Client, sanitizeR2FileName } from "@/lib/r2";
import { withPortalFileUploadUrlTelemetry } from "@/lib/portal-performance";

export const runtime = "nodejs";

export const MAX_R2_FILE_SIZE = 3 * 1024 * 1024;
const mimeTypePattern = /^[a-z0-9][a-z0-9!#$&^_.+-]*\/[a-z0-9][a-z0-9!#$&^_.+-]*$/i;
const inputSchema = z.object({
  assignmentId: z.string().trim().min(1).max(128),
  fileName: z.string().trim().min(1).max(180),
  fileType: z.string().trim().max(255).regex(mimeTypePattern).optional(),
  fileSize: z.number().int().positive().max(MAX_R2_FILE_SIZE)
});
const reply = (body: unknown, status = 200) =>
  NextResponse.json(body, { status, headers: activityHeaders });
const error = (message: string, status = 400) => reply({ error: message }, status);

export async function POST(request: Request) {
  return withPortalFileUploadUrlTelemetry("submission-upload-url", async telemetry => {
    const student = await telemetry.measureStage("session", () => requireRole("STUDENT"));
    if (!student) return error("Unauthorized.", 401);
    const uploadThrottle = await checkAuthThrottle(request, "r2-upload:" + student.id, 10, 60_000, "identity");
    if (!uploadThrottle.allowed) return error("Too many file uploads. Please wait before trying again.", 429);
    telemetry.setRole("STUDENT");

    const prepared = await telemetry.measureStage("lookup", async () => {
      if (activitiesExplorationOnly || !assertActivitiesWritable("student")) {
        return { kind: "response" as const, response: error("Student assignment uploads are disabled during Activities exploration mode.", 423) };
      }

      const parsed = inputSchema.safeParse(await request.json().catch(() => null));
      if (!parsed.success) {
        return { kind: "response" as const, response: error("Files up to 3 MB upload to private SAGA storage. Connect Google Drive for larger files.") };
      }
      const input = parsed.data;
      const mimeType = input.fileType || "application/octet-stream";
      const safeName = sanitizeR2FileName(input.fileName);

      const now = new Date();
      const activity = await prisma.classActivity.findFirst({
        where: {
          id: input.assignmentId,
          kind: "ASSIGNMENT",
          status: "OPEN",
          AND: [{ OR: [{ publishAt: null }, { publishAt: { lte: now } }] }],
          subject: {
            schoolId: student.schoolId,
            enrollments: { some: { OR: activityEnrollmentIdentity(student) } }
          }
        },
        select: {
          id: true, subjectId: true, publishAt: true, dueAt: true, availableAt: true, practice: true,
          subject: { select: { gradeStatus: true } }
        }
      });
      if (!activity || !isPublicationDue(activity.publishAt, now)) {
        return { kind: "response" as const, response: error("Assignment not found or not yet published.", 404) };
      }
      if (activity.availableAt && activity.availableAt > now) {
        return { kind: "response" as const, response: error("This assignment is not open for submissions yet.", 409) };
      }
      if (!activity.practice && activity.subject.gradeStatus !== "DRAFT") {
        return { kind: "response" as const, response: error("The class record is locked for grading.", 409) };
      }

      const enrollment = await prisma.enrollment.findFirst({
        where: { subjectId: activity.subjectId, OR: activityEnrollmentIdentity(student) },
        select: { id: true }
      });
      if (!enrollment) return { kind: "response" as const, response: error("Class enrollment not found.", 404) };
      const existingSubmission = await prisma.activitySubmission.findUnique({
        where: { activityId_enrollmentId: { activityId: activity.id, enrollmentId: enrollment.id } },
        select: { offline: true }
      });
      if (existingSubmission?.offline) {
        return { kind: "response" as const, response: error("This assignment is recorded as offline work by the teacher.", 409) };
      }

      return { kind: "data" as const, data: { activityId: activity.id, studentId: student.id, input, mimeType, safeName } };
    });
    if (prepared.kind === "response") return prepared.response;

    try {
      const upload = await telemetry.measureStage("provider", async () => {
        const fileKey = "assignments/" + prepared.data.activityId + "/" + prepared.data.studentId + "-" +
          Date.now() + "-" + randomUUID() + "-" + prepared.data.safeName;
        const uploadHeaders = {
          "Content-Type": prepared.data.mimeType,
          "Content-Disposition": 'attachment; filename="' + prepared.data.safeName + '"'
        };
        const command = new PutObjectCommand({
          Bucket: getR2BucketName(),
          Key: fileKey,
          ContentLength: prepared.data.input.fileSize,
          ContentType: prepared.data.mimeType,
          ContentDisposition: uploadHeaders["Content-Disposition"]
        });
        const uploadUrl = await getSignedUrl(getR2Client(), command, {
          expiresIn: 15 * 60,
          signableHeaders: new Set(["content-type", "content-disposition", "content-length"])
        });
        await createR2UploadIntent({
          schoolId: student.schoolId, actorId: student.id, purpose: "STUDENT_SUBMISSION",
          scopeId: prepared.data.activityId, fileKey, fileName: prepared.data.safeName,
          mimeType: prepared.data.mimeType, fileSize: prepared.data.input.fileSize, expiresInSeconds: 15 * 60
        });
        return { uploadUrl, uploadHeaders, fileKey };
      });
      return reply({
        uploadUrl: upload.uploadUrl,
        uploadHeaders: upload.uploadHeaders,
        fileKey: upload.fileKey,
        fileName: prepared.data.safeName,
        fileSize: prepared.data.input.fileSize,
        mimeType: prepared.data.mimeType
      }, 201);
    } catch {
      return error("File storage is not configured. Contact the portal administrator.", 503);
    }
  });
}
