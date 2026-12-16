"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import packageJson from "../../package.json";
import { facultyManual, schoolAdminManual, studentManual, supportFaqs, tenantManagerManual } from "@/data/support-guides";

type GuideRole = "TEACHER" | "STUDENT";
type GuideTab = "quick" | "faq" | "student" | "faculty" | "admin" | "tenant-manager";

const steps = {
  TEACHER: [
    { title: "Welcome to your faculty workspace", text: "Start from Overview. Review your classes, student counts, upcoming assessments, attendance summaries, and items that need attention." },
    { title: "Set up your classes", text: "Open My classes and confirm the course code, class ID, term, academic year, meeting schedule, and class details." },
    { title: "Prepare the student roster", text: "Add or import the correct students. Check each Student ID and school email against the official Student Directory before recording grades." },
    { title: "Configure your gradebook", text: "Set up course components, nested categories, their weights, and assessment items. Review the allocation preview before entering scores." },
    { title: "Record class work", text: "Use Record Scores for assessment marks and Attendance for each class meeting. Review calculations and attendance summaries before submitting records." },
    { title: "Review, share, and get support", text: "Check the displayed grade status and student visibility before sharing results. Reopen Help & guides any time for the Faculty Manual and full Support Center." }
  ],
  STUDENT: [
    { title: "Welcome to your student portal", text: "Choose the school where you are enrolled and sign in with your registered email or Student ID and password." },
    { title: "Complete account setup", text: "Use the registration OTP if you are creating your own account. If your school created an account for you, open its activation email and set your own password." },
    { title: "Open your Academic overview", text: "Your linked classes and grade information made available by your instructors appear here. Ask your instructor if a class is missing." },
    { title: "Review your grades", text: "Open a class or grade card to review the reported course result and the assessment details released to students. Check whether the record is Draft, Provisional, or Final." },
    { title: "Keep your account secure", text: "Never share your password or email OTP. Use Forgot Password for an existing account when you no longer know its password." },
    { title: "Get help whenever you need it", text: "Open Help & guides for FAQs and the Student Manual. You can close this tour and reopen it later from the portal." }
  ]
} satisfies Record<GuideRole, Array<{ title: string; text: string }>>;

function ArticleList({ articles }: { articles: typeof studentManual }) {
  return <div className="help-manual">{articles.map(article => <article key={article.title}><h3>{article.title}</h3><p>{article.text}</p></article>)}</div>;
}

export function OnboardingGuide({ role, open, onClose, onOpenHelp }: { role: GuideRole; open: boolean; onClose: () => void; onOpenHelp: () => void }) {
  const [step, setStep] = useState(0);
  useEffect(() => { if (open) setStep(0); }, [open]);
  if (!open) return null;
  const items = steps[role];
  const current = items[step];
  return <div className="guide-overlay" role="presentation" onMouseDown={event => { if (event.target === event.currentTarget) onClose(); }}>
    <section className="guide-dialog onboarding-dialog" role="dialog" aria-modal="true" aria-labelledby="onboarding-title">
      <button type="button" className="guide-close" aria-label="Close onboarding guide" onClick={onClose}>×</button>
      <span className="guide-eyebrow">WELCOME TO SAGA PORTAL</span>
      <div className="guide-progress" aria-label={"Step " + (step + 1) + " of " + items.length}>{items.map((_, index) => <span key={index} className={index <= step ? "done" : ""}/>)}</div>
      <span className="guide-step-label">STEP {step + 1} OF {items.length}</span>
      <h2 id="onboarding-title">{current.title}</h2>
      <p>{current.text}</p>
      <div className="guide-actions">
        <button type="button" className="btn btn-link guide-skip" onClick={onClose}>Skip guide</button>
        <button type="button" className="btn btn-outline-secondary" onClick={onOpenHelp}>Help &amp; manuals</button>
        {step > 0 && <button type="button" className="btn btn-outline-secondary" onClick={() => setStep(value => value - 1)}>Back</button>}
        <button type="button" className="btn btn-primary" onClick={() => step === items.length - 1 ? onClose() : setStep(value => value + 1)}>{step === items.length - 1 ? "Finish guide" : "Next"}</button>
      </div>
      <small className="guide-revisit-note">You can reopen this tour later from Help &amp; guides.</small>
    </section>
  </div>;
}

