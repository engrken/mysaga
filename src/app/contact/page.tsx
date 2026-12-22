import Link from "next/link";
import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Contact SAGA Portal | Service and Privacy Inquiries",
  description: "Contact SAGA Portal about platform support, privacy requests, and public Learning Hub corrections.",
  alternates: { canonical: "/contact" }
};

export default function ContactPage() {
  // TODO(owner): verify that privacy@sagaportal.online is active and monitored before production review.
  const contactEmail = process.env.SAGA_PRIVACY_CONTACT_EMAIL?.trim() || "privacy@sagaportal.online";

  return (
    <main className="privacy-page legal-page">
      <article className="privacy-document legal-document">
        <header className="legal-header">
          <Link href="/" className="legal-back">← Back to SAGA Portal</Link>
          <p className="legal-eyebrow">SAGA PORTAL · CONTACT</p>
          <h1 className="legal-title">Contact SAGA Portal</h1>
          <p className="legal-lead">
            Use the contact channel below for platform privacy requests, service
            questions, or feedback about the public Learning Hub.
          </p>
        </header>

        <h2>Platform and privacy contact</h2>
        <p>
          Email: <a href={"mailto:" + contactEmail}>{contactEmail}</a>
        </p>
        <p>
          Please do not include passwords, one-time codes, student records, grades,
          attendance details, or other confidential information in an initial
          general inquiry. The operator may ask for appropriate verification
          before handling an account or privacy request.
        </p>

        <h2>School records and student accounts</h2>
        <p>
          For enrollment, class membership, grades, attendance, or other school
          records, contact the relevant school administrator or its designated
          Data Protection Officer. The participating school normally determines
          the educational purpose and handling of its school records. SAGA Portal
          is independently operated and does not make academic decisions for a school.
        </p>

        <h2>Learning Hub corrections and accessibility</h2>
        <p>
          When reporting an article issue, include the article title or public URL
          and describe the correction, broken reference, or accessibility problem.
          Do not send private student or school information with editorial feedback.
        </p>

        <p><Link href="/learn">Explore the Learning Hub →</Link></p>
        <p><Link href="/privacy">Read the Privacy Notice →</Link></p>
      </article>
    </main>
  );
}
