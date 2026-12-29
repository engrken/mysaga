import { NextResponse } from "next/server";
import bcrypt from "bcryptjs";
import { z } from "zod";
import { configuredTenantManagerEmail, requireSchoolAdmin } from "@/lib/auth";
import {
  SchoolPrincipalContextError,
  withSchoolAdminAuthorityTransaction,
  type SchoolAdminAuthorityPrincipal,
} from "@/lib/tenant-context";
import { isCrossOriginMutation } from "@/lib/request-origin";
import { readJsonBodyLimited, RequestBodyTooLargeError } from "@/lib/request-body";
import { checkAuthThrottle, clearAuthThrottle } from "@/lib/rate-limit";

type Context = { params: Promise<{ schoolId: string }> };
const MAX_REQUEST_BYTES = 1024 * 1024;

type SchoolAdminSession = NonNullable<Awaited<ReturnType<typeof requireSchoolAdmin>>>;
function authorityFor(manager: SchoolAdminSession): SchoolAdminAuthorityPrincipal {
  if (manager.role !== "TEACHER" || !Number.isSafeInteger(manager.sessionVersion) || manager.sessionVersion < 0) {
    throw new SchoolPrincipalContextError();
  }
  return {
    id: manager.id,
    schoolId: manager.schoolId,
    role: "TEACHER",
    sessionVersion: manager.sessionVersion,
    isDemo: manager.isDemo,
    email: manager.email,
    isTenantManager: manager.isTenantManager,
    configuredTenantManagerEmail: configuredTenantManagerEmail(),
  };
}

function reply(body: unknown, status = 200) {
  return NextResponse.json(body, { status, headers: { "Cache-Control": "private, no-store" } });
}
const rowSchema = z.object({
  line: z.number().int().min(2).max(10000).optional(),
  studentNumber: z.string().trim().min(1).max(40),
  firstName: z.string().trim().min(1).max(120),
  middleName: z.string().trim().max(120).nullable().optional(),
  lastName: z.string().trim().min(1).max(120),
  email: z.string().trim().email().max(200),
  courseProgram: z.string().trim().min(1).max(120),
  yearLevel: z.string().trim().min(1).max(40),
  section: z.string().trim().max(40).nullable().optional()
});
const importSchema = z.object({
  rows: z.array(rowSchema).min(1).max(250),
  currentPassword: z.string().min(1).max(100),
  confirmed: z.literal(true)
});

