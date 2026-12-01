/**
 * Creates the isolated SAGA Google Chat OAuth reviewer workspace and accounts.
 *
 * Run locally after dependencies and the Prisma client are installed/generated:
 *   node --experimental-strip-types prisma/seed-google-chat-reviewers.ts
 *
 * Required connection:
 *   DATABASE_URL (or MAIN_POSTGRES_PRISMA_URL) must point to the intended Neon DB.
 *
 * Optional password overrides (minimum 16 characters):
 *   SAGA_REVIEW_TEACHER_PASSWORD
 *   SAGA_REVIEW_STUDENT_PASSWORD
 *
 * When no override is supplied, a random password is generated for each newly
 * created account and printed once at the end. Existing account passwords are
 * preserved on subsequent runs unless an override is explicitly provided.
 *
 * This script is intentionally not wired into build, deploy, CI, or migrations.
 * It only creates/updates records inside the dedicated reviewer school.
 */

import "dotenv/config";
import { randomBytes } from "node:crypto";
import bcrypt from "bcryptjs";
import { PrismaPg } from "@prisma/adapter-pg";
import type { Prisma, PrismaClient as PrismaClientType } from "../src/generated/prisma/client";

const SCHOOL = {
  slug: "saga-google-review",
  name: "SAGA Google OAuth Review Workspace",
  shortName: "SAGA Review",
  portalTitle: "SAGA Google OAuth Review",
  logoText: "S",
  primaryColor: "#2457d6"
} as const;

const TEACHER = {
  email: "google.teacher@sagaportal.online",
  fullName: "Google Chat Teacher Reviewer",
  role: "TEACHER" as const,
  facultyId: "GCHAT-TEACHER-001"
};

const STUDENT = {
  email: "google.student@sagaportal.online",
  fullName: "Google Chat Student Reviewer",
  role: "STUDENT" as const,
  studentNumber: "GCHAT-STUDENT-001",
  courseProgram: "SAGA Google Chat Review",
  yearLevel: "1st Year",
  section: "REVIEW"
};

const CLASS = {
  classId: "GCHAT-REVIEW-2026",
  code: "GCHAT-REVIEW",
  title: "Google Chat OAuth Review Class",
  term: "1st Semester",
  academicYear: "2026-2027",
  courseProgram: "SAGA Google Chat Review",
  courseYear: "1st Year",
  yearLevel: "1st Year",
  section: "REVIEW"
} as const;

type ReviewerUserInput = {
  schoolId: string;
  email: string;
  fullName: string;
  role: "TEACHER" | "STUDENT";
  password: string;
  passwordOverride: boolean;
  facultyId?: string;
  studentNumber?: string;
  courseProgram?: string;
  yearLevel?: string;
  section?: string;
};

function getPassword(envName: string) {
  const configured = process.env[envName];
  if (configured && configured.length < 16) {
    throw new Error(`${envName} must be at least 16 characters long.`);
  }
  return {
    value: configured || randomBytes(24).toString("base64url"),
    configured: Boolean(configured)
  };
}

function getDatabaseUrl() {
  const raw = process.env.DATABASE_URL ?? process.env.MAIN_POSTGRES_PRISMA_URL;
  if (!raw) {
    throw new Error("Set DATABASE_URL or MAIN_POSTGRES_PRISMA_URL before running this seed.");
  }

  const url = new URL(raw);
  const isSagaNeonEndpoint =
    url.hostname.startsWith("ep-fancy-art-b3v0t3t3.") ||
    url.hostname.startsWith("ep-fancy-art-b3v0t3t3-pooler.");
  if (!url.hostname.endsWith(".neon.tech") || !isSagaNeonEndpoint) {
    throw new Error(
      "This reviewer seed is restricted to the mysaga-db Neon endpoint (ep-fancy-art-b3v0t3t3). Check the SAGA DATABASE_URL."
    );
  }

  if (["prefer", "require", "verify-ca"].includes(url.searchParams.get("sslmode") || "")) {
    url.searchParams.set("sslmode", "verify-full");
  }
  return url.toString();
}

const teacherPassword = getPassword("SAGA_REVIEW_TEACHER_PASSWORD");
const studentPassword = getPassword("SAGA_REVIEW_STUDENT_PASSWORD");

