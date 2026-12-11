import Link from "next/link";
import packageJson from "../../package.json";

/** Compact global footer with legal links and release identification. */
export default function SiteFooter() {
  const version = packageJson.version;
  const build = (process.env.VERCEL_GIT_COMMIT_SHA || process.env.NEXT_PUBLIC_VERCEL_GIT_COMMIT_SHA || "")
    .trim().slice(0, 7);
  const releaseTitle = build ? "Release notes · Deployment " + build : "Release notes";

  return (
    <footer className="saga-site-footer" aria-label="SAGA Portal footer">
      <div className="saga-site-footer-inner">
        <nav className="saga-site-footer-links" aria-label="Policies and updates">
          <Link href="/privacy">Privacy Notice</Link>
          <Link href="/terms">Terms of Service</Link>
          <Link href="/updates">Release Notes</Link>
        </nav>

        <div className="saga-site-footer-bottom">
          <p className="saga-site-footer-credits">
            <span>© {new Date().getFullYear()} <strong>SAGA Portal</strong>. All rights reserved.</span>
            <span>Designed &amp; developed by <strong>Engr. Bulquerin</strong></span>
          </p>
          <Link className="saga-site-footer-release" href="/updates" title={releaseTitle}>
            v{version}
            {build && <span className="saga-site-footer-build">· build {build}</span>}
          </Link>
        </div>
      </div>
    </footer>
  );
}
