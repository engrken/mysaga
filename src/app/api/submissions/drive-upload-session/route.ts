import { NextResponse } from "next/server";
import { z } from "zod";
import { requireRole } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { SchoolPrincipalContextError, withSchoolPrincipalContextTransaction } from "@/lib/tenant-context";
import { InvalidRequestBodyError, readJsonBodyLimited, RequestBodyTooLargeError } from "@/lib/request-body";
import { activitiesExplorationOnly, assertActivitiesWritable } from "@/lib/activity-feature-flags";
import { activityEnrollmentIdentity, activityHeaders, isPublicationDue } from "@/lib/class-activities";
import { googleDriveStudentAccessToken } from "@/lib/google-drive-student";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MIN_DRIVE_UPLOAD = 3 * 1024 * 1024 + 1;
const MAX_DRIVE_UPLOAD = 5_120_000_000_000;
const inputSchema = z.object({
  assignmentId: z.string().trim().min(1).max(128),
  fileName: z.string().trim().min(1).max(180),
  fileType: z.string().trim().max(255).regex(/^[a-z0-9][a-z0-9!#$&^_.+-]*\/[a-z0-9][a-z0-9!#$&^_.+-]*$/i),
  fileSize: z.number().int().min(MIN_DRIVE_UPLOAD).max(MAX_DRIVE_UPLOAD)
});
const reply = (body: unknown, status = 200) =>
  NextResponse.json(body, { status, headers: { ...activityHeaders, "Cache-Control": "private, no-store" } });
const error = (message: string, status = 400) => reply({ error: message }, status);

type StudentDriveConnection = NonNullable<
  Awaited<ReturnType<typeof prisma.googleDriveStudentConnection.findUnique>>
>;
type StudentDriveLookup =
  | { kind: "not-found" }
  | { kind: "not-open" }
  | { kind: "locked" }
  | { kind: "not-enrolled" }
  | { kind: "offline" }
  | { kind: "no-drive" }
  | { kind: "ready"; activity: { id: string; subjectId: string }; connection: StudentDriveConnection };

export async function POST(request: Request) {
  const student = await requireRole("STUDENT");
  if (!student || student.isDemo || !student.emailVerifiedAt) return error("A verified student account is required.", 401);
  if (activitiesExplorationOnly || !assertActivitiesWritable("student")) {
    return error("Student assignment uploads are disabled during Activities exploration mode.", 423);
  }
  let body: unknown;
  try {
    body = await readJsonBodyLimited(request, 4 * 1024);
  } catch (cause) {
    const tooLarge = cause instanceof RequestBodyTooLargeError;
    if (!tooLarge && !(cause instanceof InvalidRequestBodyError)) throw cause;
    return error(tooLarge ? "The Google Drive upload request is too large." : "Google Drive accepts files larger than 3 MB, up to its 5 TB per-file limit.", tooLarge ? 413 : 400);
  }
  const parsed = inputSchema.safeParse(body);
  if (!parsed.success) return error("Google Drive accepts files larger than 3 MB, up to its 5 TB per-file limit.");
  const input = parsed.data;
  let context: StudentDriveLookup;
  try {
    context = await withSchoolPrincipalContextTransaction({
      id: student.id, schoolId: student.schoolId, role: "STUDENT"
    }, async tx => {
      // Capture time only after the principal transaction has locked and
      // revalidated the current User and School authority rows.
      const now = new Date();
      const activity = await tx.classActivity.findFirst({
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
          id: true, subjectId: true, publishAt: true, dueAt: true, availableAt: true,
          practice: true, subject: { select: { gradeStatus: true } }
        }
      });
      if (!activity || !isPublicationDue(activity.publishAt, now)) return { kind: "not-found" as const };
      if (activity.availableAt && activity.availableAt > now) return { kind: "not-open" as const };
      if (!activity.practice && activity.subject.gradeStatus !== "DRAFT") return { kind: "locked" as const };

      const enrollments = await tx.enrollment.findMany({
        where: { subjectId: activity.subjectId, OR: activityEnrollmentIdentity(student) },
        orderBy: { id: "asc" },
        select: { id: true, studentUserId: true }
      });
      const enrollment = enrollments.find(row => row.studentUserId === student.id) ?? enrollments[0];
      if (!enrollment) return { kind: "not-enrolled" as const };

      const existingSubmission = await tx.activitySubmission.findUnique({
        where: { activityId_enrollmentId: { activityId: activity.id, enrollmentId: enrollment.id } },
        select: { offline: true }
      });
      if (existingSubmission?.offline) return { kind: "offline" as const };

      const connection = await tx.googleDriveStudentConnection.findUnique({
        where: { schoolId_studentId: { schoolId: student.schoolId, studentId: student.id } }
      });
      if (!connection) return { kind: "no-drive" as const };
      return { kind: "ready" as const, activity: { id: activity.id, subjectId: activity.subjectId }, connection };
    });
  } catch (cause) {
    if (cause instanceof SchoolPrincipalContextError) return error("Unauthorized.", 401);
    throw cause;
  }
  if (context.kind === "not-found") return error("Assignment not found or not yet published.", 404);
  if (context.kind === "not-open") return error("This assignment is not open for submissions yet.", 409);
  if (context.kind === "locked") return error("The class record is locked for grading.", 409);
  if (context.kind === "not-enrolled") return error("Class enrollment not found.", 404);
  if (context.kind === "offline") return error("This assignment is recorded as offline work by the teacher.", 409);
  if (context.kind === "no-drive") return error("Connect your Google Drive account before uploading files larger than 3 MB.", 409);
  const { activity, connection } = context;

  try {
    const token = await googleDriveStudentAccessToken(connection);
    const fileName = input.fileName.replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim();
    const metadata = {
      name: fileName,
      mimeType: input.fileType,
      description: "Uploaded through SAGA Portal student assignment submission.",
      appProperties: {
        sagaSchoolId: student.schoolId,
        sagaStudentId: student.id,
        sagaAssignmentId: activity.id,
        sagaPurpose: "student-assignment-submission"
      }
    };
    const origin = request.headers.get("origin") || new URL(request.url).origin;
    const response = await fetch(
      "https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&fields=id,name,mimeType,size,webViewLink,appProperties",
      {
        method: "POST",
        headers: {
          Authorization: "Bearer " + token,
          "Content-Type": "application/json; charset=UTF-8",
          "X-Upload-Content-Type": input.fileType,
          "X-Upload-Content-Length": String(input.fileSize),
          Origin: origin
        },
        body: JSON.stringify(metadata),
        cache: "no-store"
      }
    );
    if (!response.ok) {
      const details = await response.json().catch(() => null) as { error?: { message?: string } } | null;
      throw new Error(details?.error?.message || "Google Drive could not start the upload.");
    }
    const location = response.headers.get("Location");
    if (!location) throw new Error("Google Drive did not return a resumable upload session.");
    const sessionUrl = new URL(location);
    if (sessionUrl.origin !== "https://www.googleapis.com" || !sessionUrl.pathname.startsWith("/upload/drive/v3/files")) {
      throw new Error("Google Drive returned an invalid upload session.");
    }
    return reply({ uploadUrl: sessionUrl.toString(), fileName, fileSize: input.fileSize, mimeType: input.fileType }, 201);
  } catch (cause) {
    console.error("Student Google Drive upload session initialization failed:", cause);
    return error("Google Drive could not prepare the upload. Reconnect Drive or try again.", 502);
  }
}
