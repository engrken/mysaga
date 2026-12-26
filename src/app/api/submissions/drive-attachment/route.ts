import { NextResponse } from "next/server";
import { z } from "zod";
import { requireRole } from "@/lib/auth";
import { SchoolPrincipalContextError, withSchoolPrincipalContextTransaction } from "@/lib/tenant-context";
import { activitiesExplorationOnly, assertActivitiesWritable } from "@/lib/activity-feature-flags";
import { activityEnrollmentIdentity, activityHeaders, isPublicationDue } from "@/lib/class-activities";
import { getGoogleDriveStudentFile } from "@/lib/google-drive-student";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const inputSchema = z.object({
  assignmentId: z.string().trim().min(1).max(128),
  fileId: z.string().trim().min(5).max(256)
});
const reply = (body: unknown, status = 200) =>
  NextResponse.json(body, { status, headers: { ...activityHeaders, "Cache-Control": "private, no-store" } });
const error = (message: string, status = 400) => reply({ error: message }, status);

export async function POST(request: Request) {
  const student = await requireRole("STUDENT");
  if (!student || student.isDemo || !student.emailVerifiedAt) return error("A verified student account is required.", 401);
  if (activitiesExplorationOnly || !assertActivitiesWritable("student")) {
    return error("Student assignment uploads are disabled during Activities exploration mode.", 423);
  }
  const parsed = inputSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return error("Google Drive did not return a valid file identifier.");
  const prepared = await withSchoolPrincipalContextTransaction({ id: student.id, schoolId: student.schoolId, role: "STUDENT" }, async tx => {
      const now = new Date();
      const activity = await tx.classActivity.findFirst({
        where: {
          id: parsed.data.assignmentId,
          kind: "ASSIGNMENT",
          status: "OPEN",
          AND: [{ OR: [{ publishAt: null }, { publishAt: { lte: now } }] }],
          subject: {
            schoolId: student.schoolId,
            enrollments: { some: { OR: activityEnrollmentIdentity(student) } }
          }
        },
        select: { id: true, subjectId: true, publishAt: true, dueAt: true, availableAt: true, practice: true, subject: { select: { gradeStatus: true } } }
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
      const enrollments = await tx.enrollment.findMany({
        where: { subjectId: activity.subjectId, OR: activityEnrollmentIdentity(student) },
        orderBy: { id: "asc" },
        select: { id: true, studentUserId: true }
      });
      const enrollment = enrollments.find(row => row.studentUserId === student.id) ?? enrollments[0];
      if (!enrollment) return { kind: "response" as const, response: error("Class enrollment not found.", 404) };
      const existingSubmission = await tx.activitySubmission.findUnique({
        where: { activityId_enrollmentId: { activityId: activity.id, enrollmentId: enrollment.id } },
        select: { offline: true }
      });
      if (existingSubmission?.offline) {
        return { kind: "response" as const, response: error("This assignment is recorded as offline work by the teacher.", 409) };
      }
      const connection = await tx.googleDriveStudentConnection.findUnique({
        where: { schoolId_studentId: { schoolId: student.schoolId, studentId: student.id } }
      });
      if (!connection) {
        return { kind: "response" as const, response: error("Connect your Google Drive account before attaching this file.", 409) };
      }
      return { kind: "data" as const, data: { activityId: activity.id, connection } };
    }).catch(cause => {
      if (cause instanceof SchoolPrincipalContextError) {
        return { kind: "response" as const, response: error("A verified student account is required.", 401) };
      }
      throw cause;
    });
  if (prepared.kind === "response") return prepared.response;

  try {
    const file = await getGoogleDriveStudentFile(prepared.data.connection, parsed.data.fileId);
    const properties = file.appProperties ?? {};
    if (
      properties.sagaSchoolId !== student.schoolId ||
      properties.sagaStudentId !== student.id ||
      properties.sagaAssignmentId !== prepared.data.activityId ||
      properties.sagaPurpose !== "student-assignment-submission" ||
      file.id !== parsed.data.fileId
    ) return error("This Drive file was not uploaded by you for this assignment.", 403);

    const fileSize = Number(file.size);
    if (!Number.isSafeInteger(fileSize) || fileSize <= 3 * 1024 * 1024 || fileSize > 5_120_000_000_000) {
      return error("Google Drive returned an invalid file size for this upload.", 422);
    }
    return reply({
      id: file.id,
      name: file.name,
      fileUrl: file.webViewLink || "https://drive.google.com/file/d/" + encodeURIComponent(file.id) + "/view",
      driveFileId: file.id,
      fileSize,
      mimeType: file.mimeType
    }, 201);
  } catch (cause) {
    const status = cause && typeof cause === "object" && "status" in cause
      ? Number((cause as { status?: unknown }).status)
      : 0;
    if (status === 400 || status === 403) {
      return error("Google Drive could not verify your private submission file. Reconnect Drive and try again.", 403);
    }
    console.error("Student Google Drive attachment verification failed:", cause);
    return error("The Drive upload completed, but SAGA could not verify or share the file. Reconnect Drive and try again.", 502);
  }
}
