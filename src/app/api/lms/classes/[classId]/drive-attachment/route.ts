import { NextResponse } from "next/server";
import { z } from "zod";
import { requireRole } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { activityHeaders } from "@/lib/class-activities";
import { assertActivitiesWritable } from "@/lib/activity-feature-flags";
import { assertActivitiesWritable } from "@/lib/activity-feature-flags";
import {
  ensureGoogleDriveReaders,
  getGoogleDriveFile,
  type GoogleDriveFile
} from "@/lib/google-drive";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const inputSchema = z.object({ fileId: z.string().trim().min(5).max(256) });
const reply = (body: unknown, status = 200) =>
  NextResponse.json(body, { status, headers: { ...activityHeaders, "Cache-Control": "private, no-store" } });
const error = (message: string, status = 400) => reply({ error: message }, status);

export async function POST(request: Request, context: { params: Promise<{ classId: string }> }) {
  const teacher = await requireRole("TEACHER");
  if (!teacher) return error("Unauthorized.", 401);
  if (teacher.isDemo) return error("Demo teacher accounts cannot attach Drive files.", 423);
  if (!assertActivitiesWritable("teacher")) return error("LMS lesson uploads are disabled while Activities are in read-only mode.", 423);
  if (!assertActivitiesWritable("teacher")) return error("LMS lesson uploads are disabled while Activities are in read-only mode.", 423);

  const parsed = inputSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return error("Google Drive did not return a valid file identifier.");
  const { classId } = await context.params;
  const subject = await prisma.subject.findFirst({
    where: { id: classId, teacherId: teacher.id, schoolId: teacher.schoolId },
    select: { id: true, gradeStatus: true }
  });
  if (!subject) return error("Class not found.", 404);
  if (subject.gradeStatus !== "DRAFT") return error("Recall the class record to Draft before attaching lesson files.", 409);

  const connection = await prisma.googleDriveConnection.findUnique({
    where: { schoolId_teacherId: { schoolId: teacher.schoolId, teacherId: teacher.id } }
  });
  if (!connection) return error("Connect Google Drive before attaching this file.", 409);

  try {
    const file: GoogleDriveFile = await getGoogleDriveFile(connection, parsed.data.fileId);
    const properties = file.appProperties ?? {};
    if (
      properties.sagaSchoolId !== teacher.schoolId ||
      properties.sagaClassId !== classId ||
      properties.sagaTeacherId !== teacher.id
    ) {
      return error("This Drive file was not uploaded by this teacher for this class.", 403);
    }
    const fileSize = Number(file.size);
    if (!Number.isSafeInteger(fileSize) || fileSize <= 0 || fileSize > 250 * 1024 * 1024) {
      return error("Google Drive returned an invalid file size.", 422);
    }

    const enrolled = await prisma.enrollment.findMany({
      where: {
        subjectId: classId,
        studentUserId: { not: null },
        student: { is: { schoolId: teacher.schoolId, role: "STUDENT", emailVerifiedAt: { not: null } } }
      },
      select: { student: { select: { email: true } } }
    });
    const emails = enrolled.map(item => item.student?.email ?? "").filter(Boolean);
    await ensureGoogleDriveReaders(connection, file.id, emails);

    return reply({
      id: file.id,
      name: file.name,
      url: file.webViewLink || `https://drive.google.com/file/d/${encodeURIComponent(file.id)}/view`,
      driveFileId: file.id,
      storageProvider: "GOOGLE_DRIVE",
      fileType: file.mimeType,
      sizeBytes: fileSize,
      sharedWith: emails.length
    }, 201);
  } catch (cause) {
    const message = cause instanceof Error ? cause.message : "Google Drive could not verify the uploaded file.";
    console.error("Google Drive lesson attachment verification failed:", message);
    return error("The Drive upload completed, but SAGA could not verify or share the file. Check the connected Google account and class roster, then retry.", 502);
  }
}