export async function POST(request: Request, { params }: Context) {
  if (isCrossOriginMutation(request)) return reply({ error: "Cross-origin directory imports are not allowed." }, 403);
  const { schoolId } = await params;
  const manager = await requireSchoolAdmin(schoolId);
  if (!manager) return reply({ error: "School administrator access is required." }, 403);

  let rawBody: unknown;
  try {
    rawBody = await readJsonBodyLimited(request, MAX_REQUEST_BYTES);
  } catch (cause) {
    const tooLarge = cause instanceof RequestBodyTooLargeError;
    return reply(
      { error: tooLarge ? "Import request is too large." : "Invalid request body." },
      tooLarge ? 413 : 400
    );
  }
  const parsed = importSchema.safeParse(rawBody);
  if (!parsed.success) {
    return reply({ error: "Check the student rows, confirmation, and current password. Up to 250 valid rows may be imported at a time." }, 400);
  }

  const throttle = await checkAuthThrottle(request, "tenant-student-directory-import:" + manager.id, 4, undefined, "identity");
  if (!throttle.allowed) return reply({ error: "Too many import attempts. Try again in 15 minutes." }, 429);
  const principal = authorityFor(manager);

  const normalizedRows = parsed.data.rows.map((row, index) => ({
    line: row.line ?? index + 2,
    studentNumber: row.studentNumber.trim().toUpperCase(),
    firstName: row.firstName.trim(),
    middleName: row.middleName?.trim() || null,
    lastName: row.lastName.trim(),
    email: row.email.trim().toLowerCase(),
    courseProgram: row.courseProgram.trim(),
    yearLevel: row.yearLevel.trim(),
    section: row.section?.trim() || "A"
  }));

  try {
    const outcome = await withSchoolAdminAuthorityTransaction(principal, schoolId, async tx => {
      const credentials = await tx.user.findFirst({
        where: {
          id: manager.id,
          schoolId: manager.schoolId,
          role: "TEACHER",
          disabledAt: null,
          emailVerifiedAt: { not: null },
          sessionVersion: manager.sessionVersion,
        },
        select: { passwordHash: true },
      });
      if (!credentials || !(await bcrypt.compare(parsed.data.currentPassword, credentials.passwordHash))) {
        return { passwordValid: false as const };
      }

    const skipped: { line: number; studentNumber: string; reason: string }[] = [];
    const seenNumbers = new Set<string>(), seenEmails = new Set<string>();
    const uniqueRows: typeof normalizedRows = [];
    for (const row of normalizedRows) {
      if (seenNumbers.has(row.studentNumber)) {
        skipped.push({ line: row.line, studentNumber: row.studentNumber, reason: "Student Number is duplicated in this upload." });
        continue;
      }
      if (seenEmails.has(row.email)) {
        skipped.push({ line: row.line, studentNumber: row.studentNumber, reason: "Email is duplicated in this upload." });
        continue;
      }
      seenNumbers.add(row.studentNumber); seenEmails.add(row.email); uniqueRows.push(row);
    }

    // Serialize CSV imports within this school so parallel uploads cannot race each other.
    await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${`student-directory-import:${schoolId}`}))`;
    const numbers = [...seenNumbers], emails = [...seenEmails];
    const [directoryMatches, accountMatches, activeRemovals] = await Promise.all([
      tx.$queryRaw<{ studentNumber: string; email: string }[]>`
        SELECT "studentNumber", "email" FROM "StudentDirectory"
        WHERE "schoolId" = ${schoolId}
          AND (
            upper(btrim("studentNumber")) = ANY(${numbers}::text[])
            OR lower(btrim("email")) = ANY(${emails}::text[])
          )
      `,
      tx.$queryRaw<{ studentNumber: string | null; email: string; role: string }[]>`
        SELECT "studentNumber", "email", "role" FROM "User"
        WHERE "schoolId" = ${schoolId}
          AND (
            ("role" = 'STUDENT' AND upper(btrim("studentNumber")) = ANY(${numbers}::text[]))
            OR lower(btrim("email")) = ANY(${emails}::text[])
          )
      `,
      tx.$queryRaw<{ studentNumber: string }[]>`
        SELECT "studentNumber" FROM "StudentSchoolRemoval"
        WHERE "schoolId" = ${schoolId} AND "restoredAt" IS NULL
          AND upper(btrim("studentNumber")) = ANY(${numbers}::text[])
      `
    ]);

    const directoryNumbers = new Set(directoryMatches.map(item => item.studentNumber.trim().toUpperCase()));
    const directoryEmails = new Set(directoryMatches.map(item => item.email.trim().toLowerCase()));
    const accountNumbers = new Set(accountMatches
      .filter(item => item.role === "STUDENT")
      .map(item => item.studentNumber?.trim().toUpperCase())
      .filter((value): value is string => Boolean(value)));
    const accountEmails = new Set(accountMatches.map(item => item.email.trim().toLowerCase()));
    const archivedNumbers = new Set(activeRemovals.map(item => item.studentNumber.trim().toUpperCase()));
    const inserts: {
      schoolId: string; studentNumber: string; firstName: string; middleName: string | null;
      lastName: string; fullName: string; email: string; courseProgram: string; yearLevel: string; section: string;
    }[] = [];

    for (const row of uniqueRows) {
      let reason = "";
      if (archivedNumbers.has(row.studentNumber)) reason = "This student is archived in the selected school. Restore the record before importing.";
      else if (directoryNumbers.has(row.studentNumber)) reason = "Student Number already exists in the school directory.";
      else if (directoryEmails.has(row.email)) reason = "Email already exists in the school directory.";
      else if (accountNumbers.has(row.studentNumber)) reason = "A student portal account already uses this Student Number.";
      else if (accountEmails.has(row.email)) reason = "A student portal account already uses this email.";
      if (reason) { skipped.push({ line: row.line, studentNumber: row.studentNumber, reason }); continue; }
      inserts.push({
        schoolId, studentNumber: row.studentNumber, firstName: row.firstName, middleName: row.middleName,
        lastName: row.lastName, fullName: [row.firstName, row.middleName, row.lastName].filter(Boolean).join(" "),
        email: row.email, courseProgram: row.courseProgram, yearLevel: row.yearLevel, section: row.section
      });
    }

    const createdCount = inserts.length
      ? (await tx.studentDirectory.createMany({ data: inserts, skipDuplicates: true })).count
      : 0;
    const raceSkipped = inserts.length - createdCount;
    if (raceSkipped > 0) skipped.push({
      line: 0, studentNumber: "",
      reason: raceSkipped + " record(s) were skipped because a duplicate was detected while saving. No existing record was overwritten."
    });
    const skippedCount = normalizedRows.length - createdCount;
    if (createdCount > 0) {
      await tx.auditEvent.create({
        data: {
          actorId: manager.id,
          action: "bulk imported " + createdCount + " student directory record(s); skipped " + skippedCount + " row(s)",
          entity: "student-directory-import",
          entityId: schoolId
        }
      });
    }
    return { passwordValid: true as const, createdCount, skippedCount, skipped: skipped.slice(0, 100) };
    });

    if (!outcome.passwordValid) {
      return reply({ error: "Your current administrator password is incorrect or your session is no longer current." }, 401);
    }
    try { await clearAuthThrottle(throttle.key); } catch { /* best-effort throttle cleanup */ }
    return reply({
      ok: true,
      createdCount: outcome.createdCount,
      skippedCount: outcome.skippedCount,
      skipped: outcome.skipped,
    });
  } catch (error) {
    if (error instanceof SchoolPrincipalContextError) {
      return reply({ error: "Your administrator session or school access is no longer valid. Sign in again." }, 401);
    }
    throw error;
  }
}