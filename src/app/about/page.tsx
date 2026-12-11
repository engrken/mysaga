import Link from "next/link";
import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "About the SAGA Learning Hub",
  description: "Learn about the purpose, scope, and educational approach of the public SAGA Learning Hub.",
  alternates: { canonical: "/about" }
};

export default function AboutPage() {
  return (
    <main className="privacy-page legal-page">
      <article className="privacy-document legal-document">
        <header className="legal-header">
          <Link href="/learn" className="legal-back">← Back to Learning Hub</Link>
          <p className="legal-eyebrow">SAGA PORTAL · PUBLIC LEARNING RESOURCE</p>
          <h1 className="legal-title">About the SAGA Learning Hub</h1>
          <p className="legal-lead">
            The SAGA Learning Hub is a public collection of student-friendly
            engineering explainers and practical study guides. It is designed to
            make foundational ideas easier to understand and apply.
          </p>
        </header>

        <h2>What you will find here</h2>
        <p>
          The starter collection focuses on electronics fundamentals, digital
          electronics, communications engineering, embedded systems and the
          Internet of Things, and practical engineering how-to guides. Articles
          use plain-language explanations, worked examples, and practical checks
          to help readers connect equations with real circuits and systems.
        </p>

        <h2>How to use these guides</h2>
        <p>
          Use each article as a starting point for study, discussion, and further
          reading. Check calculations against your course references, component
          datasheets, equipment manuals, and laboratory instructions. Electrical
          work and hardware experiments should follow appropriate safety
          procedures and instructor supervision.
        </p>

        <h2>Editorial scope and corrections</h2>
        <p>
          The Hub aims to explain concepts clearly without replacing textbooks,
          official standards, manufacturer documentation, or qualified
          instruction. Technical details can depend on component ratings,
          operating conditions, and the conventions used in a course. If you
          notice a possible error, unclear explanation, broken link, or
          accessibility issue, please contact SAGA through the contact details
          published in the <Link href="/privacy">Privacy Notice</Link>.
        </p>

        <h2>Independent educational resource</h2>
        <p>
          SAGA Portal is independently operated. The Learning Hub is not an
          official website or publication of Filamer Christian University or
          another school unless that institution separately adopts or authorizes
          it. References to engineering topics and examples are educational and
          do not imply institutional endorsement.
        </p>

        <p>
          <Link href="/learn">Explore all Learning Hub guides →</Link>
        </p>
      </article>
    </main>
  );
}
