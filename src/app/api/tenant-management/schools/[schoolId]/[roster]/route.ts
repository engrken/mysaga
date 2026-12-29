import { after, NextResponse } from "next/server";
import bcrypt from "bcryptjs";
import { z } from "zod";
import { configuredTenantManagerEmail, requireSchoolAdmin } from "@/lib/auth";
import { sendPortalEmail } from "@/lib/mailer";
import { SchoolPrincipalContextError, withSchoolAdminAuthorityTransaction, type SchoolAdminAuthorityPrincipal } from "@/lib/tenant-context";
import { isCrossOriginMutation } from "@/lib/request-origin";
import { readJsonBodyLimited, RequestBodyTooLargeError } from "@/lib/request-body";
import { checkAuthThrottle, clearAuthThrottle } from "@/lib/rate-limit";
import { parseStudentNameParts, sortRosterBySurname } from "@/lib/student-name-sort";

type Context = { params: Promise<{ schoolId: string; roster: string }> };
type RosterEntry = {
  key: string;
  accountId: string | null;
  studentNumber: string | null;
  fullName: string;
  firstName: string | null;
  middleName: string | null;
  lastName: string | null;
  email: string | null;
  courseProgram?: string | null;
  yearLevel?: string | null;
  section?: string | null;
  status: "VERIFIED" | "UNVERIFIED" | "NO_ACCOUNT" | "CLASS_ONLY" | "ARCHIVED";
  removalReason?: string | null;
  restoredRequiresOtp?: boolean;
  updatedAt: Date | null;
  directoryUpdatedAt: Date | null;
  pendingActivation: boolean;
};

const pageSize = 25;
const MAX_REQUEST_BYTES = 8192;
type SchoolAdminSession = NonNullable<Awaited<ReturnType<typeof requireSchoolAdmin>>>;
function authorityFor(admin: SchoolAdminSession): SchoolAdminAuthorityPrincipal {
 if (admin.role !== "TEACHER" || !Number.isSafeInteger(admin.sessionVersion) || admin.sessionVersion < 0) throw new SchoolPrincipalContextError();
 return { id:admin.id, schoolId:admin.schoolId, role:"TEACHER", sessionVersion:admin.sessionVersion, isDemo:admin.isDemo, email:admin.email, isTenantManager:admin.isTenantManager, configuredTenantManagerEmail:configuredTenantManagerEmail() };
}
function reply(body: unknown, status=200) { return NextResponse.json(body,{status,headers:{"Cache-Control":"private, no-store"}}); }
const listSchema = z.object({
  page: z.coerce.number().int().min(1).max(10000).default(1),
  query: z.string().trim().max(100).default(""),
  status: z.enum(["ALL", "VERIFIED", "UNVERIFIED", "NO_ACCOUNT", "CLASS_ONLY", "ARCHIVED"]).default("ALL"),
  program: z.string().trim().max(120).default(""),
  yearLevel: z.string().trim().max(40).default(""),
  section: z.string().trim().max(40).default("")
});

