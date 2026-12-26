import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { checkAuthThrottle } from "@/lib/rate-limit";
import {
  consumeEmailChallenge,
  emailChallengeBindingHash,
  emailVerificationFields,
  issueEmailChallenge,
  opaqueChallengeId
} from "@/lib/email-verification";
import {
  withPublicEmailChallengeContextInTransaction,
  withPublicQuickCheckStudentContextTransaction
} from "@/lib/tenant-context";
import { emailDeliveryConfigured } from "@/lib/mailer";
import { calculateCategoryPercent, calculateGradeBreakdown, equivalentFromBands } from "@/lib/grades";

const schema = z.object({
  schoolId: z.string().trim().min(1).max(255),
  studentNumber: z.string().trim().min(4).max(40),
  email: z.string().trim().email().max(200),
  ...emailVerificationFields
});

async function resolveQuickCheckIdentity(
  schoolId: string,
  studentNumber: string,
  email: string
) {
  return withPublicQuickCheckStudentContextTransaction(
    { schoolId, studentNumber, email },
    async tx => {
      const removed = await tx.studentSchoolRemoval.findFirst({
        where: { schoolId, studentNumber, restoredAt: null },
        select: { id: true }
      });
      const profile = removed
        ? null
        : await tx.studentDirectory.findUnique({
            where: { schoolId_studentNumber: { schoolId, studentNumber } }
          });
      const existingAccount = profile
        ? await tx.user.findFirst({
            where: { schoolId, role: "STUDENT", studentNumber: profile.studentNumber },
            select: { email: true, emailVerifiedAt: true, emailIdentityChangedAt: true }
          })
        : null;
      const binding = ["quick-check", schoolId, studentNumber, email];
      if (existingAccount?.emailIdentityChangedAt) {
        binding.push(existingAccount.emailIdentityChangedAt.toISOString());
      }
      const allowedEmail = existingAccount
        ? (existingAccount.emailVerifiedAt ? existingAccount.email : null)
        : profile?.email;
      return {
        matches: allowedEmail?.toLowerCase() === email,
        binding
      };
    }
  );
}

