import { createHmac } from "node:crypto";
import { NextResponse } from "next/server";
import { z } from "zod";
import { requireRole } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { calculateGradeBreakdown, calculateGradeComponentSummary, normalizeRemark, isDroppedRemark } from "@/lib/grades";

export const runtime = "nodejs";
export const maxDuration = 60;

type Context = { params: Promise<{ subjectId: string }> };
type CategoryLike = {
  id: string;
  parentId: string | null;
  name: string;
  weight: number;
  conversionBase: number;
};

const requestSchema = z.object({
  logoPngBase64: z.string().min(8).max(500_000)
});

const FCU_DEFAULTS = {
  organizationName: "FILAMER CHRISTIAN UNIVERSITY, INC.",
  organizationAddress: "Roxas Avenue, Roxas City, Capiz, Philippines",
  formName: "GRADING SHEETS",
  formNo: "FCU-EOMS-RO-006-F",
  effectivity: "October 1, 2025",
  issuingOffice: "REGISTRAR’S OFFICE",
  revisionNo: "1",
  pageNo: "1",
  eomsTitle: "EDUCATIONAL ORGANIZATION MANAGEMENT SYSTEM",
  isoStandard: "ISO 21001:2025",
  accreditationAffiliations: ["Member: Association of Christian Schools, Colleges and Universities-Accrediting Council, Inc. (ACSCU-ACI)", "Member: Association of Christian Schools, Colleges in Asia (ACUCA)"]
};

function cleanComponentName(name: string) {
  const parts = name.split("/");
  return (parts.length > 1 ? parts[parts.length - 1] : name).trim().toUpperCase();
}
function domainHeaderName(name: string) {
  const clean = cleanComponentName(name);
  if (/^LECTURE\b|^LECT\./i.test(clean)) return "LECT.";
  if (/^LABORATORY\b|^LAB\b|^LAB\./i.test(clean)) return "LAB.";
  return clean;
}
function domainWeightLabel(weight: number) {
  return Number(weight.toFixed(2)).toFixed(2) + "%";
}

function categoryPath(category: CategoryLike, categories: CategoryLike[]) {
  const names = [category.name];
  const visited = new Set([category.id]);
  let parent = categories.find(item => item.id === category.parentId);
  while (parent && !visited.has(parent.id)) {
    names.unshift(parent.name);
    visited.add(parent.id);
    parent = categories.find(item => item.id === parent?.parentId);
  }
  return names.join(" / ");
}

function normalizeSignatureName(value: unknown) {
  return String(value ?? "").trim().replace(/\s+/g, " ").toLocaleUpperCase();
}

function resolveClassId(subject: any) {
  const classId = String(subject.classId ?? "").trim();
  if (!classId || /^migration[_-]\d{4}[_-]/i.test(classId)) return "";
  return classId;
}

