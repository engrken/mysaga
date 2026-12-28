import { after, NextResponse } from "next/server";
import bcrypt from "bcryptjs";
import { z } from "zod";
import type { Prisma } from "@/generated/prisma/client";
import { configuredTenantManagerEmail, requireSchoolAdmin, tenantManagerIdentity } from "@/lib/auth";
import { sendPortalEmail } from "@/lib/mailer";
import { prisma } from "@/lib/prisma";
import { checkAuthThrottle, clearAuthThrottle } from "@/lib/rate-limit";
import { InvalidRequestBodyError, RequestBodyTooLargeError, readJsonBodyLimited } from "@/lib/request-body";
import { SchoolPrincipalContextError, withSchoolPrincipalContextTransaction } from "@/lib/tenant-context";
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
const listSchema = z.object({
  page: z.coerce.number().int().min(1).max(10000).default(1),
  query: z.string().trim().max(100).default(""),
  status: z.enum(["ALL", "VERIFIED", "UNVERIFIED", "NO_ACCOUNT", "CLASS_ONLY", "ARCHIVED"]).default("ALL"),
  program: z.string().trim().max(120).default(""),
  yearLevel: z.string().trim().max(40).default(""),
  section: z.string().trim().max(40).default("")
});

async function withRosterReadAdminTransaction<TResult>(
  admin: SchoolAdminSession,
  schoolId: string,
  operation: (transaction: Prisma.TransactionClient) => Promise<TResult>
): Promise<TResult> {
  if (admin.isTenantManager) {
    return prisma.$transaction(async transaction => {
      const actors = await transaction.$queryRaw<Array<{
        id: string;
        email: string;
        tenantManagerEmail: string | null;
      }>>`
        SELECT "id", "email", "tenantManagerEmail"
        FROM "User"
        WHERE "id" = ${admin.id}
          AND lower("email") = ${admin.email.trim().toLowerCase()}
          AND "role" = 'TEACHER'
          AND "disabledAt" IS NULL
          AND "emailVerifiedAt" IS NOT NULL
        FOR SHARE
      `;
      const actor = actors[0];
      const configuredEmail = configuredTenantManagerEmail();
      if (!actor || !configuredEmail) throw new Error("TENANT_MANAGER_ACCESS_REVOKED");

      let managerIdentityValid = actor.tenantManagerEmail?.trim().toLowerCase() === configuredEmail;
      if (!managerIdentityValid && actor.email.trim().toLowerCase() === configuredEmail) {
        const linkedOwner = await transaction.user.findFirst({
          where: {
            id: { not: actor.id },
            tenantManagerEmail: configuredEmail
          },
          select: { id: true }
        });
        managerIdentityValid = linkedOwner === null;
      }
      if (!managerIdentityValid) throw new Error("TENANT_MANAGER_ACCESS_REVOKED");

      const schools = await transaction.$queryRaw<Array<{
        id: string;
        isActive: boolean;
        subscriptionStatus: string;
        subscriptionExpiresAt: Date | null;
      }>>`
        SELECT "id", "isActive", "subscriptionStatus", "subscriptionExpiresAt"
        FROM "School"
        WHERE "id" = ${schoolId}
        FOR SHARE
      `;
      const school = schools[0];
      if (!school) throw new Error("SCHOOL_NOT_FOUND");
      if (!school.isActive || school.subscriptionStatus !== "ACTIVE" ||
          (school.subscriptionExpiresAt && school.subscriptionExpiresAt <= new Date())) {
        throw new Error("SCHOOL_NOT_ACTIVE");
      }
      return operation(transaction);
    }, { maxWait: 10_000, timeout: 30_000 });
  }

  return withSchoolPrincipalContextTransaction({
    id: admin.id,
    schoolId,
    role: "TEACHER",
    isDemo: admin.isDemo
  }, async transaction => {
    const actor = await transaction.user.findFirst({
      where: {
        id: admin.id,
        schoolId,
        email: admin.email,
        role: "TEACHER",
        isSchoolAdmin: true,
        disabledAt: null,
        emailVerifiedAt: { not: null }
      },
      select: { id: true },
      take: 1
    });
    if (!actor) throw new Error("SCHOOL_ADMIN_ACCESS_REVOKED");
    return operation(transaction);
  });
}