export async function GET(request: Request, { params }: Context) {
  const { schoolId, roster } = await params;
  const admin = await requireSchoolAdmin(schoolId);
  if (!admin) return reply({ error: "School administrator access is required." }, 403);
  if (roster !== "students" && roster !== "teachers") return NextResponse.json({ error: "Roster not found." }, { status: 404 });
  const search = new URL(request.url).searchParams;
  const parsed = listSchema.safeParse(Object.fromEntries(search));
  if (!parsed.success) return NextResponse.json({ error: "Check your roster filters." }, { status: 400 });
  const { page, query, status, program, yearLevel, section } = parsed.data;
  try {
    const result = await withSchoolAdminAuthorityTransaction(authorityFor(admin), schoolId, async tx => {
      const school = await tx.school.findUnique({ where: { id: schoolId }, select: { id: true } });
      if (!school) throw new Error("SCHOOL_NOT_FOUND");

  if (roster === "teachers") {
    if (status === "NO_ACCOUNT" || status === "CLASS_ONLY" || status === "ARCHIVED") {
      throw new Error("INVALID_ROSTER_FILTER");
    }

    const accounts = await tx.user.findMany({
      where: {
        schoolId, role: "TEACHER",
        ...(status === "VERIFIED" ? { emailVerifiedAt: { not: null } } : status === "UNVERIFIED" ? { emailVerifiedAt: null } : {}),
        ...(query ? { OR: [
          { fullName: { contains: query, mode: "insensitive" } },
          { email: { contains: query, mode: "insensitive" } }
        ] } : {})
      },
      select: { id: true, fullName: true, email: true, emailVerifiedAt: true, tenantManagerEmail: true, updatedAt: true },
      orderBy: [{ fullName: "asc" }, { id: "asc" }],
      skip: (page - 1) * pageSize,
      take: pageSize + 1
    });
    const configuredManager = configuredTenantManagerEmail();
    const configuredManagerOwner = configuredManager ? await tx.user.findUnique({ where: { tenantManagerEmail: configuredManager }, select: { id: true } }) : null;
    const teachers = accounts.slice(0, pageSize).map(account => ({
      key: `account:${account.id}`,
      accountId: account.id,
      studentNumber: null,
      fullName: account.fullName,
      email: account.email,
      status: account.emailVerifiedAt ? "VERIFIED" : "UNVERIFIED",
      updatedAt: account.updatedAt,
      protected: Boolean(configuredManager) && (account.tenantManagerEmail === configuredManager || (account.email.trim().toLowerCase() === configuredManager && !configuredManagerOwner))
    }));
    return { teachers, hasMore: accounts.length > pageSize };
  }

  const filterOptionsRows = await tx.$queryRaw<{ programs: string[]; yearLevels: string[]; sections: string[] }[]>`
    WITH cohort_values AS (
      SELECT u."courseProgram", u."yearLevel", COALESCE(u."section", 'A') AS "section"
      FROM "User" u
      WHERE u."schoolId" = ${schoolId} AND u."role" = 'STUDENT'
        AND NOT EXISTS (SELECT 1 FROM "StudentSchoolRemoval" r WHERE r."schoolId" = u."schoolId" AND upper(btrim(r."studentNumber")) = upper(btrim(u."studentNumber")) AND r."restoredAt" IS NULL)
      UNION ALL
      SELECT d."courseProgram", d."yearLevel", COALESCE(d."section", 'A') AS "section"
      FROM "StudentDirectory" d
      WHERE d."schoolId" = ${schoolId}
        AND NOT EXISTS (SELECT 1 FROM "StudentSchoolRemoval" r WHERE r."schoolId" = d."schoolId" AND upper(btrim(r."studentNumber")) = upper(btrim(d."studentNumber")) AND r."restoredAt" IS NULL)
    )
    SELECT
      ARRAY(SELECT DISTINCT "courseProgram" FROM cohort_values WHERE NULLIF(btrim("courseProgram"), '') IS NOT NULL ORDER BY "courseProgram") AS programs,
      ARRAY(SELECT DISTINCT "yearLevel" FROM cohort_values WHERE NULLIF(btrim("yearLevel"), '') IS NOT NULL ORDER BY "yearLevel") AS "yearLevels",
      ARRAY(SELECT DISTINCT "section" FROM cohort_values WHERE NULLIF(btrim("section"), '') IS NOT NULL ORDER BY "section") AS sections
  `;
  const filterOptions = filterOptionsRows[0] ?? { programs: [], yearLevels: [], sections: [] };
  const rows = await tx.$queryRaw<RosterEntry[]>`
    WITH removed AS (
      SELECT 'removed:' || r."studentNumber" AS "key", a."id" AS "accountId", r."studentNumber",
        COALESCE(a."fullName", d."fullName", r."fullName") AS "fullName",
        d."firstName", d."middleName", d."lastName",
        COALESCE(a."email", d."email", r."email") AS "email",
        COALESCE(a."courseProgram", d."courseProgram") AS "courseProgram",
        COALESCE(a."yearLevel", d."yearLevel") AS "yearLevel",
        COALESCE(a."section", d."section") AS "section",
        r."removedAt" AS "updatedAt", d."directoryUpdatedAt",
        false AS "pendingActivation", 'ARCHIVED' AS "status", r."reason" AS "removalReason",
        false AS "restoredRequiresOtp"
      FROM "StudentSchoolRemoval" r
      LEFT JOIN "User" a ON a."schoolId" = r."schoolId" AND a."role" = 'STUDENT'
        AND upper(btrim(a."studentNumber")) = upper(btrim(r."studentNumber"))
      LEFT JOIN LATERAL (
        SELECT sd."fullName", sd."firstName", sd."middleName", sd."lastName", sd."email",
          sd."courseProgram", sd."yearLevel", sd."section", sd."updatedAt" AS "directoryUpdatedAt"
        FROM "StudentDirectory" sd
        WHERE sd."schoolId" = r."schoolId" AND upper(btrim(sd."studentNumber")) = upper(btrim(r."studentNumber"))
        ORDER BY sd."updatedAt" DESC, sd."studentNumber" ASC LIMIT 1
      ) d ON true
      WHERE r."schoolId" = ${schoolId} AND r."restoredAt" IS NULL
    ), accounts AS (
      SELECT a."id", a."studentNumber", a."fullName", a."email", a."courseProgram", a."yearLevel", a."section", a."emailVerifiedAt", a."emailIdentityChangedAt", a."privacyNoticeAcceptedAt", a."termsAcceptedAt", a."termsOfServiceVersion", a."updatedAt",
        EXISTS (SELECT 1 FROM "StudentSchoolRemoval" rr WHERE rr."schoolId" = a."schoolId" AND upper(btrim(rr."studentNumber")) = upper(btrim(a."studentNumber")) AND rr."restoredAt" IS NOT NULL) AS "restoredRequiresOtp",
        d."firstName", d."middleName", d."lastName", d."directoryUpdatedAt"
      FROM "User" a
      LEFT JOIN LATERAL (
        SELECT sd."firstName", sd."middleName", sd."lastName", sd."updatedAt" AS "directoryUpdatedAt"
        FROM "StudentDirectory" sd
        WHERE sd."schoolId" = ${schoolId} AND upper(btrim(sd."studentNumber")) = upper(btrim(a."studentNumber"))
        ORDER BY sd."updatedAt" DESC, sd."studentNumber" ASC LIMIT 1
      ) d ON true
      WHERE a."schoolId" = ${schoolId} AND a."role" = 'STUDENT'
        AND NOT EXISTS (SELECT 1 FROM "StudentSchoolRemoval" r WHERE r."schoolId" = a."schoolId" AND upper(btrim(r."studentNumber")) = upper(btrim(a."studentNumber")) AND r."restoredAt" IS NULL)
    ), directory AS (
      SELECT d."studentNumber", d."fullName", d."firstName", d."middleName", d."lastName", d."email", d."courseProgram", d."yearLevel", d."section", d."updatedAt"
      FROM "StudentDirectory" d WHERE d."schoolId" = ${schoolId}
        AND NOT EXISTS (SELECT 1 FROM "StudentSchoolRemoval" r WHERE r."schoolId" = d."schoolId" AND upper(btrim(r."studentNumber")) = upper(btrim(d."studentNumber")) AND r."restoredAt" IS NULL)
    ), class_students AS (
      SELECT DISTINCT ON (upper(btrim(e."studentNumber"))) upper(btrim(e."studentNumber")) AS "studentNumber", e."studentName" AS "fullName"
      FROM "Enrollment" e JOIN "Subject" s ON s."id" = e."subjectId"
      WHERE s."schoolId" = ${schoolId} AND btrim(e."studentNumber") <> ''
        AND NOT EXISTS (SELECT 1 FROM "StudentSchoolRemoval" r WHERE r."schoolId" = s."schoolId" AND upper(btrim(r."studentNumber")) = upper(btrim(e."studentNumber")) AND r."restoredAt" IS NULL)
      ORDER BY upper(btrim(e."studentNumber")), e."createdAt" DESC, e."id"
    ), roster AS (
      SELECT * FROM removed
      UNION ALL
      SELECT 'account:' || a."id", a."id", a."studentNumber",
        a."fullName", a."firstName", a."middleName", a."lastName", a."email", a."courseProgram", a."yearLevel", a."section",
        a."updatedAt", a."directoryUpdatedAt",
        (a."emailVerifiedAt" IS NULL AND a."termsOfServiceVersion" = 'PENDING_STUDENT_ACTIVATION' AND a."privacyNoticeAcceptedAt" IS NULL AND a."termsAcceptedAt" IS NULL),
        CASE WHEN a."emailVerifiedAt" IS NULL THEN 'UNVERIFIED' ELSE 'VERIFIED' END,
        NULL::text, a."restoredRequiresOtp"
      FROM accounts a
      UNION ALL
      SELECT 'directory:' || d."studentNumber", NULL, d."studentNumber", d."fullName", d."firstName", d."middleName", d."lastName",
        d."email", d."courseProgram", d."yearLevel", d."section", d."updatedAt", d."updatedAt", false, 'NO_ACCOUNT', NULL::text, false
      FROM directory d WHERE NOT EXISTS (SELECT 1 FROM accounts a WHERE upper(btrim(a."studentNumber")) = upper(btrim(d."studentNumber")))
      UNION ALL
      SELECT 'class:' || c."studentNumber", NULL, c."studentNumber", c."fullName",
        NULL::text, NULL::text, NULL::text, NULL, NULL::text, NULL::text, NULL::text, NULL, NULL::timestamp, false, 'CLASS_ONLY', NULL::text, false
      FROM class_students c
      WHERE NOT EXISTS (SELECT 1 FROM directory d WHERE upper(btrim(d."studentNumber")) = c."studentNumber")
        AND NOT EXISTS (SELECT 1 FROM accounts a WHERE upper(btrim(a."studentNumber")) = c."studentNumber")
    )
    SELECT * FROM roster
    WHERE (${status} = 'ALL' OR "status" = ${status})
      AND (${query} = '' OR strpos(lower("fullName"), lower(${query})) > 0
        OR strpos(lower("studentNumber"), lower(${query})) > 0)
      AND (${program} = '' OR "courseProgram" = ${program})
      AND (${yearLevel} = '' OR "yearLevel" = ${yearLevel})
      AND (${section} = '' OR COALESCE("section", 'A') = ${section})
  `;
  const namedRows = rows.map(row => {
    const hasDirectoryName = Boolean(row.firstName?.trim() && row.lastName?.trim());
    const parsedName = hasDirectoryName ? null : parseStudentNameParts(row.fullName);
    return {
      ...row,
      firstName: hasDirectoryName ? row.firstName!.trim() : parsedName?.firstName ?? "",
      middleName: hasDirectoryName ? row.middleName?.trim() || null : parsedName?.middleName || null,
      lastName: hasDirectoryName ? row.lastName!.trim() : parsedName?.lastName ?? ""
    };
  });
  const sortedRows = sortRosterBySurname(namedRows.map(entry => ({
    id: entry.key,
    studentName: entry.fullName,
    studentNumber: entry.studentNumber,
    firstName: entry.firstName,
    middleName: entry.middleName,
    lastName: entry.lastName,
    entry
  }))).map(entry => entry.entry);
  const startIndex = (page - 1) * pageSize;
  return { students: sortedRows.slice(startIndex, startIndex + pageSize), hasMore: sortedRows.length > startIndex + pageSize, filterOptions };
    });
    return reply(result);
  } catch (error) {
    if (error instanceof SchoolPrincipalContextError) return reply({ error: "Your administrator session or school access is no longer valid. Sign in again." }, 401);
    if (error instanceof Error && error.message === "SCHOOL_NOT_FOUND") return reply({ error: "School workspace not found." }, 404);
    if (error instanceof Error && error.message === "INVALID_ROSTER_FILTER") return reply({ error: "Check your roster filters." }, 400);
    throw error;
  }
}

