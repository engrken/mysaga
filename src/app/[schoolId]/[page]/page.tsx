import { notFound, redirect } from "next/navigation";
import { getSession } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import Portal from "@/components/Portal";
import GoogleSignInBanner from "@/components/GoogleSignInBanner";
import { classWorkspaceHref, parseClassWorkspaceQuery } from "@/lib/class-navigation";
import { isCommunicationsUatEnabledForUser } from "@/lib/communications-uat";

type PageName = "overview" | "classes" | "profile" | "simulator" | "chats" | "google-chat" | "school-announcements" | "announcements" | "submissions" | "my-submissions";
type RouteProps = { params: Promise<{ schoolId: string; page: string }>; searchParams: Promise<{
  class?: string | string[]; section?: string | string[]; student?: string | string[];
  attendanceToday?: string | string[]; activityId?: string | string[]; submissionId?: string | string[];
  quizAttemptId?: string | string[]; lmsAttemptId?: string | string[];
  classId?: string | string[]; academicYear?: string | string[]; term?: string | string[]; status?: string | string[];
}> };

export default async function SchoolPage({ params, searchParams }: RouteProps) {
  const { schoolId, page } = await params;
  const school = await prisma.school.findFirst({ where: { OR: [{ slug: schoolId }, { slugAliases: { has: schoolId } }] }, select: { id: true, slug: true } });
  if (!school) notFound();
  const user = await getSession();
  if (!user) redirect(`/login?schoolId=${encodeURIComponent(school.id)}`);
  if (user.schoolId !== school.id) redirect(`/${encodeURIComponent(user.school.slug)}/overview`);
  if (schoolId !== user.school.slug) redirect(`/${encodeURIComponent(user.school.slug)}/overview`);
  if (page !== "overview" && page !== "classes" && page !== "profile" && page !== "simulator" && page !== "chats" && page !== "google-chat" && page !== "school-announcements" && page !== "announcements" && page !== "submissions" && page !== "my-submissions") notFound();
  const communicationsUatEnabled = isCommunicationsUatEnabledForUser(user);
  if ((page === "chats" || page === "google-chat" || page === "school-announcements") && !communicationsUatEnabled) {
    redirect(`/${encodeURIComponent(user.school.slug)}/overview`);
  }
  if ((page === "classes" || page === "submissions") && user.role !== "TEACHER") redirect(`/${encodeURIComponent(user.school.slug)}/overview`);
  if (page === "my-submissions" && user.role !== "STUDENT") redirect(`/${encodeURIComponent(user.school.slug)}/overview`);
  if (page === "simulator" && user.role !== "STUDENT") redirect(`/${encodeURIComponent(user.school.slug)}/overview`);
  if (page === "announcements" && user.role !== "STUDENT") redirect(`/${encodeURIComponent(user.school.slug)}/overview`);
  const query = await searchParams;
  const classWorkspace = page === "classes" ? parseClassWorkspaceQuery(query) : null;
  const one = (value: string | string[] | undefined) => typeof value === "string" ? value : Array.isArray(value) ? value[0] ?? "" : "";
  // Old URLs with ?class=<id> remain valid and redirect to the readable
  // /school/classes/course-code path, after checking teacher ownership.
  if (classWorkspace?.classId) {
    const catalog = await prisma.subject.findMany({
      where: { teacherId: user.id, schoolId: school.id },
      select: { id: true, code: true, academicYear: true, term: true }
    });
    if (catalog.some(item => item.id === classWorkspace.classId)) {
      redirect(classWorkspaceHref(user.school.slug, classWorkspace.classId, classWorkspace.section, {
        student: classWorkspace.student, attendanceToday: classWorkspace.attendanceToday,
        activityId: classWorkspace.activityId, submissionId: classWorkspace.submissionId,
        quizAttemptId: classWorkspace.quizAttemptId, lmsAttemptId: classWorkspace.lmsAttemptId
      }, catalog));
    }
  }
  const { studentNumber: _studentNumber, ...portalUser } = user;
  return (
    <>
      <GoogleSignInBanner />
      <Portal user={portalUser} communicationsUatEnabled={communicationsUatEnabled} initialPage={page as PageName}
        initialClassId={classWorkspace?.classId || ""} initialClassSection={classWorkspace?.section || "setup"}
        initialClassStudent={classWorkspace?.student || ""} initialAttendanceToday={classWorkspace?.attendanceToday || false}
        initialActivityId={classWorkspace?.activityId || ""} initialSubmissionId={classWorkspace?.submissionId || ""}
        initialQuizAttemptId={classWorkspace?.quizAttemptId || ""} initialLmsAttemptId={classWorkspace?.lmsAttemptId || ""}
        initialSubmissionsClassId={one(query.classId)} initialSubmissionsAcademicYear={one(query.academicYear)}
        initialSubmissionsTerm={one(query.term)} initialSubmissionsStatus={one(query.status) || "ALL"} />
    </>
  );
}
