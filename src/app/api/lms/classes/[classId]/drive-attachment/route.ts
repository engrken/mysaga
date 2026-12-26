import { NextResponse } from "next/server";
import { z } from "zod";
import { requireRole } from "@/lib/auth";
import { SchoolPrincipalContextError, withSchoolPrincipalContextTransaction } from "@/lib/tenant-context";
import { activityHeaders } from "@/lib/class-activities";
import { assertActivitiesWritable } from "@/lib/activity-feature-flags";
import { getGoogleDriveFile, type GoogleDriveFile } from "@/lib/google-drive";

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

  const parsed = inputSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return error("Google Drive did not return a valid file identifier.");
  const { classId } = await context.params;
  const prepared = await withSchoolPrincipalContextTransaction({
    id: teacher.id,
    schoolId: teacher.schoolId,
    role: "TEACHER"
  }, async tx => {
    const subject = await tx.subject.findFirst({
      where: { id: classId, teacherId: teacher.id, schoolId: teacher.schoolId },
      select: { id: true, gradeStatus: true }
    });
    if (!subject) return { kind: "class-not-found" as const };
    if (subject.gradeStatus !== "DRAFT") return { kind: "grade-locked" as const };
    const connection = await tx.googleDriveConnection.findUnique({
      where: { schoolId_teacherId: { schoolId: teacher.schoolId, teacherId: teacher.id } }
    });
    if (!connection) return { kind: "drive-not-connected" as const };
    return { kind: "ready" as const, connection };
  }).catch(cause => {
    if (cause instanceof SchoolPrincipalContextError) return { kind: "unauthorized" as const };
    throw cause;
  });
  if (prepared.kind === "unauthorized") return error("Unauthorized.", 401);
  if (prepared.kind === "class-not-found") return error("Class not found.", 404);
  if (prepared.kind === "grade-locked") return error("Recall the class record to Draft before attaching lesson files.", 409);
  if (prepared.kind === "drive-not-connected") return error("Connect Google Drive before attaching this file.", 409);

  try {
    const file: GoogleDriveFile = await getGoogleDriveFile(prepared.connection, parsed.data.fileId);
    const properties = file.appProperties ?? {};
    if (
      properties.sagaSchoolId !== teacher.schoolId ||
      properties.sagaClassId !== classId ||
      properties.sagaTeacherId !== teacher.id
    ) {
      return error("This Drive file was not uploaded by this teacher for this class.", 403);
    }
    const fileSize = Number(file.size);
    if (!Number.isSafeInteger(fileSize) || fileSize <= 0 || fileSize > 5_120_000_000_000) {
      return error("Google Drive returned an invalid file size.", 422);
    }


    return reply({
      id: file.id,
      name: file.name,
      url: file.webViewLink || `https://drive.google.com/file/d/${encodeURIComponent(file.id)}/view`,
      driveFileId: file.id,
      storageProvider: "GOOGLE_DRIVE",
      fileType: file.mimeType,
      sizeBytes: fileSize
    }, 201);
  } catch (cause) {
    const message = cause instanceof Error ? cause.message : "Google Drive could not verify the uploaded file.";
    console.error("Google Drive lesson attachment verification failed:", message);
    const status = cause && typeof cause === "object" && "status" in cause
      ? Number((cause as { status?: unknown }).status)
      : 0;
    if (status === 400 || status === 403) {
      return error("Google Drive could not grant restricted access to linked students. Reconnect Drive and try again.", 403);
    }
    return error("The Drive upload completed, but SAGA could not verify or share the file. Reconnect Google Drive and try again.", 502);
  }
}
