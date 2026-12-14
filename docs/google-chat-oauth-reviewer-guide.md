# SAGA Portal — Google OAuth verification reviewer guide

**Google Cloud project:** `saga-portal-515422`  
**Application:** SAGA Portal (School Assessment, Grading & Analytics)  
**Production URL:** https://my.sagaportal.online  
**Privacy notice:** https://my.sagaportal.online/privacy

This guide describes the live, authenticated workflows for Google Sign-In, Google Drive, and Google Chat. The public demo's Chat simulator is fictional and does not call Google APIs; use the live test accounts to review the actual integrations.

SAGA uses **four separate, optional Google authorization requests**. Each has its own consent screen, connection record, and encrypted tokens, so each consent screen lists only permissions used by that connection:

| Request | Who | Scopes |
| --- | --- | --- |
| Google Sign-In | Teachers and students | `openid`, `https://www.googleapis.com/auth/userinfo.email`, `https://www.googleapis.com/auth/userinfo.profile` |
| Google Drive | Teachers and students (separate connections) | `openid`, `https://www.googleapis.com/auth/userinfo.email`, `https://www.googleapis.com/auth/drive.file` |
| Google Chat administration | Teachers only | `openid`, `https://www.googleapis.com/auth/userinfo.email`, and the four approved Chat scopes below |
| Google Chat message creation | Students only (optional) | `openid`, `https://www.googleapis.com/auth/userinfo.email`, `https://www.googleapis.com/auth/chat.messages.create` |

Students do not grant the class-level Google Chat administration connection. The teacher authorizes the linked Space integration and roster synchronization. A student must be enrolled in the class and must accept the Google Chat invitation so that Google reports the student's own account as a joined member of the linked Space. A student who wants to send a message from SAGA separately connects their own Google account using `chat.messages.create` plus the identity scopes shown above. SAGA verifies that the Google email exactly matches the student's verified SAGA email. Students read and reply to conversations directly in Google Chat; the student grant does not give SAGA message-reading or membership-administration access.

Until Google completes verification, the consent screen may show "Google hasn't verified this app." Select **Advanced**, then **Go to SAGA Portal (unsafe)** to continue.

## Requested Chat scopes and their purpose

| OAuth scope | Live SAGA action | Why SAGA needs it |
| --- | --- | --- |
| `https://www.googleapis.com/auth/chat.spaces.readonly` | **Refresh existing Spaces** lists and inspects available Spaces and verifies the linked Space metadata. | A teacher must be able to choose an existing Space and confirm that the linked Space is available for the class. This permission does not authorize reading message history. |
| `https://www.googleapis.com/auth/chat.memberships` | **Sync class members** invites verified enrolled students and removes tracked memberships when students leave the roster. | Membership synchronization keeps the linked class Space aligned with the teacher-managed class roster. SAGA acts only on the Space linked to that class. |
| `https://www.googleapis.com/auth/chat.messages.create` | **Send message** submits a text message to the linked Space using the connected teacher account. | The approved permission is used only to create/send messages. It does not grant SAGA permission to list/read messages, inspect message events, manage reactions, or update/delete existing messages. |
| `https://www.googleapis.com/auth/chat.spaces.create` | **Create class Space** creates and links a dedicated Space for the selected class. | The teacher can create a dedicated Space rather than link an existing one. |

SAGA also requests `openid` and `https://www.googleapis.com/auth/userinfo.email` in the teacher Chat flow to identify the connected teacher account. The separate student Chat flow requests those identity scopes plus `https://www.googleapis.com/auth/chat.messages.create` only. It verifies an exact match with the student's verified SAGA email before storing the separately encrypted student token. Neither Chat flow requests Gmail mailbox or Google Drive file access. Google Drive Learning uploads use separate teacher and student grants for `https://www.googleapis.com/auth/drive.file`; these integrations use separate connection records and encrypted tokens. Google Sign-In is not part of any Chat grant.