if (process.env.CI === "true") {
  throw new Error("Refusing to seed reviewer credentials in CI. Run this script locally.");
}

const { PrismaClient } = await import(new URL("../src/generated/prisma/client.ts", import.meta.url).href);
const adapter = new PrismaPg({ connectionString: getDatabaseUrl() });
const prisma = new PrismaClient({ adapter }) as PrismaClientType;

async function ensureUser(
  tx: Prisma.TransactionClient,
  input: ReviewerUserInput
) {
  const existing = await tx.user.findUnique({
    where: { schoolId_email: { schoolId: input.schoolId, email: input.email } }
  });

  if (existing && existing.role !== input.role) {
    throw new Error(`Refusing to change ${input.email} from role ${existing.role} to ${input.role}.`);
  }
  if (input.facultyId && existing?.facultyId && existing.facultyId !== input.facultyId) {
    throw new Error(`The reviewer teacher account already has a different Faculty ID: ${input.email}.`);
  }
  if (input.studentNumber && existing?.studentNumber && existing.studentNumber !== input.studentNumber) {
    throw new Error(`The reviewer student account already has a different Student ID: ${input.email}.`);
  }

  const now = new Date();
  const profile = {
    email: input.email,
    fullName: input.fullName,
    role: input.role,
    schoolId: input.schoolId,
    emailVerifiedAt: existing?.emailVerifiedAt ?? now,
    tenantManagerEmail: null,
    isSchoolAdmin: false,
    facultyId: input.facultyId ?? null,
    studentNumber: input.studentNumber ?? null,
    courseProgram: input.courseProgram ?? null,
    yearLevel: input.yearLevel ?? null,
    section: input.section ?? null
  };

  const shouldSetPassword = !existing || input.passwordOverride;
  const passwordHash = shouldSetPassword ? await bcrypt.hash(input.password, 12) : undefined;

  const user = existing
    ? await tx.user.update({
        where: { id: existing.id },
        data: {
          ...profile,
          ...(passwordHash ? { passwordHash, passwordChangedAt: now } : {})
        }
      })
    : await tx.user.create({
        data: {
          ...profile,
          passwordHash: passwordHash!
        }
      });

  return {
    user,
    created: !existing,
    passwordGenerated: !existing && !input.passwordOverride,
    passwordUpdated: Boolean(existing && input.passwordOverride)
  };
}

