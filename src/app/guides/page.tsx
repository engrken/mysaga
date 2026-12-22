import Link from "next/link";
import type { Metadata } from "next";
import { platformGuideOutlines } from "@/lib/platform-guide-outlines";

export const metadata: Metadata = {
  title: "SAGA Portal Help & Guides | Platform Documentation",
  description: "Editorial outlines for SAGA Portal school setup, gradebooks, attendance, Registrar review, and learning files.",
  alternates: { canonical: "/guides" },
  robots: { index: false, follow: true }
};

export default function PlatformGuidesPage() {
  const categories = [...new Set(platformGuideOutlines.map(guide => guide.category))];

  return (
    <main className="privacy-page legal-page">
      <article className="privacy-document legal-document">
        <header className="legal-header">
          <Link href="/" className="legal-back">← Back to SAGA Portal</Link>
          <p className="legal-eyebrow">SAGA PORTAL · HELP &amp; GUIDES</p>
          <h1 className="legal-title">Platform Help &amp; Guides</h1>
          <p className="legal-lead">
            Practical documentation for school workspaces, class records, attendance,
            grade review, and learning materials. The pages below are editorial
            outlines being checked against the live product; they are not yet complete
            operating instructions.
          </p>
        </header>

        <div className="alert alert-warning small legal-callout legal-callout--caution" role="note">
          <strong>Editorial status:</strong> These drafts are intentionally not included
          in the search index or public sitemap. Each guide needs a named human author,
          technical verification, screenshots where useful, and a publication date
          before it can be treated as final support documentation.
        </div>

        {categories.map(category => (
          <section key={category}>
            <h2>{category}</h2>
            <div className="d-grid gap-3">
              {platformGuideOutlines.filter(guide => guide.category === category).map(guide => (
                <article className="border rounded-3 p-3" key={guide.slug}>
                  <p className="small text-uppercase fw-bold mb-2">Draft outline · Not yet published</p>
                  <h3 className="h5"><Link href={"/guides/" + guide.slug}>{guide.title}</Link></h3>
                  <p className="mb-2">{guide.summary}</p>
                  <Link href={"/guides/" + guide.slug}>Review outline →</Link>
                </article>
              ))}
            </div>
          </section>
        ))}

        <p className="mt-4"><Link href="/contact">Report a documentation issue →</Link></p>
      </article>
    </main>
  );
}
