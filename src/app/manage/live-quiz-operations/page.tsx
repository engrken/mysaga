import { redirect } from "next/navigation";
import { getSession } from "@/lib/auth";
import LiveQuizOperationsPanel from "@/components/lms/LiveQuizOperationsPanel";

export const dynamic = "force-dynamic";

export default async function LiveQuizOperationsPage() {
  const user = await getSession();
  if (!user) redirect("/login");
  if (user.role !== "TEACHER" || user.isDemo ||
      (!user.isTenantManager && (!user.isSchoolAdmin || user.schoolId !== user.school.id))) {
    redirect(`/${encodeURIComponent(user.school.slug)}/overview`);
  }

  return <LiveQuizOperationsPanel
    schoolName={user.school.name}
    backHref={`/manage`}
  />;
}