export function HelpCenter({ role, open, initialTab = "quick", pageContext, onClose, onStartTour, canManageSchool = false, isTenantManager = false }: {
  role: GuideRole; open: boolean; initialTab?: GuideTab; pageContext: string; onClose: () => void; onStartTour: () => void; canManageSchool?: boolean; isTenantManager?: boolean;
}) {
  const [tab, setTab] = useState<GuideTab>(initialTab);
  useEffect(() => {
    if (open) {
      const deniedSchoolGuide = initialTab === "admin" && !canManageSchool;
      const deniedTenantGuide = initialTab === "tenant-manager" && !isTenantManager;
      setTab(deniedSchoolGuide || deniedTenantGuide ? "quick" : initialTab);
    }
  }, [open, initialTab, canManageSchool, isTenantManager]);
  if (!open) return null;
  return <div className="guide-overlay" role="presentation" onMouseDown={event => { if (event.target === event.currentTarget) onClose(); }}>
    <section className="guide-dialog help-dialog" role="dialog" aria-modal="true" aria-labelledby="help-title">
      <header className="help-header"><div><span className="guide-eyebrow">SAGA PORTAL SUPPORT</span><h2 id="help-title">Help &amp; guides</h2><p>Guidance for {pageContext} and the rest of your portal.</p></div><button type="button" className="guide-close" aria-label="Close Help & guides" onClick={onClose}>×</button></header>
      <nav className="help-tabs" aria-label="Help topics">
        <button type="button" className={tab === "quick" ? "active" : ""} onClick={() => setTab("quick")}>Quick guide</button>
        <button type="button" className={tab === "faq" ? "active" : ""} onClick={() => setTab("faq")}>FAQs</button>
        <button type="button" className={tab === "student" ? "active" : ""} onClick={() => setTab("student")}>Student manual</button>
        <button type="button" className={tab === "faculty" ? "active" : ""} onClick={() => setTab("faculty")}>Faculty manual</button>
        {canManageSchool && <button type="button" className={tab === "admin" ? "active" : ""} onClick={() => setTab("admin")}>School admin</button>}
        {isTenantManager && <button type="button" className={tab === "tenant-manager" ? "active" : ""} onClick={() => setTab("tenant-manager")}>Tenant manager</button>}
      </nav>
      <div className="help-content">
        {tab === "quick" && <div className="help-quick-guide">
          <h3>{role === "TEACHER" ? "Faculty quick start" : "Student quick start"}</h3>
          <p>{role === "TEACHER"
            ? "Begin with Overview, confirm your classes and roster, configure grading categories and assessment items, then record scores and attendance. Review the record status before sharing results."
            : "Use the correct school and the email or Student ID registered by your school. Complete account activation or email verification when prompted, then open Academic overview to review your linked classes and released grade information."}</p>
          <div className="help-quick-actions">
            <button type="button" className="btn btn-primary btn-sm" onClick={onStartTour}>Start the guided tour</button>
            <button type="button" className="btn btn-outline-secondary btn-sm" onClick={() => setTab(role === "TEACHER" ? "faculty" : "student")}>Open {role === "TEACHER" ? "Faculty" : "Student"} Manual</button>
            <Link href="/support" className="btn btn-link btn-sm">Open full Support Center</Link>
          </div>
        </div>}
        {tab === "faq" && <div className="help-faq-list">{supportFaqs.map(({ question, answer }) => <details key={question}><summary>{question}</summary><p>{answer}</p></details>)}</div>}
        {tab === "student" && <><p className="help-intro">Student instructions for account setup, class access, grades, and account security.</p><ArticleList articles={studentManual}/></>}
        {tab === "faculty" && <><p className="help-intro">Faculty instructions for class setup, roster maintenance, grading, attendance, and learning tools.</p><ArticleList articles={facultyManual}/></>}
        {tab === "admin" && canManageSchool && <><p className="help-intro">For authorized school administrators. Always verify school records before changing an account or roster status.</p><ArticleList articles={schoolAdminManual}/></>}
        {tab === "tenant-manager" && isTenantManager && <><p className="help-intro">For the designated SAGA platform tenant manager. Covers workspace creation, administrator invitations, plan and subscription controls, manual billing, and the school handoff.</p><ArticleList articles={tenantManagerManual}/></>}
      </div>
      <footer className="help-footer"><span>Need assistance? Contact your school portal administrator.</span><Link href="/support">Full Support Center</Link><button type="button" className="btn btn-outline-secondary btn-sm" onClick={onClose}>Close</button></footer>
    </section>
  </div>;
}

