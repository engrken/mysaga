# SAGA Portal — Google OAuth verification reviewer guide

**Google Cloud project:** `saga-portal-515422`  
**Application:** SAGA Portal (School Assessment, Grading & Analytics)  
**Production URL:** https://my.sagaportal.online  
**Privacy notice:** https://my.sagaportal.online/privacy

This guide describes the live, authenticated workflows for Google Sign-In, Google Drive, and optional Google Chat Space administration. The public demo's Chat simulator is fictional and does not call Google APIs; use the live test accounts to review the actual integrations.

## Separate, optional Google authorization flows

Each flow has its own consent request, connection record, and encrypted tokens. The Google Chat connection is teacher-only and is used only for Space and membership administration.

| Authorization flow | Who | Scopes |
| --- | --- | --- |
| Google Sign-In | Teachers and students | `openid`, `https://www.googleapis.com/auth/userinfo.email`, `https://www.googleapis.com/auth/userinfo.profile` |
| Google Drive — Learning materials | Teachers (separate connection) | `openid`, `https://www.googleapis.com/auth/userinfo.email`, `https://www.googleapis.com/auth/drive.file` |
| Google Drive — assignment submissions | Students (separate connection) | `openid`, `https://www.googleapis.com/auth/userinfo.email`, `https://www.googleapis.com/auth/drive.file` |
| Google Chat Space administration | Teachers only | `openid`, `https://www.googleapis.com/auth/userinfo.email`, and the three Chat scopes below |

Students do **not** authorize a separate Google Chat connection and do not need Google Chat OAuth to use SAGA Portal Chat. Their verified Google identity, when linked through the ordinary Google Sign-In flow, can be used to invite them to the teacher-managed external class Space. SAGA does not request Google Chat message-creation or message-reading scopes.

Until Google completes verification, the consent screen may show "Google hasn't verified this app." Select **Advanced**, then **Go to SAGA Portal (unsafe)** to continue when reviewing the test app.

## Google Chat scopes and their purpose

| OAuth scope | Live SAGA action | Why SAGA needs it |
| --- | --- | --- |
| `https://www.googleapis.com/auth/chat.spaces.readonly` | **Refresh existing Spaces** lists and inspects available Spaces and verifies metadata for the Space linked to a class. | A teacher must be able to select an existing Space and confirm that the linked Space is still available. This does not authorize reading message history. |
| `https://www.googleapis.com/auth/chat.memberships` | **Sync class members** invites verified enrolled students and removes tracked memberships when students leave the SAGA class roster. | Membership synchronization keeps the external Space's tracked roster aligned with the teacher-managed SAGA class. SAGA acts only on the Space linked to that class. |
| `https://www.googleapis.com/auth/chat.spaces.create` | **Create class Space** creates a dedicated Space for the selected class. | A teacher may create a dedicated external Space instead of linking an existing one. |

The Chat connection also requests `openid` and `userinfo.email` to identify the connected teacher account. It does not request `chat.messages.create`, `chat.messages`, message-event subscriptions, or any other message-content access. Google Drive Learning uploads use separate teacher and student `drive.file` grants; these integrations use separate connection records and encrypted tokens. Google Sign-In is not part of any Drive or Chat grant. A saved Chat connection created before the message feature was retired may still contain the old `chat.messages.create` scope. SAGA detects that condition and blocks Space actions until the teacher cleans up the old grant and reconnects with only the Space-management scopes. If Google does not return a replacement refresh token with only the approved scopes, SAGA will not retain the prior over-scoped refresh token.

## Portal Chat and external Google Chat are separate products

**Portal Chat** is SAGA's native internal class-messaging feature. SAGA stores its own class messages, sender/class association, timestamps, and read-receipt information. Teachers can access classes they teach; students can access only same-school classes where they have a matching enrollment. Supported attachments up to 5 MB are stored in private Cloudflare R2 and retrieved through authenticated SAGA class-access checks. Portal Chat does not require Google Chat credentials.

The optional **Google Chat** integration is used only to create or link an external Space, synchronize verified class membership, and open the external Space in Google Chat. SAGA does not read or send messages through the Google Chat API, import Google Chat history, or synchronize message content in either direction. Users who choose to converse inside Google Chat do so in Google's application under Google's own controls and terms. Messages in that external Space are not copied into SAGA Portal Chat.

SAGA does not use Portal Chat message content, Portal Chat attachments, or Google user data received for Sign-In and Space administration to train, retrain, or improve machine-learning or AI models.

A disconnect action in SAGA removes the locally stored Chat connection; it does not silently call Google’s project-wide revocation endpoint. A teacher may separately revoke the SAGA grant in Google Account Security Settings. Google revocation applies across the SAGA Google Cloud project and may invalidate the same account’s separate SAGA Google Drive authorization, which may need to be reconnected.

