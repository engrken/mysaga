import { NextResponse } from "next/server";
import { z } from "zod";
import { getSession } from "@/lib/auth";
import { activitiesExplorationOnly, assertActivitiesWritable } from "@/lib/activity-feature-flags";
import { activityEnrollmentIdentity, activityHeaders, isPublicationDue } from "@/lib/class-activities";
import { getGoogleDriveStudentFile } from "@/lib/google-drive-student";
import { isCrossOriginMutation } from "@/lib/request-origin";
import { readJsonBodyLimited } from "@/lib/request-body";
import {
  SchoolPrincipalContextError,
  withSchoolSessionReadContextTransaction
} from "@/lib/tenant-context";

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
  if (isCrossOriginMutation(request)) return error("Cross-origin uploads are not allowed.", 403);
  const student = await getSession();
  if (!student || student.role !== "STUDENT" || student.isDemo || !student.emailVerifiedAt) {
    return error("A verified student account is required.", 401);
  }
  if (activitiesExplorationOnly || !assertActivitiesWritable("student")) {
    return error("Student assignment uploads are disabled during Activities exploration mode.", 423);
  }

  let raw: unknown;
  try {
    raw = await readJsonBodyLimited(request, 4 * 1024);
  } catch {
    return error("Google Drive did not return a valid file identifier.", 400);
  }
  const parsed = inputSchema.safeParse(raw);
  if (!parsed.success) return error("Google Drive did not return a valid file identifier.");

  try {
    const scope = await withSchoolSessionReadContextTransaction({
      id: student.id,
      schoolId: student.schoolId,
      role: student.role,
      sessionVersion: student.sessionVersion,
      isDemo: student.isDemo
    }, async tx => {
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
      if (!activity || !isPublicationDue(activity.publishAt, now)) return { kind: "missing" as const };
      if (activity.availableAt && activity.availableAt > now) return { kind: "not-open" as const };
      if (!activity.practice && activity.subject.gradeStatus !== "DRAFT") return { kind: "locked" as const };

      const enrollments = await tx.enrollment.findMany({
        where: { subjectId: activity.subjectId, OR: activityEnrollmentIdentity(student) },
        orderBy: { id: "asc" },
        select: { id: true, studentUserId: true }
      });
      const enrollment = enrollments.find(row => row.studentUserId === student.id) ?? enrollments[0];
      if (!enrollment) return { kind: "missing" as const };
      const existingSubmission = await tx.activitySubmission.findUnique({
        where: { activityId_enrollmentId: { activityId: activity.id, enrollmentId: enrollment.id } },
        select: { offline: true }
      });
      if (existingSubmission?.offline) return { kind: "offline" as const };
      const connection = await tx.googleDriveStudentConnection.findUnique({
        where: { schoolId_studentId: { schoolId: student.schoolId, studentId: student.id } }
      });
      if (!connection) return { kind: "no-drive" as const };
      return { kind: "ready" as const, connection, activityId: activity.id };
    });

    if (scope.kind === "missing") return error("Assignment not found or not available.", 404);
    if (scope.kind === "not-open") return error("This assignment is not open for submissions yet.", 409);
    if (scope.kind === "locked") return error("The class record is locked for grading.", 409);
    if (scope.kind === "offline") return error("This assignment is recorded as offline work by the teacher.", 409);
    if (scope.kind === "no-drive") return error("Connect your Google Drive account before attaching this file.", 409);

    const file = await getGoogleDriveStudentFile(scope.connection, parsed.data.fileId);
    const properties = file.appProperties ?? {};
    if (
      properties.sagaSchoolId !== student.schoolId ||
      properties.sagaStudentId !== student.id ||
      properties.sagaAssignmentId !== scope.activityId ||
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
    if (cause instanceof SchoolPrincipalContextError) {
      return error("Your school account is no longer active. Sign in again.", 401);
    }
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