## Google Chat data handling and action limits

The embedded Class Chats screen provides a text composer and links to the corresponding Google Chat Space. It does **not** read message history through `spaces.messages.list` or `spaces.messages.get`, and it does not poll `spaces.spaceEvents.list` for message changes. SAGA therefore does not display a message feed, older messages, unread message counts, live message events, message search, existing card previews, reactions, edits, deletions, or embedded thread replies. After sending from SAGA, users open the linked Google Chat Space directly to read the conversation, reply in threads, and use Google Chat's native message and reaction controls.

SAGA checks that the connected teacher or enrolled student is a joined member of the linked Space before message creation. A student may send only through their separately connected Google account; the verified Google email must match the SAGA student's verified email. A pending invitation is not sufficient. SAGA never uses the teacher's token to send as a student or the student's token to act as the teacher.

Message text submitted to the SAGA composer is processed transiently to call Google's message-creation API. SAGA does not store a Google Chat message archive or cache message content in its database or private file storage. The teacher/student OAuth tokens and linked Space/membership-administration records remain stored to operate the integration. SAGA does not use Google Chat user data to train, retrain, or improve machine-learning or AI models.

## Separate Google Drive connections for Learning and assignment submissions

Teachers and students each have a separate **Connect Google Drive** action and separate encrypted token records. The teacher connection is used for Learning lesson and Assignment/Resource materials. The student connection is used for the signed-in student's assignment submissions. Both request only `https://www.googleapis.com/auth/drive.file`; neither is Google Sign-In nor does either grant broad access to unrelated Drive files. Google Chat uses its own OAuth grant and token record.

Files up to and including **3 MB** use private Cloudflare R2 storage. Files larger than 3 MB are uploaded directly from the browser to the connected teacher's or student's own Google Drive through a resumable upload session. Any file type is accepted, subject to Google Drive's **5 TB per-file limit**, available account storage, account upload quotas, and school Workspace policy. **To review Drive functionality, upload a file larger than 3 MB**; smaller files never reach Drive by design.

For teacher-provided materials, SAGA verifies the school/class/teacher metadata. For student submissions, SAGA verifies the school/student/assignment metadata against the signed-in student before attaching the file to the submission. New uploads receive an individual Google Drive **user / reader** permission for each verified Google identity authorized for that class or submission. The saved Drive URL is not public: recipients must sign in with the exact Google account that was granted access. SAGA stores the Google permission ID and its school, class, uploader, recipient, and purpose context. Students do not need to connect their own Drive merely to view teacher materials; their SAGA Google identity is used as the recipient. Existing historical files may still have legacy **Anyone with the link · Viewer** permissions until individually audited and migrated. Do not assume an older URL is private.

Teachers and students may also use **Add external download link** to create a link-only attachment without uploading a local file. The user enters a display name and pastes an HTTPS share/download URL from Google Drive, OneDrive/SharePoint, Dropbox, Box, MEGA, MediaFire, pCloud, iCloud, or WeTransfer. SAGA validates that the URL belongs to a supported host, but cannot verify that the external provider's permissions allow the intended recipient to open it. This link-only path does not call any Google API.

Students see their submitted files in the assignment workspace; teachers see student files in the submissions workspace. Students see teacher-provided materials in the activity workspace. R2 files are downloaded through SAGA's authenticated ownership/enrollment checks; Drive URLs open through Google Drive's own direct-recipient ACL. Removing an attachment or disconnecting a Drive account does not delete the original Drive file or automatically revoke a direct permission. Legacy public permissions are handled in a separate, audited migration.


## Reviewer test-account preparation

Complete this before submitting the verification response. Never place passwords, recovery codes, OAuth client secrets, or access tokens in this repository or a public issue.

