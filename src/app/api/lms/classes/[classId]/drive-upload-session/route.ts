import { NextResponse } from "next/server";
import { z } from "zod";
import { requireRole } from "@/lib/auth";
import { SchoolPrincipalContextError, withSchoolPrincipalContextTransaction } from "@/lib/tenant-context";
import { assertActivitiesWritable } from "@/lib/activity-feature-flags";
import { activityHeaders } from "@/lib/class-activities";
import { googleDriveAccessToken } from "@/lib/google-drive";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MIN_DRIVE_UPLOAD = 3 * 1024 * 1024 + 1;
const MAX_DRIVE_UPLOAD = 5_120_000_000_000;
const inputSchema = z.object({
  fileName: z.string().trim().min(1).max(180),
  fileType: z.string().trim().max(120).regex(/^[a-z0-9][a-z0-9!#$&^_.+-]*\/[a-z0-9][a-z0-9!#$&^_.+-]*$/i),
  fileSize: z.number().int().min(MIN_DRIVE_UPLOAD).max(MAX_DRIVE_UPLOAD)
});
const reply = (body: unknown, status = 200) =>
  NextResponse.json(body, { status, headers: activityHeaders });
const error = (message: string, status = 400) => reply({ error: message }, status);

export async function POST(request: Request, context: { params: Promise<{ classId: string }> }) {
  const teacher = await requireRole("TEACHER");
  if (!teacher) return error("Unauthorized.", 401);
  if (teacher.isDemo) return error("Demo teacher accounts cannot upload lesson files.", 423);
  if (!assertActivitiesWritable("teacher")) {
    return error("LMS lesson uploads are disabled while Activities are in read-only mode.", 423);
  }

  const parsed = inputSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return error("Google Drive uploads must be larger than 3 MB and no larger than Google Drive's 5 TB per-file limit.");
  }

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
  if (prepared.kind === "grade-locked") {
    return error("Recall the class record to Draft before uploading lesson files.", 409);
  }
  if (prepared.kind === "drive-not-connected") {
    return error("Connect Google Drive before uploading files larger than 3 MB.", 409);
  }

  try {
    const token = await googleDriveAccessToken(prepared.connection);
    const fileName = parsed.data.fileName.replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim();
    const metadata = {
      name: fileName,
      mimeType: parsed.data.fileType,
      description: "Uploaded through SAGA Portal Learning.",
      appProperties: {
        sagaSchoolId: teacher.schoolId,
        sagaClassId: classId,
        sagaTeacherId: teacher.id
      }
    };
    const origin = request.headers.get("origin") || new URL(request.url).origin;
    const response = await fetch(
      "https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&fields=id,name,mimeType,size,webViewLink,appProperties",
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json; charset=UTF-8",
          "X-Upload-Content-Type": parsed.data.fileType,
          "X-Upload-Content-Length": String(parsed.data.fileSize),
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
    return reply({ uploadUrl: sessionUrl.toString(), fileName, fileSize: parsed.data.fileSize, mimeType: parsed.data.fileType }, 201);
  } catch (cause) {
    const message = cause instanceof Error ? cause.message : "Google Drive upload could not be initialized.";
    console.error("Google Drive upload session initialization failed:", message);
    return error("Google Drive could not prepare the upload. Reconnect Drive or try again.", 502);
  }
}