const changeDetails = z.object({
  email: z.string().trim().email().max(200),
  updatedAt: z.iso.datetime(),
  fullName: z.string().trim().min(2).max(200).optional(),
  firstName: z.string().trim().min(1).max(120).optional(),
  middleName: z.string().trim().max(120).nullable().optional(),
  lastName: z.string().trim().min(1).max(120).optional(),
  courseProgram: z.string().trim().min(1).max(120).optional(),
  yearLevel: z.string().trim().min(1).max(40).optional(),
  section: z.string().trim().min(1).max(40).optional(),
  currentPassword: z.string().min(1).max(100)
});
function studentNameParts(fullName: string) {
  const comma = fullName.split(",");
  const words = fullName.trim().split(/\s+/);
  const lastName = comma.length > 1 ? comma[0].trim() : words[words.length - 1];
  const firstAndMiddle = comma.length > 1 ? comma.slice(1).join(",").trim() : words.slice(0, -1).join(" ") || fullName.trim();
  const firstParts = firstAndMiddle.split(/\s+/);
  return { firstName: firstParts[0], middleName: firstParts.length > 1 ? firstParts.slice(1).join(" ") : null, lastName };
}

type StudentNameInput = {
  fullName?: string;
  firstName?: string;
  middleName?: string | null;
  lastName?: string;
};

