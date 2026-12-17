import { headers } from "next/headers";

const PUBLIC_HOSTS = new Set(["sagaportal.online", "www.sagaportal.online"]);
const ADSENSE_SCRIPT_SRC =
  "https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=ca-pub-7416698538862641";

export const dynamic = "force-dynamic";

export default async function LearningHubLayout({
  children
}: Readonly<{ children: React.ReactNode }>) {
  const requestHeaders = await headers();
  const rawHost = (
    requestHeaders.get("host") ||
    requestHeaders.get("x-forwarded-host") ||
    ""
  ).split(",")[0].trim();
  const hostname = rawHost.replace(/:\\d+$/, "").toLowerCase();
  const shouldLoadAds = PUBLIC_HOSTS.has(hostname);

  return (
    <>
      {shouldLoadAds ? (
        <script async src={ADSENSE_SCRIPT_SRC} crossOrigin="anonymous" />
      ) : null}
      {children}
    </>
  );
}
