import { NextResponse } from "next/server";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { requireRole } from "@/lib/auth";
import { Prisma } from "@/generated/prisma/client";
import { readJsonBodyLimited, RequestBodyTooLargeError } from "@/lib/request-body";
import { isCrossOriginMutation } from "@/lib/request-origin";
import {
  SchoolPrincipalContextError,
  withSchoolPrincipalContextTransaction
} from "@/lib/tenant-context";

type Context = { params: Promise<{ subjectId: string }> };
const MAX_SCORE_IMPORT_BYTES = 2 * 1024 * 1024;
const batchSchema = z.object({
  scores: z.array(z.object({
    enrollmentId: z.string().min(1),
    assessmentId: z.string().min(1),
    points: z.number().finite().min(0).nullable(),
    remark: z.enum(["EXCUSED", "ABSENT", "DID_NOT_SUBMIT", "PRESENT"]).nullable()
  })).min(1).max(5000),
  source: z.enum(["workbook"]).optional()
});

type BatchResult = { ok: true } | { error: string; status: number };

export async function POST(request: Request, context: Context) {
  if (isCrossOriginMutation(request)) {
    return NextResponse.json({ error: "Cross-origin request rejected." }, { status: 403 });
  }
  const teacher = await requireRole("TEACHER");
  if (!teacher) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const { subjectId } = await context.params;

  let body: unknown;
  try {
    body = await readJsonBodyLimited(request, MAX_SCORE_IMPORT_BYTES);
  } catch (cause) {
    const tooLarge = cause instanceof RequestBodyTooLargeError;
    return NextResponse.json(
      { error: tooLarge ? "The score batch exceeds the 2 MB request limit." : "The score batch is invalid or exceeds the 5,000-cell limit." },
      { status: tooLarge ? 413 : 400 }
    );
  }
  const parsed = batchSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "The score batch is invalid or exceeds the 5,000-cell limit." }, { status: 400 });
  }

  const seen = new Set<string>();
  for (const entry of parsed.data.scores) {
    const key = `${entry.enrollmentId}:${entry.assessmentId}`;
    if (seen.has(key)) {
      return NextResponse.json({ error: "The file contains duplicate student and assessment cells." }, { status: 400 });
    }
    seen.add(key);
  }

  try {
    const result: BatchResult = await withSchoolPrincipalContextTransaction({
      id: teacher.id,
      schoolId: teacher.schoolId,
      role: "TEACHER",
      sessionVersion: teacher.sessionVersion,
      isDemo: teacher.isDemo
    }, async tx => {
      // Lock first so ownership and grade-state checks cannot become stale
      // between preflight and the batch writes.
      await tx.$queryRaw`SELECT id FROM "Subject" WHERE id = ${subjectId} AND "teacherId" = ${teacher.id} AND "schoolId" = ${teacher.schoolId} FOR UPDATE`;
      const subject = await tx.subject.findFirst({
        where: { id: subjectId, teacherId: teacher.id, schoolId: teacher.schoolId },
        select: {
          id: true,
          gradeStatus: true,
          enrollments: { select: { id: true } },
          assessments: {
            select: { id: true, maxScore: true, title: true, activity: { select: { id: true } } }
          }
        }
      });
      if (!subject) return { error: "Class not found.", status: 404 };
      if (subject.gradeStatus !== "DRAFT") {
        return { error: "Recall this submitted grade record to Draft before changing scores.", status: 409 };
      }

      const enrollmentIds = new Set(subject.enrollments.map(item => item.id));
      const assessmentById = new Map(subject.assessments.map(item => [item.id, item]));
      for (const entry of parsed.data.scores) {
        const assessment = assessmentById.get(entry.assessmentId);
        if (!enrollmentIds.has(entry.enrollmentId) || !assessment) {
          return {
            error: "A student or assessment in this batch does not belong to this class. Refresh the file and preview it again.",
            status: 400
          };
        }
        if (assessment.activity) return { error: "Grade linked activities from the Activities tab.", status: 400 };
        if (assessment.title.toLocaleLowerCase().startsWith("attendance ·")) {
          return { error: "Bulk score import does not change attendance records. Use the Attendance tab.", status: 400 };
        }
        if (entry.points !== null && entry.points > assessment.maxScore) {
          return { error: `A score exceeds the maximum of ${assessment.maxScore} for ${assessment.title}.`, status: 400 };
        }
        if (entry.remark && entry.points !== null) {
          return { error: "Each imported cell must contain either a score or a status, not both.", status: 400 };
        }
      }

      // A single parameterized SQL upsert per chunk avoids a Prisma upsert per
      // imported cell while retaining a bounded SQL statement size.
      for (let offset = 0; offset < parsed.data.scores.length; offset += 500) {
        const chunk = parsed.data.scores.slice(offset, offset + 500);
        const values = chunk.map(entry =>
          Prisma.sql`(${randomUUID()}, ${entry.enrollmentId}, ${entry.assessmentId}, ${entry.points}, ${entry.remark}, CURRENT_TIMESTAMP)`
        );
        await tx.$executeRaw(Prisma.sql`
          INSERT INTO "Score" ("id", "enrollmentId", "assessmentId", "points", "remark", "updatedAt")
          VALUES ${Prisma.join(values)}
          ON CONFLICT ("enrollmentId", "assessmentId") DO UPDATE SET
            "points" = EXCLUDED."points",
            "remark" = EXCLUDED."remark",
            "updatedAt" = CURRENT_TIMESTAMP
        `);
      }
      if (parsed.data.source === "workbook") {
        await tx.auditEvent.createMany({
          data: parsed.data.scores.map(score => ({
            actorId: teacher.id,
            entity: "score",
            entityId: `${score.enrollmentId}:${score.assessmentId}`,
            action: score.remark ? `updated item status ${score.remark}` : "updated score"
          }))
        });
      } else {
        await tx.auditEvent.create({
          data: {
            actorId: teacher.id,
            action: `bulk imported ${parsed.data.scores.length} score cell(s)`,
            entity: "subject",
            entityId: subjectId
          }
        });
      }
      return { ok: true };
    });

    if ("error" in result) return NextResponse.json({ error: result.error }, { status: result.status });
  } catch (error) {
    if (error instanceof SchoolPrincipalContextError) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    console.error("Bulk score import failed", error);
    return NextResponse.json(
      { error: "The score batch could not be saved. No changes were kept; retry the import, or split a very large file into smaller batches." },
      { status: 500 }
    );
  }
  return NextResponse.json({ ok: true, updated: parsed.data.scores.length });
}
