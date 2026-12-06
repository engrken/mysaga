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
    <main className="privacy-page">
      <article className="privacy-document">
        <Link href="/" className="privacy-back">← Back to SAGA Portal</Link>
        <p className="eyebrow text-primary mt-4">SAGA PORTAL · PRIVACY</p>
        <h1>Privacy Notice</h1>
        <p className="privacy-updated">
          Effective December 6, 2026 · Version 2.6
          {school ? ` · ${school.name} workspace` : ""}
        </p>

        <p>
          SAGA Portal (School Assessment, Grading &amp; Analytics) provides tools for
          schools and teachers to manage classes, attendance, assessments, learning
          activities, grades, and student access to academic information. This notice
          explains what information the service handles, why it is used, how it may
          be shared, and how privacy requests can be made.
        </p>

        <div className="alert alert-warning small" role="note">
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
            <strong>Activities and submissions:</strong> quiz answers and attempts,
            assignment text, uploaded file names and metadata, resource links,
            submitted work, teacher feedback, marks, and timestamps.
          </li>
          <li>
            <strong>Account communications:</strong> email verification codes,
            invitations, password-reset and email-change requests, and service or
            billing notifications. Authentication codes and reset tokens are handled
            for the limited purpose of verifying or securing an account.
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
            <strong>Optional Google Chat connection details:</strong> when a teacher
            chooses to connect Google, the service processes the teacher's Google
            account identifier and verified email, approved OAuth permissions, and
            encrypted access/refresh tokens. For roster synchronization, it also
            processes the verified email addresses of students enrolled in the linked
            class and the Google membership identifiers and statuses needed to track
            invitations and removals. The current production integration does not
            request Google Chat message-history access. A future, separately
            authorized read-only history feature may process message content,
            timestamps, sender metadata, thread details, and linked-Space information
            only as described in Section 4.
          </li>
          <li>
            <strong>Optional Google Drive Learning connection details:</strong> when
            a teacher separately connects Drive, SAGA processes the verified Google
            account email, the approved <code>drive.file</code> permission, encrypted
            access and refresh tokens, Drive file identifiers and links, upload
            metadata, and the verified email addresses of enrolled students who are
            granted reader access to a SAGA-created class attachment.
          </li>
        </ul>

        <h2>3. Why the information is used</h2>
        <p>The service uses information only as needed to provide and protect its functions, including to:</p>
        <ul>
          <li>create and verify teacher and student accounts, authenticate users, and manage access;</li>
          <li>match students to the correct school directory, class, and enrollment;</li>
          <li>record attendance, assessments, submissions, scores, grade calculations, and teacher feedback;</li>
          <li>show students the class content and results that their school or teacher makes available to them;</li>
          <li>send verification, invitation, account-recovery, and necessary service emails;</li>
          <li>operate optional class integrations requested by a teacher, including managing linked Google Chat class Spaces and memberships, sending teacher-authored announcements, and handling Google Drive Learning uploads; a separate read-only Google Chat message-history feature is planned but is not active in the current production implementation;</li>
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
          A teacher initiates the connection and approves the permissions on Google's
          authorization screen. SAGA uses the following Google Chat permissions only
          for the class-space workflow:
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
            <strong><code>chat.messages.create</code>:</strong> send a class
            announcement written and submitted by the teacher to the linked Space.
          </li>
          <li>
            <strong><code>https://www.googleapis.com/auth/chat.messages.readonly</code> (planned):</strong>
            this separately authorized read-only permission is intended to request
            messages from the Space linked to a SAGA class, solely for display to
            authorized class users. It is not requested by the current production
            OAuth flow and is not active.
          </li>
        </ul>
        <h3>Google Chat message history — planned, not currently active</h3>
        <p>
          The current production Chat integration does not request
          <code>https://www.googleapis.com/auth/chat.messages.readonly</code> and
          does not call the Google Chat API <code>spaces.messages.list</code>
          endpoint. It therefore does not retrieve or display past Google Chat
          messages. The current connection is used for Space selection and creation,
          class membership synchronization, and teacher-authored announcements.
          SAGA will not enable message-history access until the API feature, class
          access checks, in-product disclosure, and a separate Google authorization
          step are implemented.
        </p>
        <p>
          When enabled in a future release, and only after the connected teacher
          separately authorizes the read-only message scope, SAGA will request
          messages from the Google Chat Space linked to the selected SAGA class
          through <code>spaces.messages.list</code>. The response may include
          message content, timestamps, sender identity and metadata, thread
          information, and details identifying the linked Space. The sole purpose
          will be to display past class messages, announcements, and active
          discussions to authenticated users who are authorized for that class.
          The permission will be read-only and will not authorize SAGA to create,
          edit, or delete Google Chat messages. It will not provide access to Gmail
          mailbox content or unrelated Google Drive file content.
        </p>
        <p>
          Once that future capability is active, message payloads will be processed
          transiently in transit and in application/browser memory for the active
          user-interface session. Message content, timestamps, sender metadata,
          and message-response details will not be written to SAGA's permanent
          database, file storage, or a persistent message cache. SAGA will not
          maintain a Google Chat message archive, mine the message data, or sell it.
          This planned transient-message handling is separate from the encrypted
          OAuth tokens and linked-Space and membership records stored to administer
          the existing Chat integration.
        </p>

        <p>
          SAGA also provides a separate class conversation inside the portal. Messages
          and their authors are stored by SAGA and are available only to the teacher
          assigned to the class and students enrolled in that same school and class.
          A message may include one file attachment up to 5 MB. Attachments are stored
          in private Cloudflare R2 storage and are delivered through an authenticated
          class-membership check. These SAGA-native messages are separate from
          Google Chat. The current production integration does not retrieve or import
          Google Chat conversation history into SAGA-native message records.
        </p>
        <p>
          To operate the integration, SAGA processes the connecting teacher's Google
          account identifier and verified email, the approved permission list, and
          encrypted access and refresh tokens. It also processes the verified email
          addresses of students enrolled in the connected class and the Google
          membership identifiers and statuses needed to track invitations and
          removals. Google OAuth tokens are encrypted by the application before
          storage and are used only to make the Google Chat API requests described
          above.
        </p>
        <p>
          A teacher can disconnect Google from the class integration controls. This
          deletes the stored Google connection and encrypted tokens from SAGA; it
          does not delete the Google Chat Space or automatically erase existing
          Google Chat memberships. The teacher can also revoke SAGA's access from
          their Google Account security settings. Google separately processes Chat
          content and membership activity under its own terms and privacy notices.
        </p>

        <h2>5. Assignments, uploaded files, and Google Drive links</h2>
        <p>
          Teachers and students may separately connect Google Drive from their respective
          Learning or assignment workspaces. Each teacher or student has an independent
          OAuth connection record using Google&apos;s <code>drive.file</code> permission.
          This is not Google Sign-In and does not change how users sign in to SAGA.
          Google Chat authorization and credentials remain separate.
        </p>
        <p>
          Files up to 3 MB use private Cloudflare R2 storage. Larger files of any file
          type are uploaded directly to the connected user&apos;s own Google Drive, subject
          to Google&apos;s 5 TB per-file limit, available storage, and account upload quotas.
          SAGA verifies that the file was created for the signed-in teacher/class or
          student/assignment, stores the file identifier, share URL, and basic metadata,
          then automatically creates an <strong>Anyone with the link · Viewer</strong>
          permission. Anyone who obtains that URL can view or download the file without
          signing in, not just the class members. Students and teachers may also add
          HTTPS share/download links from supported external storage services without
          uploading a local copy.
        </p>
        <p>
          The <code>drive.file</code> grant is limited to files created through the SAGA
          upload workflow; it does not list or read unrelated files in the user&apos;s Drive.
          SAGA encrypts Drive tokens before storage. Anyone-with-the-link sharing makes
          uploaded files accessible to people beyond the class if a URL is forwarded,
          and a school or organization policy may block public links. Do not upload
          confidential or restricted materials through this public-link workflow.
          Removing an attachment or disconnecting Drive does not delete the original
          Drive file or revoke its public permission; the person who connected that
          Drive account remains responsible for reviewing and removing sharing
          permissions directly in Google Drive when appropriate.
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
            <strong>Service providers:</strong> infrastructure and communications
            providers may process information on behalf of the service to host the
            application, maintain the database, store submitted files, or deliver
            transactional emails.
          </li>
          <li>
            <strong>Connected services:</strong> Google receives information required for separately authorized Google Chat and
            Google Drive integrations. Drive receives files that teachers upload through Learning and files that students
            upload for assignment submissions. SAGA applies the Anyone with the link · Viewer
            permission requested by the corresponding workspace.
          </li>
          <li>
            <strong>Legal and safety disclosures:</strong> information may be
            disclosed when required by law, valid legal process, or when reasonably
            necessary to protect users, school records, or the security of the service.
          </li>
        </ul>
        <p>
          The service's current technical providers may include Vercel for application
          hosting, Neon for the PostgreSQL database, Cloudflare R2 for assignment
          file storage, the SMTP provider configured by the operator for email
          delivery, and Google for the optional Google integrations. Provider
          services and configurations may change as the platform evolves.
        </p>
        <p>
          SAGA Portal is not designed to sell personal information or use student
          education records for targeted advertising.
        </p>
        <p>
          <strong>AI and machine learning restriction.</strong> Google user data,
          including Google Chat messages and metadata, is never used to train, retrain,
          or improve machine learning or AI models.
        </p>
        <p>
          <strong>Google API Services User Data Policy.</strong> SAGA Portal&apos;s use and
          transfer of information received from Google APIs to any other app will adhere
          to{" "}
          <a href="https://developers.google.com/terms/api-services-user-data-policy" target="_blank" rel="noreferrer">
            Google API Services User Data Policy
          </a>
          , including the Limited Use requirements. Google user data is used only to
          provide or improve user-facing features that are prominent in SAGA Portal.
          SAGA does not sell Google user data, use it for advertising, or transfer it
          to another app or third party except where permitted by the Policy: to provide
          a user-facing feature visible in the interface with the user's consent, for
          security purposes, to comply with applicable law, or as part of a merger,
          acquisition, or sale of assets after obtaining the user's explicit prior
          consent. People do not read Google user data unless the user affirmatively
          agrees to a specific review, access is necessary for security or abuse
          investigation, applicable law requires it, or the data is aggregated for
          permitted internal operations in accordance with applicable privacy law.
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
          record. The school should set retention and disposal rules based on its
          educational purpose, records policies, and legal obligations. Records may
          remain while the school workspace and account are active or while they are
          needed for class administration, grade verification, security, dispute
          handling, or legal compliance.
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
          The service may also use strictly necessary technical mechanisms for
          security and application operation. Blocking cookies in the browser may
          prevent sign-in or other authenticated features from working.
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
