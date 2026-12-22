import { headers } from "next/headers";
import { getAdSenseScriptSrc, isPublicAdSenseHost } from "@/lib/adsense";

/** Server-only, fail-closed AdSense loader for substantive public Learning Hub pages. */
export default async function LearningHubAdSenseLoader() {
  const scriptSrc = getAdSenseScriptSrc();
  if (!scriptSrc) return null;

  const requestHeaders = await headers();
  const rawHost = (
    requestHeaders.get("host") ||
    requestHeaders.get("x-forwarded-host") ||
    ""
  ).split(",")[0].trim();
  const hostname = rawHost.replace(/:\\d+$/, "").toLowerCase();

  if (!isPublicAdSenseHost(hostname)) return null;

  return <script async src={scriptSrc} crossOrigin="anonymous" />;
}
