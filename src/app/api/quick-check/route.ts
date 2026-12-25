import { NextResponse } from "next/server";
import { z } from "zod";

import { checkAuthThrottle } from "@/lib/rate-limit";
import { consumeEmailChallenge, emailChallengeBindingHash, emailVerificationFields, issueEmailChallenge, opaqueChallengeId } from "@/lib/email-verification";
import { findPublicQuickCheckCandidate, withPublicEmailChallengeContextInTransaction, withPublicStudentIdentityContextTransaction } from "@/lib/tenant-context";
import { emailDeliveryConfigured } from "@/lib/mailer";
import { calculateCategoryPercent, calculateGradeBreakdown, equivalentFromBands } from "@/lib/grades";

const schema = z.object({
  schoolId: z.string().min(1),
  studentNumber: z.string().trim().min(4).max(40),
  email: z.string().trim().email().max(200),
  ...emailVerificationFields
});

export async function POST(request: Request) {
  const parsed = schema.safeParse(await request.json().catch(() => null));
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

  const candidate = await findPublicQuickCheckCandidate({ schoolId, studentNumber, email });
  const profile = candidate.profile;
  const existingAccount = candidate.existingAccount;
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
  if (!profile || !matches || candidate.removed) {
    return NextResponse.json({ error: "The verification code is invalid, expired, or already used." }, { status: 400 });
  }

  const originalBindingHash = emailChallengeBindingHash(binding);
  const verified = await withPublicStudentIdentityContextTransaction({
    schoolId,
    studentNumber,
    email,
    purpose: "quick-check"
  }, async tx => withPublicEmailChallengeContextInTransaction(
    tx,
    { id: challengeId, bindingHash: originalBindingHash },
    async challengeTx => {
      const removedAtVerification = await tx.studentSchoolRemoval.findFirst({
        where: { schoolId, studentNumber, restoredAt: null },
        select: { id: true }
      });
      if (removedAtVerification) return null;

      const currentProfile = await tx.studentDirectory.findUnique({
        where: { schoolId_studentNumber: { schoolId, studentNumber } }
      });
      if (!currentProfile) return null;
      const currentAccount = await tx.user.findFirst({
        where: { schoolId, role: "STUDENT", studentNumber: currentProfile.studentNumber },
        select: { email: true, emailVerifiedAt: true, emailIdentityChangedAt: true }
      });
      const currentBinding = ["quick-check", schoolId, studentNumber, email];
      if (currentAccount?.emailIdentityChangedAt) currentBinding.push(currentAccount.emailIdentityChangedAt.toISOString());
      const currentAllowedEmail = currentAccount
        ? (currentAccount.emailVerifiedAt ? currentAccount.email : null)
        : currentProfile.email;
      if (currentAllowedEmail?.toLowerCase() !== email) return null;
      if (!(await consumeEmailChallenge(challengeTx, currentBinding, challengeId, code))) return null;

      const enrollments = await tx.enrollment.findMany({
        where: { studentNumber: currentProfile.studentNumber, subject: { schoolId, isPublished: true } },
        include: { subject: { include: {
          teacher: { select: { fullName: true } }, gradeBands: true,
          categories: { orderBy: { sortOrder: "asc" }, include: { assessments: { orderBy: { createdAt: "asc" }, include: { scores: { where: { enrollment: { studentNumber: currentProfile.studentNumber } }, select: { enrollmentId: true, points: true, remark: true } } } } } }
        } } },
        orderBy: [{ subject: { academicYear: "desc" } }, { subject: { code: "asc" } }]
      });
      return { profile: currentProfile, existingAccount: currentAccount, enrollments };
    }
  ));
  if (!verified) {
    return NextResponse.json({ error: "The verification code is invalid, expired, or already used." }, { status: 400 });
  }
  const { profile: verifiedProfile, existingAccount: verifiedAccount, enrollments } = verified;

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
  return NextResponse.json({ student: { fullName: verifiedProfile.fullName }, accountExists: !!verifiedAccount, schoolId, grades }, { headers: { "Cache-Control": "no-store" } });
}
