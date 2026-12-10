import Link from "next/link";
import { prisma } from "@/lib/prisma";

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
            Effective December 10, 2026 · Version 2.13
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
          service in accordance with the school's configuration and instructions.
        </p>
        <p>
          SAGA Portal's operator may separately handle account, service, and security
          information to create accounts, maintain the platform, prevent misuse, and
          provide support. The exact responsibilities of the school and the service
          operator depend on the school's adoption and service arrangements.
        </p>
        <p>
          {school ? (
            <>
              <strong>Workspace:</strong> {school.name}.{" "}
              <strong>School privacy contact/controller:</strong>{" "}
              {school.privacyController || "Not specified by the school"}.
              {school.privacyPolicyUrl && (
                <>
                  {" "}Read the school's{" "}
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
            SAGA does not store the Google profile picture and does not create a SAGA
            account from a Google sign-in.
          </li>
          <li>
            <strong>Virtual Assistant requests:</strong> typed questions and
            responses for the teacher-only SAGA Virtual Assistant, processed to
            classify the request and answer approved class-level questions. The
            assistant conversation is kept in the active page session and is not
            saved as a persistent assistant history.
          </li>
          <li>
            <strong>Optional Google Chat connection details:</strong> a teacher
            may connect a Google account to manage linked class Spaces, synchronize
            class memberships, and authorize SAGA to read the linked Space feeds.
            SAGA processes the teacher's Google account identifier, verified email,
            approved Chat scopes, and encrypted access/refresh tokens. The normal
            teacher grant separates read-only message access, text-message creation,
            and reaction management. The broader <code>chat.messages</code> scope
            is requested only in a separate, optional authorization when the teacher
            chooses to edit or delete messages authored by that connected account.
            For roster synchronization, SAGA also processes enrolled students'
            verified email addresses and the Google membership identifiers and
            statuses needed to track invitations and removals. A student may
            separately connect their own Google Chat account with the narrower
            <code>chat.messages.create</code> permission plus identity scopes to send
            text messages and reply in existing threads. A separate optional
            <code>chat.messages</code> grant is requested only if the student chooses
            to edit or delete messages authored by that student's own connected
            account. SAGA verifies that the connected Google email matches the
            student's verified SAGA email and stores the student's encrypted tokens
            separately. Student grants are not used to manage Spaces, memberships,
            or reactions. Native in-SAGA threaded replies are available only when
            the linked Google Chat Space supports message threading; unthreaded legacy
            Spaces cannot be converted through the current API. Class Chats checks message events for every linked class
            Space in the selected academic period about every five seconds while
            the inbox is open and the browser tab is visible, even when a class
            conversation is not selected. Google Chat message payloads are processed
            transiently and are not stored as SAGA message records, as described in
            Section 4.
          </li>
          <li>
            <strong>Optional Google Drive connection details:</strong> when
            a teacher or student separately connects Drive, SAGA processes the
            verified Google account email, the approved <code>drive.file</code>
            permission, encrypted access and refresh tokens, Drive file identifiers
            and links, upload metadata, and information needed to associate a
            teacher's class material or a student's assignment submission with the
            relevant SAGA class or activity.
          </li>
        </ul>

        <h2>3. Why the information is used</h2>
        <p>The service uses information only as needed to provide and protect its functions, including to:</p>
        <ul>
          <li>create and verify teacher and student accounts, authenticate users, and manage access;</li>
          <li>match students to the correct school directory, class, and enrollment;</li>
          <li>record attendance, assessments, quiz attempts, lesson progress, submissions, scores, grade calculations, and teacher feedback;</li>
          <li>create, publish, schedule, pin, expire, archive, and display class announcements, including student read status;</li>
          <li>show students the class content and academic results that their school or teacher makes available to them;</li>
          <li>administer school workspaces, student directories, invitations, platform invoices, and manually recorded payments;</li>
          <li>send verification, invitation, account-recovery, and necessary service emails;</li>
          <li>operate optional class integrations requested by a teacher, including managing linked Google Chat class Spaces and memberships, displaying the linked Space's messages and reactions to authorized class users, sending and managing teacher-authored and student-authored Google Chat text messages and threaded replies according to each connected account's identity, and handling Google Drive Learning uploads;</li>
          <li>maintain system security, investigate suspected misuse, troubleshoot errors, and keep appropriate audit records; and</li>
          <li>meet applicable legal, regulatory, school-record, and service-administration requirements.</li>
        </ul>
        <p>
          The school is responsible for determining and documenting the lawful basis
          for its use of student and academic information under applicable law. A
          school should not treat a student's use of the portal as blanket consent
          for unrelated processing.
        </p>

        <h2>4. Google Sign-In and Google Chat integration</h2>
        <p>
          <strong>Google Sign-In (optional).</strong> A teacher or student may sign in
          to an existing SAGA account with Google instead of a password. Google&apos;s
          authorization screen requests <code>openid</code>, <code>userinfo.email</code>,
          and <code>userinfo.profile</code>. SAGA uses the verified email address to find
          the matching SAGA account in the selected school, and uses the Google name and
          picture only to show which Google account is signing in. This request does not
          grant access to Google Chat or Google Drive and stores no Google access or
          refresh token.
        </p>
        <p>
          Google Chat is an optional teacher-enabled class tool. It is not required
          to use SAGA's gradebook, attendance, learning activities, or student portal.
          A teacher initiates the class integration and approves the minimum
          permissions needed for the teacher's class-space workflow. The ordinary
          teacher grant requests separate read, message-creation, and reaction
          permissions. The full <code>chat.messages</code> permission is not part
          of that baseline request; it is requested incrementally only when the
          teacher chooses to edit or delete a message sent by the connected account.
          A student who wants to post in SAGA separately connects their own Google
          account. The student baseline grant requests <code>openid</code>,
          <code>userinfo.email</code>, and <code>chat.messages.create</code> only.
          Its verified email must match the student's verified SAGA email. The
          full <code>chat.messages</code> permission is an optional second grant
          for editing or deleting the student's own messages. Student tokens are
          stored separately from the teacher's connection and are not used to
          create Spaces, administer memberships, or manage reactions. The following
          Chat permissions apply to the teacher's class-space workflow:
        </p>
        <p>
          SAGA class notices are created and maintained in the separate SAGA
          Announcements area. The Google Chat integration supports class conversations,
          teacher-authorized message and reaction actions, Space setup, and class
          membership synchronization. It does not provide a second announcement
          composer or send SAGA class notices to a Google Chat Space.
        </p>
        <ul>
          <li>
            <strong><code>chat.spaces.readonly</code>:</strong> list and view the
            teacher's available Google Chat Spaces so the teacher can select and link
            an existing Space to a SAGA class.
          </li>
          <li>
            <strong><code>chat.spaces.create</code>:</strong> create a dedicated
            Google Chat Space for a class when the teacher chooses that option.
          </li>
          <li>
            <strong><code>chat.memberships</code>:</strong> invite verified students
            enrolled in the linked class, confirm existing memberships, and remove a
            student's tracked membership when the student is removed from that class.
          </li>
          <li>
            <strong><code>chat.messages.readonly</code>:</strong> read message history, visible card content, and message events for linked class Spaces. This supports <code>spaces.messages.list</code> and the message create/update/delete event types used by live inbox synchronization. It does not authorize posting, editing, or deleting messages.
          </li>
          <li>
            <strong><code>chat.messages.create</code>:</strong> send teacher-authored text messages and threaded replies. A student separately requests this narrower permission only when choosing to post with the student's own verified Google account.
          </li>
          <li>
            <strong><code>chat.messages.reactions</code>:</strong> list reactions and add or remove reactions created by the connected teacher account. Reaction controls remain teacher-only in SAGA.
          </li>
          <li>
            <strong><code>chat.messages</code> (optional, incremental):</strong> requested only when a teacher or student explicitly chooses the edit/delete feature for messages they personally authored. Google does not provide narrower user-authorized message-update or message-delete scopes for those API methods. SAGA therefore does not request this broader permission for ordinary reading, sending, threaded replies, or reaction management. Even after it is granted, SAGA verifies that the message belongs to the linked class Space and that the connected Google account is its original sender before allowing an edit or deletion. Existing card content is displayed read-only; SAGA does not create or edit card payloads through this user-authorized integration.
          </li>
        </ul>
        <h3>Google Chat messages and reactions</h3>
        <p>
          The teacher's Chat connection lets SAGA retrieve message and reaction
          data for linked class Spaces using <code>spaces.messages.list</code>. The
          selected conversation checks <code>spaces.spaceEvents.list</code> for new,
          updated, and deleted messages. At the same time, the Class Chats inbox
          checks events for every other linked class Space in the selected academic
          period about every five seconds while the inbox is open and the browser
          tab is visible; this background check does not depend on opening each
          class. Older history is loaded when a conversation is selected or when
          requested. Message payloads are processed transiently. It does not import these messages
          into its own database or keep a permanent Google Chat message archive.
        </p>
        <p>
          The teacher's Google authorization is used to read linked Space feeds,
          verify class membership, and perform teacher-authorized Space and reaction
          actions. Students can view a feed only when enrolled in that exact class
          and Google Chat confirms that their own account is an active, joined member;
          a pending invitation is not enough. A student may separately connect their
          own Google account using the narrower message-creation permission to send
          text messages and replies. Editing or deleting the student's own messages
          requires a separate optional incremental grant of <code>chat.messages</code>.
          SAGA never uses the teacher's token to send as a student or the student's
          token to act as the teacher. Students cannot manage Spaces, memberships,
          or reactions through the embedded SAGA interface.
        </p>
        <p>
          Teachers may send text messages to the linked Space. They may edit or
          delete messages only when Google identifies the connected teacher account
          as the original sender; Google Chat Space Managers may have additional
          management capabilities directly in Google Chat. The teacher may add,
          view, and remove reactions created by that connected account. Google Chat
          enforces these author and membership rules when each operation is made.
        </p>
        <p>
          Existing card content returned with a message can be shown as a read-only
          preview. SAGA uses the generally available user-authorized Chat API
          operations to create text messages and update the text field. Google also
          documents user-authorized card creation as a separate Developer Preview;
          SAGA does not invoke that preview. Asynchronous card replacement requires
          Chat-app authentication, which SAGA does not use for this integration.
          SAGA therefore does not create or edit card payloads through this user-authorized integration in this release.
          Message attachments remain associated with Google Chat and are not copied
          into SAGA's private class-chat file storage.
        </p>
        <p>
          Google Chat message text, visible card data, sender metadata, timestamps,
          thread identifiers, and reaction details are fetched from Google for the
          active feed and processed transiently by the SAGA server and browser to
          render that user-facing feature. These message and reaction payloads are
          not written to SAGA's permanent database, file storage, or a persistent
          message cache. The separately encrypted teacher OAuth tokens, optional
          student OAuth tokens, and linked Space and membership administration records
          remain stored to operate the integration. Each student may remove their own
          stored Chat connection from the conversation controls. SAGA does not use
          Google Chat user data to train, retrain, or improve machine-learning or AI
          models.
        </p>

        <p>
          The current Class Chats interface uses the linked Google Chat Space as its
          sole conversation source; it no longer presents a separate SAGA Messages
          conversation. Historical SAGA-native message records and their private
          attachments may remain in SAGA storage from earlier versions of the portal.
          They are not synchronized with Google Chat, and Google Chat messages are
          not copied into those historical records. Existing historical records are
          retained separately rather than deleted as part of this interface change.
        </p>
        <p>
          To operate the integration, SAGA processes the connecting teacher's Google
          account identifier and verified email, the approved permission list, and
          encrypted access and refresh tokens. For a student who separately enables
          in-SAGA messaging, SAGA also processes the student's Google account
          identifier, verified matching email, approved identity and message scopes,
          and separately encrypted access and refresh tokens. It also processes the
          verified email addresses of students enrolled in the connected class and
          the Google membership identifiers and statuses needed to track invitations
          and removals. Google OAuth tokens are encrypted by the application before
          storage and are used only to make the Google Chat API requests described
          above.
        </p>
        <p>
          A teacher can disconnect Google from the class integration controls. This
          deletes the stored teacher Google connection and encrypted tokens from
          SAGA; it does not delete the Google Chat Space or automatically erase
          existing Google Chat memberships. A student can disconnect their own
          student Google Chat connection from the SAGA conversation controls, which
          deletes that student's stored encrypted tokens without affecting the
          teacher's connection or the class Space. Each user can also revoke SAGA's
          access from their own Google Account security settings. Google separately
          processes Chat content and membership activity under its own terms and
          privacy notices.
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
          through a separate <code>drive.file</code> connection, subject to Google's
          5 TB per-file limit, available Drive storage, account upload quotas, and
          school Workspace policy. SAGA verifies the file metadata and its
          relationship to the relevant class or assignment before attaching it to
          the record.
        </p>
        <p>
          Profile images and school or department logos are stored as private Vercel
          Blob objects. Older activity materials that were uploaded through an earlier
          Vercel Blob workflow may still be served through authenticated access routes
          while referenced by existing records. Earlier SAGA-native class-chat
          attachments may remain in private Cloudflare R2 storage as described above.
        </p>
        <p>
          For Google Drive uploads, SAGA creates an
          <strong>Anyone with the link · Viewer</strong> permission so an intended class
          recipient can open the file. Anyone who obtains that URL may be able to view
          or download it without signing in; access is not restricted to enrolled class
          members. A school or Google Workspace administrator may prevent this
          permission from being created. Do not upload confidential or restricted
          materials through this public-link workflow. Teachers and students may also
          add HTTPS share or download links from supported external storage services
          without uploading a local copy.
        </p>
        <p>
          The <code>drive.file</code> grant is scoped to files created or opened through
          the SAGA Drive integration; it does not provide SAGA with general access to
          unrelated files in the user&apos;s Drive. SAGA encrypts stored Drive tokens.
          Anyone-with-the-link sharing can make an uploaded file accessible beyond the
          class if its URL is forwarded, and a school or Workspace policy may block
          public links. Removing an attachment from a SAGA record or disconnecting
          Drive does not delete the original Drive file or automatically revoke its
          sharing permission. The account owner must review and manage those controls
          in Google Drive.
        </p>

        <p>
          Assignment submissions follow the same storage policy. Files up to and including
          3 MB are stored in private Cloudflare R2 and downloaded through SAGA&apos;s
          authenticated access checks. Files larger than 3 MB are uploaded directly
          to the student&apos;s separately connected Google Drive, then shared using
          <strong>Anyone with the link · Viewer</strong> so the teacher can open the submission.
          Anyone who obtains that Drive URL can view or download the file; this is not
          limited to the teacher or classmates. Students may also add supported HTTPS
          share/download links from other storage providers. SAGA validates the
          provider host but cannot verify external sharing permissions; students must
          make sure their teacher can access the link.
        </p>
        <p>
          <strong>Historical SAGA-native class conversations.</strong> The current
          Class Chats interface uses the linked Google Chat Space as its only
          conversation source. Message records, read receipts, and private
          attachments created by the older SAGA-native conversation feature may
          remain in SAGA&apos;s database and file storage under the applicable school
          retention arrangements. Those historical records are separate from the
          current Google Chat feed, are not synchronized with Google Chat, and are
          not automatically migrated or deleted by the interface change. The current
          Class Chats composer does not upload new SAGA-native chat attachments.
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
            These providers process technical information or stored records as needed
            to operate their services for SAGA.
          </li>
          <li>
            <strong>Google services:</strong> Google processes identity and
            authorization information for Google Sign-In, Chat, and Drive. Google
            Chat receives the requests needed to select or create class Spaces,
            synchronize class memberships, display linked-Space messages and
            reactions, and perform teacher-authorized messaging actions. SAGA does
            not send standalone class-announcement posts through Google Chat. Google
            Drive receives files that teachers upload through Learning and files
            that students upload for assignment submissions. SAGA creates or adjusts
            an <em>Anyone with the link · Viewer</em> permission for those uploaded
            files, so any person who obtains the URL may be able to access them.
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
            <strong>Advertising providers:</strong> SAGA integrates Google AdSense.
            The script is loaded by the shared site layout across SAGA pages. Visible
            AdSense placements may appear on the public landing page and in the
            authenticated Portal when their respective ad slots are configured. An
            ad-script request may
            disclose the page URL, IP address, browser/device information, and
            cookie or advertising identifiers to Google. Google and its advertising
            partners may use cookies or similar technologies for ad delivery,
            frequency capping, measurement, fraud prevention, and, depending on
            user settings, ad personalization.
          </li>
          <li>
            <strong>External file and sponsored destinations:</strong> when a user
            follows a shared OneDrive, Dropbox, Box, MEGA, or other supported
            external file link, or opens a sponsored-partner link, the browser
            connects directly to that provider. SAGA may retain the external URL
            and attachment metadata but does not control the destination&apos;s
            hosting, access permissions, cookies, or privacy practices. The sponsored
            partner&apos;s logo is also loaded from its own website.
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
          The AdSense integration is separate from SAGA&apos;s school records and Google
          API integrations; student grades, attendance, submissions, Google Chat
          data, and Google Drive content are not provided to advertising providers
          for ad selection.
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
          <strong>Advertising and cookie choices.</strong> Google&apos;s AdSense
          documentation explains that advertising cookies may be used to select
          relevant ads, measure campaign performance, and limit repeated ad
          impressions. Depending on the user&apos;s settings, Google may personalize
          ads using information associated with activity across websites and apps.
          Users can manage Google&apos;s personalized advertising at
          <a href="https://adssettings.google.com/" target="_blank" rel="noreferrer">Google Ads Settings</a>.
          Users may also manage or block cookies through their browser. More
          information is available in Google&apos;s
          <a href="https://policies.google.com/technologies/partner-sites" target="_blank" rel="noreferrer">site and app partner privacy explanation</a>
          and <a href="https://support.google.com/adsense/answer/7549925?hl=en" target="_blank" rel="noreferrer">AdSense cookie guidance</a>.
        </p>

        <p>
          <strong>AI and machine learning restriction.</strong> Google user data,
          including Google Chat messages, attached cards, reactions, and associated
          metadata, is never used to train, retrain, or improve machine learning or
          AI models.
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
          The Google AdSense script is included by the shared site layout, including
          pages where no ad unit is displayed. Google may therefore receive an
          ad-script request containing the current page URL, IP address, browser or
          device details, and cookie or advertising identifiers. Visible AdSense
          placements may appear on the public landing page and in the authenticated
          Portal when the relevant slots are configured. Google and its advertising
          partners may read or set cookies
          and use similar technologies for ad delivery, frequency capping,
          measurement, fraud prevention, and personalization where enabled by
          account, regional, and user settings. You can manage personalized ads in
          <a href="https://adssettings.google.com/" target="_blank" rel="noreferrer">Google Ads Settings</a>
          and manage cookies in your browser.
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
          school must review important results and follow the school's official
          grading and Registrar procedures. The portal does not replace the school's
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
          school. The service may need to verify the requester's identity and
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
            the school's designated Data Protection Officer/privacy contact.{" "}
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
            <strong>SAGA Portal service privacy contact:</strong> The operator's
            direct privacy email has not yet been configured for publication.
            Please use the official contact channel through which your school or
            organization provided access to the service.
          </p>
        )}
        <p>
          You may also learn about your rights or the complaint process through the{" "}
          <a href="https://privacy.gov.ph/data-subject-rights/" target="_blank" rel="noreferrer">
            National Privacy Commission's data subject rights guidance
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
