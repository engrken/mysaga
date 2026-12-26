import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { checkAuthThrottle } from "@/lib/rate-limit";
import {
  consumeEmailChallenge,
  emailChallengeBindingHash,
  emailVerificationFields,
  issueEmailChallenge
} from "@/lib/email-verification";
import {
  withPublicEmailChallengeContextInTransaction,
  withPublicStudentDirectoryRequestContextInTransaction,
  withPublicStudentDirectoryRequestReadContextTransaction
} from "@/lib/tenant-context";
import { parseStudentNameParts } from "@/lib/student-name-sort";
import { normalizeStudentDirectoryRequest, studentDirectoryRequestBinding } from "@/lib/student-directory-request";

const requestSchema = z.object({
  schoolId: z.string().trim().min(1).max(128),
  studentNumber: z.string().trim().min(1).max(40),
  fullName: z.string().trim().min(2).max(120),
  email: z.string().trim().email().max(200),
  courseProgram: z.string().trim().min(1).max(120),
  yearLevel: z.string().trim().min(1).max(40),
  section: z.string().trim().max(40).optional(),
  acknowledgedRequestPrivacy: z.literal(true),
  ...emailVerificationFields
});

type RequestInput = ReturnType<typeof normalizeStudentDirectoryRequest>;

function responseError(message: string, status: number) {
  return NextResponse.json({ error: message }, { status, headers: { "Cache-Control": "private, no-store" } });
}

async function validateRequestTarget(input: RequestInput) {
  return withPublicStudentDirectoryRequestReadContextTransaction(
    { schoolId: input.schoolId, studentNumber: input.studentNumber, email: input.email },
    async tx => {
      const school = await tx.school.findFirst({
        where: { id: input.schoolId, isActive: true, users: { some: { role: "TEACHER" } } },
        select: { id: true }
      });
      if (!school) {
        return { error: "This school is not accepting student requests right now.", status: 400 } as const;
      }

      const [directoryConflict, accountConflict, pendingRequest] = await Promise.all([
        tx.studentDirectory.findFirst({
          where: {
            schoolId: input.schoolId,
            OR: [
              { studentNumber: { equals: input.studentNumber, mode: "insensitive" } },
              { email: { equals: input.email, mode: "insensitive" } }
            ]
          },
          select: { studentNumber: true }
        }),
        tx.user.findFirst({
          where: {
            schoolId: input.schoolId,
            role: "STUDENT",
            OR: [
              { studentNumber: { equals: input.studentNumber, mode: "insensitive" } },
              { email: { equals: input.email, mode: "insensitive" } }
            ]
          },
          select: { id: true }
        }),
        tx.studentDirectoryRequest.findFirst({
          where: {
            schoolId: input.schoolId,
            studentNumber: { equals: input.studentNumber, mode: "insensitive" },
            status: "PENDING"
          },
          select: { id: true }
        })
      ]);

      if (directoryConflict) {
        return { error: "A student record already exists with that Student ID or email. Contact your school administrator for help.", status: 409 } as const;
      }
      if (accountConflict) {
        return { error: "A student account already exists with that Student ID or email. Contact your school administrator for help.", status: 409 } as const;
      }
      if (pendingRequest) {
        return { error: "A request for this Student ID is already awaiting school approval.", status: 409 } as const;
      }
      return null;
    }
  );
}

