import { NextResponse } from "next/server";
import bcrypt from "bcryptjs";
import { z } from "zod";
import type { Prisma } from "@/generated/prisma/client";
import { configuredTenantManagerEmail, requireSchoolAdmin } from "@/lib/auth";
import { checkAuthThrottle } from "@/lib/rate-limit";
import {
  InvalidRequestBodyError,
  RequestBodyTooLargeError,
  readJsonBodyLimited
} from "@/lib/request-body";
import {
  SchoolPrincipalContextError,
  TenantManagerContextError,
  withSchoolPrincipalContextTransaction,
  withTenantManagerContextTransaction
} from "@/lib/tenant-context";
import {
  readInventoryFromTransaction,
  runGoogleDrivePermissionAuditFromInventory
} from "@/lib/google-drive-audit-core.mjs";
import { summarizeGoogleDriveAudit } from "@/lib/google-drive-audit-summary";
import { serializeGoogleDriveAuditDetails } from "@/lib/google-drive-audit-details";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

const SCHOOL_ID = "school_fcu";
const MAX_FILES = 6;
const AUDIT_REQUEST_BODY_LIMIT = 2_048;
const requestSchema = z.object({
  currentPassword: z.string().min(1).max(100),
  confirmed: z.literal(true)
}).strict();

type AuditBodyResult =
  | { ok: true; value: unknown }
  | { ok: false; response: NextResponse };

async function readAuditBody(request: Request): Promise<AuditBodyResult> {
  try {
    return { ok: true, value: await readJsonBodyLimited(request, AUDIT_REQUEST_BODY_LIMIT) };
  } catch (error) {
    if (error instanceof RequestBodyTooLargeError) {
      return {
        ok: false,
        response: NextResponse.json(
          { error: "Request body exceeds the 2 KiB limit." },
          { status: 413, headers: { "Cache-Control": "private, no-store, max-age=0" } }
        )
      };
    }
    if (error instanceof InvalidRequestBodyError) {
      return {
        ok: false,
        response: NextResponse.json(
          { error: "A valid JSON request is required." },
          { status: 400, headers: { "Cache-Control": "private, no-store, max-age=0" } }
        )
      };
    }
    throw error;
  }
}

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

async function lockFcuAuditSchool(
  transaction: Prisma.TransactionClient
): Promise<void> {
  const schools = await transaction.$queryRaw<Array<{ id: string }>>`
    SELECT "id"
    FROM "School"
    WHERE "id" = ${SCHOOL_ID}
    FOR SHARE
  `;
  if (schools.length !== 1) throw new Error("SCHOOL_NOT_FOUND");
}

async function loadFcuAuditInventory(
  user: NonNullable<Awaited<ReturnType<typeof requireSchoolAdmin>>>,
  currentPassword: string
) {
  if (user.isTenantManager) {
    return withTenantManagerContextTransaction(
      { id: user.id, email: user.email, schoolId: user.schoolId },
      configuredTenantManagerEmail(),
      async transaction => {
        await lockFcuAuditSchool(transaction);
        const credentials = await transaction.user.findFirst({
          where: {
            id: user.id,
            schoolId: user.schoolId,
            email: user.email,
            role: "TEACHER",
            disabledAt: null,
            emailVerifiedAt: { not: null }
          },
          select: { passwordHash: true }
        });
        if (!credentials || !(await bcrypt.compare(currentPassword, credentials.passwordHash))) {
          throw new Error("INVALID_CURRENT_PASSWORD");
        }
        return readInventoryFromTransaction(transaction, SCHOOL_ID, MAX_FILES);
      }
    );
  }

  return withSchoolPrincipalContextTransaction(
    { id: user.id, schoolId: SCHOOL_ID, role: "TEACHER", isDemo: user.isDemo },
    async transaction => {
      const credentials = await transaction.user.findFirst({
        where: {
          id: user.id,
          schoolId: SCHOOL_ID,
          email: user.email,
          role: "TEACHER",
          isSchoolAdmin: true,
          disabledAt: null,
          emailVerifiedAt: { not: null }
        },
        select: { passwordHash: true }
      });
      if (!credentials || !(await bcrypt.compare(currentPassword, credentials.passwordHash))) {
        throw new Error("INVALID_CURRENT_PASSWORD");
      }
      return readInventoryFromTransaction(transaction, SCHOOL_ID, MAX_FILES);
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

  const user = await requireSchoolAdmin(SCHOOL_ID);
  if (!user) return jsonError("FCU school administrator access is required.", 403);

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

  const body = await readAuditBody(request);
  if (!body.ok) return body.response;
  const parsed = requestSchema.safeParse(body.value);
  if (!parsed.success) {
    return jsonError("Enter your current password and confirm the read-only FCU audit.", 400);
  }

  try {
    // Revalidate identity and verify the password while reading a consistent
    // school inventory. Drive API calls run after this transaction commits.
    const inventory = await loadFcuAuditInventory(user, parsed.data.currentPassword);
    const report = await runGoogleDrivePermissionAuditFromInventory(inventory, SCHOOL_ID, MAX_FILES);
    report.guarantees.databaseTransaction = "VALIDATED TENANT TRANSACTION — READ-ONLY DATA QUERIES";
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
    if (error instanceof TenantManagerContextError || error instanceof SchoolPrincipalContextError) {
      return jsonError("FCU school administrator access is no longer valid. Refresh the page and sign in again.", 403);
    }
    if (error instanceof Error && error.message === "INVALID_CURRENT_PASSWORD") {
      return jsonError("Your current password is incorrect.", 401);
    }
    if (error instanceof Error && error.message === "SCHOOL_NOT_FOUND") {
      return jsonError("FCU school workspace not found.", 404);
    }
    // Avoid logging provider messages or report values, which may contain identifiers.
    console.error("FCU Google Drive read-only audit failed", {
      errorName: error instanceof Error ? error.name : "UnknownError"
    });
    return jsonError("The audit did not complete. No Google Drive permissions were changed. Try again later.", 500);
  }
}
