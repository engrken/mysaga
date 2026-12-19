import { notFound, redirect } from "next/navigation";
import { getSession } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import Portal from "@/components/Portal";
import StudentClassWorkspace from "@/components/StudentClassWorkspace";
import { classRouteKey, classWorkspaceHref, parseClassWorkspaceQuery, resolveClassRoute } from "@/lib/class-navigation";
import { isCommunicationsUatEnabledForUser } from "@/lib/communications-uat";

type RouteProps = {
  params: Promise<{ schoolId: string; classSlug: string }>;
  searchParams: Promise<{ section?: string | string[]; student?: string | string[]; attendanceToday?: string | string[];
    activityId?: string | string[]; submissionId?: string | string[]; quizAttemptId?: string | string[]; lmsAttemptId?: string | string[] }>;
};

/** Deep-link entrypoint: teacher and enrolled-student class workspaces. */
export default async function ClassWorkspacePage({ params, searchParams }: RouteProps) {
  const { schoolId, classSlug } = await params;
  const school = await prisma.school.findFirst({
    where: { OR: [{ slug: schoolId }, { slugAliases: { has: schoolId } }] },
    select: { id: true, slug: true, name: true }
  });
  if (!school) notFound();

  const user = await getSession();
  if (!user) redirect(`/login?schoolId=${encodeURIComponent(school.id)}`);
  if (user.schoolId !== school.id) redirect(`/${encodeURIComponent(user.school.slug)}/overview`);
  const communicationsUatEnabled = isCommunicationsUatEnabledForUser(user);

  if (user.role === "STUDENT") {
    const identity = [
      { studentUserId: user.id },
      ...(user.studentNumber?.trim() ? [{
        studentUserId: null,
        studentNumber: { equals: user.studentNumber.trim(), mode: "insensitive" as const }
      }] : [])
    ];
    const catalog = await prisma.subject.findMany({
      where: { schoolId: school.id, enrollments: { some: { OR: identity } } },
      select: { id: true, code: true, title: true, classId: true, academicYear: true, term: true },
      orderBy: [{ academicYear: "desc" }, { term: "desc" }, { code: "asc" }]
    });
    const selected = resolveClassRoute(classSlug, catalog);
    if (!selected) notFound();
    const selectedClass = catalog.find(item => item.id === selected.id);
    if (!selectedClass) notFound();
    const canonical = classWorkspaceHref(user.school.slug, selected.id, "announcements", {}, catalog);
    if (schoolId !== user.school.slug || classSlug !== classRouteKey(selected, catalog)) redirect(canonical);
    return <StudentClassWorkspace
      schoolSlug={user.school.slug}
      schoolName={school.name}
      classInfo={selectedClass}
      portalChatEnabled={communicationsUatEnabled}
    />;
  }

  if (user.role !== "TEACHER") redirect(`/${encodeURIComponent(user.school.slug)}/overview`);
  // Teacher class resolution stays scoped to the teacher and tenant; students
  // never enter the scorebook/grade data workspace through this route.
  const catalog = await prisma.subject.findMany({
    where: { schoolId: school.id, teacherId: user.id },
    select: { id: true, code: true, academicYear: true, term: true },
    orderBy: [{ academicYear: "desc" }, { code: "asc" }]
  });
  const selected = resolveClassRoute(classSlug, catalog);
  if (!selected) notFound();
  const options = parseClassWorkspaceQuery(await searchParams);
  const canonical = classWorkspaceHref(user.school.slug, selected.id, options.section, {
    student: options.student, attendanceToday: options.attendanceToday,
    activityId: options.activityId, submissionId: options.submissionId,
    quizAttemptId: options.quizAttemptId, lmsAttemptId: options.lmsAttemptId
  }, catalog);
  if (schoolId !== user.school.slug || classSlug !== classRouteKey(selected, catalog)) redirect(canonical);

  const { studentNumber: _studentNumber, ...portalUser } = user;
  void _studentNumber;
  return <Portal
    user={portalUser}
    communicationsUatEnabled={communicationsUatEnabled}
    initialPage="classes"
    initialClassId={selected.id}
    initialClassSection={options.section}
    initialClassStudent={options.student} initialAttendanceToday={options.attendanceToday}
    initialActivityId={options.activityId} initialSubmissionId={options.submissionId}
    initialQuizAttemptId={options.quizAttemptId} initialLmsAttemptId={options.lmsAttemptId}
  />;
}
