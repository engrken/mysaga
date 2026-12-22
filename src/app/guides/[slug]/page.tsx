import Link from "next/link";
import { notFound } from "next/navigation";
import type { Metadata } from "next";
import { getPlatformGuideOutline, platformGuideOutlines } from "@/lib/platform-guide-outlines";

export function generateStaticParams() {
  return platformGuideOutlines.map(guide => ({ slug: guide.slug }));
}

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const { slug } = await params;
  const guide = getPlatformGuideOutline(slug);
  if (!guide) return { title: "Guide not found | SAGA Portal", robots: { index: false, follow: false } };
  return {
    title: guide.title + " | SAGA Portal Help & Guides",
    description: guide.summary,
    alternates: { canonical: "/guides/" + guide.slug },
    robots: { index: false, follow: true }
  };
}

export default async function PlatformGuideOutlinePage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const guide = getPlatformGuideOutline(slug);
  if (!guide) notFound();

  return (
    <main className="privacy-page legal-page">
      <article className="privacy-document legal-document">
        <nav aria-label="Breadcrumb" className="mb-3">
          <Link href="/guides">Help &amp; Guides</Link> / <span>{guide.category}</span>
        </nav>
        <header className="legal-header">
          <p className="legal-eyebrow">DRAFT OUTLINE · NOT FINAL SUPPORT INSTRUCTIONS</p>
          <h1 className="legal-title">{guide.title}</h1>
          <p className="legal-lead">{guide.summary}</p>
          <p className="legal-meta">
            Author: TODO(author) — confirm named author and credentials ·
            Publication date: TODO(author) — assign after review ·
            Draft updated: {guide.lastUpdated}
          </p>
        </header>

        <div className="alert alert-warning small legal-callout legal-callout--caution" role="note">
          This page is a structured editorial outline, not a completed product manual.
          Verify each workflow against the current SAGA Portal interface and school policy
          before relying on it.
        </div>

        {guide.sections.map((section, index) => (
          <section key={section.heading}>
            <h2>{index + 1}. {section.heading}</h2>
            <ul>{section.outline.map(item => <li key={item}>{item}</li>)}</ul>
            <p className="small text-muted">{section.todo}</p>
          </section>
        ))}

        <p className="mt-4"><Link href="/guides">← Back to all platform guide outlines</Link></p>
        <p><Link href="/contact">Send a correction or documentation question →</Link></p>
      </article>
    </main>
  );
}