async function main() {
  const result = await prisma.$transaction(async tx => {
    const existingSchool = await tx.school.findUnique({ where: { slug: SCHOOL.slug } });
    if (existingSchool && existingSchool.name !== SCHOOL.name) {
      throw new Error(
        `The slug "${SCHOOL.slug}" is already assigned to another school. No records were changed.`
      );
    }

    const school = existingSchool
      ? await tx.school.update({
          where: { id: existingSchool.id },
          data: {
            ...SCHOOL,
            isActive: true,
            plan: "FREE",
            subscriptionStatus: "ACTIVE",
            subscriptionExpiresAt: null
          }
        })
      : await tx.school.create({
          data: {
            ...SCHOOL,
            isActive: true,
            plan: "FREE",
            subscriptionStatus: "ACTIVE"
          }
        });

    const teacherResult = await ensureUser(tx, {
      schoolId: school.id,
      ...TEACHER,
      password: teacherPassword.value,
      passwordOverride: teacherPassword.configured
    });

    const studentResult = await ensureUser(tx, {
      schoolId: school.id,
      ...STUDENT,
      password: studentPassword.value,
      passwordOverride: studentPassword.configured
    });

    const directoryByEmail = await tx.studentDirectory.findUnique({
      where: { schoolId_email: { schoolId: school.id, email: STUDENT.email } }
    });
    if (directoryByEmail && directoryByEmail.studentNumber !== STUDENT.studentNumber) {
      throw new Error(
        "The student reviewer email is already assigned to another directory record in the reviewer school."
      );
    }

    await tx.studentDirectory.upsert({
      where: {
        schoolId_studentNumber: {
          schoolId: school.id,
          studentNumber: STUDENT.studentNumber
        }
      },
      create: {
        schoolId: school.id,
        studentNumber: STUDENT.studentNumber,
        firstName: "Google Chat",
        lastName: "Student Reviewer",
        fullName: STUDENT.fullName,
        email: STUDENT.email,
        courseProgram: STUDENT.courseProgram,
        yearLevel: STUDENT.yearLevel,
        section: STUDENT.section
      },
      update: {
        firstName: "Google Chat",
        lastName: "Student Reviewer",
        fullName: STUDENT.fullName,
        email: STUDENT.email,
        courseProgram: STUDENT.courseProgram,
        yearLevel: STUDENT.yearLevel,
        section: STUDENT.section
      }
    });

    const existingSubject = await tx.subject.findUnique({
      where: {
        schoolId_classId: {
          schoolId: school.id,
          classId: CLASS.classId
        }
      }
    });
    if (existingSubject && existingSubject.teacherId !== teacherResult.user.id) {
      throw new Error("The reviewer class ID is already owned by a different teacher. No records were changed.");
    }

    const subject = existingSubject
      ? await tx.subject.update({
          where: { id: existingSubject.id },
          data: {
            ...CLASS,
            schoolId: school.id,
            teacherId: teacherResult.user.id,
            isPublished: false,
            gradeStatus: "DRAFT"
          }
        })
      : await tx.subject.create({
          data: {
            ...CLASS,
            schoolId: school.id,
            teacherId: teacherResult.user.id,
            isPublished: false,
            gradeStatus: "DRAFT"
          }
        });

    const existingEnrollment = await tx.enrollment.findUnique({
      where: {
        subjectId_studentNumber: {
          subjectId: subject.id,
          studentNumber: STUDENT.studentNumber
        }
      }
    });
    if (existingEnrollment?.studentUserId && existingEnrollment.studentUserId !== studentResult.user.id) {
      throw new Error("The reviewer student number is already enrolled under a different account.");
    }

    const enrollment = await tx.enrollment.upsert({
      where: {
        subjectId_studentNumber: {
          subjectId: subject.id,
          studentNumber: STUDENT.studentNumber
        }
      },
      create: {
        subjectId: subject.id,
        studentUserId: studentResult.user.id,
        studentName: STUDENT.fullName,
        studentNumber: STUDENT.studentNumber
      },
      update: {
        studentUserId: studentResult.user.id,
        studentName: STUDENT.fullName,
        studentNumber: STUDENT.studentNumber
      }
    });

    return {
      schoolId: school.id,
      schoolSlug: school.slug,
      teacher: {
        id: teacherResult.user.id,
        email: teacherResult.user.email,
        created: teacherResult.created,
        passwordGenerated: teacherResult.passwordGenerated,
        passwordUpdated: teacherResult.passwordUpdated
      },
      student: {
        id: studentResult.user.id,
        email: studentResult.user.email,
        created: studentResult.created,
        passwordGenerated: studentResult.passwordGenerated,
        passwordUpdated: studentResult.passwordUpdated
      },
      subjectId: subject.id,
      classId: subject.classId,
      classCode: subject.code,
      classTitle: subject.title,
      enrollmentId: enrollment.id
    };
  });

  console.log("\nSAGA Google Chat reviewer workspace is ready.");
  console.log(JSON.stringify(result, null, 2));
  console.log("\nLogin path: https://mysaga.vercel.app");
  console.log("Select the school/workspace slug: saga-google-review");
  console.log("The two accounts are pre-verified; no email OTP is required.");
  console.log("The teacher Google OAuth connection and Google Chat Space are intentionally not pre-created.");

  const generatedCredentials = [
    result.teacher.passwordGenerated
      ? `Teacher password (copy now): ${teacherPassword.value}`
      : null,
    result.student.passwordGenerated
      ? `Student password (copy now): ${studentPassword.value}`
      : null
  ].filter(Boolean);

  if (generatedCredentials.length) {
    console.log("\nONE-TIME GENERATED PASSWORDS — store these privately; they are not saved in this repository:");
    for (const line of generatedCredentials) console.log(line);
  }
  if (teacherPassword.configured || studentPassword.configured) {
    console.log("\nAny password supplied through SAGA_REVIEW_*_PASSWORD was applied; it is not printed.");
  }
  if (!generatedCredentials.length && !teacherPassword.configured && !studentPassword.configured) {
    console.log("\nExisting account passwords were preserved. Set SAGA_REVIEW_*_PASSWORD explicitly to rotate one.");
  }
}

main()
  .catch(error => {
    console.error("Reviewer seed failed; the transaction was rolled back.");
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
