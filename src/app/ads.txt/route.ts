import { getAdSensePublisherId } from "@/lib/adsense";

export const dynamic = "force-dynamic";

export async function GET() {
  const publisherId = getAdSensePublisherId();
  const body = publisherId
    ? ["google.com, pub-" + publisherId + ", DIRECT, f08c47fec0942fa0", ""].join("\n")
    : ["# Google AdSense publisher ID is not configured.", ""].join("\n");

  return new Response(body, {
    status: 200,
    headers: {
      "Content-Type": "text/plain; charset=utf-8",
      "Cache-Control": "public, max-age=300, s-maxage=300"
    }
  });
}