function rosterReadAuthorizationFailure(error: unknown): NextResponse | null {
  if (error instanceof SchoolPrincipalContextError ||
      (error instanceof Error && (
        error.message === "SCHOOL_ADMIN_ACCESS_REVOKED" ||
        error.message === "TENANT_MANAGER_ACCESS_REVOKED"
      ))) {
    return NextResponse.json(
      { error: "School administrator access is no longer valid. Refresh the page and sign in again." },
      { status: 403, headers: { "Cache-Control": "no-store" } }
    );
  }
  if (error instanceof Error && error.message === "SCHOOL_NOT_FOUND") {
    return NextResponse.json(
      { error: "School workspace not found." },
      { status: 404, headers: { "Cache-Control": "no-store" } }
    );
  }
  if (error instanceof Error && error.message === "SCHOOL_NOT_ACTIVE") {
    return NextResponse.json(
      { error: "This school workspace is not active for roster access." },
      { status: 403, headers: { "Cache-Control": "no-store" } }
    );
  }
  return null;
}
export async function GET(request: Request, { params }: Context) {
  const { schoolId, roster } = await params;
  const admin = await requireSchoolAdmin(schoolId);
  if (!admin) return NextResponse.json(
    { error: "School administrator access is required." },
    { status: 403, headers: { "Cache-Control": "no-store" } }
  );
  if (roster !== "students" && roster !== "teachers") return NextResponse.json(
    { error: "Roster not found." },
    { status: 404, headers: { "Cache-Control": "no-store" } }
  );

  const search = new URL(request.url).searchParams;
  const parsed = listSchema.safeParse(Object.fromEntries(search));
  if (!parsed.success) return NextResponse.json(
    { error: "Check your roster filters." },
    { status: 400, headers: { "Cache-Control": "no-store" } }
  );
  const { page, query, status, program, yearLevel, section } = parsed.data;

  try {
    const result = await withRosterReadAdminTransaction(admin, schoolId, async transaction => {
      if (roster === "teachers") {
        if (status === "NO_ACCOUNT" || status === "CLASS_ONLY" || status === "ARCHIVED") {
          throw new Error("INVALID_TEACHER_ROSTER_FILTER");
        }
        const accounts = await transaction.user.findMany({
          where: {
            schoolId,
            role: "TEACHER",
            ...(status === "VERIFIED" ? { emailVerifiedAt: { not: null } } :
              status === "UNVERIFIED" ? { emailVerifiedAt: null } : {}),
            ...(query ? { OR: [
              { fullName: { contains: query, mode: "insensitive" } },
              { email: { contains: query, mode: "insensitive" } }
            ] } : {})
          },
          select: {
            id: true,
            fullName: true,
            email: true,
            emailVerifiedAt: true,
            tenantManagerEmail: true,
            updatedAt: true
          },
          orderBy: [{ fullName: "asc" }, { id: "asc" }],
          skip: (page - 1) * pageSize,
          take: pageSize + 1
        });
        const teachers = await Promise.all(accounts.slice(0, pageSize).map(async account => ({
          key: `account:${account.id}`,
          accountId: account.id,
          studentNumber: null,
          fullName: account.fullName,
          email: account.email,
          status: account.emailVerifiedAt ? "VERIFIED" as const : "UNVERIFIED" as const,
          updatedAt: account.updatedAt,
          protected: await isProtectedRosterTenantManager(transaction, account)
        })));
        return { teachers, hasMore: accounts.length > pageSize };
      }

      const filterOptionsRows = await transaction.$queryRaw<{
        programs: string[];
        yearLevels: string[];
        sections: string[];
      }[]>`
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
      const rows = await transaction.$queryRaw<RosterEntry[]>`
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
      return {
        students: sortedRows.slice(startIndex, startIndex + pageSize),
        hasMore: sortedRows.length > startIndex + pageSize,
        filterOptions
      };
    });
    if ("teachers" in result) return NextResponse.json(result, { headers: { "Cache-Control": "private, no-store" } });
    return NextResponse.json(result, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    const response = rosterReadAuthorizationFailure(error);
    if (response) return response;
    if (error instanceof Error && error.message === "INVALID_TEACHER_ROSTER_FILTER") {
      return NextResponse.json({ error: "Check your roster filters." }, { status: 400 });
    }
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


const ROSTER_MUTATION_BODY_LIMIT = 2_048;

type SchoolAdminSession = NonNullable<Awaited<ReturnType<typeof requireSchoolAdmin>>>;

type RosterLimitedBody =
  | { ok: true; value: unknown }
  | { ok: false; response: NextResponse };

async function readRosterMutationBody(request: Request): Promise<RosterLimitedBody> {
  try {
    return { ok: true, value: await readJsonBodyLimited(request, ROSTER_MUTATION_BODY_LIMIT) };
  } catch (error) {
    if (error instanceof RequestBodyTooLargeError) {
      return {
        ok: false,
        response: NextResponse.json(
          { error: "Request body exceeds the 2 KiB limit." },
          { status: 413, headers: { "Cache-Control": "no-store" } }
        )
      };
    }
    if (error instanceof InvalidRequestBodyError) {
      return {
        ok: false,
        response: NextResponse.json(
          { error: "Send a valid JSON request." },
          { status: 400, headers: { "Cache-Control": "no-store" } }
        )
      };
    }
    throw error;
  }
}

async function withConfirmedRosterAdminTransaction<TResult>(
  manager: SchoolAdminSession,
  schoolId: string,
  currentPassword: string,
  operation: (transaction: Prisma.TransactionClient) => Promise<TResult>
): Promise<TResult> {
  if (manager.isTenantManager) {
    return prisma.$transaction(async transaction => {
      const actors = await transaction.$queryRaw<Array<{
        id: string;
        email: string;
        passwordHash: string;
        tenantManagerEmail: string | null;
      }>>`
        SELECT "id", "email", "passwordHash", "tenantManagerEmail"
        FROM "User"
        WHERE "id" = ${manager.id}
          AND lower("email") = ${manager.email.trim().toLowerCase()}
          AND "role" = 'TEACHER'
          AND "disabledAt" IS NULL
          AND "emailVerifiedAt" IS NOT NULL
        FOR SHARE
      `;
      const actor = actors[0];
      const configuredEmail = configuredTenantManagerEmail();
      if (!actor || !configuredEmail) throw new Error("TENANT_MANAGER_ACCESS_REVOKED");
      let managerIdentityValid = actor.tenantManagerEmail?.trim().toLowerCase() === configuredEmail;
      if (!managerIdentityValid && actor.email.trim().toLowerCase() === configuredEmail) {
        const linkedOwner = await transaction.user.findFirst({
          where: {
            id: { not: actor.id },
            tenantManagerEmail: configuredEmail
          },
          select: { id: true }
        });
        managerIdentityValid = linkedOwner === null;
      }
      if (!managerIdentityValid) throw new Error("TENANT_MANAGER_ACCESS_REVOKED");
      if (!(await bcrypt.compare(currentPassword, actor.passwordHash))) {
        throw new Error("INVALID_CURRENT_PASSWORD");
      }

      const schools = await transaction.$queryRaw<Array<{
        id: string;
        isActive: boolean;
        subscriptionStatus: string;
        subscriptionExpiresAt: Date | null;
      }>>`
        SELECT "id", "isActive", "subscriptionStatus", "subscriptionExpiresAt"
        FROM "School"
        WHERE "id" = ${schoolId}
        FOR SHARE
      `;
      const school = schools[0];
      if (!school) throw new Error("SCHOOL_NOT_FOUND");
      if (!school.isActive || school.subscriptionStatus !== "ACTIVE" ||
          (school.subscriptionExpiresAt && school.subscriptionExpiresAt <= new Date())) {
        throw new Error("SCHOOL_NOT_ACTIVE");
      }
      return operation(transaction);
    }, { maxWait: 10_000, timeout: 30_000 });
  }

  return withSchoolPrincipalContextTransaction({
    id: manager.id,
    schoolId,
    role: "TEACHER",
    isDemo: manager.isDemo
  }, async transaction => {
    const actor = await transaction.user.findFirst({
      where: {
        id: manager.id,
        schoolId,
        email: manager.email,
        role: "TEACHER",
        isSchoolAdmin: true,
        disabledAt: null,
        emailVerifiedAt: { not: null }
      },
      select: { passwordHash: true }
    });
    if (!actor) throw new Error("SCHOOL_ADMIN_ACCESS_REVOKED");
    if (!(await bcrypt.compare(currentPassword, actor.passwordHash))) {
      throw new Error("INVALID_CURRENT_PASSWORD");
    }
    return operation(transaction);
  });
}

async function isProtectedRosterTenantManager(
  transaction: Prisma.TransactionClient,
  account: { id: string; email: string; tenantManagerEmail: string | null }
): Promise<boolean> {
  const configuredEmail = configuredTenantManagerEmail();
  if (!configuredEmail) return false;
  if (account.tenantManagerEmail?.trim().toLowerCase() === configuredEmail) return true;
  if (account.email.trim().toLowerCase() !== configuredEmail) return false;
  const linkedOwner = await transaction.user.findFirst({
    where: {
      id: { not: account.id },
      tenantManagerEmail: configuredEmail
    },
    select: { id: true }
  });
  return linkedOwner === null;
}

export async function PATCH(request: Request, { params }: Context) {
  const { schoolId, roster } = await params;
  const manager = await requireSchoolAdmin(schoolId);
  if (!manager) return NextResponse.json({ error: "School administrator access is required." }, { status: 403 });
  const body = await readRosterMutationBody(request);
  if (!body.ok) return body.response;
  const parsed = changeSchema.safeParse(body.value);
  if (!parsed.success) return NextResponse.json(
    { error: "Check the email address, verification status, and your current password." },
    { status: 400, headers: { "Cache-Control": "no-store" } }
  );
  if (roster !== "students" && roster !== "teachers") return NextResponse.json({ error: "Roster not found." }, { status: 404 });
  const input = parsed.data;
  if (roster === "teachers" && input.kind === "DIRECTORY") {
    return NextResponse.json({ error: "Choose a teacher account to edit." }, { status: 400 });
  }
  if (input.kind === "VERIFY_MANUALLY" && roster !== "students") {
    return NextResponse.json({ error: "Manual student verification is only available in the student roster." }, { status: 400 });
  }
  const role = roster === "teachers" ? "TEACHER" : "STUDENT";
  const accountType = roster === "teachers" ? "teacher" : "student";
  const email = "email" in input ? input.email.toLowerCase() : "";
  const nameInput = input.kind === "VERIFY_MANUALLY" ? null : input;
  const hasStructuredName = Boolean(nameInput && (nameInput.firstName !== undefined || nameInput.middleName !== undefined || nameInput.lastName !== undefined));
  if (role === "STUDENT" && hasStructuredName && (!nameInput?.firstName?.trim() || !nameInput?.lastName?.trim())) {
    return NextResponse.json({ error: "First Name and Last Name are required." }, { status: 400 });
  }
  const nameData = role === "STUDENT" && nameInput ? buildStudentName(nameInput) : null;
  if (input.kind === "CLASS_ONLY" && !nameData) {
    return NextResponse.json({ error: "Enter a valid First Name and Last Name." }, { status: 400 });
  }

  const throttle = await checkAuthThrottle(request, `tenant-account-edit:${manager.id}`, 5, undefined, "identity");
  if (!throttle.allowed) return NextResponse.json(
    { error: "Too many password attempts. Try again in 15 minutes." },
    { status: 429, headers: { "Cache-Control": "no-store" } }
  );

  try {
    const result = await withConfirmedRosterAdminTransaction(
      manager,
      schoolId,
      input.currentPassword,
      async tx => {
        if (role === "STUDENT") {
          const directoryWriteKey = "student-directory-import:" + schoolId;
          await tx.$queryRaw`
            SELECT pg_advisory_xact_lock(hashtext(${directoryWriteKey}))::text
          `;
        }
      if (input.kind === "VERIFY_MANUALLY") {
        const account = await tx.user.findUnique({
          where: { id: input.accountId, schoolId, role: "STUDENT", updatedAt: new Date(input.updatedAt) },
          select: {
            id: true, email: true, emailVerifiedAt: true, emailIdentityChangedAt: true, disabledAt: true, studentNumber: true,
            privacyNoticeAcceptedAt: true, termsAcceptedAt: true, termsOfServiceVersion: true
          }
        });
        if (!account || account.disabledAt) return null;
        if (account.studentNumber) {
          const number = account.studentNumber.trim().toUpperCase();
          await tx.$queryRaw<Array<{ studentNumber: string }>>`
            SELECT "studentNumber"
            FROM "StudentDirectory"
            WHERE "schoolId" = ${schoolId}
              AND upper(btrim("studentNumber")) = ${number}
            FOR UPDATE
          `;
          const removals = await tx.$queryRaw<Array<{ restoredAt: Date | null }>>`
            SELECT "restoredAt"
            FROM "StudentSchoolRemoval"
            WHERE "schoolId" = ${schoolId}
              AND upper(btrim("studentNumber")) = ${number}
            FOR SHARE
          `;
          if (removals.some(row => row.restoredAt === null)) throw new Error("STUDENT_ARCHIVED");
          if (removals.some(row => row.restoredAt !== null)) throw new Error("RESTORE_REQUIRES_EMAIL_OTP");
        }
        if (account.termsOfServiceVersion === "PENDING_STUDENT_ACTIVATION" && !account.privacyNoticeAcceptedAt && !account.termsAcceptedAt) {
          throw new Error("PENDING_STUDENT_ACTIVATION");
        }
        if (account.emailVerifiedAt) return { changed: false, verifiedEmail: undefined, previousEmail: undefined };
        const now = new Date();
        const updated = await tx.user.updateMany({
          where: { id: account.id, schoolId, role: "STUDENT", updatedAt: new Date(input.updatedAt), emailVerifiedAt: null, disabledAt: null },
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
        const number = input.studentNumber.trim().toUpperCase();
        const classRecord = await tx.enrollment.findFirst({
          where: { studentNumber: { equals: number, mode: "insensitive" }, subject: { schoolId } },
          select: { id: true }
        });
        if (!classRecord) return null;
        const directoryConflicts = await tx.$queryRaw<Array<{ studentNumber: string; email: string }>>`
          SELECT "studentNumber", "email"
          FROM "StudentDirectory"
          WHERE "schoolId" = ${schoolId}
            AND (
              upper(btrim("studentNumber")) = ${number}
              OR lower(btrim("email")) = ${email}
            )
          FOR UPDATE
        `;
        if (directoryConflicts.some(row => row.studentNumber.trim().toUpperCase() === number)) return null;
        const removals = await tx.$queryRaw<Array<{ restoredAt: Date | null }>>`
          SELECT "restoredAt"
          FROM "StudentSchoolRemoval"
          WHERE "schoolId" = ${schoolId}
            AND upper(btrim("studentNumber")) = ${number}
          FOR SHARE
        `;
        if (removals.some(row => row.restoredAt === null)) throw new Error("STUDENT_ARCHIVED");
        const accountConflicts = await tx.$queryRaw<Array<{ id: string; studentNumber: string | null; email: string }>>`
          SELECT "id", "studentNumber", "email"
          FROM "User"
          WHERE "schoolId" = ${schoolId}
            AND (
              ("role" = 'STUDENT' AND upper(btrim("studentNumber")) = ${number})
              OR lower(btrim("email")) = ${email}
            )
          FOR SHARE
        `;
        if (accountConflicts.some(row => row.studentNumber?.trim().toUpperCase() === number)) return null;
        if (accountConflicts.length > 0 ||
            directoryConflicts.some(row => row.email.trim().toLowerCase() === email)) {
          throw new Error("EMAIL_IN_USE");
        }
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
        if (!entry) return null;
        const removals = await tx.$queryRaw<Array<{ restoredAt: Date | null }>>`
          SELECT "restoredAt"
          FROM "StudentSchoolRemoval"
          WHERE "schoolId" = ${schoolId}
            AND upper(btrim("studentNumber")) = upper(btrim(${input.studentNumber}))
          FOR SHARE
        `;
        if (removals.some(row => row.restoredAt === null)) throw new Error("STUDENT_ARCHIVED");
        const accountConflicts = await tx.$queryRaw<Array<{ id: string; studentNumber: string | null; email: string }>>`
          SELECT "id", "studentNumber", "email"
          FROM "User"
          WHERE "schoolId" = ${schoolId}
            AND (
              ("role" = 'STUDENT' AND upper(btrim("studentNumber")) = upper(btrim(${input.studentNumber})))
              OR lower(btrim("email")) = ${email}
            )
          FOR SHARE
        `;
        if (accountConflicts.some(row => row.studentNumber?.trim().toUpperCase() === input.studentNumber.trim().toUpperCase())) return null;
        if (accountConflicts.some(row => row.email.trim().toLowerCase() === email)) throw new Error("EMAIL_IN_USE");
        if (entry.email === email && !nameData && !input.courseProgram && !input.yearLevel && !input.section) return { changed: false };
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
          termsOfServiceVersion: true, tenantManagerEmail: true, isSchoolAdmin: true, disabledAt: true
        }
      });
      if (!account || account.disabledAt) return null;
      if (role === "STUDENT" && account.studentNumber) {
        const number = account.studentNumber.trim().toUpperCase();
        await tx.$queryRaw<Array<{ studentNumber: string }>>`
          SELECT "studentNumber"
          FROM "StudentDirectory"
          WHERE "schoolId" = ${schoolId}
            AND upper(btrim("studentNumber")) = ${number}
          FOR UPDATE
        `;
        const removals = await tx.$queryRaw<Array<{ restoredAt: Date | null }>>`
          SELECT "restoredAt"
          FROM "StudentSchoolRemoval"
          WHERE "schoolId" = ${schoolId}
            AND upper(btrim("studentNumber")) = ${number}
          FOR SHARE
        `;
        if (removals.some(row => row.restoredAt === null)) throw new Error("STUDENT_ARCHIVED");
        if (removals.some(row => row.restoredAt !== null) && input.verified) {
          throw new Error("RESTORE_REQUIRES_EMAIL_OTP");
        }
      }
      const awaitingActivation = role === "STUDENT"
        && account.emailVerifiedAt === null
        && account.termsOfServiceVersion === "PENDING_STUDENT_ACTIVATION"
        && account.privacyNoticeAcceptedAt === null
        && account.termsAcceptedAt === null;
      if (awaitingActivation && input.verified) throw new Error("PENDING_STUDENT_ACTIVATION");
      if (account.isSchoolAdmin && !manager.isTenantManager) throw new Error("SCHOOL_ADMIN_PROTECTED");
      if (role === "TEACHER") {
        if (await isProtectedRosterTenantManager(tx, account)) throw new Error("TENANT_MANAGER_PROTECTED");
        if (email === configuredTenantManagerEmail() && email !== account.email) throw new Error("TENANT_MANAGER_EMAIL_RESERVED");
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
    });

    await clearAuthThrottle(throttle.key).catch(() => undefined);
    if (!result) return NextResponse.json({ error: `The ${accountType} record changed or is unavailable. Refresh the roster and try again.` }, { status: 409 });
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
    return NextResponse.json({ ok: true, changed: result.changed, manuallyVerified: input.kind === "VERIFY_MANUALLY" && result.changed });
  } catch (error) {
    if (error instanceof SchoolPrincipalContextError ||
        (error instanceof Error && (
          error.message === "SCHOOL_ADMIN_ACCESS_REVOKED" ||
          error.message === "TENANT_MANAGER_ACCESS_REVOKED"
        ))) {
      return NextResponse.json(
        { error: "School administrator access is no longer valid. Refresh the page and sign in again." },
        { status: 403, headers: { "Cache-Control": "no-store" } }
      );
    }
    if (error instanceof Error && error.message === "SCHOOL_NOT_FOUND") {
      return NextResponse.json({ error: "School workspace not found." }, { status: 404 });
    }
    if (error instanceof Error && error.message === "SCHOOL_NOT_ACTIVE") {
      return NextResponse.json({ error: "This school workspace is not active for roster changes." }, { status: 403 });
    }
    if (error instanceof Error && error.message === "INVALID_CURRENT_PASSWORD") {
      return NextResponse.json({ error: "Your current password is incorrect." }, { status: 401 });
    }
    if (error instanceof Error && error.message === "STUDENT_ARCHIVED") {
      return NextResponse.json(
        { error: "This student is currently archived in the selected school. Restore the record before editing it." },
        { status: 409 }
      );
    }
    if (error instanceof Error && error.message === "RESTORE_REQUIRES_EMAIL_OTP") return NextResponse.json({ error: "After restoration, the student must verify their email through the normal OTP sign-in process. Manual verification is disabled for this restored account." }, { status: 409 });
    if (error instanceof Error && error.message === "PENDING_STUDENT_ACTIVATION") {
      return NextResponse.json({ error: "This account is awaiting email activation. Resend its activation link instead of manually verifying it." }, { status: 409 });
    }
    if (error instanceof Error && error.message === "TENANT_MANAGER_PROTECTED") {
      return NextResponse.json({ error: "Tenant-manager email changes must be verified through the account’s Profile." }, { status: 409 });
    }
    if (error instanceof Error && error.message === "SCHOOL_ADMIN_PROTECTED") {
      return NextResponse.json({ error: "Only the platform administrator can edit a school administrator account." }, { status: 409 });
    }
    if (error instanceof Error && error.message === "TENANT_MANAGER_EMAIL_RESERVED") {
      return NextResponse.json({ error: "This address is reserved for tenant management." }, { status: 409 });
    }
    if ((error instanceof Error && error.message === "EMAIL_IN_USE") || (error && typeof error === "object" && "code" in error && error.code === "P2002")) {
      return NextResponse.json({ error: "That email is already in use in this school." }, { status: 409 });
    }
    throw error;
  }
}