- [ ] Create or designate an active **teacher** SAGA test account with a working login password.
- [ ] Mark that account's email as already verified so no email OTP blocks the reviewer. Do not require phone verification, payment details, or a credit card.
- [ ] Ensure it belongs to a test school/workspace and owns an active-period test class.
- [ ] Add at least one test student portal account to the class. The student's SAGA email must be verified and must match a Google account address that can receive a Chat invitation.
- [ ] Ensure the teacher Google account and test student Google account both have Google Chat enabled and may interact under their respective organization settings.
- [ ] Ensure both Google accounts have 2-Step Verification, SMS codes, and recovery-phone prompts turned off, and clear any "verify it's you" challenge by signing in once from the recording device.
- [ ] Confirm the OAuth consent screen is **In production** and its scope list matches the requested scopes above exactly.
- [ ] Keep the teacher's and student's Google connections unlinked before the recording so the reviewer can see each full consent flow.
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
- Test student's Google Chat email: `[ADD SEPARATE CHAT-ENABLED STUDENT ACCOUNT]`

## Live functionality review steps

### Google Chat (teacher and enrolled student)

1. Open https://my.sagaportal.online and sign in using the SAGA teacher test credentials entered privately in Google's verification form.
2. From the teacher portal, open **My Classes** and select the prepared test class for the active academic period.
3. Open **Class Chats** from the SAGA top navigation, select the prepared class, and choose **Manage Space** in the conversation header.
4. In the Google Chat Space management panel, select **Connect Google account**. Complete Google's OAuth flow. On the consent screen, expand **Show all services** and show the four Chat permissions: `chat.spaces.readonly`, `chat.memberships`, `chat.messages.create`, and `chat.spaces.create`. Keep the browser address bar visible for the OAuth client ID.
5. Approve the access request and return to SAGA. The Class Chats management panel should show the connected Google email and allow Space management.
6. To demonstrate `chat.spaces.readonly`, select **Refresh existing Spaces** and show the available Spaces in the existing-Space selector.
7. To demonstrate `chat.spaces.create`, select **Create class Space** and show the newly created and linked class Space.
8. To demonstrate `chat.memberships`, select **Sync class members**. Show the invitation for the prepared test student in Google Chat. Remove the test student from the SAGA roster and show that SAGA removes the tracked membership from the linked Space.
9. To demonstrate `chat.messages.create`, enter a short text message in the SAGA composer and send it. Open the linked Space in Google Chat to show that the message appears there. Explain that SAGA does not display message history or reactions and does not edit or delete messages.
10. Sign in to SAGA as the enrolled test student. Accept the Google Chat invitation and confirm Google Chat reports the student's account as a joined member of the linked Space.
11. In the student's Class Chats view, select **Connect Google Chat**. Approve only `openid`, `userinfo.email`, and `chat.messages.create`. The Google email must match the student's verified SAGA email.
12. Send a short text message from the student's SAGA composer. Open the linked Space directly in Google Chat to verify delivery and demonstrate that the student writes through their own connected Google account. Read/reply to messages and manage reactions directly in Google Chat, not inside SAGA.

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
- [ ] Demonstrate the four teacher Chat scopes with their actual actions: list Spaces, create a Space, invite/remove a tracked class member, and send a text message.
- [ ] Demonstrate the student's separate identity + `chat.messages.create` consent and same-verified-email check, then send a test message.
- [ ] Demonstrate that users open Google Chat directly for reading conversations, threaded replies, and reactions; do not present these as SAGA embedded features.
- [ ] Demonstrate a Google Drive upload larger than 3 MB.
- [ ] Upload the recording to YouTube as **Unlisted**, then add the link to Google's verification response.

## Privacy and data use

The public privacy notice is https://my.sagaportal.online/privacy. It explains the four teacher Chat scopes, the optional student message-creation grant, Space and membership administration, send-only text-message handling, the absence of embedded message reads/reactions/edit/delete operations, and the separate Google Drive and Google Sign-In grants. SAGA does not store a Google Chat message archive.
