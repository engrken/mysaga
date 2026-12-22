import Link from "next/link";
import type { Metadata } from "next";
import packageJson from "../../../package.json";
import releases from "@/data/releases.json";

export const metadata: Metadata = {
  title: "What's New | SAGA Portal",
  description: "High-level SAGA Portal feature updates, improvements, and fixes.",
  alternates: { canonical: "/updates" }
};

const labelFor = (kind: string) => kind === "fix" ? "Fixes & maintenance" : kind === "major" ? "Major update" : "Features & improvements";

export default function UpdatesPage() {
  const build = (process.env.VERCEL_GIT_COMMIT_SHA || process.env.NEXT_PUBLIC_VERCEL_GIT_COMMIT_SHA || "").slice(0, 7);
  return <main className="saga-updates-page">
    <div className="saga-updates-content">
      <nav className="saga-updates-back"><Link href="/">← SAGA Portal</Link></nav>
      <header className="saga-updates-header">
        <span className="eyebrow">SAGA PORTAL RELEASES</span>
        <h1>What&apos;s new</h1>
        <p>Key product updates, improvements, security enhancements, and gradebook integrations for SAGA Portal.</p>
        <div className="saga-updates-current">
          <strong>Current version: v{packageJson.version}</strong>
          {build && <span>Deployment build {build}</span>}
        </div>
      </header>
      <section aria-label="Release history" className="saga-updates-history">
        {releases.map(entry => <article className="saga-updates-release" key={entry.version}>
          <div className="saga-updates-release-header">
            <div><span className="saga-updates-release-kind">{labelFor(entry.kind)}</span><h2>v{entry.version}</h2></div>
            <div className="saga-updates-release-meta">
              <time dateTime={entry.date}>{new Date(entry.date + "T12:00:00Z").toLocaleDateString("en-PH", {
                timeZone: "Asia/Manila", year: "numeric", month: "long", day: "numeric"
              })}</time>
              <span>Deployment build {entry.deploymentBuildId || (entry.version === packageJson.version && build ? build : "Not archived")}</span>
            </div>
          </div>
          <ul>{entry.changes.map((change, i) => <li key={i}>{change}</li>)}</ul>
        </article>)}
      </section>
      <p className="saga-updates-tip">Release cards provide an executive summary of shipped product changes. Each card includes its version, release date, and deployment build identifier where the original deployment record is available.</p>
    </div>
  </main>;
}