function readHeaderConfig(teacher: any) {
  const teacherPosition = String(teacher.positionTitle ?? "").trim().replace(/\s+/g, " ");
  const notedByName = normalizeSignatureName(teacher.notedByName);
  const notedByPosition = String(teacher.notedByPosition ?? "").trim().replace(/\s+/g, " ");
  if (!String(teacher.fullName ?? "").trim() || !teacherPosition || !notedByName || !notedByPosition) {
    return { error: "Complete all signatory details in your Profile Information before exporting." } as const;
  }
  const isFcu = /filamer christian university/i.test(teacher.school.name) || teacher.school.slug.toLocaleLowerCase() === "fcu";
  let saved: Record<string, unknown> = {};
  try {
    const value = JSON.parse(teacher.school.isoHeaderConfig || "{}");
    if (value && typeof value === "object" && !Array.isArray(value)) saved = value;
  } catch { saved = {}; }
  const fallback = isFcu ? FCU_DEFAULTS : {
    organizationName: teacher.school.name,
    organizationAddress: teacher.school.address?.trim() || "",
    formName: "", formNo: "", effectivity: "", issuingOffice: "", revisionNo: "",
    pageNo: "1", eomsTitle: "", isoStandard: "", accreditationAffiliations: [] as string[]
  };
  const textField = (key: string, defaultValue: string) =>
    typeof saved[key] === "string" && String(saved[key]).trim() ? String(saved[key]).trim() : defaultValue;
  const savedAffiliations = Array.isArray(saved.accreditationAffiliations)
    ? saved.accreditationAffiliations.filter((value): value is string => typeof value === "string").map(value => value.trim()).filter(Boolean)
    : [saved.affiliationLine1, saved.affiliationLine2].filter((value): value is string => typeof value === "string" && !!value.trim()).map(value => value.trim());
  const config = {
    organizationName: textField("organizationName", fallback.organizationName),
    organizationAddress: textField("organizationAddress", fallback.organizationAddress),
    formName: (() => { const savedFormName = textField("formName", fallback.formName); return isFcu && savedFormName.toLocaleUpperCase() === "COLLEGIATE GRADING SHEET" ? FCU_DEFAULTS.formName : savedFormName; })(),
    formNo: textField("formNo", fallback.formNo),
    effectivity: textField("effectivity", fallback.effectivity),
    issuingOffice: textField("issuingOffice", fallback.issuingOffice),
    revisionNo: textField("revisionNo", fallback.revisionNo),
    pageNo: textField("pageNo", fallback.pageNo),
    eomsTitle: textField("eomsTitle", fallback.eomsTitle),
    isoStandard: textField("isoStandard", fallback.isoStandard),
    accreditationAffiliations: savedAffiliations.length ? savedAffiliations : fallback.accreditationAffiliations
  };
  const requiredFields = [config.organizationName, config.organizationAddress, config.formName, config.formNo,
    config.effectivity, config.issuingOffice, config.revisionNo, config.pageNo, config.eomsTitle, config.isoStandard];
  if (requiredFields.some(value => !value.trim())) {
    return { error: "Complete all ISO document-control fields in Profile information before exporting." } as const;
  }
  return { header: {
    organizationName: config.organizationName.toLocaleUpperCase(),
    organizationAddress: config.organizationAddress,
    formName: config.formName,
    formNo: config.formNo,
    effectivity: config.effectivity,
    issuingOffice: config.issuingOffice.replace(/[‘’]/g, "'"),
    revisionNo: config.revisionNo,
    pageNo: config.pageNo,
    eomsTitle: config.eomsTitle,
    isoStandard: config.isoStandard,
    accreditationAffiliations: config.accreditationAffiliations,
    affiliationLine1: config.accreditationAffiliations[0] || "",
    affiliationLine2: config.accreditationAffiliations.slice(1).join(" · "),
    submittedBy: normalizeSignatureName(teacher.fullName),
    teacherPosition,
    notedByName,
    notedByPosition
  }} as const;
}
export async function POST(request: Request, context: Context) {
  const teacher = await requireRole("TEACHER");
  if (!teacher) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const contentLength = Number(request.headers.get("content-length") || 0);
  if (contentLength > 600_000) {
    return NextResponse.json({ error: "The export request is too large." }, { status: 413 });
  }
  const input = await request.json().catch(() => null);
  const parsed = requestSchema.safeParse(input);
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid ISO workbook request." }, { status: 400 });
  }

  const { subjectId } = await context.params;
  const subject = await prisma.subject.findFirst({
    where: { id: subjectId, teacherId: teacher.id, schoolId: teacher.schoolId },
    include: {
      categories: { orderBy: { sortOrder: "asc" } },
      gradeBands: { orderBy: { sortOrder: "asc" } },
      assessments: { orderBy: [{ categoryId: "asc" }, { sortOrder: "asc" }, { createdAt: "asc" }] },
      enrollments: {
        orderBy: { studentName: "asc" },
        include: { scores: { select: { assessmentId: true, points: true, remark: true } } }
      }
    }
  });
  if (!subject) return NextResponse.json({ error: "Subject not found." }, { status: 404 });

  const configuredHeader = readHeaderConfig(teacher);
  if ("error" in configuredHeader) {
    return NextResponse.json({ error: configuredHeader.error }, { status: 409 });
  }

  const rootDomains = subject.categories.filter(category => !category.parentId).slice().sort((a,b)=>a.sortOrder-b.sortOrder);
  const savedClassComponents = (() => { try { const value = JSON.parse(subject.gradeSheetComponents || "[]"); return Array.isArray(value) ? value : []; } catch { return []; } })();
  const savedTeacherComponents = (() => { try { const value = JSON.parse(teacher.defaultGradeSheetComponents || "[]"); return Array.isArray(value) ? value : []; } catch { return []; } })();
  const componentSource = savedClassComponents.length ? savedClassComponents : savedTeacherComponents;
  const components = componentSource.map((value: any) => {
    const name = String(value?.name ?? "").trim();
    const category = subject.categories.find(item => categoryPath(item, subject.categories).trim().toLocaleLowerCase() === name.toLocaleLowerCase());
    return category ? { name: categoryPath(category, subject.categories), percentage: Number(category.weight) } : null;
  }).filter((value: {name:string;percentage:number}|null): value is {name:string;percentage:number} => !!value);
  const activeComponents = components.length ? components : rootDomains.map(domain => ({ name: categoryPath(domain, subject.categories), percentage: Number(domain.weight) }));
  const headers = ["NO.", "NAME OF STUDENTS", ...activeComponents.flatMap(component => ["EQ", Number(component.percentage).toFixed(2) + "%"]), "TG", "FG", "REMARKS"];
  const headerGroups = activeComponents.map((component,index) => ({
    startColumn: 3 + index * 2, endColumn: 4 + index * 2, title: (() => { const category = subject.categories.find(item => categoryPath(item, subject.categories).trim().toLocaleLowerCase() === component.name.trim().toLocaleLowerCase()); return category && !category.parentId ? domainHeaderName(component.name) : cleanComponentName(component.name); })()
  }));
  const rowSpanColumns = [1, 2, 3 + activeComponents.length * 2, 4 + activeComponents.length * 2, 5 + activeComponents.length * 2];
  const numericColumns = activeComponents.flatMap((_,index) => [3 + index * 2, 4 + index * 2]).concat([3 + activeComponents.length * 2]);

  const groupedAssessments = new Map<string, typeof subject.assessments>();
  for (const assessment of subject.assessments) {
    const items = groupedAssessments.get(assessment.categoryId) ?? [];
    items.push(assessment);
    groupedAssessments.set(assessment.categoryId, items);
  }
  const gradeBands = subject.gradeBands.slice().sort((a,b)=>b.minPercent-a.minPercent);
  const rows: unknown[][] = subject.enrollments.map((enrollment,index) => {
    const calculationCategories = subject.categories.map(category => ({
      id: category.id, name: category.name, parentId: category.parentId, weight: category.weight,
      conversionBase: category.conversionBase,
      assessments: (groupedAssessments.get(category.id) ?? []).map(assessment => {
        const score = enrollment.scores.find(value => value.assessmentId === assessment.id);
        return { title: assessment.title, dueDate: assessment.dueDate, maxScore: assessment.maxScore,
          weight: assessment.weight, scores: score ? [score] : [] };
      })
    }));
    const breakdown = calculateGradeBreakdown(calculationCategories);
    const componentValues = activeComponents.flatMap(component => {
      const summary = calculateGradeComponentSummary(calculationCategories, component, breakdown);
      return [summary.rawEquivalentPercent ?? "", summary.parentWeightedScore ?? ""];
    });
    const total = breakdown.totalPercent;
    const band = gradeBands.find(item => total !== null && total >= item.minPercent);
    const remark = normalizeRemark(enrollment.remarks?.trim() ? enrollment.remarks : band?.remarks);
    const dropped = isDroppedRemark(remark);
    return [index + 1, enrollment.studentName || "", ...componentValues.map(value => dropped ? "" : value),
      dropped || total === null ? "" : total, dropped ? "" : enrollment.finalGradeOverride ?? band?.finalGrade ?? "", remark];
  });

  const logoBytes = Buffer.from(parsed.data.logoPngBase64, "base64");
  if (
    logoBytes.length < 8 ||
    logoBytes.length > 350_000 ||
    !logoBytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))
  ) {
    return NextResponse.json({ error: "The circular university seal image is invalid." }, { status: 400 });
  }

  const filename = subject.code.replace(/[^a-z0-9-_]+/gi, "-") + "-iso-grading-sheet.xlsx";
  const payload = {
    filename,
    sheetName: "ISO Grading Sheet",
    header: configuredHeader.header,
    class: {
      courseCode: subject.code,
      courseTitle: subject.title,
      id: subject.id,
      semester: subject.term,
      academicYear: subject.academicYear,
      classId: resolveClassId(subject),
    },
    headers,
    rows,
    headerGroups,
    rowSpanColumns,
    numericColumns,
    logoPngBase64: parsed.data.logoPngBase64
  };
  const body = JSON.stringify(payload);
  const secret = process.env.AUTH_SECRET || "";
  if (secret.length < 32) {
    return NextResponse.json({ error: "The export service is not configured." }, { status: 503 });
  }
  const timestamp = String(Math.floor(Date.now() / 1000));
  const signature = createHmac("sha256", secret)
    .update("SAGA-ISO-EXPORT-v1\n" + timestamp + "\n" + body)
    .digest("hex");

  // Production deployment URLs may require Vercel Authentication when called
  // server-to-server. Use the stable production alias in production so this
  // internal call does not hit the protected deployment-specific hostname.
  // Preview deployments keep their own deployment URL (and optional bypass).
  const configuredFunctionUrl = process.env.ISO_EXPORT_FUNCTION_URL?.trim();
  const productionHost = process.env.VERCEL_PROJECT_PRODUCTION_URL?.trim();
  const deploymentHost = process.env.VERCEL_URL?.trim();
  const functionHost = process.env.VERCEL_ENV === "production"
    ? productionHost || deploymentHost
    : deploymentHost || productionHost;
  const baseUrl = configuredFunctionUrl ||
    (functionHost ? "https://" + functionHost + "/api/iso_export" : "");
  if (!baseUrl) {
    return NextResponse.json({ error: "The Python XLSX function is available after deployment to Vercel." }, { status: 503 });
  }

  try {
    const headersForPython: Record<string, string> = {
      "Content-Type": "application/json",
      "X-Saga-Iso-Timestamp": timestamp,
      "X-Saga-Iso-Signature": signature
    };
    if (process.env.VERCEL_AUTOMATION_BYPASS_SECRET) {
      headersForPython["x-vercel-protection-bypass"] = process.env.VERCEL_AUTOMATION_BYPASS_SECRET;
    }
    const pythonResponse = await fetch(baseUrl, {
      method: "POST",
      headers: headersForPython,
      body,
      cache: "no-store",
      signal: AbortSignal.timeout(45_000)
    });
    if (!pythonResponse.ok) {
      const responseText = await pythonResponse.text();
      let message = "The Python Excel generator returned HTTP " + pythonResponse.status + ".";
      try {
        const responseBody = JSON.parse(responseText);
        if (typeof responseBody.error === "string") message = responseBody.error;
      } catch {
        // Do not return HTML deployment-protection pages or raw server traces.
      }
      return NextResponse.json({ error: message }, { status: 502 });
    }
    const workbookBytes = await pythonResponse.arrayBuffer();
    return new Response(workbookBytes, {
      status: 200,
      headers: {
        "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "Content-Disposition": 'attachment; filename="' + filename + '"',
        "Cache-Control": "no-store"
      }
    });
  } catch (error) {
    console.error("ISO openpyxl export failed:", error);
    return NextResponse.json({ error: "Unable to generate the ISO Excel sheet. Please try again." }, { status: 502 });
  }
}