## Separate Google Drive connections for Learning and assignment submissions

Teachers and students each have a separate **Connect Google Drive** action and separate encrypted token records. The teacher connection is used for Learning lesson and Assignment/Resource materials. The student connection is used for the signed-in student's assignment submissions. Both request only `https://www.googleapis.com/auth/drive.file`; neither is Google Sign-In nor does either grant broad access to unrelated Drive files. Google Chat uses its own teacher-only OAuth grant and token record.

Files up to and including **3 MB** use private Cloudflare R2 storage. Files larger than 3 MB are uploaded directly from the browser to the connected teacher's or student's own Google Drive through a resumable upload session. Any file type is accepted, subject to Google Drive's **5 TB per-file limit**, available account storage, account upload quotas, and school Workspace policy. **To review Drive functionality, upload a file larger than 3 MB**; smaller files never reach Drive by design.

For teacher-provided materials, SAGA verifies the school/class/teacher metadata. For student submissions, SAGA verifies the school/student/assignment metadata against the signed-in student before attaching the file to the submission. New uploads receive an individual Google Drive **user / reader** permission for each verified Google identity authorized for that class or submission. The saved Drive URL is not public: recipients must sign in with the exact Google account that was granted access. SAGA stores the Google permission ID and its school, class, uploader, recipient, and purpose context. Students do not need to connect their own Drive merely to view teacher materials; their SAGA Google identity is used as the recipient. Existing historical files may still have legacy **Anyone with the link · Viewer** permissions until individually audited and migrated. Do not assume an older URL is private.

Teachers and students may also use **Add external download link** to create a link-only attachment without uploading a local file. The user enters a display name and pastes an HTTPS share/download URL from Google Drive, OneDrive/SharePoint, Dropbox, Box, MEGA, MediaFire, pCloud, iCloud, or WeTransfer. SAGA validates that the URL belongs to a supported host, but cannot verify that the external provider's permissions allow the intended recipient to open it. This link-only path does not call any Google API.

Students see their submitted files in the assignment workspace; teachers see student files in the submissions workspace. Students see teacher-provided materials in the activity workspace. R2 files are downloaded through SAGA's authenticated ownership/enrollment checks; Drive URLs open through Google Drive's own direct-recipient ACL. Removing an attachment or disconnecting a Drive account does not delete the original Drive file or automatically revoke a direct permission. Legacy public permissions are handled in a separate, audited migration.

## Reviewer test-account preparation

Complete this before submitting the verification response. Never place passwords, recovery codes, OAuth client secrets, or access tokens in this repository or a public issue.

- [ ] Create or designate an active **teacher** SAGA test account with a working login password.
- [ ] Mark that account's email as already verified so no email OTP blocks the reviewer. Do not require phone verification, payment details, or a credit card.
- [ ] Ensure it belongs to a test school/workspace and owns an active-period test class.
- [ ] Add at least one test student portal account to the class. The student's SAGA email must be verified and should match a Google account that can receive an external Google Chat Space invitation.
- [ ] Ensure the teacher Google account has Google Chat enabled. If demonstrating external membership invitation, ensure the student's Google account can receive and accept that invitation.
- [ ] Ensure the teacher Google account has 2-Step Verification, SMS codes, and recovery-phone prompts turned off, and clear any "verify it's you" challenge by signing in once from the recording device.
- [ ] Confirm the OAuth consent screen is **In production** and its scope list matches the requested flows above exactly. The Google Chat administration flow must not include any message-creation or message-reading scope.
- [ ] Keep the teacher's Google Chat administration connection unlinked before the recording so the reviewer can see the consent flow.
- [ ] Link the student's ordinary Google identity to their SAGA account through Google Sign-In if the reviewer will demonstrate verified roster synchronization. Do not request a separate student Google Chat connection.
- [ ] Enter the SAGA username and password in Google's private verification/test-account fields only.

**Fill these in Google's private verification fields:**

- SAGA login URL: https://my.sagaportal.online
- SAGA teacher login email: `[ADD ACTIVE VERIFIED TEACHER TEST EMAIL]`
- SAGA teacher password: `[ADD TEST PASSWORD IN GOOGLE'S PRIVATE REVIEW FORM]`
- SAGA student login email: `[ADD ACTIVE VERIFIED STUDENT TEST EMAIL]`
- SAGA student password: `[ADD TEST PASSWORD IN GOOGLE'S PRIVATE REVIEW FORM]`
- Test school/workspace: `[ADD TEST WORKSPACE]`
- Test class: `[ADD CLASS CODE AND NAME]`
- Teacher Google account for OAuth: `[ADD CHAT-ENABLED GOOGLE ACCOUNT]`
- Student Google identity email for roster invitation: `[ADD VERIFIED GOOGLE IDENTITY EMAIL]`

