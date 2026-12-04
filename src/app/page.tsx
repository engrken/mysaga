import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { getSession } from "@/lib/auth";
import LandingPage from "@/components/LandingPage";

const MARKETING_HOSTS = new Set(["sagaportal.online", "www.sagaportal.online"]);

export default async function Home() {
  const requestHeaders = await headers();
  const forwardedHost = requestHeaders.get("x-forwarded-host");
  const rawHost = (forwardedHost || requestHeaders.get("host") || "").split(",")[0].trim();
  const hostname = rawHost.replace(/:\d+$/, "").toLowerCase();
  const isMarketingHost = MARKETING_HOSTS.has(hostname);

  if (!isMarketingHost) {
    const user = await getSession();
    if (user) redirect("/dashboard");
  }

  return <LandingPage showLandingAd={isMarketingHost} />;
}
