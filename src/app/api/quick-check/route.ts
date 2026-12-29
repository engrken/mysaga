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
import { emailDeliveryConfigured } from "@/lib/mailer";
import { readJsonBodyLimited, RequestBodyTooLargeError } from "@/lib/request-body";
import {
  withPublicEmailChallengeContextInTransaction,
  withPublicStudentQuickCheckContextTransaction
} from "@/lib/tenant-context";
import { calculateCategoryPercent, calculateGradeBreakdown, equivalentFromBands } from "@/lib/grades";

const schema = z.object({
  schoolId: z.string().trim().min(1).max(255),
  studentNumber: z.string().trim().min(4).max(40),
  email: z.string().trim().email().max(200),
  ...emailVerificationFields
});

export async function POST(request: Request) {
  let body: unknown;
  try {
    body = await readJsonBodyLimited(request, 4 * 1024);
  } catch (cause) {
    if (cause instanceof RequestBodyTooLargeError) {
      return NextResponse.json({ error: "Request body is too large." }, { status: 413 });
    }
    return NextResponse.json({ error: "Enter a valid student ID and email address." }, { status: 400 });
  }

  const parsed = schema.safeParse(body);
  if (!parsed.success) return NextResponse.json({ error: "Enter a valid student ID and email address." }, { status: 400 });

  const schoolId = parsed.data.schoolId;
  const studentNumber = parsed.data.studentNumber.toUpperCase();
  const email = parsed.data.email.toLowerCase();
  const { challengeId, code } = parsed.data;
  if (Boolean(challengeId) !== Boolean(code)) {
    return NextResponse.json({ error: "Request a code and enter all six digits." }, { status: 400 });
  }

  const phase = challengeId ? "verify" : "send";
  const throttle = await checkAuthThrottle(request, `quick-check:${phase}:${schoolId}:${studentNumber}:${email}`, challengeId ? 8 : 4, undefined, "identity");
  const networkThrottle = await checkAuthThrottle(request, `quick-check:${phase}:network`, 25);
  if (!throttle.allowed || !networkThrottle.allowed) {
    return NextResponse.json({ error: "Too many quick-check attempts. Try again in 15 minutes." }, { status: 429 });
  }

  const scope = { schoolId, studentNumber, email };

  if (!challengeId || !code) {
    if (!emailDeliveryConfigured()) {
      return NextResponse.json({ error: "Email verification is temporarily unavailable." }, { status: 503 });
    }

    const identity = await withPublicStudentQuickCheckContextTransaction(scope, async tx => {
      const removed = await tx.studentSchoolRemoval.findFirst({
        where: { schoolId, studentNumber, restoredAt: null },
        select: { id: true }
      });
      const profile = removed ? null : await tx.studentDirectory.findUnique({
        where: { schoolId_studentNumber: { schoolId, studentNumber } },
        select: { studentNumber: true, email: true, fullName: true }
      });
      const existingAccount = profile ? await tx.user.findFirst({
        where: { schoolId, role: "STUDENT", studentNumber: profile.studentNumber },
        select: { email: true, emailVerifiedAt: true, emailIdentityChangedAt: true }
      }) : null;
      return { profile, existingAccount };
    }, { readOnly: true });

    const binding = ["quick-check", schoolId, studentNumber, email];
    if (identity.existingAccount?.emailIdentityChangedAt) {
      binding.push(identity.existingAccount.emailIdentityChangedAt.toISOString());
    }
    const allowedEmail = identity.existingAccount
      ? (identity.existingAccount.emailVerifiedAt ? identity.existingAccount.email : null)
      : identity.profile?.email;
    const matches = allowedEmail?.toLowerCase() === email;

    let id = opaqueChallengeId();
    if (identity.profile && matches) {
      try {
        id = await issueEmailChallenge(binding, email);
      } catch {
        return NextResponse.json({ error: "Email verification is temporarily unavailable." }, { status: 503 });
      }
    }
    // Keep the response shape identical for registered and unregistered
    // identifiers so this endpoint does not reveal roster membership.
    return NextResponse.json({ challengeId: id }, { status: 202, headers: { "Cache-Control": "no-store" } });
  }

  const verified = await withPublicStudentQuickCheckContextTransaction(scope, async tx => {
    const removed = await tx.studentSchoolRemoval.findFirst({
      where: { schoolId, studentNumber, restoredAt: null },
      select: { id: true }
    });
    const profile = removed ? null : await tx.studentDirectory.findUnique({
      where: { schoolId_studentNumber: { schoolId, studentNumber } },
      select: { studentNumber: true, email: true, fullName: true }
    });
    const existingAccount = profile ? await tx.user.findFirst({
      where: { schoolId, role: "STUDENT", studentNumber: profile.studentNumber },
      select: { email: true, emailVerifiedAt: true, emailIdentityChangedAt: true }
    }) : null;

    const binding = ["quick-check", schoolId, studentNumber, email];
    if (existingAccount?.emailIdentityChangedAt) {
      binding.push(existingAccount.emailIdentityChangedAt.toISOString());
    }
    const allowedEmail = existingAccount
      ? (existingAccount.emailVerifiedAt ? existingAccount.email : null)
      : profile?.email;
    const matches = allowedEmail?.toLowerCase() === email;
    if (!profile || !matches) return { accepted: false as const };

    const challengeAccepted = await withPublicEmailChallengeContextInTransaction(
      tx,
      { id: challengeId, bindingHash: emailChallengeBindingHash(binding) },
      challengeTx => consumeEmailChallenge(challengeTx, binding, challengeId, code)
    );
    if (!challengeAccepted) return { accepted: false as const };

    // The OTP is consumed and the current directory/account identity is checked
    // in the same transaction as the grade read, preventing a gap between
    // successful verification and a later unscoped enrollment query.
    const enrollments = await tx.enrollment.findMany({
      where: { studentNumber: profile.studentNumber, subject: { schoolId, isPublished: true } },
      include: { subject: { include: {
        teacher: { select: { fullName: true } }, gradeBands: true,
        categories: { orderBy: { sortOrder: "asc" }, include: { assessments: { orderBy: { createdAt: "asc" }, include: { scores: { where: { enrollment: { studentNumber: profile.studentNumber } }, select: { enrollmentId: true, points: true, remark: true } } } } } }
      } } },
      orderBy: [{ subject: { academicYear: "desc" } }, { subject: { code: "asc" } }]
    });

    return {
      accepted: true as const,
      profileFullName: profile.fullName,
      accountExists: !!existingAccount,
      enrollments
    };
  });

  if (!verified.accepted) {
    return NextResponse.json({ error: "The verification code is invalid, expired, or already used." }, { status: 400 });
  }

  const grades = verified.enrollments.map(enrollment => {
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
    const percent = gradeBreakdown.totalPercent;
    const equivalent = equivalentFromBands(gradeBreakdown.rawTotalPercent, subject.gradeBands);
    const pathFor = (categoryId: string): string => {
      const names: string[] = [];
      let current = gradingCategories.find(category => category.id === categoryId);
      while (current) {
        names.unshift(current.name);
        current = current.parentId ? gradingCategories.find(category => category.id === current?.parentId) : undefined;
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
      percent,
      finalGrade: enrollment.finalGradeOverride ?? equivalent.finalGrade,
      remarks: enrollment.remarks || equivalent.remarks,
      categories: gradingCategories.filter(category => !gradingCategories.some(child => child.parentId === category.id)).map(category => {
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
        return { name: pathFor(category.id), weight: category.weight, percent: calculateCategoryPercent(gradeCategory) };
      })
    };
  });

  return NextResponse.json({
    student: { fullName: verified.profileFullName },
    accountExists: verified.accountExists,
    schoolId,
    grades
  }, { headers: { "Cache-Control": "no-store" } });
}
