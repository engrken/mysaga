import { NextResponse } from "next/server";
import bcrypt from "bcryptjs";
import { z } from "zod";
import { getSession } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { checkAuthThrottle } from "@/lib/rate-limit";
import { runGoogleDrivePermissionAudit } from "@/lib/google-drive-audit-core.mjs";
import { summarizeGoogleDriveAudit } from "@/lib/google-drive-audit-summary";
import { serializeGoogleDriveAuditDetails } from "@/lib/google-drive-audit-details";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

const SCHOOL_ID = "school_fcu";
const MAX_FILES = 6;
const requestSchema = z.object({
  currentPassword: z.string().min(1).max(100),
  confirmed: z.literal(true)
}).strict();

function jsonError(message: string, status: number) {
  return NextResponse.json(
    { error: message },
    {
      status,
      headers: {
        "Cache-Control": "private, no-store, max-age=0",
        Pragma: "no-cache",
        "X-Content-Type-Options": "nosniff"
      }
    }
  );
}

export async function POST(request: Request) {
  const origin = request.headers.get("origin");
  if (!origin || origin !== new URL(request.url).origin) {
    return jsonError("This request must come from the SAGA Portal origin.", 403);
  }
  if (!request.headers.get("content-type")?.toLowerCase().includes("application/json")) {
    return jsonError("A JSON request is required.", 415);
  }

  const user = await getSession();
  const allowedAdministrator = Boolean(
    user &&
    user.role === "TEACHER" &&
    (user.isTenantManager || (user.isSchoolAdmin && user.schoolId === SCHOOL_ID))
  );
  if (!user || !allowedAdministrator) {
    return jsonError("FCU school administrator access is required.", 403);
  }

  // A small per-identity rate limit also bounds repeated production reads.
  const throttle = await checkAuthThrottle(
    request,
    "google-drive-read-only-audit:" + user.id,
    3,
    15 * 60 * 1000,
    "identity"
  );
  if (!throttle.allowed) {
    return jsonError("The audit limit has been reached. Try again in 15 minutes.", 429);
  }

  const parsed = requestSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return jsonError("Enter your current password and confirm the read-only FCU audit.", 400);
  }

  const credentials = await prisma.user.findFirst({
    where: {
      id: user.id,
      schoolId: user.schoolId,
      role: "TEACHER",
      disabledAt: null
    },
    select: { passwordHash: true }
  });
  if (!credentials || !(await bcrypt.compare(parsed.data.currentPassword, credentials.passwordHash))) {
    return jsonError("Your current password is incorrect.", 401);
  }

  try {
    const report = await runGoogleDrivePermissionAudit(prisma, SCHOOL_ID, MAX_FILES);
    const summary = summarizeGoogleDriveAudit(report);
    const details = serializeGoogleDriveAuditDetails(report);
    return NextResponse.json({ summary, details }, {
      headers: {
        "Cache-Control": "private, no-store, max-age=0",
        Pragma: "no-cache",
        "X-Content-Type-Options": "nosniff"
      }
    });
  } catch (error) {
    // Avoid logging provider messages or report values, which may contain identifiers.
    console.error("FCU Google Drive read-only audit failed", {
      errorName: error instanceof Error ? error.name : "UnknownError"
    });
    return jsonError("The audit did not complete. No Google Drive permissions were changed. Try again later.", 500);
  }
}
