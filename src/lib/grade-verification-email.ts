import { prisma } from "@/lib/prisma";
import { emailDeliveryConfigured, sendPortalEmail } from "@/lib/mailer";

type NotifyResult = {
  sent: number;
  skipped: number;
  failed: number;
  pending: number;
  failures: string[];
  configured: boolean;
};

function studentPortalUrl() {
  const configured = process.env.NEXT_PUBLIC_APP_URL || process.env.APP_URL;
  try {
    const parsed = new URL(configured || "https://sagaportal.online");
    if (parsed.protocol !== "https:" || parsed.username || parsed.password) throw new Error("Invalid portal URL");
    return new URL("/dashboard", parsed.origin).toString();
  } catch {
    return "https://sagaportal.online/dashboard";
  }
}

export async function emailVerifiedGradeNotifications(input: {
  subjectId: string;
  teacherId: string;
  schoolId: string;
  actorId: string;
}): Promise<NotifyResult> {
  const subject = await prisma.subject.findFirst({
    where: { id: input.subjectId, teacherId: input.teacherId, schoolId: input.schoolId, gradeStatus: "VERIFIED" },
    select: {
      id: true,
      verifiedAt: true,
      enrollments: { orderBy: { studentName: "asc" }, select: { id: true, studentName: true, studentNumber: true } }
    }
  });
  if (!subject?.verifiedAt) throw new Error("Verified class not found.");

  // Backfill an outbox for older verified classes when the teacher uses Retry.
  await prisma.gradeVerificationEmailDelivery.createMany({
    data: subject.enrollments.map(enrollment => ({
      subjectId: subject.id,
      enrollmentId: enrollment.id,
      verificationAt: subject.verifiedAt!
    })),
    skipDuplicates: true
  });

  const deliveries = await prisma.gradeVerificationEmailDelivery.findMany({
    where: { subjectId: subject.id, verificationAt: subject.verifiedAt },
    include: { enrollment: { select: { studentName: true, studentNumber: true } } },
    orderBy: { createdAt: "asc" }
  });
  if (!emailDeliveryConfigured()) {
    const pending = deliveries.filter(item => ["PENDING", "FAILED", "SENDING"].includes(item.status)).length;
    return { sent: 0, skipped: 0, failed: 0, pending, failures: [], configured: false };
  }

  const studentNumbers = [...new Set(deliveries.map(item => item.enrollment.studentNumber).filter((value): value is string => !!value))];
  const [directory, accounts] = await Promise.all([
    studentNumbers.length ? prisma.studentDirectory.findMany({
      where: { schoolId: input.schoolId, studentNumber: { in: studentNumbers } },
      select: { studentNumber: true, email: true }
    }) : Promise.resolve([]),
    studentNumbers.length ? prisma.user.findMany({
      where: { schoolId: input.schoolId, role: "STUDENT", studentNumber: { in: studentNumbers } },
      select: { studentNumber: true, email: true, emailVerifiedAt: true }
    }) : Promise.resolve([])
  ]);
  const directoryEmailByNumber = new Map(directory.map(item => [item.studentNumber, item.email]));
  const accountByNumber = new Map(accounts.map(item => [item.studentNumber, item]));
  const portalUrl = studentPortalUrl();
  let sent = 0;
  let skipped = 0;
  let failed = 0;
  const failures: string[] = [];
  const staleBefore = new Date(Date.now() - 10 * 60 * 1000);

  // Small bounded batches avoid serially holding the verification request open
  // while also avoiding an unbounded SMTP connection burst.
  for (let offset = 0; offset < deliveries.length; offset += 5) {
    const batch = deliveries.slice(offset, offset + 5);
    await Promise.all(batch.map(async delivery => {
      const claimed = await prisma.gradeVerificationEmailDelivery.updateMany({
        where: {
          id: delivery.id,
          OR: [
            { status: { in: ["PENDING", "FAILED", "SKIPPED"] } },
            { status: "SENDING", lastAttemptAt: { lt: staleBefore } }
          ]
        },
        data: { status: "SENDING", attempts: { increment: 1 }, lastAttemptAt: new Date(), lastError: null }
      });
      if (!claimed.count) return;

      const number = delivery.enrollment.studentNumber;
      const account = number ? accountByNumber.get(number) : undefined;
      const rawEmail = account
        ? (account.emailVerifiedAt ? account.email : null)
        : number ? directoryEmailByNumber.get(number) : null;
      const to = rawEmail?.trim();
      if (!to) {
        await prisma.gradeVerificationEmailDelivery.update({
          where: { id: delivery.id },
          data: { status: "SKIPPED", lastError: "No eligible student email address is available." }
        });
        skipped++;
        return;
      }

      try {
        await sendPortalEmail({
          to,
          subject: "SAGA: Grade verification notice",
          text: [
            `Hello ${delivery.enrollment.studentName},`,
            "",
            "Your grades have been verified and submitted to the Registrar.",
            "",
            "Sign in to the SAGA Portal to view your academic records:",
            portalUrl,
            "",
            "This is an automated notification from SAGA."
          ].join("\n")
        });
        await prisma.gradeVerificationEmailDelivery.update({
          where: { id: delivery.id },
          data: { status: "SENT", sentAt: new Date(), lastError: null }
        });
        sent++;
      } catch {
        await prisma.gradeVerificationEmailDelivery.update({
          where: { id: delivery.id },
          data: { status: "FAILED", lastError: "SMTP delivery failed. Retry is available." }
        });
        failed++;
        failures.push(number || delivery.enrollment.studentName);
      }
    }));
  }

  const pending = await prisma.gradeVerificationEmailDelivery.count({
    where: { subjectId: subject.id, verificationAt: subject.verifiedAt, status: { in: ["PENDING", "SENDING", "FAILED"] } }
  });
  await prisma.auditEvent.create({
    data: {
      actorId: input.actorId,
      action: `grade verification email notices: sent ${sent}; skipped ${skipped}; failed ${failed}; pending ${pending}`,
      entity: "subject",
      entityId: subject.id
    }
  });
  return { sent, skipped, failed, pending, failures, configured: true };
}