export function SupportPageView() {
  const [tab, setTab] = useState<GuideTab>("quick");
  return <main className="saga-support-page">
    <div className="saga-support-content">
      <nav className="saga-support-back"><Link href="/">← SAGA Portal</Link></nav>
      <header className="saga-support-header">
        <span className="guide-eyebrow">SAGA PORTAL SUPPORT</span>
        <h1>Help &amp; guides for every user</h1>
        <p>Step-by-step onboarding, account help, and practical guides for students, faculty, and authorized school administrators. The designated tenant manager receives an additional platform-operations manual after signing in.</p>
        <span className="saga-support-version">Current release: v{packageJson.version}</span>
      </header>
      <section className="saga-support-start-grid" aria-label="Choose your onboarding guide">
        <button type="button" onClick={() => setTab("student")}><span>STUDENT</span><strong>Set up your student account</strong><small>Registration, activation, class access, grades, and password recovery</small></button>
        <button type="button" onClick={() => setTab("faculty")}><span>FACULTY</span><strong>Start teaching with SAGA</strong><small>Faculty registration, classes, student rosters, grading, and attendance</small></button>
        <button type="button" onClick={() => setTab("admin")}><span>SCHOOL ADMIN</span><strong>Manage school accounts</strong><small>Directory records, account creation, verification, removal, and restoration</small></button>
      </section>
      <nav className="help-tabs saga-support-tabs" aria-label="Support center sections">
        <button type="button" className={tab === "quick" ? "active" : ""} onClick={() => setTab("quick")}>Start here</button>
        <button type="button" className={tab === "faq" ? "active" : ""} onClick={() => setTab("faq")}>FAQs</button>
        <button type="button" className={tab === "student" ? "active" : ""} onClick={() => setTab("student")}>Student manual</button>
        <button type="button" className={tab === "faculty" ? "active" : ""} onClick={() => setTab("faculty")}>Faculty manual</button>
        <button type="button" className={tab === "admin" ? "active" : ""} onClick={() => setTab("admin")}>School admin</button>
      </nav>
      <section className="saga-support-panel" aria-live="polite">
        {tab === "quick" && <div className="saga-support-start">
          <h2>Choose the guide for your role</h2>
          <p>New students should start with the Student Manual. Teachers should follow the Faculty Manual. School administrators should use the School Admin guide for school-level directory and account actions. The designated tenant manager can open the separate Tenant Manager Manual inside the signed-in portal.</p>
          <div className="saga-support-links">
            <Link href="/register">Create an account</Link>
            <Link href="/login">Sign in</Link>
            <Link href="/forgot-password">Forgot password</Link>
            <Link href="/privacy">Privacy Notice</Link>
            <Link href="/terms">Terms of Service</Link>
          </div>
        </div>}
        {tab === "faq" && <div className="help-faq-list">{supportFaqs.map(({ question, answer }) => <details key={question}><summary>{question}</summary><p>{answer}</p></details>)}</div>}
        {tab === "student" && <><h2>Student Manual</h2><p className="help-intro">From first-time registration to reviewing your academic progress.</p><ArticleList articles={studentManual}/></>}
        {tab === "faculty" && <><h2>Faculty Manual</h2><p className="help-intro">From faculty onboarding to class setup, grading, attendance, and student communication.</p><ArticleList articles={facultyManual}/></>}
        {tab === "admin" && <><h2>School Administrator Manual</h2><p className="help-intro">For authorized school administrators and tenant managers. These procedures can affect access to student accounts and academic records.</p><ArticleList articles={schoolAdminManual}/></>}
      </section>
      <footer className="saga-support-footer"><span>For school-specific directory, enrollment, or grade corrections, contact your school's authorized portal administrator.</span><Link href="/login">Return to SAGA Portal</Link></footer>
    </div>
  </main>;
}
