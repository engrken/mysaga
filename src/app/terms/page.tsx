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
          <p className="privacy-updated legal-meta">
            Effective December 17, 2026 · Version 2026-12-18.1{school ? ` · ${school.name} workspace` : ""}
          </p>
        </header>

        <div className="alert alert-primary small legal-callout legal-callout--info">
          These Terms describe the current SAGA Portal service. The separate{" "}
          <Link href={schoolId ? `/privacy?schoolId=${encodeURIComponent(schoolId)}` : "/privacy"}>Privacy Notice</Link>{" "}
          explains personal-information processing. A participating school may also issue
          its own policies and instructions.
        </div>

        <h2>1. Agreement and scope</h2>
        <p>
          These Terms of Service (“Terms”) apply to your use of SAGA Portal. During
          self-registration, you are asked to agree to these Terms and acknowledge
          that you have read the Privacy Notice. A student account provisioned by a
          school may also be required to accept the current Terms and acknowledge
          the Privacy Notice before the student completes account activation. Do
          not create or use an account if you do not agree to the Terms.
        </p>
        <p>
          SAGA Portal is an independently operated school-management and learning
          support service. It provides school workspaces for class rosters,
          attendance, assessments, grade calculations and release, announcements,
          Learning activities, quizzes, assignments, submissions, and optional
          Google integrations. A school’s own policies, instructions, and separately
          authorized agreements may also apply. Unless a school has expressly adopted
          the service, SAGA Portal is not an official system of that school.
        </p>

        <h2>2. Accounts, access, and school workspaces</h2>
        <p>
          You must provide accurate information and use the account type that applies
          to you. Teacher accounts may be created for an existing school or a new
          school workspace, or through a school invitation. Student registration is
          checked against the school’s student-directory information and uses the
          identity details required by the school. A class invitation or enrollment
          process may be used to associate a student with a class.
        </p>
        <p>
          Google Sign-In is an optional sign-in method for an existing, verified SAGA
          account. SAGA links the stable Google subject to that account within the
          selected school after checking the verified email on first link. Later
          sign-ins use that stable subject even if the Google email changes. Google
          Sign-In does not create a SAGA account or grant Google Chat or Google Drive
          access; those are separate optional connections with separate authorization
          and token records.
        </p>
        <p>
          You are responsible for activity performed through your account. Keep
          passwords, one-time codes, recovery links, and account access private.
          Do not impersonate another person, share an account, bypass school or class
          access controls, or use another person’s Google connection. Notify your
          school administrator or the SAGA service contact if you believe your
          account has been compromised.
        </p>

        <h2>3. School records, grades, and academic decisions</h2>
        <p>
          Teachers may use their assigned workspace for authorized educational
          purposes, including managing class rosters and enrollment, attendance,
          assessment definitions, scores, grading weights, grade equivalents,
          remarks, grade history, and the publication or submission of class records.
          Students may access only the classes and academic information made
          available to their own account under the school’s enrollment and
          publication settings.
        </p>
        <p>
          Grade calculations are produced from the assessment data and grading
          configuration entered by authorized teachers. Draft, submitted, and
          verified statuses describe the portal’s grade workflow; they do not by
          themselves replace a school’s official approval, correction, or Registrar
          process. Teachers and schools remain responsible for checking source data,
          grading rules, calculations, and final academic decisions before relying
          on or submitting a record as official.
        </p>
        <p>
          You must not access, alter, export, publish, or disclose another person’s
          academic information unless your role and the school authorize that action.
          Student grade visibility is controlled through the relevant class and
          school workflow, not by a promise that every saved score is immediately
          visible to students.
        </p>

        <h2>4. Attendance, announcements, and Learning activities</h2>
        <p>
          SAGA includes class attendance workflows and a separate SAGA Announcements
          feature. Authorized teachers may create and manage SAGA announcements,
          including drafts, publication and scheduling, pinning, expiry, archiving,
          and deletion. Students can view published, currently available announcements
          for their enrolled classes; the service may record a student’s read status.
          These notices are created and maintained in SAGA's dedicated Announcements
          area. Google Chat is a separate conversation tool for ordinary class messages;
          the integration does not provide another SAGA announcement composer or send
          SAGA class notices to a linked Space.
        </p>
        <p>
          Depending on school and service configuration, teachers may publish lessons,
          resources, quizzes, and assignments through Learning Management. Students
          may view available activities, record lesson progress, attempt and submit
          quizzes, and submit assignment work where the activity permits it. Teachers
          may review submissions, provide feedback, and grade work. Availability,
          deadlines, attempt rules, publication state, and whether an activity is
          writable may depend on its settings and the active school configuration.
          A feature displayed in an exploration or read-only mode may not accept
          submissions or changes.
        </p>
        <p>
          Do not upload, submit, or share content unless you have the right to provide
          it for the stated class or learning purpose. Do not submit malicious files,
          infringing material, confidential information unrelated to the activity,
          or another person’s work as your own.
        </p>

        <h2>5. Google Chat integration and Class Chats</h2>
        <p>
          Google Chat is an optional integration through Google Workspace APIs initiated
          and authorized by a teacher. It is not required to use the SAGA gradebook,
          attendance, Announcements, Learning activities, or student portal. The teacher may
          list available Google Chat Spaces, create a class Space, link an existing
          Space, synchronize verified class members, and send text messages to the linked
          Space. Students who separately connect their own verified Google account may
          also send text messages from SAGA. The teacher must select the correct Space
          and ensure that its membership and content are appropriate for the class.
          Google Chat use must follow Google's applicable Acceptable Use Policy and
          participating-school rules. For Filamer Christian University workspaces,
          users must also follow the University's academic integrity guidelines.
        </p>
        <p>
          SAGA class notices and teacher-managed announcements remain in the separate
          SAGA Announcements area. The Google Chat integration does not provide a
          second announcement composer or send SAGA class notices to a Google Chat
          Space.
        </p>
        <p>
          <strong>Google Chat permissions.</strong> The teacher's separate Google
          authorization requests <code>chat.spaces.readonly</code> to list and view
          Spaces, <code>chat.memberships</code> to view, invite, and remove tracked
          class memberships, <code>chat.messages.create</code> to send text messages,
          and <code>chat.spaces.create</code> to create a dedicated class Space. A
          student who chooses to send messages from SAGA separately authorizes
          <code>openid</code>, <code>userinfo.email</code>, and
          <code>chat.messages.create</code>. SAGA verifies that the student's Google
          email matches the student's verified SAGA email and stores the student's
          tokens separately. The student permission is used only to create text
          messages and cannot manage Spaces or memberships.
        </p>
        <p>
          <strong>Current Class Chats experience.</strong> The approved permissions
          allow SAGA to manage the linked Space and create text messages, but do not
          allow SAGA to read messages or message events. The embedded Class Chats
          view therefore does not show message history, older messages, message
          search, unread counts, live message updates, reactions, edits, deletions,
          or threaded replies. It provides a text composer for sending a new message.
          Users open the linked Space directly in Google Chat to read the conversation,
          reply in threads, and use Google Chat's message and reaction controls.
          SAGA does not maintain a local archive of Google Chat message content.
        </p>
        <p>
          <strong>Student access and posting.</strong> A student must be enrolled in
          the exact school class and Google Chat must confirm that the student's own
          Google account has joined the linked Space before SAGA will send a message
          on the student's behalf. An invitation that is still pending is not
          sufficient. A student must also connect their own Google account in SAGA;
          its verified email must match the student's verified SAGA email. SAGA uses
          the student's own OAuth connection to create the message and never uses the
          teacher's token to send as a student. A student can open the linked Google
          Chat Space directly to read messages and use its native conversation
          features. Students cannot send as the teacher or manage class Spaces and
          memberships through the embedded SAGA interface.
        </p>
        <p>
          <strong>Message, card, and attachment limits.</strong> SAGA sends text
          messages only. It does not read existing message or card payloads, create
          card payloads, upload Chat attachments, display reactions, edit or delete
          existing messages, or provide an embedded thread-reply interface. Google
          Chat's own application provides those conversation features. Message
          attachments remain in Google Chat and are not copied into SAGA's file
          storage.
        </p>
        <p>
          <strong>Historical SAGA-native messages.</strong> Earlier versions of SAGA
          Class Chats stored a separate native conversation, read receipts, and
          private attachments. Those historical records may remain in SAGA's
          database or private file storage under the applicable school retention
          arrangements. They are not the current Class Chats conversation source,
          are not synchronized with Google Chat, and are not automatically migrated
          or deleted by the interface change.
        </p>
        <p>
          <strong>Google policies and revocation.</strong> Use of Google Chat is
          subject to Google's applicable{" "}
          <a href="https://workspace.google.com/terms/use_policy/" target="_blank" rel="noreferrer">Acceptable Use Policy</a>.
          For Filamer Christian University workspaces, users must also follow the
          University's academic integrity guidelines. Users can review or revoke the
          SAGA connection through{" "}
          <a href="https://myaccount.google.com/permissions" target="_blank" rel="noreferrer">Google Account Security Settings</a>.
          Disconnecting or revoking access does not delete the Google Chat Space or
          its messages and does not automatically remove existing Space memberships;
          those require separate actions in Google Chat or SAGA.
        </p>

        <h2>6. Learning files, Google Drive, and external links</h2>
        <p>
          Supported Learning class materials and student assignment submissions up
          to 3 MB use private Cloudflare R2 storage and are retrieved through
          authenticated class, teacher, or submission access checks. Files larger
          than 3 MB use the connected teacher’s or student’s own Google Drive through
          a separate <code>drive.file</code> authorization, subject to Google Drive
          storage, upload quotas, school policy, and provider limits. SAGA verifies
          the file and its relationship to the relevant class or assignment before
          attaching it to the record.
        </p>
        <p>
          Image files pasted from the clipboard or dropped into the Content Canvas
          for Lessons, Assignments, Resources, and legacy paged lessons are stored
          in the existing private Cloudflare R2 bucket, up to 5 MB per image.
          Supported formats are JPEG, PNG, WebP, and GIF. SAGA may resize large
          images and convert suitable JPEG images to WebP. Images inserted by HTTPS
          URL remain hosted by their original provider and are not copied into R2.
          Uploaded images are displayed through SAGA&apos;s authenticated class
          ownership, enrollment, publication, and applicable lesson-access checks
          rather than public R2 links. This separate inline-image allowance does not
          change the 3 MB limit for ordinary downloadable lesson attachments and
          assignment materials.
        </p>
        <p>
          For new Google Drive uploads, SAGA grants direct
          <strong>user · reader</strong> permissions only to verified Google accounts
          authorized for the class material or assignment submission. Recipients must
          sign in with the exact Google account that received access. SAGA does not
          create public anyone permissions for new uploads. Some historical files may
          still have legacy <strong>Anyone with the link · Viewer</strong> permissions
          until their individual migration is complete; such links may be accessible
          to anyone who obtains them.</p>
        <p>
          The <code>drive.file</code> permission is used for files created or opened
          through the SAGA Drive integration; it is not a general grant to browse
          unrelated Drive content. Removing a SAGA attachment or disconnecting
          Google Drive does not delete the original Drive file or automatically
          revoke its sharing permission. The owner of the connected Google Drive
          account is responsible for reviewing and managing those controls in
          Google Drive.
        </p>
        <p>
          Teachers and students may also provide supported HTTPS file links from
          external services such as Google Drive, OneDrive, Dropbox, Box, or MEGA.
          SAGA may retain the URL and attachment metadata, but the file remains
          hosted and access-controlled by the external provider. You are responsible
          for ensuring that you have the right to share the file and that the
          intended recipients can access it.
        </p>
        <p>
          Profile images and school or department logos are stored in private
          application file storage. Older activity files uploaded through earlier
          storage workflows and historical SAGA-native chat attachments may remain
          accessible through their existing authenticated routes while the
          associated records are retained. Their storage provider and access path
          may differ from the current Learning upload flow.
        </p>

        <h2>7. Virtual Assistant, COGNIX, and transactional email</h2>
        <p>
          The SAGA Virtual Assistant is an optional, read-only feature for
          authenticated, non-demo teachers. It can answer approved class-level
          questions using authorized class metadata and aggregate counts inside
          SAGA. It does not display individual student names, IDs, grades, scores,
          remarks, or attendance marks in chat, change academic records, or replace
          a teacher, school, or Registrar decision. Conversation text is held in
          the active page session and is not saved as a persistent assistant
          conversation history.
        </p>
        <p>
          For general SAGA system-help requests, SAGA may send the configured
          COGNIX service a fixed, allowlisted help-topic code and a random request
          identifier. The typed question, class identifier, teacher or student
          details, and academic records are not sent to COGNIX through this workflow.
          If the COGNIX service is unavailable, SAGA may use its built-in help
          instructions. Assistant responses may be incomplete or inaccurate and
          should be checked against the relevant workspace and school procedures.
          The separate COGNIX teacher-summary function is disabled.
        </p>
        <p>
          SAGA may send transactional emails for account verification, password
          recovery, security codes and alerts, email changes, school invitations
          and activation, grade-verification notices, and school invoice or billing
          reminders. These are service communications and do not replace official
          school notices unless the school says otherwise. Keep your registered
          email address current and protect verification codes and account links.
        </p>

        <h2>8. School administration, plans, and manual billing</h2>
        <p>
          Authorized school administrators may manage their own school profile,
          contact details, student directories, and permitted roster processes.
          Platform administrators may create and manage school workspaces, issue
          invitations, and administer plan settings. Access and available features
          may depend on the school’s active status, subscription configuration,
          and applicable plan limits.
        </p>
        <p>
          Where platform billing is used, invoices and payment entries are
          administrative records maintained by SAGA. A platform administrator
          issues invoices and may manually record that a payment was received or
          void an invoice, including the payment method and reference. This is not an online payment gateway or automatic card/bank collection feature.
          Invoice reminders may be sent to the school’s configured billing contact
          or designated administrator.
        </p>

        <h2>9. Advertising</h2>
        <p>
          Google AdSense Auto ads code is loaded only on public Learning Hub
          editorial routes (<code>/learn</code> and individual <code>/learn/...</code>
          articles) on <code>sagaportal.online</code> and
          <code>www.sagaportal.online</code>. Google and its advertising partners
          may use cookies or similar technologies to deliver, measure, limit, and
          personalize advertisements, including based on a visitor&apos;s prior visits
          to this or other websites. Visitors can manage personalized advertising
          through{" "}
          <a href="https://adssettings.google.com/" target="_blank" rel="noreferrer">
            Google Ads Settings
          </a>{" "}
          or opt out of some third-party personalized advertising at{" "}
          <a href="https://www.aboutads.info/choices/" target="_blank" rel="noreferrer">
            aboutads.info
          </a>. The AdSense loader is not requested on the product landing page,
          legal or support pages, login or registration pages, or authenticated
          portal hosts and academic-workspace screens. Personalized advertising
          for visitors in the EEA, UK, and Switzerland is subject to Google&apos;s
          certified CMP and TCF requirements. The publisher-verification meta tag
          and ads.txt declaration identify the publisher but do not themselves
          request advertisements.
        </p>
        <p>
          External file links connect your browser to the destination provider and
          are governed by that provider's terms and privacy notice. SAGA does not
          control those destinations or guarantee or endorse their content,
          products, or services.
        </p>

        <h2>10. Privacy, content, and intellectual property</h2>
        <p>
          The <Link href={schoolId ? `/privacy?schoolId=${encodeURIComponent(schoolId)}` : "/privacy"}>Privacy Notice</Link>{" "}
          describes the categories of information processed, why they are used,
          the integrations and providers involved, storage and retention
          arrangements, and how to make privacy requests. School users must follow
          their school’s privacy instructions when handling student information.
        </p>
        <p>
          You remain responsible for content you enter or upload and must have
          authority to provide it for the stated educational or service purpose.
          You authorize SAGA to host and process that content only as needed to
          operate the portal and the features you or your school use. You must not
          upload malicious content, infringe another person’s rights, disclose
          school or student information to unauthorized people, or use the service
          for unlawful or unrelated purposes. SAGA Portal’s name, interface, and
          software remain protected by applicable intellectual-property rights;
          these Terms do not transfer ownership of them to you.
        </p>

        <h2>11. Availability, suspension, and service limitations</h2>
        <p>
          The service may be unavailable during maintenance, provider outages,
          security events, or other technical interruptions. Features, plan limits,
          integrations, and workflows may change as the service is maintained.
          Access may be suspended or restricted when reasonably necessary to
          protect users, records, school workspaces, service security, or to comply
          with school instructions or applicable requirements.
        </p>
        <p>
          SAGA is an administrative and learning support tool. Users and schools
          must review important records, calculations, submissions, and decisions
          before relying on them. To the extent permitted by applicable law, the
          service operator is not responsible for academic decisions made by a
          school, inaccurate information entered by a user, unauthorized account
          sharing, or external provider actions. Nothing in these Terms excludes
          rights or liabilities that cannot lawfully be excluded.
        </p>

        <h2>12. Retention, account closure, and changes to these Terms</h2>
        <p>
          School record retention is generally governed by the participating
          school’s purposes, policy, and legal obligations. Closing an account,
          unlinking an integration, or removing an attachment from a SAGA page does
          not necessarily delete school records, historical audit entries, backups,
          external Drive files, Google Drive permissions, or provider-held copies.
          Legacy public Drive links may remain until their individual migration is
          completed.
          Requests about school-controlled records should be directed to the school
          administrator or its designated privacy contact. A school-authorized
          deletion will be handled for eligible SAGA data under the applicable
          service arrangements and legal requirements.
        </p>
        <p>
          The current Terms version is shown above. New users are asked to agree
          during registration. A pending student account may be asked to accept
          the current Terms as part of its activation process. The current
          application records the Terms version and acceptance timestamp at those
          steps; it does not automatically require every already-active account
          to re-accept each published revision. Material changes should be
          communicated through the portal or by the participating school. If a
          future change requires renewed acceptance, the application will identify
          that requirement in the relevant account workflow.
        </p>

        <h2>13. Questions and contact</h2>
        <p>
          For account access, class membership, school records, or school-specific
          policies, contact the school administrator or its designated Data
          Protection Officer/privacy contact. For service questions, use the
          published SAGA Portal service contact shown in the Privacy Notice. A
          school may need to adopt or supplement these service terms for its
          particular educational use.
        </p>

        <div className="privacy-footer legal-footer">
          These Terms describe the service workflows currently implemented in SAGA
          Portal. They are a service agreement template, not legal advice or a
          substitute for a school-specific agreement, privacy impact assessment,
          or review by the appropriate school privacy and legal professionals.
        </div>
        <div className="mt-4 legal-actions">
          <Link className="btn btn-primary" href="/register">Create an account</Link>
        </div>
      </article>
    </main>
  );
}
