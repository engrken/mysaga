import { prisma } from "@/lib/prisma";
import { emailDeliveryConfigured, sendPortalEmail } from "@/lib/mailer";

type NotifyResult = { sent: number; skipped: number; failed: number; failures: string[]; configured: boolean };

export async function emailVerifiedGradeNotifications(input: {
  subjectId: string;
  teacherId: string;
  schoolId: string;
  actorId: string;
}): Promise<NotifyResult> {
  const subject = await prisma.subject.findFirst({
    where: { id: input.subjectId, teacherId: input.teacherId, schoolId: input.schoolId, gradeStatus: "VERIFIED" },
    select: {
      id: true, code: true, title: true, term: true, academicYear: true,
      enrollments: { orderBy: { studentName: "asc" }, select: { studentName: true, studentNumber: true } }
    }
  });
  if (!subject) throw new Error("Verified class not found.");
  if (!emailDeliveryConfigured()) return { sent: 0, skipped: subject.enrollments.length, failed: 0, failures: [], configured: false };

  const studentNumbers = subject.enrollments.map(item => item.studentNumber).filter((value): value is string => !!value);
  const [directory, accounts] = await Promise.all([
    prisma.studentDirectory.findMany({
      where: { schoolId: input.schoolId, studentNumber: { in: studentNumbers } },
      select: { studentNumber: true, email: true }
    }),
    prisma.user.findMany({
      where: { schoolId: input.schoolId, role: "STUDENT", studentNumber: { in: studentNumbers } },
      select: { studentNumber: true, email: true, emailVerifiedAt: true }
    })
  ]);
  const directoryEmailByNumber = new Map(directory.map(item => [item.studentNumber, item.email]));
  const accountByNumber = new Map(accounts.map(item => [item.studentNumber, item]));
  const baseUrl = (process.env.APP_URL || process.env.NEXT_PUBLIC_APP_URL || (process.env.VERCEL_URL ? `https://${process.env.VERCEL_URL}` : "https://mysaga.vercel.app")).replace(/\/$/, "");
  const portalUrl = `${baseUrl}/dashboard`;
  let sent = 0;
  let skipped = 0;
  const failures: string[] = [];

  for (const enrollment of subject.enrollments) {
    const number = enrollment.studentNumber;
    const account = number ? accountByNumber.get(number) : undefined;
    const to = account ? (account.emailVerifiedAt ? account.email : null) : number ? directoryEmailByNumber.get(number) : null;
    if (!to) { skipped++; continue; }
    const text = [
      `Hello ${enrollment.studentName},`,
      "",
      `Your grades for ${subject.code}: ${subject.title} (${subject.term}, ${subject.academicYear}) have been verified and submitted to the Registrar.`,
      "",
      "You can sign in to the SAGA Portal to view your academic records:",
      portalUrl,
      "",
      "This is an automated notification from SAGA. Please contact your school if you have questions."
    ].join("\n");
    try {
      await sendPortalEmail({
        to,
        subject: `SAGA notice: grades verified for ${subject.code}`,
        text
      });
      sent++;
    } catch {
      failures.push(number || enrollment.studentName);
    }
  }

  await prisma.auditEvent.create({
    data: {
      actorId: input.actorId,
      action: `sent grade-verification notices to ${sent} student(s); skipped ${skipped}; failed ${failures.length}`,
      entity: "subject",
      entityId: subject.id
    }
  });
  return { sent, skipped, failed: failures.length, failures, configured: true };
}