export async function POST(request: Request) {
  const parsed = requestSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return responseError("Check the school, Student ID, name, email, program, year level, and privacy acknowledgement.", 400);
  }

  const input = normalizeStudentDirectoryRequest(parsed.data);
  if (!input.studentNumber || input.studentNumber.length > 40 ||
      input.fullName.length < 2 || !input.courseProgram || !input.yearLevel) {
    return responseError("Complete the required student details.", 400);
  }

  const name = parseStudentNameParts(input.fullName);
  if (!name.firstName || !name.lastName) {
    return responseError("Enter the student's complete name, including a first name and surname.", 400);
  }

  const [networkThrottle, identityThrottle] = await Promise.all([
    checkAuthThrottle(request, "student-directory-request:network", 40, 60_000),
    checkAuthThrottle(
      request,
      "student-directory-request:" + input.schoolId + ":" + input.studentNumber + ":" + input.email,
      6,
      60 * 60_000,
      "identity"
    )
  ]);
  if (!networkThrottle.allowed || !identityThrottle.allowed) {
    return responseError("Too many student-directory requests. Please try again later.", 429);
  }

  const conflict = await validateRequestTarget(input);
  if (conflict) return responseError(conflict.error, conflict.status);

  const hasChallenge = Boolean(parsed.data.challengeId);
  const hasCode = Boolean(parsed.data.code);
  if (hasChallenge !== hasCode) {
    return responseError("Request a verification code and enter all six digits.", 400);
  }

  const binding = studentDirectoryRequestBinding(input);
  if (!hasChallenge || !hasCode) {
    try {
      const challengeId = await issueEmailChallenge(binding, input.email);
      return NextResponse.json({ challengeId }, { status: 202, headers: { "Cache-Control": "private, no-store" } });
    } catch {
      return responseError("SAGA could not send the verification email. Please try again later.", 503);
    }
  }

  try {
    const result = await prisma.$transaction(tx =>
      withPublicStudentDirectoryRequestContextInTransaction(
        tx,
        { schoolId: input.schoolId, studentNumber: input.studentNumber, email: input.email },
        async directoryTx => {
          const challengeAccepted = await withPublicEmailChallengeContextInTransaction(
            directoryTx,
            { id: parsed.data.challengeId!, bindingHash: emailChallengeBindingHash(binding) },
            challengeTx => consumeEmailChallenge(
              challengeTx,
              binding,
              parsed.data.challengeId!,
              parsed.data.code!
            )
          );
          if (!challengeAccepted) return { kind: "INVALID_CODE" as const };

          const [directoryConflict, accountConflict, pendingRequest] = await Promise.all([
            directoryTx.studentDirectory.findFirst({
              where: {
                schoolId: input.schoolId,
                OR: [
                  { studentNumber: { equals: input.studentNumber, mode: "insensitive" } },
                  { email: { equals: input.email, mode: "insensitive" } }
                ]
              },
              select: { studentNumber: true }
            }),
            directoryTx.user.findFirst({
              where: {
                schoolId: input.schoolId,
                role: "STUDENT",
                OR: [
                  { studentNumber: { equals: input.studentNumber, mode: "insensitive" } },
                  { email: { equals: input.email, mode: "insensitive" } }
                ]
              },
              select: { id: true }
            }),
            directoryTx.studentDirectoryRequest.findFirst({
              where: {
                schoolId: input.schoolId,
                studentNumber: { equals: input.studentNumber, mode: "insensitive" },
                status: "PENDING"
              },
              select: { id: true }
            })
          ]);
          if (directoryConflict || accountConflict) return { kind: "EXISTS" as const };
          if (pendingRequest) return { kind: "PENDING" as const };

          const school = await directoryTx.school.findFirst({
            where: { id: input.schoolId, isActive: true, users: { some: { role: "TEACHER" } } },
            select: { id: true }
          });
          if (!school) return { kind: "SCHOOL_UNAVAILABLE" as const };

          const created = await directoryTx.studentDirectoryRequest.create({
            data: {
              schoolId: input.schoolId,
              studentNumber: input.studentNumber,
              firstName: name.firstName,
              middleName: name.middleName || null,
              lastName: name.lastName,
              fullName: input.fullName,
              email: input.email,
              courseProgram: input.courseProgram,
              yearLevel: input.yearLevel,
              section: input.section
            },
            select: { id: true, status: true }
          });
          return { kind: "CREATED" as const, status: created.status };
        }
      )
    );

    if (result.kind === "INVALID_CODE") {
      return responseError("The verification code is invalid, expired, or already used.", 400);
    }
    if (result.kind === "EXISTS") {
      return responseError("A student account or directory record already exists with that Student ID or email. Contact your school administrator.", 409);
    }
    if (result.kind === "PENDING") {
      return responseError("A request for this Student ID is already awaiting school approval.", 409);
    }
    if (result.kind === "SCHOOL_UNAVAILABLE") {
      return responseError("This school is no longer accepting student requests.", 400);
    }
    return NextResponse.json({ ok: true, status: result.status }, { status: 201, headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    if (error && typeof error === "object" && "code" in error && error.code === "P2002") {
      return responseError("A request for this Student ID is already awaiting school approval.", 409);
    }
    return responseError("Could not save the student-directory request. Please try again.", 500);
  }
}
