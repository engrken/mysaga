import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { checkAuthThrottle } from "@/lib/rate-limit";
import { consumeEmailChallenge, emailChallengeBindingHash, emailVerificationFields, issueEmailChallenge, opaqueChallengeId } from "@/lib/email-verification";
import { emailDeliveryConfigured } from "@/lib/mailer";
import { calculateCategoryPercent, calculateGradeBreakdown, equivalentFromBands } from "@/lib/grades";
import { readPublicQuickCheckIdentitySnapshot, withPublicQuickCheckContextInTransaction } from "@/lib/tenant-context";
import { InvalidRequestBodyError, readJsonBodyLimited, RequestBodyTooLargeError } from "@/lib/request-body";

const QUICK_CHECK_BODY_LIMIT = 4 * 1024;

const schema = z.object({
  schoolId: z.string().trim().min(1).max(255),
  studentNumber: z.string().trim().min(4).max(40),
  email: z.string().trim().email().max(200),
  ...emailVerificationFields
});

export async function POST(request: Request) {
  let body: unknown;
  try {
    body = await readJsonBodyLimited(request, QUICK_CHECK_BODY_LIMIT);
  } catch (cause) {
    const tooLarge = cause instanceof RequestBodyTooLargeError;
    if (!tooLarge && !(cause instanceof InvalidRequestBodyError)) throw cause;
    return NextResponse.json(
      { error: tooLarge ? "The Quick Check request is too large." : "Enter a valid student ID and email address." },
      { status: tooLarge ? 413 : 400, headers: { "Cache-Control": "no-store" } }
    );
  }
  const parsed = schema.safeParse(body);
  if (!parsed.success) return NextResponse.json({ error: "Enter a valid student ID and email address." }, { status: 400 });
  const schoolId = parsed.data.schoolId;
  const studentNumber = parsed.data.studentNumber.toUpperCase();
  const email = parsed.data.email.toLowerCase();
  const { challengeId, code } = parsed.data;
  if (Boolean(challengeId) !== Boolean(code)) return NextResponse.json({ error: "Request a code and enter all six digits." }, { status: 400 });
  const phase = challengeId ? "verify" : "send";
  const throttle = await checkAuthThrottle(request, `quick-check:${phase}:${schoolId}:${studentNumber}:${email}`, challengeId ? 8 : 4, undefined, "identity");
  const networkThrottle = await checkAuthThrottle(request, `quick-check:${phase}:network`, 25);
  if (!throttle.allowed || !networkThrottle.allowed) return NextResponse.json({ error: "Too many quick-check attempts. Try again in 15 minutes." }, { status: 429 });

  const { removed, profile, existingAccount } = await readPublicQuickCheckIdentitySnapshot(schoolId, studentNumber);
  const binding = ["quick-check", schoolId, studentNumber, email];
  if (existingAccount?.emailIdentityChangedAt) binding.push(existingAccount.emailIdentityChangedAt.toISOString());
  const allowedEmail = existingAccount
    ? (existingAccount.emailVerifiedAt ? existingAccount.email : null)
    : profile?.email;
  const matches = allowedEmail?.toLowerCase() === email;
  if (!challengeId || !code) {
    if (!emailDeliveryConfigured()) return NextResponse.json({ error: "Email verification is temporarily unavailable." }, { status: 503 });
    let id = opaqueChallengeId();
    if (matches) {
      try { id = await issueEmailChallenge(binding, email); }
      catch { return NextResponse.json({ error: "Email verification is temporarily unavailable." }, { status: 503 }); }
    }
    return NextResponse.json({ challengeId: id }, { status: 202, headers: { "Cache-Control": "no-store" } });
  }
  if (!profile || !matches) {
    return NextResponse.json({ error: "The verification code is invalid, expired, or already used." }, { status: 400 });
  }
  const bindingHash = emailChallengeBindingHash(binding);
  const verification = await prisma.$transaction(async tx => {
    const accepted = await consumeEmailChallenge(tx, binding, challengeId!, code!);
    if (!accepted) return { accepted: false as const, enrollments: [] };

    const enrollments = await withPublicQuickCheckContextInTransaction(
      tx,
      {
        schoolId,
        studentNumber: profile.studentNumber,
        challengeId: challengeId!,
        bindingHash
      },
      scopedTx => scopedTx.enrollment.findMany({
        where: { studentNumber: profile.studentNumber, subject: { schoolId, isPublished: true } },
        include: { subject: { include: {
          teacher: { select: { fullName: true } }, gradeBands: true,
          categories: { orderBy: { sortOrder: "asc" }, include: { assessments: { orderBy: { createdAt: "asc" }, include: { scores: { where: { enrollment: { studentNumber: profile.studentNumber } }, select: { enrollmentId: true, points: true, remark: true } } } } } }
        } } },
        orderBy: [{ subject: { academicYear: "desc" } }, { subject: { code: "asc" } }]
      })
    );
    return { accepted: true as const, enrollments };
  });
  if (!verification.accepted) {
    return NextResponse.json({ error: "The verification code is invalid, expired, or already used." }, { status: 400 });
  }
  const enrollments = verification.enrollments;

  const grades = enrollments.map(enrollment => {
    const { subject } = enrollment;
    const gradingCategories = subject.categories;
    const categories = gradingCategories.map(category => ({ id: category.id, parentId: category.parentId, weight: category.weight, conversionBase: category.conversionBase, assessments: category.assessments.map(item => ({ title: item.title, dueDate: item.dueDate, maxScore: item.maxScore, weight: item.weight, scores: item.scores.filter(score => score.enrollmentId === enrollment.id) })) }));
    const gradeBreakdown = calculateGradeBreakdown(categories);
    const percent = gradeBreakdown.totalPercent;
    const equivalent = equivalentFromBands(gradeBreakdown.rawTotalPercent, subject.gradeBands);
    const pathFor = (categoryId: string): string => {
      const names: string[] = []; let current = gradingCategories.find(category => category.id === categoryId);
      while (current) { names.unshift(current.name); current = current.parentId ? gradingCategories.find(category => category.id === current?.parentId) : undefined; }
      return names.join(" / ");
    };
    return {
      id: enrollment.id, code: subject.code, title: subject.title, term: subject.term, academicYear: subject.academicYear,
      teacher: subject.teacher.fullName, status: subject.gradeStatus, submittedAt: subject.submittedAt, verifiedAt: subject.verifiedAt,
      percent, finalGrade: enrollment.finalGradeOverride ?? equivalent.finalGrade, remarks: enrollment.remarks || equivalent.remarks,
      categories: gradingCategories.filter(category => !gradingCategories.some(child => child.parentId === category.id)).map(category => {
        const base = category.parentId ? gradingCategories.find(parent => parent.id === category.parentId)?.conversionBase : category.conversionBase;
        const gradeCategory = { conversionBase: base ?? 50, assessments: category.assessments.map(item => ({ title: item.title, dueDate: item.dueDate, maxScore: item.maxScore, weight: item.weight, scores: item.scores.filter(score => score.enrollmentId === enrollment.id) })) };
        const weight = category.weight;
        return { name: pathFor(category.id), weight, percent: calculateCategoryPercent(gradeCategory) };
      })
    };
  });
  return NextResponse.json({ student: { fullName: profile.fullName }, accountExists: !!existingAccount, schoolId, grades }, { headers: { "Cache-Control": "no-store" } });
}
