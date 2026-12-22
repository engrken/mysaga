import { headers } from "next/headers";
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { getSession } from "@/lib/auth";
import LandingPage from "@/components/LandingPage";

export const metadata: Metadata = {
  title: "SAGA Portal | School Assessment, Grading & Analytics",
  description: "A school-aware workspace for teachers to organize class records, assessments, attendance, learning activities, and student grade access.",
  alternates: { canonical: "/" },
  openGraph: {
    title: "SAGA Portal | School Assessment, Grading & Analytics",
    description: "A school-aware workspace for class records, assessments, attendance, learning activities, and student grade access.",
    url: "/",
    siteName: "SAGA Portal",
    type: "website"
  }
};

const MARKETING_HOSTS = new Set(["sagaportal.online", "www.sagaportal.online"]);

export default async function Home() {
  const requestHeaders = await headers();
  const rawHost = (requestHeaders.get("host") || requestHeaders.get("x-forwarded-host") || "").split(",")[0].trim();
  const hostname = rawHost.replace(/:\d+$/, "").toLowerCase();
  const isMarketingHost = MARKETING_HOSTS.has(hostname);

  if (!isMarketingHost) {
    const user = await getSession();
    if (user) redirect("/dashboard");
  }

  return <LandingPage />;
}
