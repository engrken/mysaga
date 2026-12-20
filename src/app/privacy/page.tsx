import Link from "next/link";
import { prisma } from "@/lib/prisma";
import { SAGA_PRIVACY_NOTICE_EFFECTIVE_DATE, SAGA_PRIVACY_NOTICE_VERSION } from "@/lib/privacy-notice";

type PrivacyPageProps = {
  searchParams: Promise<{ schoolId?: string }>;
};

export default async function PrivacyPage({ searchParams }: PrivacyPageProps) {
  const { schoolId } = await searchParams;
  const school = schoolId
    ? await prisma.school.findFirst({
        where: { id: schoolId, isActive: true },
        select: {
          name: true,
          privacyController: true,
          privacyContactEmail: true,
          privacyPolicyUrl: true
        }
      })
    : null;

  const platformPrivacyEmail = process.env.SAGA_PRIVACY_CONTACT_EMAIL?.trim() || "";
  const schoolName = school?.name || "the school that provides your SAGA Portal access";
  const schoolContact = school?.privacyContactEmail?.trim() || "";
  const platformContact = platformPrivacyEmail;

  return (
    <main className="privacy-page legal-page legal-page--privacy">
      <article className="privacy-document legal-document">
        <header className="legal-header">
          <Link href="/" className="privacy-back legal-back">← Back to SAGA Portal</Link>
          <p className="legal-eyebrow">SAGA PORTAL <span aria-hidden="true">·</span> PRIVACY &amp; DATA PROTECTION</p>
          <h1 className="legal-title">Privacy Notice</h1>
          <p className="privacy-updated legal-meta">
            Effective {SAGA_PRIVACY_NOTICE_EFFECTIVE_DATE} · Version {SAGA_PRIVACY_NOTICE_VERSION}
            {school ? ` · ${school.name} workspace` : ""}
          </p>

          <p className="legal-lead">
            SAGA Portal (School Assessment, Grading &amp; Analytics) provides tools for
            schools and teachers to manage classes, attendance, assessments, learning
            activities, grades, and student access to academic information. This notice
            explains what information the service handles, why it is used, how it may
            be shared, and how privacy requests can be made.
          </p>
        </header>

        <div className="alert alert-warning small legal-callout legal-callout--caution" role="note">
          <strong>School responsibility.</strong> SAGA Portal is an independently
          operated service and is not an official system of a school unless that
          school has separately authorized or adopted it. A participating school
          determines the educational purposes for its workspace and remains
          responsible for giving students and other affected people the notices and
          instructions required for its use. Do not enter real student information
          unless your school has approved the use of the service.
        </div>

        <h2>1. Who is responsible for the information?</h2>
        <p>
          For student directories, class rosters, attendance, assessment results,
          submissions, and other school records, the participating school normally
          decides why those records are collected and how they are used. The school is
          therefore the primary contact for requests about those records. SAGA Portal
          provides the hosted software and processes school records to operate the
          service in accordance with the school&apos;s configuration and instructions.
        </p>
        <p>
          SAGA Portal&apos;s operator may separately handle account, service, and security
          information to create accounts, maintain the platform, prevent misuse, and
          provide support. The exact responsibilities of the school and the service
          operator depend on the school&apos;s adoption and service arrangements.
        </p>
        <p>
          {school ? (
            <>
              <strong>Workspace:</strong> {school.name}.{" "}
              <strong>School privacy contact/controller:</strong>{" "}
              {school.privacyController || "Not specified by the school"}.
              {school.privacyPolicyUrl && (
                <>
                  {" "}Read the school&apos;s{" "}
                  <a href={school.privacyPolicyUrl} target="_blank" rel="noreferrer">
                    privacy policy
                  </a>.
                </>
              )}
            </>
          ) : (
            <>
              This is the general SAGA Portal notice. The school-specific controller,
              privacy contact, and school policy may be shown when a workspace-specific
              privacy link is provided.
            </>
          )}
        </p>

        <h2>2. Information the service may process</h2>
        <ul>
          <li>
            <strong>Account and identity details:</strong> name, email address,
            student number or faculty ID, role, school/workspace, course or program,
            year level, section, position, profile image, account status, and
            verification information.
          </li>
          <li>
            <strong>Class and academic records:</strong> subject and class details,
            enrollment, rosters, attendance-related entries, assessment definitions,
            scores, remarks, grade calculations, final grades, grade changes,
            publication and submission status, and related audit history.
          </li>
          <li>
            <strong>Activities and submissions:</strong> lesson and resource
            progress, quiz answers and attempts, assignment text, uploaded file names
            and metadata, external resource links, submitted work, teacher feedback,
            marks, and related timestamps.
          </li>
          <li>
            <strong>Live Quiz session records (when enabled):</strong> session and
            question snapshot details, school/class and participant associations,
            selected responses, server receipt timestamps, correctness results,
            game-only points and speed bonuses, participant presence timestamps,
            and ordered session-event history. A teacher&apos;s one-time join PIN is
            not stored in recoverable form; the application stores a keyed digest.
          </li>
          <li>
            <strong>Announcements and school administration:</strong> SAGA class
            announcement text, publication and expiry settings, pin status, and
            student read timestamps; school profile and contact settings; student
            directory requests and roster changes; school invitations; and, where
            platform billing is used, invoice and manually recorded payment details
            such as amount, currency, method, reference, date, and administrative
            notes.
          </li>
          <li>
            <strong>Account communications:</strong> email verification codes,
            invitations, password-reset and email-change requests, and service or
            billing notifications. Authentication codes and reset tokens are handled
            for the limited purpose of verifying or securing an account.
          </li>
          <li>
            <strong>Profile and school imagery:</strong> profile photographs and
            school or department logos uploaded by authorized users, together with
            their private storage identifiers and file metadata.
          </li>
          <li>
            <strong>Security and technical information:</strong> session and
            authentication data, relevant request and rate-limit information, audit
            events, timestamps, and error or diagnostic details needed to protect
            and maintain the service.
          </li>
          <li>
            <strong>Optional Google Sign-In details:</strong> when a teacher or
            student chooses &quot;Continue with Google&quot;, SAGA receives the Google
            account identifier, verified email address, and basic profile information
            (name and profile picture) through the <code>openid</code>,{" "}
            <code>userinfo.email</code>, and <code>userinfo.profile</code> permissions.
            SAGA stores the stable Google account identifier (`sub`) and verified
            email in a school-scoped identity link so later sign-ins resolve to the
            same existing SAGA account even if the Google email changes. SAGA does not
            store the Google profile picture or Google access/refresh tokens for this
            sign-in, and Google Sign-In does not create a SAGA account.
          </li>
          <li>
            <strong>Virtual Assistant requests:</strong> typed questions and
            responses for the teacher-only SAGA Virtual Assistant, processed to
            classify the request and answer approved class-level questions. The
            assistant conversation is kept in the active page session and is not
            saved as a persistent assistant history.
          </li>
          <li>
            <strong>Portal Chat records:</strong> message text, sender and class
            identifiers, message timestamps, read-receipt timestamps, and attachment
            metadata for internal class conversations. Supported attachments up to
            5 MB are stored in private Cloudflare R2 and retrieved through
            authenticated class-access checks. Teachers may access conversations
            for classes they teach; students may access only same-school classes
            where they have a matching enrollment. The current interface does not
            provide per-message editing or deletion.
          </li>
          <li>
            <strong>Optional Google Chat Space-management details:</strong> a teacher
            may connect a Google account to list or create Spaces and manage tracked
            class memberships. SAGA processes the teacher&apos;s Google account
            identifier, verified email, the approved Space and membership scopes,
            encrypted teacher access and refresh tokens, enrolled students&apos;
            verified email addresses, and Google Space or membership identifiers
            and statuses needed for invitations and removals. SAGA does not request
            Google Chat message-reading or message-creation permissions and does
            not use these credentials to read, send, or store Google Chat messages.
            Students do not need a Google Chat OAuth connection to use Portal Chat.
          </li>
          <li>
            <strong>Optional Google Drive connection details:</strong> when
            a teacher or student separately connects Drive, SAGA processes the
            verified Google account email, the approved <code>drive.file</code>
            permission, encrypted access and refresh tokens, Drive file identifiers
            and links, upload metadata, and information needed to associate a
            teacher&apos;s class material or a student&apos;s assignment submission with the
            relevant SAGA class or activity.
          </li>
        </ul>

        <h2>3. Why the information is used</h2>
        <p>The service uses information only as needed to provide and protect its functions, including to:</p>
        <ul>
          <li>create and verify teacher and student accounts, authenticate users, and manage access;</li>
          <li>match students to the correct school directory, class, and enrollment;</li>
          <li>record attendance, assessments, quiz attempts, lesson progress, submissions, scores, grade calculations, and teacher feedback;</li>
          <li>when Live Quiz is enabled, host real-time class quiz sessions, verify class participation, receive answer receipts, display game-only leaderboards, and troubleshoot session delivery;</li>
          <li>create, publish, schedule, pin, expire, archive, and display class announcements, including student read status;</li>
          <li>show students the class content and academic results that their school or teacher makes available to them;</li>
          <li>administer school workspaces, student directories, invitations, platform invoices, and manually recorded payments;</li>
          <li>send verification, invitation, account-recovery, and necessary service emails;</li>
          <li>operate native SAGA Portal Chat for authorized class conversations, deliver private chat attachments, and manage optional Google Chat class Spaces and tracked memberships separately from message content;</li>
          <li>maintain system security, investigate suspected misuse, troubleshoot errors, and keep appropriate audit records; and</li>
          <li>meet applicable legal, regulatory, school-record, and service-administration requirements.</li>
        </ul>
        <p>
          <strong>Live Quiz visibility and academic separation.</strong> When the
          feature is enabled, the authorized host teacher can see enrolled participant
          names and the named game leaderboard. Students can see their own score and
          rank, while peer leaderboard entries use anonymized labels. Live Quiz points
          and speed bonuses are game-only: they do not create regular LMS quiz attempts
          or responses and do not automatically update academic grades.
        </p>
        <p>
          <strong>Local Live Quiz answer recovery.</strong> While a student is
          participating in a Live Quiz, an answer that has not yet been confirmed
          by SAGA may be kept in that browser profile&apos;s local IndexedDB storage,
          scoped to the session and participant, so the student can retry after a
          temporary connection failure. These local retry copies remain until SAGA
          confirms them or the student explicitly discards them through the
          recovery control. The copy is not encrypted by the SAGA application;
          anyone with access to the same unlocked browser profile or device may
          be able to inspect it. Students should use a trusted device/profile and
          sign out when using a shared device. Clearing the browser&apos;s site data
          or losing access to that browser profile may remove unconfirmed local
          copies. They are separate from the server&apos;s durable answer receipts
          and session records.
        </p>
        <p>
          The school is responsible for determining and documenting the lawful basis
          for its use of student and academic information under applicable law. A
          school should not treat a student&apos;s use of the portal as blanket consent
          for unrelated processing.
        </p>

        <h2>4. Google Sign-In and Google Chat integration</h2>
        <p>
          <strong>Google Sign-In (optional).</strong> A teacher or student may sign in
          to an existing SAGA account with Google instead of a password. Google&apos;s
          authorization response supplies a stable Google account identifier and
          verified email. SAGA stores the stable Google subject and verified email
          in a school-scoped identity link to the existing account. The subject is
          the durable link key; email is checked when the link is first created.
          SAGA uses the Google name and picture only to show which Google account is
          signing in. This request does not grant access to Google Chat or Google
          Drive and stores no Google access or refresh token for this sign-in.
        </p>
        <p>
          <strong>Native SAGA Portal Chat.</strong> Portal Chat is SAGA&apos;s internal
          class-messaging feature and does not depend on Google Chat authorization.
          SAGA stores message text, sender and class association, message timestamps,
          and read-receipt information in its own database. Teachers may access
          conversations for classes they teach. Students may access only classes in
          their own school where they have a matching enrollment. SAGA checks these
          permissions on each message and attachment request.
        </p>
        <p>
          Portal Chat supports text messages and supported file attachments up to
          5 MB. Attachments are stored in private Cloudflare R2 and served through
          authenticated SAGA routes; SAGA does not create public source-file links.
          The current interface does not provide per-message editing or deletion.
          Message and attachment records may be retained under participating-school
          records policies and SAGA&apos;s applicable service data-lifecycle rules. No
          fixed retention period is promised by this notice.
        </p>
        <p>
          <strong>Optional Google Chat Space administration.</strong> A teacher may
          separately connect a Google account to list available Spaces, create a
          dedicated class Space, link an existing Space, synchronize verified class
          membership, and open the linked Space directly in Google Chat. The
          integration is optional and is not needed to use Portal Chat.
        </p>
        <p>
          The teacher&apos;s Google Chat connection requests only the permissions needed
          for Space and membership administration:
          <code>chat.spaces.readonly</code> to list and inspect Spaces,
          <code>chat.memberships</code> to view, add, and remove tracked class
          memberships, and <code>chat.spaces.create</code> to create a dedicated
          Space. SAGA does not request <code>chat.messages.create</code> or
          message-reading scopes. Students do not need a separate Google Chat
          connection to send messages in Portal Chat.
        </p>
        <p>
          SAGA does not read or send Google Chat message content through the Google
          Chat API. When a user opens an external Google Chat Space, messages,
          attachments, replies, and reactions are handled by Google Chat under
          Google&apos;s controls and terms. SAGA does not copy that external conversation
          history into Portal Chat, and Portal Chat messages are not synchronized
          to Google Chat.
        </p>
        <p>
          To operate Space administration, SAGA processes the connecting teacher&apos;s
          Google account identifier and verified email, the approved permission
          list, encrypted access and refresh tokens, enrolled students&apos; verified
          email addresses, and Google Space and membership identifiers and statuses
          needed to track invitations and removals. A teacher can disconnect the
          Google account from SAGA&apos;s integration controls or revoke the authorization
          through their Google Account security settings. Disconnecting in SAGA
          removes the locally stored Chat tokens and stops Space-management calls;
          it does not itself revoke the consent saved by Google. It also does not
          delete an external Google Chat Space or its messages and does not
          automatically remove existing Space memberships. Google revocation applies
          across the SAGA Google Cloud project and may invalidate the same account&apos;s
          separate SAGA Google Drive grant, so Drive may need to be reconnected.
          SAGA does not use Google Chat user data to train, retrain, or improve
          machine-learning or AI models.
        </p>

        <h2>5. Learning files, profile images, Google Drive, and external links</h2>
        <p>
          Teachers and students may separately connect Google Drive from their respective
          Learning or assignment workspaces. Each teacher or student has an independent
          OAuth connection record using Google&apos;s <code>drive.file</code> permission.
          This is not Google Sign-In and does not change how users sign in to SAGA.
          Google Chat authorization and credentials remain separate.
        </p>
        <p>
          Supported Learning class materials and student assignment submissions up to
          3 MB are uploaded to private Cloudflare R2 storage and retrieved through
          authenticated class, teacher, or submission access checks. Files larger than
          3 MB are uploaded to the connected teacher&apos;s or student&apos;s own Google Drive
          through a separate <code>drive.file</code> connection, subject to Google&apos;s
          5 TB per-file limit, available Drive storage, account upload quotas, and
          school Workspace policy. SAGA verifies the file metadata and its
          relationship to the relevant class or assignment before attaching it to
          the record.
        </p>
        <p>
          Image files pasted from the clipboard or dropped into the Content Canvas
          for Lessons, Assignments, Resources, and legacy paged lessons are stored
          in the existing private Cloudflare R2 bucket under a separate image path,
          up to 5 MB per image. Supported formats are JPEG, PNG, WebP, and GIF.
          SAGA may resize large images and convert suitable JPEG images to WebP.
          Images inserted by HTTPS URL remain hosted by their original provider and
          are not copied into R2. SAGA stores each uploaded image reference with its
          class or lesson relationship and serves inline images only after checking
          the teacher&apos;s class ownership or the student&apos;s enrollment,
          publication, availability, and applicable lesson-prerequisite access.
          These inline images are not public R2 objects and are separate from ordinary
          downloadable lesson attachments; the 5 MB inline-image limit does not
          change the 3 MB limit for those attachments.
        </p>
        <p>
          Profile images and school or department logos are stored as private Vercel
          Blob objects. Older activity materials that were uploaded through an earlier
          Vercel Blob workflow may still be served through authenticated access routes
          while referenced by existing records. Earlier SAGA-native class-chat
          attachments may remain in private Cloudflare R2 storage as described above.
        </p>
        <p>
          For new Google Drive uploads, SAGA grants an individual
          <strong>user · reader</strong> permission to each verified Google account
          authorized for the relevant class material or assignment submission. The
          recipient must sign in to Google with that exact account; an unrelated
          Google account cannot open the file. SAGA records the school, class,
          uploader, recipient identity, and Google permission ID so access can be
          reconciled. Some older files may still have legacy <strong>Anyone with the
          link · Viewer</strong> permissions until they are audited and migrated.
          Those legacy links may remain accessible to anyone who obtains them, so do
          not treat an old shared URL as private. Teachers and students may also add
          HTTPS share or download links from supported external storage services
          without uploading a local copy; the external provider controls those links.</p>
        <p>
          The <code>drive.file</code> grant is scoped to files created or opened through
          the SAGA Drive integration; it does not provide SAGA with general access to
          unrelated files in the user&apos;s Drive. SAGA encrypts stored Drive tokens.
          New uploads use direct permissions for the verified Google accounts
          authorized for the class or submission. SAGA does not request a public
          anyone permission for new uploads. Historical files may still have legacy
          public permissions until their individual migration is completed. Removing
          an attachment from a SAGA record or disconnecting Drive does not delete the
          original Drive file or automatically revoke its Google permissions.</p>

        <p>
          Assignment submissions follow the same storage policy. Files up to and including
          3 MB are stored in private Cloudflare R2 and downloaded through SAGA&apos;s
          authenticated access checks. Files larger than 3 MB are uploaded directly
          to the student&apos;s separately connected Google Drive. SAGA grants
          <strong>user · reader</strong> access to the verified Google account(s)
          linked to the class teacher; the submission is not made public by SAGA.
          Students may also add supported HTTPS share/download links from other
          storage providers. SAGA validates the provider host but cannot verify
          external sharing permissions; students must make sure their teacher can
          access the link.</p>
        <p>
          <strong>Portal Chat attachments and class records.</strong> Portal Chat
          message text, author and class association, timestamps, and read-receipt
          information are stored by SAGA as internal class-conversation records.
          Supported attachments up to 5 MB are stored in private Cloudflare R2 and
          can be retrieved only through authenticated SAGA class-chat routes. The
          external Google Chat integration does not receive or synchronize these
          SAGA messages or attachments. The current Portal Chat interface does not
          offer individual message edit or delete controls.
        </p>

        <h2>6. Who may receive or access information</h2>
        <ul>
          <li>
            <strong>Authorized school users:</strong> teachers and school
            administrators may access records needed for their approved duties and
            within their assigned school workspace.
          </li>
          <li>
            <strong>Students:</strong> students may access their own account and
            the class information or results made available to their account.
          </li>
          <li>
            <strong>Hosting, database, and file-storage providers:</strong> Vercel
            hosts and serves the application and provides private Blob storage for
            profile images, school logos, and legacy activity files; Neon hosts the
            PostgreSQL database; and Cloudflare R2 stores private Learning materials,
            assignment submissions, and historical SAGA-native chat attachments.
            If the optional Live Quiz Pub/Sub transport is enabled, Upstash receives
            short-lived session identifiers and event-sequence wake-up hints so an
            application instance can retrieve authorized session state from SAGA.
            Those hints do not contain student names, PINs, or answer content. These
            providers process technical information or stored records as needed to
            operate their services for SAGA.
          </li>
          <li>
            <strong>Google services:</strong> Google processes identity and
            authorization information for Google Sign-In, Chat, and Drive. Google
            Chat receives the requests needed to select or create class Spaces,
            synchronize class memberships, and send text messages through the
            approved message-creation permission. SAGA does not read Space messages
            or reactions and does not send standalone class-announcement posts
            through Google. Google
            Drive receives files that teachers upload through Learning and files
            that students upload for assignment submissions. New SAGA-managed uploads
            receive direct <em>user · reader</em> permissions for verified Google
            accounts authorized for the class or submission. Legacy files may still
            have public link permissions until individually migrated.
          </li>
          <li>
            <strong>Email delivery provider:</strong> the SMTP service configured
            by the operator (Gmail SMTP by default unless another host is configured)
            receives recipient addresses and the contents of transactional messages.
            These may include verification codes, password-reset links, account and
            security notices, invitations, grade-verification notices, and invoice
            or billing reminders.
          </li>
          <li>
            <strong>COGNIX support service:</strong> for general SAGA system-help
            requests, SAGA sends COGNIX only a fixed, allowlisted help-topic code
            and a random request identifier. The typed question, class identifier,
            workspace data, teacher/student identifiers, and academic records are
            not sent to COGNIX. Class-level assistant answers are generated inside
            SAGA from authorized class metadata and aggregate counts.
          </li>
          <li>
            <strong>Advertising:</strong> Google AdSense Auto ads code is loaded
            only on public Learning Hub content routes (<code>/learn</code> and
            individual <code>/learn/...</code> articles) on <code>sagaportal.online</code>
            and <code>www.sagaportal.online</code>. Google and its advertising
            partners may use cookies or similar technologies to deliver, measure,
            limit, and personalize ads, including based on a visitor&apos;s prior
            visits to this or other websites. Visitors can manage personalized
            advertising in{" "}
            <a href="https://adssettings.google.com/" target="_blank" rel="noreferrer">
              Google Ads Settings
            </a>{" "}
            or opt out of some third-party personalized advertising at{" "}
            <a href="https://www.aboutads.info/choices/" target="_blank" rel="noreferrer">
              aboutads.info
            </a>. The publisher-verification meta tag and ads.txt seller declaration
            identify the publisher relationship; neither one alone serves ads. The
            AdSense loader is not requested on the product landing page, legal or
            support pages, login or registration pages, or authenticated application
            hosts and workspaces. Personalized advertising for visitors in the EEA,
            UK, and Switzerland is subject to Google&apos;s certified CMP and TCF
            requirements; ad personalization depends on a valid compliant consent
            signal.
          </li>
          <li>
            <strong>External file destinations:</strong> when a user follows a
            OneDrive, Dropbox, Box, MEGA, Google Drive, or other supported external
            file link, the browser connects directly to that provider. SAGA may
            retain the external URL and attachment metadata but does not control
            the destination&apos;s hosting, access permissions, cookies, or privacy
            practices. Users should check the destination provider&apos;s sharing
            settings before distributing an external link.
          </li>
          <li>
            <strong>Legal and safety disclosures:</strong> information may be
            disclosed when required by law, valid legal process, or when reasonably
            necessary to protect users, school records, or the security of the service.
          </li>
        </ul>
        <p>
          Provider services, subprocessors, infrastructure regions, and
          configurations may change as the platform evolves. Depending on provider
          routing and configuration, information may be processed or stored outside
          the Philippines.
        </p>
        <p>
          SAGA Portal is not designed to sell personal information or use student
          education records or Google API user data for advertising or ad targeting.
          SAGA does not currently send student grades, attendance, submissions,
          Google Chat data, Google Drive content, or other school records to
          advertising providers for ad selection.
        </p>
        <p>
          <strong>COGNIX and assistant processing.</strong> The SAGA Virtual
          Assistant is available to authenticated, non-demo teachers. The typed
          question is sent to SAGA&apos;s own class-workspace endpoint for intent
          classification and is not saved as assistant conversation history.
          Class-level counts, schedules, course metadata, and activity summaries
          are queried and answered within SAGA. Only general SAGA system-help
          requests trigger an outbound COGNIX request, and that request contains a
          fixed help-topic code and random request identifier—not the typed
          question, class ID, teacher or student identifiers, or academic records.
          The separate COGNIX teacher-summary capability is disabled.
        </p>
        <p>
          <strong>Transactional email.</strong> SAGA sends account verification,
          password recovery and security codes, email-change notices, school
          invitations and activation links, grade-verification notices, and
          billing reminders. The configured SMTP provider may process recipient
          addresses and message contents to deliver these notices. Verification
          challenges and reset tokens are time-limited in SAGA; the recipient&apos;s
          email provider may retain the delivered email under its own retention
          practices.
        </p>
        <p>
          <strong>Advertising and cookies.</strong> The public Learning Hub loads
          the Google AdSense Auto ads script only on its public editorial routes.
          Google and its advertising partners may store or read advertising cookies
          and use similar technologies to deliver, measure, limit, and personalize
          ads based on prior visits to this or other websites. You can manage
          personalized advertising through{" "}
          <a href="https://adssettings.google.com/" target="_blank" rel="noreferrer">
            Google Ads Settings
          </a>{" "}
          and opt out of some third-party personalized advertising through{" "}
          <a href="https://www.aboutads.info/choices/" target="_blank" rel="noreferrer">
            aboutads.info
          </a>. The essential sign-in cookie and temporary Google Sign-In cookies
          are separate from advertising technologies. For traffic from the EEA, UK,
          and Switzerland, personalized advertising is subject to Google&apos;s
          certified CMP and TCF requirements.
        </p>

        <p>
          <strong>AI and machine learning restriction.</strong> SAGA Portal does not
          use Portal Chat message content, Portal Chat attachments, or Google user
          data received for sign-in and Google Chat Space administration to train,
          retrain, or improve machine-learning or AI models. SAGA does not access
          external Google Chat message content through the Google Chat API.
        </p>
        <p>
          <strong>Google API Services User Data Policy.</strong> SAGA Portal&apos;s use
          and transfer of information received from Google APIs to any other app will
          adhere to the <a href="https://developers.google.com/terms/api-services-user-data-policy" target="_blank" rel="noreferrer">Google API Services User Data Policy</a>,
          including the Limited Use requirements. Google user data is used only to
          provide or improve user-facing features that are prominent in SAGA Portal.
          SAGA does not sell Google user data, use it for advertising, or transfer it
          to another app or third party except where permitted by that Policy: to
          provide a user-facing feature visible in the interface with the user&apos;s
          consent, for security purposes, to comply with applicable law, or as part
          of a merger, acquisition, or sale of assets after obtaining the user&apos;s
          explicit prior consent. People do not read Google user data unless the user
          affirmatively agrees to a specific review, access is necessary for security
          or abuse investigation, applicable law requires it, or the data is
          aggregated for permitted internal operations in accordance with applicable
          privacy law.
        </p>

        <h2>7. Storage location and international processing</h2>
        <p>
          The application, database, email, file-storage, and optional integration
          providers may operate infrastructure in different locations. Depending on
          provider configuration and service routing, information may be processed
          or stored outside the Philippines. The school and service operator should
          review provider settings and applicable cross-border transfer safeguards
          before using the service for real student records.
        </p>

        <h2>8. How long information is kept</h2>
        <p>
          SAGA Portal does not apply one universal retention period to every school
          record, and the application does not impose a single automatic deletion
          date across all categories. Schools should set and document retention and
          disposal rules based on educational purposes, their records policies, and
          legal obligations. Account, directory, class, attendance, grade, lesson,
          quiz, submission, announcement, invoice, payment, and audit records may
          remain while the workspace is active or while they are needed for class
          administration, grade verification, security, dispute handling, legitimate
          service administration, or legal compliance. Some temporary verification,
          invitation, session, and recovery items expire under their own workflows.
        </p>
        <p>
          Live Quiz session, participant, answer, and event-history records currently
          have no age-based automatic deletion rule. A participating school should
          define and document its retention and disposal instructions before enabling
          Live Quiz. The separate published-notification outbox is cleaned after
          seven days; this does not delete session records, student responses, or
          event history.
        </p>
        <p>
          When a school authorizes deletion, the operator will handle eligible
          application data in accordance with the service arrangement and applicable
          requirements. Backups, security logs, provider-held copies, and records
          subject to a legal or school retention requirement may not disappear
          immediately. Google Drive files are managed in Google Drive by the file
          owner or organization and are not deleted simply by removing a link from
          SAGA Portal.
        </p>

        <h2>9. Cookies and session security</h2>
        <p>
          SAGA Portal uses an essential session cookie to keep a user signed in and
          enforce account permissions. The session cookie is configured as
          HttpOnly, uses Secure in production, and uses the SameSite=Lax setting.
          Google Sign-In also uses short-lived nonce and PKCE-verifier cookies during
          authorization and may set a short-lived display cookie for the Google
          account name and picture after sign-in; that display cookie is temporary
          and is not stored as a profile record in SAGA&apos;s database.
        </p>
        <p>
          Google AdSense Auto ads may be requested only on the public Learning Hub
          editorial routes at the apex site. The login and registration pages,
          product landing page, legal and support pages, authenticated portal hosts,
          and academic workspaces are not configured to load the AdSense script.
          The publisher-verification meta tag and ads.txt file identify the
          publisher; they do not themselves request ads. Google advertising cookies
          and similar technologies may be used on Learning Hub pages as described
          above.
        </p>
        <p>
          Security measures include password hashing, signed session tokens,
          role-based access checks, school-scoped record access, authentication
          throttling, and encryption of stored Google OAuth tokens. These safeguards
          reduce risk but cannot guarantee that the service or any internet
          transmission is completely secure.
        </p>

        <h2>10. Automated calculations and important decisions</h2>
        <p>
          SAGA Portal can calculate scores and grades using settings entered by
          authorized teachers. These calculations are administrative aids and may
          contain errors if source data or settings are incorrect. Teachers and the
          school must review important results and follow the school&apos;s official
          grading and Registrar procedures. The portal does not replace the school&apos;s
          authority to determine and correct official academic records.
        </p>

        <h2>11. Your privacy rights and how to make a request</h2>
        <p>
          Under the Philippine Data Privacy Act of 2012 (Republic Act No. 10173),
          individuals may have rights to be informed, access their personal
          information, dispute or correct inaccurate information, object to certain
          processing, request blocking or erasure where legally available, seek
          damages where applicable, and lodge a complaint with the National Privacy
          Commission. These rights are subject to the conditions and limitations
          provided by law.
        </p>
        <p>
          For student records, class information, grades, attendance, or school
          account details, send your request first to the school or its designated
          Data Protection Officer/privacy contact. A parent or authorized
          representative may contact the school where appropriate. Include enough
          information for the school to locate the record, but do not send passwords,
          one-time codes, or unnecessary sensitive information.
        </p>
        <p>
          For information handled directly by the SAGA Portal operator, use the
          platform privacy contact below. The operator may coordinate with the
          relevant school where the request concerns records controlled by that
          school. The service may need to verify the requester&apos;s identity and
          authority before taking action.
        </p>

        <h2>12. Children and student information</h2>
        <p>
          The service may contain education records relating to students who are
          minors. Schools and authorized teachers must use the service only for
          approved educational purposes, follow applicable school safeguarding and
          privacy procedures, and obtain any notice, authority, or consent required
          by law and school policy. Students should use the service only through the
          account and access process provided by their school.
        </p>

        <h2>13. Changes to this notice</h2>
        <p>
          This notice may be revised when the service, integrations, providers, or
          applicable requirements change. The effective date and version above
          identify the current notice. Material changes should be communicated
          through the portal or by the participating school where appropriate.
        </p>

        <h2>14. Privacy contacts</h2>
        {schoolContact ? (
          <p>
            <strong>{school?.privacyController || schoolName}:</strong>{" "}
            <a href={`mailto:${schoolContact}`}>{schoolContact}</a>
          </p>
        ) : (
          <p>
            <strong>School records:</strong> Contact the school administrator or
            the school&apos;s designated Data Protection Officer/privacy contact.{" "}
            {school ? "The school has not configured a privacy contact email for this workspace." : ""}
          </p>
        )}
        {platformContact ? (
          <p>
            <strong>SAGA Portal service privacy contact:</strong>{" "}
            <a href={`mailto:${platformContact}`}>{platformContact}</a>
          </p>
        ) : (
          <p>
            <strong>SAGA Portal service privacy contact:</strong> The operator&apos;s
            direct privacy email has not yet been configured for publication.
            Please use the official contact channel through which your school or
            organization provided access to the service.
          </p>
        )}
        <p>
          You may also learn about your rights or the complaint process through the{" "}
          <a href="https://privacy.gov.ph/data-subject-rights/" target="_blank" rel="noreferrer">
            National Privacy Commission&apos;s data subject rights guidance
          </a>{" "}
          and its{" "}
          <a href="https://privacy.gov.ph/filing-a-complaint/" target="_blank" rel="noreferrer">
            complaint procedure
          </a>.
        </p>

        <div className="privacy-footer">
          This notice describes the SAGA Portal service based on its current
          features and configured providers. It is intended to help users understand
          the service; it is not legal advice, a school-specific privacy impact
          assessment, or a certification of compliance. Each participating school
          should review this notice, publish its own controller and contact details,
          and confirm that its use of the service is properly authorized before
          entering real student records.
        </div>
      </article>
    </main>
  );
}
