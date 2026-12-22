import Link from "next/link";
import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "About SAGA Portal | School Assessment, Grading & Analytics",
  description: "Learn about SAGA Portal, its independently operated school assessment platform, public engineering resources, and publisher contact.",
  alternates: { canonical: "/about" }
};

export default function AboutPage() {
  return (
    <main className="privacy-page legal-page">
      <article className="privacy-document legal-document">
        <header className="legal-header">
          <Link href="/" className="legal-back">← Back to SAGA Portal</Link>
          <p className="legal-eyebrow">SAGA PORTAL · ABOUT THE PROJECT</p>
          <h1 className="legal-title">About SAGA Portal</h1>
          <p className="legal-lead">
            SAGA Portal (School Assessment, Grading &amp; Analytics) is an independently
            operated school-workspace platform for organizing class records, assessments,
            attendance, learning activities, and the release of student results.
          </p>
        </header>

        <h2>What SAGA Portal is designed to do</h2>
        <p>
          The platform gives teachers tools to organize school workspaces, manage class
          rosters, configure assessment components, record attendance, publish learning
          activities, and submit grade records for the applicable review process.
          Students use their own accounts to access the classes and results made
          available to them. Access is scoped to the relevant school and class.
        </p>
        <p>
          Public engineering explainers are published separately in the
          <Link href="/learn"> SAGA Learning Hub</Link>, the public engineering publisher/editorial desk for this site. The articles cover electronics,
          digital systems, communications, embedded systems, and practical engineering
          study topics. Use those articles as study aids alongside current textbooks,
          datasheets, standards, laboratory instructions, and instructor guidance.
        </p>

        <h2>Independent operation and institutional status</h2>
        <p>
          SAGA Portal is independently designed and developed by Engr. Bulquerin.
          It is not an official website, system, or publication of Filamer Christian
          University or another institution unless that institution separately adopts
          or authorizes the service. References to schools or educational examples do
          not imply institutional endorsement.
        </p>

        <h2>Publisher and editorial identity</h2>
        <p>
          The public engineering articles are published under the name
          <strong> SAGA Learning Hub</strong>. That is the publisher name and
          editorial byline used on the Learning Hub. It identifies the public
          educational-content publisher; it does not claim that a university,
          government agency, or other institution endorses the material.
        </p>

        <h2>Editorial approach and corrections</h2>
        <p>
          Public guides are intended to explain practical concepts in accessible
          language and identify useful references. Technical details can vary with
          device ratings, software versions, local rules, and laboratory conditions.
          Readers should verify important details before applying them. Report a
          possible error, broken link, or accessibility issue through the
          <Link href="/contact"> SAGA Portal contact page</Link>.
        </p>

        <h2>Publisher and service contact</h2>
        <p>
          For service and privacy inquiries, use the published
          <Link href="/contact"> contact channel</Link> and review the
          <Link href="/privacy"> Privacy Notice</Link>. The publisher name shown on
          educational articles is SAGA Learning Hub. For privacy and service requests,
          use the verified contact address on the Contact page.
        </p>
      </article>
    </main>
  );
}