export async function POST(request: Request) {
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: "Enter a valid student ID and email address." }, { status: 400 });
  }

  const schoolId = parsed.data.schoolId;
  const studentNumber = parsed.data.studentNumber.toUpperCase();
  const email = parsed.data.email.toLowerCase();
  const { challengeId, code } = parsed.data;
  if (Boolean(challengeId) !== Boolean(code)) {
    return NextResponse.json({ error: "Request a code and enter all six digits." }, { status: 400 });
  }

  const phase = challengeId ? "verify" : "send";
  const throttle = await checkAuthThrottle(
    request,
    `quick-check:${phase}:${schoolId}:${studentNumber}:${email}`,
    challengeId ? 8 : 4,
    undefined,
    "identity"
  );
  const networkThrottle = await checkAuthThrottle(request, `quick-check:${phase}:network`, 25);
  if (!throttle.allowed || !networkThrottle.allowed) {
    return NextResponse.json({ error: "Too many quick-check attempts. Try again in 15 minutes." }, { status: 429 });
  }

  const identity = await resolveQuickCheckIdentity(schoolId, studentNumber, email);
  if (!challengeId || !code) {
    if (!emailDeliveryConfigured()) {
      return NextResponse.json({ error: "Email verification is temporarily unavailable." }, { status: 503 });
    }
    let id = opaqueChallengeId();
    if (identity.matches) {
      try {
        id = await issueEmailChallenge(identity.binding, email);
      } catch {
        return NextResponse.json({ error: "Email verification is temporarily unavailable." }, { status: 503 });
      }
    }
    return NextResponse.json({ challengeId: id }, { status: 202, headers: { "Cache-Control": "no-store" } });
  }

  if (!identity.matches) {
    return NextResponse.json({ error: "The verification code is invalid, expired, or already used." }, { status: 400 });
  }

  // OTP consumption is a write and deliberately stays outside the read-only
  // student/grade transaction, under its own exact opaque challenge capability.
  const challengeAccepted = await prisma.$transaction(tx =>
    withPublicEmailChallengeContextInTransaction(
      tx,
      { id: challengeId, bindingHash: emailChallengeBindingHash(identity.binding) },
      challengeTx => consumeEmailChallenge(challengeTx, identity.binding, challengeId, code)
    )
  );
  if (!challengeAccepted) {
    return NextResponse.json({ error: "The verification code is invalid, expired, or already used." }, { status: 400 });
  }

  // Resolve the same exact identity again after consuming the OTP. If its
  // email-identity binding changed between the two transactions, return no data.
  const gradesResult = await withPublicQuickCheckStudentContextTransaction(
    { schoolId, studentNumber, email },
    async tx => {
      const removed = await tx.studentSchoolRemoval.findFirst({
        where: { schoolId, studentNumber, restoredAt: null },
        select: { id: true }
      });
      const profile = removed
        ? null
        : await tx.studentDirectory.findUnique({
            where: { schoolId_studentNumber: { schoolId, studentNumber } }
          });
      const existingAccount = profile
        ? await tx.user.findFirst({
            where: { schoolId, role: "STUDENT", studentNumber: profile.studentNumber },
            select: { email: true, emailVerifiedAt: true, emailIdentityChangedAt: true }
          })
        : null;
      const currentBinding = ["quick-check", schoolId, studentNumber, email];
      if (existingAccount?.emailIdentityChangedAt) {
        currentBinding.push(existingAccount.emailIdentityChangedAt.toISOString());
      }
      const allowedEmail = existingAccount
        ? (existingAccount.emailVerifiedAt ? existingAccount.email : null)
        : profile?.email;
      if (!profile || allowedEmail?.toLowerCase() !== email ||
          emailChallengeBindingHash(currentBinding) !== emailChallengeBindingHash(identity.binding)) {
        return null;
      }

      const enrollments = await tx.enrollment.findMany({
        where: { studentNumber: profile.studentNumber, subject: { schoolId, isPublished: true } },
        include: { subject: { include: {
          teacher: { select: { fullName: true } },
          gradeBands: true,
          categories: {
            orderBy: { sortOrder: "asc" },
            include: {
              assessments: {
                orderBy: { createdAt: "asc" },
                include: {
                  scores: {
                    where: { enrollment: { studentNumber: profile.studentNumber } },
                    select: { enrollmentId: true, points: true, remark: true }
                  }
                }
              }
            }
          }
        } } },
        orderBy: [{ subject: { academicYear: "desc" } }, { subject: { code: "asc" } }]
      });
      return { fullName: profile.fullName, accountExists: Boolean(existingAccount), enrollments };
    }
  );
  if (!gradesResult) {
    return NextResponse.json({ error: "The verification code is invalid, expired, or already used." }, { status: 400 });
  }

  const grades = gradesResult.enrollments.map(enrollment => {
    const { subject } = enrollment;
    const gradingCategories = subject.categories;
    const categories = gradingCategories.map(category => ({
      id: category.id,
      parentId: category.parentId,
      weight: category.weight,
      conversionBase: category.conversionBase,
      assessments: category.assessments.map(item => ({
        title: item.title,
        dueDate: item.dueDate,
        maxScore: item.maxScore,
        weight: item.weight,
        scores: item.scores.filter(score => score.enrollmentId === enrollment.id)
      }))
    }));
    const gradeBreakdown = calculateGradeBreakdown(categories);
    const equivalent = equivalentFromBands(gradeBreakdown.rawTotalPercent, subject.gradeBands);
    const pathFor = (categoryId: string): string => {
      const names: string[] = [];
      let current = gradingCategories.find(category => category.id === categoryId);
      while (current) {
        names.unshift(current.name);
        current = current.parentId
          ? gradingCategories.find(category => category.id === current?.parentId)
          : undefined;
      }
      return names.join(" / ");
    };

    return {
      id: enrollment.id,
      code: subject.code,
      title: subject.title,
      term: subject.term,
      academicYear: subject.academicYear,
      teacher: subject.teacher.fullName,
      status: subject.gradeStatus,
      submittedAt: subject.submittedAt,
      verifiedAt: subject.verifiedAt,
      percent: gradeBreakdown.totalPercent,
      finalGrade: enrollment.finalGradeOverride ?? equivalent.finalGrade,
      remarks: enrollment.remarks || equivalent.remarks,
      categories: gradingCategories
        .filter(category => !gradingCategories.some(child => child.parentId === category.id))
        .map(category => {
          const base = category.parentId
            ? gradingCategories.find(parent => parent.id === category.parentId)?.conversionBase
            : category.conversionBase;
          const gradeCategory = {
            conversionBase: base ?? 50,
            assessments: category.assessments.map(item => ({
              title: item.title,
              dueDate: item.dueDate,
              maxScore: item.maxScore,
              weight: item.weight,
              scores: item.scores.filter(score => score.enrollmentId === enrollment.id)
            }))
          };
          return {
            name: pathFor(category.id),
            weight: category.weight,
            percent: calculateCategoryPercent(gradeCategory)
          };
        })
    };
  });

  return NextResponse.json({
    student: { fullName: gradesResult.fullName },
    accountExists: gradesResult.accountExists,
    schoolId,
    grades
  }, { headers: { "Cache-Control": "no-store" } });
}
