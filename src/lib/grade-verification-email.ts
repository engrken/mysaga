import { withSchoolPrincipalContextTransaction } from "@/lib/tenant-context";
import { emailDeliveryConfigured, sendPortalEmail } from "@/lib/mailer";
import { portalAppUrl } from "@/lib/portal-links";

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
  isDemo: boolean;
};

type ContextInput = Pick<NotificationInput, "subjectId" | "teacherId" | "schoolId" | "isDemo">;

export class GradeVerificationEmailError extends Error {
  constructor(message: string, readonly statusCode: number) {
    super(message);
    this.name = "GradeVerificationEmailError";
  }
}

function principal(input: Pick<NotificationInput, "teacherId" | "schoolId" | "isDemo">) {
  return {
    id: input.teacherId,
    schoolId: input.schoolId,
    role: "TEACHER" as const,
    isDemo: input.isDemo
  };
}

function studentPortalUrl() {
  return portalAppUrl("/dashboard").toString();
}

async function loadVerifiedGradeEmailContext(input: ContextInput) {
  return withSchoolPrincipalContextTransaction(principal(input), async tx => {
    const subject = await tx.subject.findFirst({
      where: { id: input.subjectId, teacherId: input.teacherId, schoolId: input.schoolId },
      select: {
        id: true,
        gradeStatus: true,
        verifiedAt: true,
        enrollments: {
          orderBy: { studentName: "asc" },
          select: { id: true, studentName: true, studentNumber: true }
        }
      }
    });
    if (!subject) throw new GradeVerificationEmailError("Class not found.", 404);
    if (subject.gradeStatus !== "VERIFIED" || !subject.verifiedAt) {
      throw new GradeVerificationEmailError("Student notices are available only after the teacher finalizes the class.", 409);
    }

    // Backfill an outbox for older verified classes when the teacher opens the recipient selector.
    await tx.gradeVerificationEmailDelivery.createMany({
      data: subject.enrollments.map(enrollment => ({
        subjectId: subject.id,
        enrollmentId: enrollment.id,
        verificationAt: subject.verifiedAt!
      })),
      skipDuplicates: true
    });

    const deliveries = await tx.gradeVerificationEmailDelivery.findMany({
      where: { subjectId: subject.id, verificationAt: subject.verifiedAt },
      include: { enrollment: { select: { studentName: true, studentNumber: true } } },
      orderBy: { createdAt: "asc" }
    });

    const studentNumbers = [...new Set(deliveries
      .map(item => item.enrollment.studentNumber)
      .filter((value): value is string => !!value))];
    const [directory, accounts] = await Promise.all([
      studentNumbers.length ? tx.studentDirectory.findMany({
        where: { schoolId: input.schoolId, studentNumber: { in: studentNumbers } },
        select: { studentNumber: true, email: true }
      }) : [],
      studentNumbers.length ? tx.user.findMany({
        where: { schoolId: input.schoolId, role: "STUDENT", studentNumber: { in: studentNumbers } },
        select: { studentNumber: true, email: true, emailVerifiedAt: true }
      }) : []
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
  });
}

export async function getVerifiedGradeEmailRecipients(input: ContextInput) {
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

  if (selectedIds && deliveries.length !== selectedIds.size) {
    throw new GradeVerificationEmailError("One or more selected students are not enrolled in this class.", 400);
  }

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

  // Keep DB transactions short: claim the bounded batch, send SMTP outside the
  // transaction, then record delivery outcomes in a second tenant transaction.
  for (let offset = 0; offset < deliveries.length; offset += 5) {
    const batch = deliveries.slice(offset, offset + 5);
    const claimAt = new Date();
    const claimedIds = await withSchoolPrincipalContextTransaction(principal(input), async tx => {
      const currentSubject = await tx.subject.findFirst({
        where: {
          id: subject.id,
          teacherId: input.teacherId,
          schoolId: input.schoolId,
          gradeStatus: "VERIFIED",
          verifiedAt: subject.verifiedAt
        },
        select: { id: true }
      });
      if (!currentSubject) {
        throw new GradeVerificationEmailError("The class verification state changed. Refresh the recipient list.", 409);
      }

      const claimed = new Set<string>();
      for (const delivery of batch) {
        const result = await tx.gradeVerificationEmailDelivery.updateMany({
          where: {
            id: delivery.id,
            subjectId: subject.id,
            verificationAt: subject.verifiedAt,
            OR: [
              { status: { in: ["PENDING", "FAILED", "SKIPPED"] } },
              { status: "SENDING", lastAttemptAt: { lt: staleBefore } }
            ]
          },
          data: { status: "SENDING", attempts: { increment: 1 }, lastAttemptAt: claimAt, lastError: null }
        });
        if (result.count === 1) claimed.add(delivery.id);
      }
      return claimed;
    });

    const outcomes = await Promise.all(batch.filter(delivery => claimedIds.has(delivery.id)).map(async delivery => {
      const to = emailByEnrollment.get(delivery.enrollmentId)?.trim();
      if (!to) {
        return { delivery, status: "SKIPPED" as const, error: "No eligible student email address is available." };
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
        return { delivery, status: "SENT" as const, error: null };
      } catch {
        return { delivery, status: "FAILED" as const, error: "SMTP delivery failed. Retry is available." };
      }
    }));

    const recorded = await withSchoolPrincipalContextTransaction(principal(input), async tx => {
      let batchSent = 0;
      let batchSkipped = 0;
      let batchFailed = 0;
      const batchFailures: string[] = [];
      for (const outcome of outcomes) {
        const data = outcome.status === "SENT"
          ? { status: "SENT" as const, sentAt: new Date(), lastError: null }
          : { status: outcome.status, lastError: outcome.error };
        const updated = await tx.gradeVerificationEmailDelivery.updateMany({
          where: {
            id: outcome.delivery.id,
            subjectId: subject.id,
            verificationAt: subject.verifiedAt,
            status: "SENDING",
            lastAttemptAt: claimAt
          },
          data
        });
        if (updated.count !== 1) continue;
        if (outcome.status === "SENT") batchSent += 1;
        else if (outcome.status === "SKIPPED") batchSkipped += 1;
        else {
          batchFailed += 1;
          batchFailures.push(outcome.delivery.enrollment.studentNumber || outcome.delivery.enrollment.studentName);
        }
      }
      return { batchSent, batchSkipped, batchFailed, batchFailures };
    });
    sent += recorded.batchSent;
    skipped += recorded.batchSkipped;
    failed += recorded.batchFailed;
    failures.push(...recorded.batchFailures);
  }

  const pending = await withSchoolPrincipalContextTransaction(principal(input), async tx => {
    const remaining = await tx.gradeVerificationEmailDelivery.count({
      where: {
        subjectId: subject.id,
        verificationAt: subject.verifiedAt,
        status: { in: ["PENDING", "SENDING", "FAILED"] }
      }
    });
    await tx.auditEvent.create({
      data: {
        actorId: input.actorId,
        action: `${selectedIds ? "manually selected " : ""}grade verification email notices: sent ${sent}; skipped ${skipped}; failed ${failed}; pending ${remaining}`,
        entity: "subject",
        entityId: subject.id
      }
    });
    return remaining;
  });

  return { sent, skipped, failed, pending, failures, configured: true };
}
