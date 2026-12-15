import { redirect } from "next/navigation";
import { getSession } from "@/lib/auth";
import GoogleDriveAuditRunner from "@/components/GoogleDriveAuditRunner";

export const dynamic = "force-dynamic";

export default async function GoogleDriveAuditPage() {
  const user = await getSession();
  if (!user) redirect("/login?schoolId=school_fcu");

  const allowedAdministrator = user.role === "TEACHER" && (
    user.isTenantManager || (user.isSchoolAdmin && user.schoolId === "school_fcu")
  );
  if (!allowedAdministrator) {
    redirect(`/${encodeURIComponent(user.school.slug)}/overview`);
  }

  return <GoogleDriveAuditRunner administratorName={user.fullName} />;
}
