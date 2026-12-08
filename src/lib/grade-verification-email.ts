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

type NotificationInput = {
  subjectId: string;
  teacherId: string;
  schoolId: string;
  actorId: string;
  enrollmentIds?: string[];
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

async function loadVerifiedGradeEmailContext(input: Pick<NotificationInput, "subjectId" | "teacherId" | "schoolId">) {
  const subject = await prisma.subject.findFirst({
    where: { id: input.subjectId, teacherId: input.teacherId, schoolId: input.schoolId, gradeStatus: "VERIFIED" },
    select: {
      id: true,
      verifiedAt: true,
      enrollments: { orderBy: { studentName: "asc" }, select: { id: true, studentName: true, studentNumber: true } }
    }
  });
  if (!subject?.verifiedAt) throw new Error("Verified class not found.");

  // Backfill an outbox for older verified classes when the teacher opens the recipient selector.
  await prisma.gradeVerificationEmailDelivery.createMany({
    data: subject.enrollments.map(enrollment => ({
      subjectId: subject.id,
      enrollmentId: enrollment.id,
      verificationAt: subject.verifiedAt!
    })),
    skipDuplicates: true
  });

  const deliveries = await prisma.gradeVerificationEmailDelivery.findMany({
    where: { subjectId: subject.id, verificationAt: subject.verifiedAt! },
    include: { enrollment: { select: { studentName: true, studentNumber: true } } },
    orderBy: { createdAt: "asc" }
  });

  const studentNumbers = [...new Set(deliveries.map(item => item.enrollment.studentNumber).filter((value): value is string => !!value))];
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
  const emailByEnrollment = new Map(deliveries.map(delivery => {
    const number = delivery.enrollment.studentNumber;
    const account = number ? accountByNumber.get(number) : undefined;
    const rawEmail = account
      ? (account.emailVerifiedAt ? account.email : null)
      : number ? directoryEmailByNumber.get(number) : null;
    return [delivery.enrollmentId, rawEmail?.trim() || null] as const;
  }));

  return { subject, deliveries, emailByEnrollment };
}

export async function getVerifiedGradeEmailRecipients(input: Pick<NotificationInput, "subjectId" | "teacherId" | "schoolId">) {
  const { subject, deliveries, emailByEnrollment } = await loadVerifiedGradeEmailContext(input);
  const deliveryByEnrollment = new Map(deliveries.map(delivery => [delivery.enrollmentId, delivery]));
  return {
    configured: emailDeliveryConfigured(),
    recipients: subject.enrollments.map(enrollment => {
      const delivery = deliveryByEnrollment.get(enrollment.id);
      return {
        enrollmentId: enrollment.id,
        studentName: enrollment.studentName,
        studentNumber: enrollment.studentNumber,
        status: delivery?.status ?? "PENDING",
        sentAt: delivery?.sentAt?.toISOString() ?? null,
        eligible: Boolean(emailByEnrollment.get(enrollment.id))
      };
    })
  };
}

export async function emailVerifiedGradeNotifications(input: NotificationInput): Promise<NotifyResult> {
  const { subject, deliveries: allDeliveries, emailByEnrollment } = await loadVerifiedGradeEmailContext(input);
  const selectedIds = input.enrollmentIds ? new Set(input.enrollmentIds) : null;
  const deliveries = selectedIds
    ? allDeliveries.filter(delivery => selectedIds.has(delivery.enrollmentId))
    : allDeliveries;

  if (!emailDeliveryConfigured()) {
    const pending = allDeliveries.filter(item => ["PENDING", "FAILED", "SENDING"].includes(item.status)).length;
    return { sent: 0, skipped: 0, failed: 0, pending, failures: [], configured: false };
  }

  const portalUrl = studentPortalUrl();
  let sent = 0;
  let skipped = 0;
  let failed = 0;
  const failures: string[] = [];
  const staleBefore = new Date(Date.now() - 10 * 60 * 1000);

  // Small bounded batches avoid serially holding the request open or creating an SMTP burst.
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

      const to = emailByEnrollment.get(delivery.enrollmentId)?.trim();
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
        failures.push(delivery.enrollment.studentNumber || delivery.enrollment.studentName);
      }
    }));
  }

  const pending = await prisma.gradeVerificationEmailDelivery.count({
    where: { subjectId: subject.id, verificationAt: subject.verifiedAt!, status: { in: ["PENDING", "SENDING", "FAILED"] } }
  });
  await prisma.auditEvent.create({
    data: {
      actorId: input.actorId,
      action: `${selectedIds ? "manually selected " : ""}grade verification email notices: sent ${sent}; skipped ${skipped}; failed ${failed}; pending ${pending}`,
      entity: "subject",
      entityId: subject.id
    }
  });
  return { sent, skipped, failed, pending, failures, configured: true };
}