## Live functionality review steps

### Google Chat Space administration (teacher)

1. Open https://my.sagaportal.online and sign in using the SAGA teacher test credentials entered privately in Google's verification form.
2. From the teacher portal, open the separate **Google Chat** area for the selected academic period.
3. Select **Connect Google account**. Complete Google's OAuth flow. On the consent screen, expand **Show all services** and show only the Chat administration scopes: `chat.spaces.readonly`, `chat.memberships`, and `chat.spaces.create`, together with `openid` and `userinfo.email`. Keep the browser address bar visible for the OAuth client ID.
4. Approve the access request and return to SAGA. The Google Chat area should show the connected teacher email.
5. To demonstrate `chat.spaces.readonly`, select **Refresh existing Spaces** and show the available Spaces in the existing-Space selector.
6. To demonstrate `chat.spaces.create`, select **Create class Space** for the prepared class, or link an existing Space.
7. To demonstrate `chat.memberships`, select **Sync members**. Show the invitation for the prepared verified student identity in Google Chat. If the student is removed from the SAGA class roster, show that SAGA removes the tracked membership from the linked Space.
8. Select **Open in Google Chat** to launch the external Space. Explain that users read and exchange Google Chat messages in Google's application; SAGA does not read, send, import, or mirror that message content.
9. Sign in as the enrolled student if demonstrating the invitation. Accept the invitation in Google Chat. The student does not connect a separate Google Chat account in SAGA.

### Native Portal Chat (teacher and enrolled student)

1. Open **Portal Chat** from the SAGA navigation.
2. As the teacher, select the prepared class and show the SAGA-native conversation area. Send a short test message or attach a supported test file up to 5 MB.
3. Sign in as the enrolled student and open Portal Chat for the same class. Verify the student can access the class conversation and that the message appears within SAGA.
4. Confirm that an unrelated class or a class in another school is not available to the student. Portal Chat does not require a Google Chat OAuth consent.

### Google Drive (teacher or student)

1. Teacher: open a lesson or activity editor under **My Classes**. Student: open the assignment you are submitting.
2. Select **Connect Google Drive**. On the consent screen, select **Show all services** and show the single Drive permission, `https://www.googleapis.com/auth/drive.file`. Approve.
3. Add a file **larger than 3 MB**. It uploads directly to the connected account's Drive.
4. Open drive.google.com to show the uploaded file, then return to SAGA to show the attachment and its share link.

### Google Sign-In (teacher or student)

1. On the login page, select the test school, then **Continue with Google**.
2. On the consent screen, select **Show all services** and show `openid`, `userinfo.email`, and `userinfo.profile`. Approve.
3. On first successful sign-in, SAGA links the stable Google subject to the existing verified SAGA account in the selected school after matching the verified email. Later sign-ins use the stable subject. Google Sign-In never creates an account, stores no Google access/refresh token for sign-in, and never requests Drive or Chat access.

Use fictional test data only. Do not use real student information in the recording.

## Recording checklist

- [ ] Record the same production SAGA app and branding included in the verification submission.
- [ ] Show the OAuth start, complete Google consent screen, and successful return to SAGA for each separate request.
- [ ] Keep the consent screen in English and expand **Show all services**. All scope names must be visible and readable, not cropped or obscured.
- [ ] Keep the browser address bar visible while the OAuth consent screen is displayed.
- [ ] Demonstrate the three teacher Google Chat administration scopes with their actual actions: list Spaces, create or link a Space, and invite/remove a tracked class member.
- [ ] Demonstrate that Portal Chat is a separate, native SAGA conversation experience with same-class authorization and private R2 attachments.
- [ ] Demonstrate that SAGA opens Google Chat externally and does not include a Google Chat message composer, message-history reader, or bidirectional bridge.
- [ ] Do not demonstrate or request a student-specific Google Chat OAuth scope; students use their SAGA account and linked verified Google identity for roster invitations.
- [ ] Demonstrate a Google Drive upload larger than 3 MB.
- [ ] Upload the recording to YouTube as **Unlisted**, then add the link to Google's verification response.

## Privacy and data use

The public privacy notice is https://my.sagaportal.online/privacy. It explains native SAGA Portal Chat message and read-receipt storage, private R2 attachments, same-school/class access controls, teacher-only Google Chat Space and membership administration, the absence of Google Chat message-content access or synchronization, and the separate Google Drive and Google Sign-In grants. SAGA does not use Portal Chat content or Google user data to train, retrain, or improve machine-learning or AI models.
