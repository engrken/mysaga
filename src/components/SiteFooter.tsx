import Link from "next/link";
import packageJson from "../../package.json";

/** Responsive global footer with stable release and deployment information. */
export default function SiteFooter() {
  const version = packageJson.version;
  const build = (process.env.VERCEL_GIT_COMMIT_SHA || process.env.NEXT_PUBLIC_VERCEL_GIT_COMMIT_SHA || "")
    .trim().slice(0, 7);
  const releaseTitle = build ? "Release notes · Deployment " + build : "Release notes";

  return (
    <footer className="saga-site-footer" aria-labelledby="saga-site-footer-brand">
      <div className="saga-site-footer-inner">
        <div className="saga-site-footer-main">
          <div className="saga-site-footer-brand">
            <p className="saga-site-footer-kicker">SCHOOL ASSESSMENT, GRADING &amp; ANALYTICS</p>
            <h2 id="saga-site-footer-brand">SAGA Portal</h2>
            <p className="saga-site-footer-description">
              An independently operated school grade and learning support platform for
              classes, attendance, assessments, and academic progress.
            </p>
          </div>

          <nav className="saga-site-footer-column" aria-label="SAGA Portal support">
            <h3 className="saga-site-footer-column-title">SAGA PORTAL SUPPORT</h3>
            <p className="saga-site-footer-support-copy">
              Help &amp; guides for all users, including onboarding guides.
            </p>
            <Link className="saga-site-footer-support-link" href="/support">
              Visit the Support Center
            </Link>
          </nav>

          <nav className="saga-site-footer-column" aria-label="Policies and release information">
            <h3 className="saga-site-footer-column-title">POLICIES &amp; UPDATES</h3>
            <ul className="saga-site-footer-policy-links">
              <li><Link href="/privacy">Privacy Notice</Link></li>
              <li><Link href="/terms">Terms of Service</Link></li>
              <li><Link href="/updates">Release Notes</Link></li>
            </ul>
          </nav>
        </div>

        <div className="saga-site-footer-bottom">
          <p className="saga-site-footer-credits">
            © {new Date().getFullYear()} <strong>SAGA Portal</strong>. All rights reserved.
            <span>Designed &amp; Developed by <strong>Engr. Bulquerin</strong></span>
          </p>
          <Link className="saga-site-footer-release" href="/updates" title={releaseTitle}>
            v{version}
            {build && <span className="saga-site-footer-build"> · build {build}</span>}
          </Link>
        </div>
      </div>
    </footer>
  );
}