function buildStudentName(input: StudentNameInput) {
  const hasStructuredName = input.firstName !== undefined || input.middleName !== undefined || input.lastName !== undefined;
  if (hasStructuredName) {
    const firstName = input.firstName?.trim() ?? "";
    const lastName = input.lastName?.trim() ?? "";
    if (!firstName || !lastName) return null;
    const middleName = input.middleName?.trim() || null;
    return {
      firstName,
      middleName,
      lastName,
      fullName: [firstName, middleName, lastName].filter(Boolean).join(" ")
    };
  }
  if (!input.fullName?.trim()) return null;
  const parts = studentNameParts(input.fullName.trim());
  return {
    ...parts,
    fullName: [parts.firstName, parts.middleName, parts.lastName].filter(Boolean).join(" ")
  };
}

const changeSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("VERIFY_MANUALLY"),
    accountId: z.string().min(1).max(100),
    updatedAt: z.iso.datetime(),
    currentPassword: z.string().min(1).max(100),
    confirmedSchoolRecord: z.literal(true)
  }),
  changeDetails.extend({ kind: z.literal("ACCOUNT"), accountId: z.string().min(1).max(100), verified: z.boolean() }),
  changeDetails.extend({ kind: z.literal("DIRECTORY"), studentNumber: z.string().min(1).max(40) }),
  z.object({
    kind: z.literal("CLASS_ONLY"),
    studentNumber: z.string().trim().min(1).max(40),
    email: z.string().trim().email().max(200),
    fullName: z.string().trim().min(2).max(200).optional(),
    firstName: z.string().trim().min(1).max(120).optional(),
    middleName: z.string().trim().max(120).nullable().optional(),
    lastName: z.string().trim().min(1).max(120).optional(),
    courseProgram: z.string().trim().min(1).max(120),
    yearLevel: z.string().trim().min(1).max(40),
    section: z.string().trim().min(1).max(40).optional(),
    currentPassword: z.string().min(1).max(100)
  }).refine(value => Boolean((value.firstName && value.lastName) || value.fullName), { message: "Enter the student's first and last name." })
]);

