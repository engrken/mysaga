import Link from "next/link";
import { prisma } from "@/lib/prisma";

export default async function TermsOfServicePage({ searchParams }: { searchParams: Promise<{ schoolId?: string }> }) {
  const { schoolId } = await searchParams;
  const school = schoolId ? await prisma.school.findFirst({ where: { id: schoolId, isActive: true }, select: { name: true } }) : null;
  return (
    <main className="privacy-page legal-page legal-page--terms">
      <article className="privacy-document legal-document">
        <header className="legal-header">
          <Link href="/" className="privacy-back legal-back">← Back to SAGA Portal</Link>
          <p className="legal-eyebrow">SAGA PORTAL <span aria-hidden="true">·</span> SERVICE TERMS</p>
          <h1 className="legal-title">Terms of Service</h1>
          <p className="privacy-updated legal-meta">Effective December 6, 2026 · Version 2026-12-06.1{school ? ` · ${school.name} workspace` : ""}</p>
        </header>
        <div className="alert alert-primary small legal-callout legal-callout--info">Please read these terms before creating an account. Your acceptance is recorded with your account. The Privacy Notice is provided separately and explains personal information handling.</div>

    <h2>1. Agreement and scope</h2>
    <p>These Terms of Service (“Terms”) apply when you create or use an account on SAGA Portal. By selecting “I agree to the Terms of Service” during registration, you accept these Terms. If you do not agree, do not create or use an account.</p>
    <p>SAGA Portal provides tools for school class rosters, assessment records, attendance, grade calculations, and student access to released results. A school’s own policies, instructions, and authorized agreements may also apply to its workspace.</p>

    <h2>2. Accounts and eligibility</h2>
    <p>You must provide accurate information and use the account type that applies to you. Students must use the school and student details requested during registration. Faculty accounts may require an invitation code or school authorization. Do not share your password, impersonate another person, or allow another person to use your account.</p>
    <p>You are responsible for activity performed through your account. Notify your school portal administrator if you believe your account has been accessed or used without permission.</p>

    <h2>3. School records and responsibilities</h2>
    <p>Faculty may use the portal only for authorized educational purposes and must follow their school’s instructions when adding rosters, attendance, assessments, and grades. Students may access only records linked to their own account. Do not access, copy, alter, or disclose another person’s records without authorization.</p>
    <p>Portal calculations and statuses support record management. The school’s authorized academic process determines official grades and corrections. Unless a school has expressly adopted the service, SAGA Portal is an independently operated service and is not an official school system.</p>

    <h2>4. Acceptable use</h2>
    <p>You agree not to misuse the service, bypass access controls, submit false information, upload malicious content, interfere with its operation, or use it to violate another person’s rights or applicable policies. Do not use the portal to publish student records publicly or for unrelated commercial purposes.</p>

    <h3>Google Sign-In and Google Workspace integrations</h3>
    <p>Google Sign-In is an optional way to access an existing, verified SAGA account. It does not create a new SAGA account or grant access to Google Chat or Google Drive. Optional Google Chat and Google Drive connections require separate authorization and are not conditions of using the SAGA gradebook, attendance, or student workspace.</p>
    <p>Embedded Google Chat administration operates through Google Workspace APIs. An authorized teacher may link or create a class Space, synchronize verified class members, and send teacher-authored announcements to that Space. Use of Google Chat must comply with Google's applicable <a href="https://workspace.google.com/terms/use_policy/" target="_blank" rel="noreferrer">Acceptable Use Policy</a> and, for Filamer Christian University workspaces, Filamer Christian University's academic integrity guidelines. Users must also follow their participating school's rules and must not disclose class or student information to unauthorized people.</p>
    <p><strong>Google Chat message history and message/reaction management.</strong> The current production implementation does not request <code>chat.messages.readonly</code> or the broader restricted <code>chat.messages</code> permission. It does not retrieve, edit, or delete existing Google Chat messages or manage reactions; its active <code>chat.messages.create</code> permission is used only for teacher-authored announcements. A future read-only feature may separately request <code>chat.messages.readonly</code> to display messages and reactions. A separate future full-management feature may request <code>https://www.googleapis.com/auth/chat.messages</code>, which permits viewing, composing, sending, updating, and deleting messages, including their content and attached cards, and adding, viewing, and deleting reactions. That broader permission may authorize actions on conversations the connected Google account can access. SAGA intends to limit its own future API operations to class Space(s) explicitly linked by the teacher and to apply SAGA class-role and enrollment checks before displaying or changing messages. Neither capability is active now. Each would require its implementation, class access controls, updated Privacy Notice and in-product disclosures, and separate teacher authorization before use. Message or reaction changes made by a future feature would affect the corresponding content in Google Chat itself and remain subject to Google's retention/history settings and Workspace controls.</p>
    <p><strong>Google Drive uploads and shared links.</strong> Teachers and students may separately authorize Google Drive access using Google's <code>drive.file</code> permission. Files larger than 3 MB uploaded through supported Learning and assignment workflows are sent to the connected user's own Google Drive. SAGA then creates or adjusts an <strong>Anyone with the link · Viewer</strong> permission so the intended class recipient can open the file. Anyone who obtains the URL may be able to view or download the file; it is not limited to enrolled users. Do not upload confidential or restricted materials through this public-link workflow unless you are authorized and accept that sharing consequence. Removing a SAGA attachment or disconnecting Google Drive does not delete the Drive original or automatically revoke its sharing permission; the file owner must manage those controls in Google Drive.</p>
    <p><strong>Disconnecting and revoking Google access.</strong> A user may disconnect an integration from its controls in SAGA Portal and may revoke SAGA Portal's Google account access at any time through <a href="https://myaccount.google.com/permissions" target="_blank" rel="noreferrer">Google Account Security Settings</a>. Revocation prevents future Google API access after Google applies the change. It does not delete Google Chat Spaces or messages, remove existing Chat memberships, delete Drive files, or automatically revoke Drive sharing links. Those items may require separate action in Google Chat, Google Drive, or SAGA Portal.</p>

    <h3>Class conversations, attachments, and external files</h3>
    <p>SAGA Class Chats is a separate, SAGA-hosted class conversation service. Messages are stored in SAGA and can be accessed only by the assigned teacher and students enrolled in the same school and class. Users may upload one attachment of up to 5 MB with a class-chat message. Other supported class materials and assignment files up to 3 MB use private Cloudflare R2 storage and are served through class or submission access checks. Do not post messages or upload materials unless you have the right to share them with the class.</p>
    <p>Teachers and students may also provide external file links from supported services such as Google Drive, OneDrive, Dropbox, Box, or MEGA. SAGA may retain the URL and attachment metadata, but the file remains hosted and access-controlled by the external provider. You are responsible for having the right to share the file and ensuring its permissions allow the intended recipients to access it. External destinations are governed by their own terms and privacy policies.</p>

    <h3>Virtual Assistant and COGNIX</h3>
    <p>The SAGA Virtual Assistant is a read-only aid for SAGA feature guidance and approved class-level summaries. It does not change grades, attendance, or academic records and does not replace an authorized teacher, Registrar, or school decision. Class-level questions are processed inside SAGA. For general SAGA system-help requests, SAGA sends the configured COGNIX service only a fixed, allowlisted help-topic code and random request identifier—not the typed question, class identifier, teacher or student details, or academic records. The separate COGNIX teacher-summary function is disabled. Assistant responses are guidance and may be incomplete or inaccurate; users must verify important information through official school processes.</p>

    <h3>Transactional email, advertisements, and sponsored links</h3>
    <p>SAGA may send transactional emails for account verification, password recovery, security alerts, email changes, school invitations, grade-verification notices, and school billing reminders. Keep your registered email address current and protect verification codes and account links. These emails are service notifications and do not replace official school communication unless your school says otherwise.</p>
    <p>SAGA may display Google AdSense advertising on public pages and identify sponsored partners through clearly labeled sponsor placements or links. The advertising script may contact Google even on pages where no visible ad unit is shown. Google advertising and sponsored destinations are operated by third parties and are subject to their own terms, cookies, privacy notices, and settings. SAGA does not endorse third-party content or guarantee the products or services advertised. Your use of those destinations is at your own discretion.</p>

    <h2>5. Information and privacy</h2>
    <p>Use of the service may involve account details and education records needed to provide its functions. The <Link href={schoolId ? `/privacy?schoolId=${encodeURIComponent(schoolId)}` : "/privacy"}>Privacy Notice</Link> describes the information handled for a school workspace and how to direct questions or requests. School users must follow their school’s privacy instructions when handling student information.</p>

    <h2>6. Content and service materials</h2>
    <p>You retain responsibility for information you enter and must have authority to provide it. You authorize the service to host and process that information only as needed to operate the portal and its requested features. SAGA Portal names, interface, and software are protected by applicable intellectual-property rights; these Terms do not transfer ownership of them to you.</p>

    <h2>7. Availability, plans, and changes</h2>
    <p>Access may depend on an active school workspace, the applicable plan, and school configuration. Features and limits may change; any applicable plan fees will be shown through the service or communicated by the service operator before activation. The service may be unavailable during maintenance or due to technical issues.</p>

    <h2>8. Suspension and account closure</h2>
    <p>Access may be restricted or an account may be suspended when necessary to protect users, records, service security, or to comply with school instructions or applicable requirements. Contact your school administrator about access, class membership, or an account closure request. School record retention may be governed by the school’s policy.</p>

    <h2>9. Service limitations</h2>
    <p>The portal is provided as an administrative tool. You should review important entries and calculations before relying on them. To the extent allowed by applicable law, the service operator is not responsible for decisions made by a school or for losses caused by inaccurate information entered by a user, unauthorized account sharing, or a temporary interruption. Nothing in these Terms removes rights that cannot lawfully be excluded.</p>

    <h2>10. Updates and contact</h2>
    <p>These Terms may be updated as the service changes. If an update requires renewed acceptance, the portal will request it before the affected account continues using the applicable service. For questions about an account or school records, contact the school portal administrator. For service questions, use the contact channel provided by the SAGA Portal operator.</p>

    <div className="privacy-footer legal-footer">These Terms are a service agreement template for SAGA Portal. A participating school may need to adopt or supplement them for its own use. The Privacy Notice remains a separate document.</div>
    <div className="mt-4 legal-actions"><Link className="btn btn-primary" href="/register">Create an account</Link></div>
      </article>
    </main>
  );
}
