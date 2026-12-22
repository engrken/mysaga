"use client";

import Link from "next/link";
import { useState } from "react";
import SchoolSelect from "@/components/SchoolSelect";
import DemoPromo from "@/components/DemoPromo";

type SchoolOption = { id: string; name: string };

const features: { icon: string; title: string; body: string; status?: string }[] = [
  {
    icon: "▦",
    title: "Electronic class record",
    body: "Keep student scores, attendance, and weighted results together in a familiar, spreadsheet-style workspace."
  },
  {
    icon: "％",
    title: "Grading that fits the course",
    body: "Build categories and subcategories, set their weights, and see clear checks when the totals need attention."
  },
  {
    icon: "◷",
    title: "Attendance by class day",
    body: "Record present, absent, and excused status against scheduled dates, with make-up class notes when needed."
  },
  {
    icon: "↗",
    title: "Clear grade visibility",
    body: "Students can quick-check published results. Submitted grades stay provisional until an authorized reviewer verifies them."
  },
  {
    icon: "▧",
    title: "OMR integration",
    body: "Scan-assisted assessment support is planned as a future extension to the existing score-review workflow.",
    status: "Planned"
  }
];

export default function LandingPage() {
  const [schoolId, setSchoolId] = useState("");
  const [schoolName, setSchoolName] = useState("");

  async function chooseSchool(id: string) {
    setSchoolId(id);
    setSchoolName("");
    if (!id) return;

    try {
      const response = await fetch("/api/schools", { cache: "no-store" });
      if (!response.ok) return;
      const data = await response.json();
      setSchoolName(
        ((data.schools || []) as SchoolOption[]).find(school => school.id === id)?.name || ""
      );
    } catch {
      setSchoolName("");
    }
  }

  const portalBase = "https://my.sagaportal.online";
  const signIn = `${portalBase}/login${schoolId ? `?schoolId=${encodeURIComponent(schoolId)}` : ""}`;
  const register = `${portalBase}/register${schoolId ? `?schoolId=${encodeURIComponent(schoolId)}` : ""}`;
  const quickCheck = `${portalBase}/quick-check`;
  const demo = `${portalBase}/demo`;
  const privacy = schoolId ? `/privacy?schoolId=${encodeURIComponent(schoolId)}` : "/privacy";

  return (
    <main className="saga-site saga-public-refresh">
      <header className="saga-nav">
        <a className="saga-brand" href="/" aria-label="SAGA Portal home">
          <img
            src="/saga-logo.svg"
            alt="SAGA Portal"
            width="174"
            height="45"
            style={{ display: "block", width: "174px", height: "45px", objectFit: "contain" }}
          />
        </a>
        <nav aria-label="Main navigation">
          <Link href="#features">Features</Link>
          <Link href="/learn">Learning Hub</Link>
          <Link href="/guides">Help &amp; Guides</Link>
          <Link href={demo}>Try Demo</Link>
          <Link href="#how-it-works">How it works</Link>
          <Link href="#plans">Plans</Link>
          <Link href="/about">About</Link>
          <Link href="/contact">Contact</Link>
          <Link href={privacy}>Privacy</Link>
          <Link href="/terms">Terms</Link>
        </nav>
      </header>

      <section className="saga-hero" aria-labelledby="saga-hero-title">
        <div className="saga-hero-copy">
          <span className="saga-kicker saga-hero-kicker">START WITH YOUR SCHOOL</span>
          <h1 id="saga-hero-title">
            Make class records
            <br />
            <em>easier to follow.</em>
          </h1>
          <p>Choose your school to continue to sign in or create an account.</p>
        </div>

        <div className="saga-school-panel saga-hero-school">
          <label className="form-label" htmlFor="landing-school">School</label>
          <SchoolSelect id="landing-school" value={schoolId} onChange={chooseSchool} />
          <p className="saga-school-help">
            Choose the school where your SAGA account is registered. Your selection will carry
            through to sign in or account creation.
          </p>
          {schoolName && (
            <small className="saga-selected-school">School selected: {schoolName}</small>
          )}
          <div className="saga-start-actions">
            <Link className="btn btn-primary" href={signIn}>Sign in</Link>
            <Link className="btn btn-outline-primary" href={register}>Create account</Link>
          </div>
          <Link className="saga-quick-panel-link" href={quickCheck}>
            Just checking a grade? Go to Quick Check →
          </Link>
        </div>
      </section>

      <section className="saga-showcase" id="features" aria-labelledby="saga-showcase-title">
        <div className="saga-showcase-copy">
          <span className="saga-kicker">
            <i aria-hidden="true" />
            SCHOOL ASSESSMENT, GRADING &amp; ANALYTICS
          </span>
          <h2 id="saga-showcase-title">
            Class records,
            <br />
            <em>made clearer.</em>
          </h2>
          <p>
            One focused workspace for teachers to organize classes, record assessments, track
            attendance, and share grades with students.
          </p>
        </div>

        <div className="saga-showcase-art" aria-label="Illustrative sample gradebook preview; not live school or student data">
          <div className="saga-art-orbit orbit-a" />
          <div className="saga-art-orbit orbit-b" />
          <div className="saga-grade-card">
            <div className="saga-grade-card-head">
              <span className="saga-mini-logo">S</span>
              <div>
                <b>Class gradebook</b>
                <small>Assessment overview</small>
              </div>
              <span className="saga-live-pill">SAMPLE</span>
            </div>
            <div className="saga-course-label">
              <small>COURSE</small>
              <b>Sample course · Gradebook preview</b>
              <span>Illustrative values · No real student data</span>
            </div>
            <div className="saga-grade-bars">
              <div>
                <span>Major Exams</span>
                <b>50%</b>
                <i><u style={{ width: "50%" }} /></i>
              </div>
              <div>
                <span>Exercises</span>
                <b>25%</b>
                <i><u style={{ width: "25%" }} /></i>
              </div>
              <div>
                <span>Quizzes &amp; Assignments</span>
                <b>15%</b>
                <i><u style={{ width: "15%" }} /></i>
              </div>
              <div>
                <span>Attendance</span>
                <b>10%</b>
                <i><u style={{ width: "10%" }} /></i>
              </div>
            </div>
            <div className="saga-grade-card-foot">
              <span><i /> Assessment weights</span>
              <strong>100% total</strong>
            </div>
          </div>
          <span className="saga-art-spark" aria-hidden="true">✦</span>
        </div>
      </section>

      <section className="saga-stats" aria-label="Portal highlights">
        <div>
          <b>Built for real class workflows</b>
          <span>From setup to student grade check</span>
        </div>
        <div>
          <b>Flexible</b>
          <span>Configure your own grade weights</span>
        </div>
        <div>
          <b>School-aware</b>
          <span>Keep each school’s records separate</span>
        </div>
        <div>
          <b>Responsive</b>
          <span>Use on desktop, tablet, or mobile</span>
        </div>
      </section>

      <section className="saga-features" id="tools">
        <div className="saga-section-heading">
          <span className="saga-kicker">TOOLS THAT FIT THE CLASSROOM</span>
          <h2>Everything you need to manage<br />a class record.</h2>
          <p>
            Purpose-built tools give teachers a clear way to record work and students a simple way
            to follow results.
          </p>
        </div>
        <div className="saga-feature-grid">
          {features.map(feature => (
            <article className="saga-feature-card" key={feature.title}>
              <span className="saga-feature-icon">{feature.icon}</span>
              {feature.status && <small className="saga-feature-status">{feature.status}</small>}
              <h3>{feature.title}</h3>
              <p>{feature.body}</p>
            </article>
          ))}
        </div>
      </section>

      <DemoPromo />

      <section className="saga-workflow" id="how-it-works">
        <div>
          <span className="saga-kicker">A SIMPLE FLOW</span>
          <h2>From class setup<br />to grade review.</h2>
          <p>
            Teachers choose how their course is graded. Students see their own released results and
            whether those grades are still provisional or finalized.
          </p>
          <Link className="saga-text-link" href={register}>
            Create an account <span>→</span>
          </Link>
        </div>
        <ol>
          <li>
            <span>01</span>
            <div><b>Select a school</b><small>Each school uses its own protected workspace.</small></div>
          </li>
          <li>
            <span>02</span>
            <div><b>Set up a class</b><small>Add a roster, schedule, categories, and assessment items.</small></div>
          </li>
          <li>
            <span>03</span>
            <div><b>Record and review</b><small>Scores calculate as you enter them; attendance stays tied to class dates.</small></div>
          </li>
          <li>
            <span>04</span>
            <div><b>Submit and confirm</b><small>Students first see provisional results. The teacher confirms official submission to the Registrar to mark them final.</small></div>
          </li>
        </ol>
      </section>

      <section className="saga-plans" id="plans">
        <div className="saga-section-heading">
          <span className="saga-kicker">PLANS FOR EVERY SCHOOL SIZE</span>
          <h2>Start free. Grow when you’re ready.</h2>
          <p>Class and student-seat limits apply per academic year; a student in two classes uses two seats.</p>
        </div>
        <div className="saga-plan-grid">
          <article className="saga-plan-card">
            <span className="saga-plan-label">FREEMIUM</span>
            <h3>₱0 <small>forever</small></h3>
            <p>For an individual teacher or a small pilot class setup.</p>
            <ul>
              <li>1 teacher account</li>
              <li>Up to 10 classes per school year</li>
              <li>500 student-class seats per school year</li>
              <li>Gradebook, attendance, Quick Check, and CSV exports</li>
            </ul>
            <Link className="btn btn-outline-primary" href={register}>Start free</Link>
          </article>
          <article className="saga-plan-card featured">
            <span className="saga-plan-popular">FOR GROWING SCHOOLS</span>
            <span className="saga-plan-label">PREMIUM</span>
            <h3>₱499 <small>/ school / month</small></h3>
            <p>For departments and schools with multiple teachers.</p>
            <ul>
              <li>Up to 10 teacher accounts</li>
              <li>Up to 50 classes per school year</li>
              <li>5,000 student-class seats per school year</li>
              <li>Class analytics and teacher grade finalization</li>
              <li>All Freemium gradebook and export tools</li>
            </ul>
            <Link className="btn btn-primary" href={register}>Choose Premium</Link>
          </article>
          <article className="saga-plan-card">
            <span className="saga-plan-label">PRO / ENTERPRISE</span>
            <h3>Custom</h3>
            <p>For larger institutions with specific scale and support needs.</p>
            <ul>
              <li>Custom teacher, class, and student limits</li>
              <li>School-specific setup and onboarding</li>
              <li>Institution-level configuration</li>
              <li>Priority support and rollout planning</li>
            </ul>
            <Link className="btn btn-outline-primary" href={register}>Discuss a plan</Link>
          </article>
        </div>
        <p className="saga-plan-note">
          Paid plan upgrades are provisioned by the SAGA administrator while online billing is being
          prepared. Free plan limits are enforced in the portal.
        </p>
      </section>

      <section className="saga-privacy-band">
        <span className="saga-privacy-icon">⌑</span>
        <div>
          <b>Privacy starts with school boundaries.</b>
          <p>
            Accounts and class data are scoped to a school. Students access only classes linked to
            their account, and teachers manage the records they create.
          </p>
        </div>
        <Link href={privacy}>Read the privacy notice <span>→</span></Link>
      </section>

      <div className="saga-footer">
        <a className="saga-brand" href="/">
          <span className="saga-symbol">S</span>
          <span><b>SAGA</b><small>PORTAL</small></span>
        </a>
        <span>Independent school grade portal</span>
        <div>
          <Link href="/learn">Learning Hub</Link>
          <Link href="/guides">Help &amp; Guides</Link>
          <Link href="/about">About</Link>
          <Link href="/contact">Contact</Link>
          <Link href={privacy}>Privacy notice</Link>
          <Link href="/terms">Terms of Service</Link>
          <Link href={quickCheck}>Quick Check</Link>
          <Link href={signIn}>Sign in</Link>
        </div>
        <small className="saga-disclaimer">
          SAGA Portal is an independently operated service and is not an official school system
          unless a school expressly adopts it.
        </small>
      </div>
    </main>
  );
}