export async function PATCH(request: Request, { params }: Context) {
  if (isCrossOriginMutation(request)) return reply({ error: "Cross-origin roster changes are not allowed." }, 403);
  const { schoolId, roster } = await params;
  const manager = await requireSchoolAdmin(schoolId);
  if (!manager) return reply({ error: "School administrator access is required." }, 403);
  let rawBody: unknown;
  try { rawBody = await readJsonBodyLimited(request, MAX_REQUEST_BYTES); }
  catch (cause) {
    const tooLarge = cause instanceof RequestBodyTooLargeError;
    return reply({ error: tooLarge ? "Roster request is too large." : "Invalid request body." }, tooLarge ? 413 : 400);
  }
  const parsed = changeSchema.safeParse(rawBody);
  if (!parsed.success) return reply({ error: "Check the email address, verification status, and your current password." }, 400);
  if (roster !== "students" && roster !== "teachers") return reply({ error: "Roster not found." }, 404);
  const input = parsed.data;
  if (roster === "teachers" && input.kind === "DIRECTORY") {
    return reply({ error: "Choose a teacher account to edit." }, 400);
  }
  if (input.kind === "VERIFY_MANUALLY" && roster !== "students") {
    return reply({ error: "Manual student verification is only available in the student roster." }, 400);
  }
  const role = roster === "teachers" ? "TEACHER" : "STUDENT";
  const accountType = roster === "teachers" ? "teacher" : "student";
  const email = "email" in input ? input.email.toLowerCase() : "";
  const nameInput = input.kind === "VERIFY_MANUALLY" ? null : input;
  const hasStructuredName = Boolean(nameInput && (nameInput.firstName !== undefined || nameInput.middleName !== undefined || nameInput.lastName !== undefined));
  if (role === "STUDENT" && hasStructuredName && (!nameInput?.firstName?.trim() || !nameInput?.lastName?.trim())) {
    return reply({ error: "First Name and Last Name are required." }, 400);
  }
  const nameData = role === "STUDENT" && nameInput ? buildStudentName(nameInput) : null;
  if (input.kind === "CLASS_ONLY" && !nameData) {
    return reply({ error: "Enter a valid First Name and Last Name." }, 400);
  }

  const throttle = await checkAuthThrottle(request, `tenant-account-edit:${manager.id}`, 5, undefined, "identity");
  if (!throttle.allowed) return reply({ error: "Too many password attempts. Try again in 15 minutes." }, 429);
  const principal = authorityFor(manager);

  try {
    const outcome = await withSchoolAdminAuthorityTransaction(principal, schoolId, async tx => {
      const credentials = await tx.user.findFirst({
        where: { id: manager.id, schoolId: manager.schoolId, role: "TEACHER",
          disabledAt: null, emailVerifiedAt: { not: null }, sessionVersion: manager.sessionVersion },
        select: { passwordHash: true },
      });
      if (!credentials || !(await bcrypt.compare(input.currentPassword, credentials.passwordHash))) {
        return { passwordValid: false as const };
      }
      const result = await (async () => {
      if (input.kind === "VERIFY_MANUALLY") {
        const account = await tx.user.findUnique({
          where: { id: input.accountId, schoolId, role: "STUDENT", updatedAt: new Date(input.updatedAt) },
          select: {
            id: true, email: true, emailVerifiedAt: true, emailIdentityChangedAt: true, disabledAt: true, studentNumber: true,
            privacyNoticeAcceptedAt: true, termsAcceptedAt: true, termsOfServiceVersion: true
          }
        });
        if (!account || account.disabledAt) return null;
        const restoredRecord = account.studentNumber ? await tx.studentSchoolRemoval.findFirst({ where: { schoolId, studentNumber: { equals: account.studentNumber, mode: "insensitive" }, restoredAt: { not: null } }, select: { id: true } }) : null;
        if (restoredRecord) throw new Error("RESTORE_REQUIRES_EMAIL_OTP");
        if (account.termsOfServiceVersion === "PENDING_STUDENT_ACTIVATION" && !account.privacyNoticeAcceptedAt && !account.termsAcceptedAt) {
          throw new Error("PENDING_STUDENT_ACTIVATION");
        }
        if (account.emailVerifiedAt) return { changed: false, verifiedEmail: undefined, previousEmail: undefined };
        const now = new Date();
        const updated = await tx.user.updateMany({
          where: { id: account.id, schoolId, role: "STUDENT", updatedAt: new Date(input.updatedAt), emailVerifiedAt: null },
          data: { emailVerifiedAt: now, emailIdentityChangedAt: now }
        });
        if (updated.count !== 1) return null;
        await tx.passwordResetToken.deleteMany({ where: { userId: account.id } });
        await tx.emailChangeToken.deleteMany({ where: { userId: account.id } });
        await tx.auditEvent.create({
          data: {
            actorId: manager.id,
            action: "manually verified student email after school-record confirmation",
            entity: "user",
            entityId: account.id
          }
        });
        return { changed: true, verifiedEmail: account.email, previousEmail: undefined };
      }

      if (input.kind === "CLASS_ONLY") {
        if (roster !== "students") return null;
        const number = input.studentNumber.trim();
        const classRecord = await tx.enrollment.findFirst({
          where: { studentNumber: number, subject: { schoolId } },
          select: { id: true }
        });
        if (!classRecord) return null;
        if (await tx.studentDirectory.findFirst({ where: { schoolId, studentNumber: number }, select: { studentNumber: true } })
          || await tx.user.findFirst({ where: { schoolId, studentNumber: number }, select: { id: true } })) return null;
        if (await tx.user.findFirst({ where: { schoolId, email: { equals: email, mode: "insensitive" } }, select: { id: true } })
          || await tx.studentDirectory.findFirst({ where: { schoolId, email: { equals: email, mode: "insensitive" } }, select: { studentNumber: true } })) throw new Error("EMAIL_IN_USE");
        await tx.studentDirectory.create({ data: {
          schoolId, studentNumber: number, ...nameData!,
          email,
          courseProgram: input.courseProgram, yearLevel: input.yearLevel, section: input.section ?? "A"
        }});
        await tx.auditEvent.create({ data: { actorId: manager.id, action: "created student directory record from class roster", entity: "student-directory", entityId: schoolId + "/" + number } });
        return { changed: true };
      }

      if (input.kind === "DIRECTORY") {
        const [entry] = await tx.$queryRaw<{ email: string }[]>`
          SELECT "email" FROM "StudentDirectory"
          WHERE "schoolId" = ${schoolId} AND "studentNumber" = ${input.studentNumber}
            AND "updatedAt" = ${new Date(input.updatedAt)} FOR UPDATE
        `;
        if (!entry || await tx.user.findFirst({ where: { schoolId, studentNumber: input.studentNumber }, select: { id: true } })) return null;
        if (entry.email === email && !nameData && !input.courseProgram && !input.yearLevel && !input.section) return { changed: false };
        if (await tx.user.findFirst({ where: { schoolId, email: { equals: email, mode: "insensitive" } }, select: { id: true } })) throw new Error("EMAIL_IN_USE");
        await tx.studentDirectory.update({
          where: { schoolId_studentNumber: { schoolId, studentNumber: input.studentNumber } },
          data: { email, ...(nameData ?? {}), ...(input.courseProgram ? { courseProgram: input.courseProgram } : {}), ...(input.yearLevel ? { yearLevel: input.yearLevel } : {}), ...(input.section ? { section: input.section } : {}) }
        });
        await tx.auditEvent.create({ data: { actorId: manager.id, action: "updated student directory details", entity: "student-directory", entityId: `${schoolId}/${input.studentNumber}` } });
        return { changed: true };
      }

      const account = await tx.user.findUnique({
        where: { id: input.accountId, schoolId, role, updatedAt: new Date(input.updatedAt) },
        select: {
          id: true, studentNumber: true, email: true, emailVerifiedAt: true,
          emailIdentityChangedAt: true, privacyNoticeAcceptedAt: true, termsAcceptedAt: true,
          termsOfServiceVersion: true, tenantManagerEmail: true, isSchoolAdmin: true
        }
      });
      if (!account) return null;
      const awaitingActivation = role === "STUDENT"
        && account.emailVerifiedAt === null
        && account.termsOfServiceVersion === "PENDING_STUDENT_ACTIVATION"
        && account.privacyNoticeAcceptedAt === null
        && account.termsAcceptedAt === null;
      if (awaitingActivation && input.verified) throw new Error("PENDING_STUDENT_ACTIVATION");
      if (account.isSchoolAdmin && !manager.isTenantManager) throw new Error("SCHOOL_ADMIN_PROTECTED");
      if (role === "TEACHER") {
        const configuredManager = configuredTenantManagerEmail();
        const configuredManagerOwner = configuredManager
          ? await tx.user.findUnique({ where: { tenantManagerEmail: configuredManager }, select: { id: true } })
          : null;
        const isTenantManager = Boolean(configuredManager) && (
          account.tenantManagerEmail === configuredManager ||
          (account.email.trim().toLowerCase() === configuredManager && !configuredManagerOwner)
        );
        if (isTenantManager) throw new Error("TENANT_MANAGER_PROTECTED");
        if (email === configuredManager && email !== account.email) throw new Error("TENANT_MANAGER_EMAIL_RESERVED");
      }
      const emailChanged = account.email !== email;
      const verificationChanged = (account.emailVerifiedAt !== null) !== input.verified;
      if (!emailChanged && !verificationChanged && !(role === "STUDENT" && (nameData || input.courseProgram || input.yearLevel || input.section))) return { changed: false };
      if (emailChanged && await tx.user.findFirst({
        where: { schoolId, id: { not: account.id }, email: { equals: email, mode: "insensitive" } },
        select: { id: true }
      })) throw new Error("EMAIL_IN_USE");

      const now = new Date();
      const updated = await tx.user.updateMany({
        where: { id: account.id, schoolId, role, updatedAt: new Date(input.updatedAt) },
        data: { email, emailVerifiedAt: input.verified ? now : null, emailIdentityChangedAt: now, ...(role === "STUDENT" ? { ...(nameData ? { fullName: nameData.fullName } : {}), ...(input.courseProgram ? { courseProgram: input.courseProgram } : {}), ...(input.yearLevel ? { yearLevel: input.yearLevel } : {}), ...(input.section ? { section: input.section } : {}) } : {}) }
      });
      if (updated.count !== 1) return null;
      if (role === "STUDENT" && account.studentNumber) {
        await tx.studentDirectory.updateMany({ where: { schoolId, studentNumber: account.studentNumber }, data: { ...(nameData ?? {}), ...(awaitingActivation && emailChanged ? { email } : {}), ...(input.courseProgram ? { courseProgram: input.courseProgram } : {}), ...(input.yearLevel ? { yearLevel: input.yearLevel } : {}), ...(input.section ? { section: input.section } : {}) } });
      }
      await tx.passwordResetToken.deleteMany({ where: { userId: account.id } });
      await tx.emailChangeToken.deleteMany({ where: { userId: account.id } });
      const action = emailChanged
        ? `changed ${accountType} sign-in email and set verification to ${input.verified ? "verified" : "unverified"}`
        : `marked ${accountType} email ${input.verified ? "verified" : "unverified"}`;
      await tx.auditEvent.create({ data: { actorId: manager.id, action, entity: "user", entityId: account.id } });
      return { changed: true, previousEmail: emailChanged ? account.email : undefined };
      })();
      return { passwordValid: true as const, result };
    });

    if (!outcome.passwordValid) return reply({ error: "Your current password is incorrect or your administrator session is no longer current." }, 401);
    const result = outcome.result;
    try { await clearAuthThrottle(throttle.key); } catch { /* best-effort throttle cleanup */ }
    if (!result) return reply({ error: `The ${accountType} record changed or is unavailable. Refresh the roster and try again.` }, 409);
    if ("verifiedEmail" in result && result.verifiedEmail) {
      const verifiedEmail = result.verifiedEmail;
      after(async () => {
        await sendPortalEmail({
          to: verifiedEmail,
          subject: "Your SAGA student account has been manually verified",
          text: "Your school administrator has manually verified the email address on your SAGA student account after checking school records. You may now sign in using your existing password. If you need to set or recover your password, use Forgot password on the SAGA sign-in page. Contact your school administrator if you did not expect this change."
        }).catch(() => console.error("SECURITY_EVENT SAGA_MANUAL_STUDENT_VERIFICATION_NOTICE_FAILED"));
      });
    }
    if ("previousEmail" in result && result.previousEmail) {
      const previousEmail = result.previousEmail;
      after(async () => {
        await sendPortalEmail({
          to: previousEmail,
          subject: "A SAGA administrator changed your sign-in email",
          text: `A SAGA administrator updated the sign-in email on your ${accountType} account. Contact your portal administrator if you did not expect this change.`
        }).catch(() => console.error("SECURITY_EVENT SAGA_ROSTER_EMAIL_NOTICE_FAILED"));
      });
    }
    return reply({ ok: true, changed: result.changed, manuallyVerified: input.kind === "VERIFY_MANUALLY" && result.changed });
  } catch (error) {
    if (error instanceof SchoolPrincipalContextError) return reply({ error: "Your administrator session or school access is no longer valid. Sign in again." }, 401);
    if (error instanceof Error && error.message === "RESTORE_REQUIRES_EMAIL_OTP") return reply({ error: "After restoration, the student must verify their email through the normal OTP sign-in process. Manual verification is disabled for this restored account." }, 409);
    if (error instanceof Error && error.message === "PENDING_STUDENT_ACTIVATION") {
      return reply({ error: "This account is awaiting email activation. Resend its activation link instead of manually verifying it." }, 409);
    }
    if (error instanceof Error && error.message === "TENANT_MANAGER_PROTECTED") {
      return reply({ error: "Tenant-manager email changes must be verified through the account’s Profile." }, 409);
    }
    if (error instanceof Error && error.message === "SCHOOL_ADMIN_PROTECTED") {
      return reply({ error: "Only the platform administrator can edit a school administrator account." }, 409);
    }
    if (error instanceof Error && error.message === "TENANT_MANAGER_EMAIL_RESERVED") {
      return reply({ error: "This address is reserved for tenant management." }, 409);
    }
    if ((error instanceof Error && error.message === "EMAIL_IN_USE") || (error && typeof error === "object" && "code" in error && error.code === "P2002")) {
      return reply({ error: "That email is already in use in this school." }, 409);
    }
    throw error;
  }
}
