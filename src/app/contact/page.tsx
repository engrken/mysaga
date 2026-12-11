import Link from "next/link";
import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Contact SAGA Portal",
  description: "Contact information and support routes for SAGA Portal and the public Learning Hub.",
  alternates: { canonical: "/contact" }
};

export default function ContactPage() {
  const contactEmail = process.env.SAGA_PRIVACY_CONTACT_EMAIL?.trim() || "";
  return (
    <main className="privacy-page legal-page">
      <article className="privacy-document legal-document">
        <header className="legal-header">
          <Link href="/learn" className="legal-back">← Back to Learning Hub</Link>
          <p className="legal-eyebrow">SAGA PORTAL · CONTACT</p>
          <h1 className="legal-title">Contact SAGA Portal</h1>
          <p className="legal-lead">
            Use the published contact channel for platform questions, privacy
            requests, or feedback about the public Learning Hub.
          </p>
        </header>

        <h2>Platform and privacy contact</h2>
        {contactEmail ? (
          <p>
            Email: <a href={"mailto:" + contactEmail}>{contactEmail}</a>
          </p>
        ) : (
          <p>
            The platform contact email is not currently configured for public
            display. Please use the contact route provided by the school or
            organization that directed you to SAGA Portal.
          </p>
        )}

        <h2>School records and student accounts</h2>
        <p>
          For questions about enrollment, class membership, grades, attendance,
          or student records, contact the relevant school administrator or its
          designated Data Protection Officer. SAGA Portal is an independently
          operated service and may not make decisions on behalf of a school.
        </p>

        <h2>Learning Hub feedback</h2>
        <p>
          When reporting an article issue, include the article title or URL and
          describe the correction or accessibility problem. Do not include
          passwords, verification codes, student records, or other confidential
          information in a general inquiry.
        </p>

        <p><Link href="/privacy">Read the Privacy Notice →</Link></p>
      </article>
    </main>
  );
}
