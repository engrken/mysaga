import { prisma } from "@/lib/prisma";
import { studyDailyLimit } from "@/lib/study/flags";
import { studyDayKey } from "@/lib/study/schedule";

export type StudyQuotaKind = "generate" | "explain";

export async function readStudyQuota(studentId: string, kind: StudyQuotaKind, now: Date = new Date()) {
  const limit = studyDailyLimit(kind);
  const row = await prisma.studyUsage.findUnique({
    where: { studentId_day_kind: { studentId, day: studyDayKey(now), kind } },
    select: { count: true }
  });
  const used = row?.count ?? 0;
  return { limit, used, remaining: Math.max(0, limit - used) };
}

/** Atomically takes one unit of today's quota. Call refundStudyQuota if the AI call then fails. */
export async function consumeStudyQuota(studentId: string, kind: StudyQuotaKind, now: Date = new Date()) {
  const limit = studyDailyLimit(kind);
  const day = studyDayKey(now);
  const row = await prisma.studyUsage.upsert({
    where: { studentId_day_kind: { studentId, day, kind } },
    create: { studentId, day, kind, count: 1 },
    update: { count: { increment: 1 } },
    select: { count: true }
  });
  if (row.count > limit) {
    await refundStudyQuota(studentId, kind, now);
    return { allowed: false as const, limit, used: limit, remaining: 0 };
  }
  return { allowed: true as const, limit, used: row.count, remaining: limit - row.count };
}

export async function refundStudyQuota(studentId: string, kind: StudyQuotaKind, now: Date = new Date()) {
  await prisma.studyUsage.updateMany({
    where: { studentId, day: studyDayKey(now), kind, count: { gt: 0 } },
    data: { count: { decrement: 1 } }
  });
}
