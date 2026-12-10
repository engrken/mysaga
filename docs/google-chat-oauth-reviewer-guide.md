# SAGA Portal — Google OAuth verification reviewer guide

**Google Cloud project:** `saga-portal-515422`  
**Application:** SAGA Portal (School Assessment, Grading & Analytics)  
**Production URL:** https://my.sagaportal.online  
**Privacy notice:** https://my.sagaportal.online/privacy

This guide describes the live, authenticated workflows for Google Sign-In, Google Drive, and Google Chat. The public demo's Chat simulator is fictional and does not call Google APIs; use the live test accounts to review the actual integrations.

SAGA uses **four separate, optional Google authorization requests**. Each has its own consent screen, connection record, and encrypted tokens, so each consent screen lists only its own permissions:

| Request | Who | Scopes |
| --- | --- | --- |
| Google Sign-In | Teachers and students | `openid`, `https://www.googleapis.com/auth/userinfo.email`, `https://www.googleapis.com/auth/userinfo.profile` |
| Google Drive | Teachers and students (separate connections) | `openid`, `https://www.googleapis.com/auth/userinfo.email`, `https://www.googleapis.com/auth/drive.file` |
| Google Chat baseline | Teachers only | `openid`, `https://www.googleapis.com/auth/userinfo.email`, `chat.spaces.readonly`, `chat.spaces.create`, `chat.memberships`, `chat.messages.readonly`, `chat.messages.create`, `chat.messages.reactions` |
| Google Chat message creation | Students only (optional) | `openid`, `https://www.googleapis.com/auth/userinfo.email`, `chat.messages.create` |
| Google Chat message management | Teachers or students, only when expressly selected | The relevant identity and baseline Chat scopes plus `https://www.googleapis.com/auth/chat.messages`; this is a separate incremental consent step used only for editing/deleting messages authored by the connected account. |

Students do not grant the class-level Google Chat administration connection. The teacher authorizes the linked Space integration and roster synchronization. An enrolled student may view a class feed only after Google Chat confirms that the student's own Google account has joined the linked Space. A student who wants to post in SAGA separately connects their own Google account with the narrower `chat.messages.create` scope only; the verified Google email must match the SAGA account. This grant supports text messages and replies in existing Google Chat threads. It does not grant Space, membership, reaction, message-read, edit, or delete permissions. Only when a student separately chooses to edit or delete their own messages does SAGA request the broader `chat.messages` scope through incremental authorization.

Until Google completes verification, the consent screen may show "Google hasn't verified this app." Select **Advanced**, then **Go to SAGA Portal (unsafe)** to continue.

## Exact scope inventory for Google Cloud Console

The Cloud Console **Data Access** list must contain the union of the scopes actually requested by all active SAGA OAuth flows below. Do not add scopes that the app does not request, and do not omit a scope that appears in any flow. The broad Chat scope is intentionally present because it is requested only after a user explicitly selects message edit/delete; it is not part of the ordinary Chat connection.

| Exact scope | Active flow | Reason |
| --- | --- | --- |
| `openid` | Google Sign-In, Drive, and Chat | Identify the Google account for the separate connection. |
| `https://www.googleapis.com/auth/userinfo.email` | Google Sign-In, Drive, and Chat | Verify and match the Google account email. |
| `https://www.googleapis.com/auth/userinfo.profile` | Google Sign-In only | Display the basic Google profile during sign-in. |
| `https://www.googleapis.com/auth/drive.file` | Teacher and student Drive connections | Upload Learning materials and student submissions chosen by the user. |
| `https://www.googleapis.com/auth/chat.spaces.readonly` | Teacher Chat baseline | List/view Spaces available to link to a class. |
| `https://www.googleapis.com/auth/chat.spaces.create` | Teacher Chat baseline | Create a dedicated class Space when the teacher chooses. |
| `https://www.googleapis.com/auth/chat.memberships` | Teacher Chat baseline | Invite enrolled students and remove tracked class memberships. |
| `https://www.googleapis.com/auth/chat.messages.readonly` | Teacher Chat baseline | Read linked class messages and poll message events. |
| `https://www.googleapis.com/auth/chat.messages.create` | Teacher Chat baseline and student Chat connection | Send text messages and replies in existing threads. |
| `https://www.googleapis.com/auth/chat.messages.reactions` | Teacher Chat baseline | List, add, and remove teacher-account reactions. |
| `https://www.googleapis.com/auth/chat.messages` | Optional teacher/student incremental consent only | Edit/delete the connected user's own messages. Google does not offer narrower user-authenticated message-update/delete scopes for the corresponding Chat API methods. |

The sign-in, Drive, teacher Chat, student Chat, and optional message-management grants remain separate authorization requests with separate token records. The broad optional permission is not silently added to the teacher or student baseline request. The optional flow uses Google incremental authorization to add that permission to the existing grant.

## Requested Chat scopes and their purpose

| OAuth scope | Live SAGA action | Why SAGA needs it |
| --- | --- | --- |
| `https://www.googleapis.com/auth/chat.spaces.readonly` | **Refresh existing Spaces** loads available Google Chat Spaces into the class-link selector. | The teacher must be able to inspect Spaces they can link to a class and check whether external users are allowed. |
| `https://www.googleapis.com/auth/chat.spaces.create` | **Create class Space** creates and links a dedicated Space for the selected SAGA class. | This is the create-only permission used when a teacher chooses a new dedicated Space rather than linking an existing one. |
| `https://www.googleapis.com/auth/chat.memberships` | **Sync class members** invites verified students in the linked class and removes tracked memberships when students leave the SAGA roster. | Membership changes keep the linked Space aligned with the teacher-managed roster. SAGA operates only on the Space linked to that teacher's class. |
| `https://www.googleapis.com/auth/chat.messages.readonly` | **Class Chats feed** reads message history and checks the created, updated, and deleted message events used for live synchronization. Existing card content is rendered as read-only previews. | Reading is separate from writing. This scope is sufficient for the message-list and message-event reads used by SAGA and does not authorize the app to send, edit, or delete messages. |
| `https://www.googleapis.com/auth/chat.messages.create` | **Send message / Reply** sends teacher-authored text messages and replies within existing Google Chat threads. | This create-only permission is sufficient for text message and thread-reply creation. It is the only Chat message permission requested in the student's ordinary posting grant. |
| `https://www.googleapis.com/auth/chat.messages.reactions` | **Reactions** lists reactions and lets the teacher add or remove reactions created by the connected teacher account. | Reaction management is separated from message creation and message reading. SAGA exposes these controls only to teachers and restricts removals to that teacher's own reactions. |
| `https://www.googleapis.com/auth/chat.messages` | **Edit / Delete own message** is available only after the connected teacher or student explicitly selects **Enable edit and delete for my own messages**. | Google's user-authenticated message update and delete methods require this broader scope; Google does not offer narrower user-authenticated scopes for those two methods. SAGA therefore asks for it incrementally, not during normal connection. It is used only after checking that the target is in the linked class Space and was authored by the connected Google identity. SAGA does not use this grant to create card payloads or manage other participants' messages. |

SAGA also requests `openid` and `https://www.googleapis.com/auth/userinfo.email` in teacher and student Chat flows to identify the connected Google account. The student's ordinary Chat flow requests those identity scopes plus `https://www.googleapis.com/auth/chat.messages.create` only. It verifies an exact match with the student's verified SAGA email before storing the separately encrypted student token. The optional message-management request adds `https://www.googleapis.com/auth/chat.messages` only after the user explicitly opts in. Neither Chat flow requests Gmail mailbox or Google Drive file access. Google Drive Learning uploads use separate teacher and student grants for `https://www.googleapis.com/auth/drive.file`; these integrations use separate connection records and encrypted tokens. Google Sign-In is not part of any Chat grant.

## Google Chat data handling and action limits

The Google Chat tab fetches messages from linked class Spaces. The selected conversation loads its own history and events; the inbox checks events for every other linked class Space in the selected academic period about every five seconds while the screen is open and the browser tab is visible. SAGA does not copy message content, card payloads, sender metadata, timestamps, or reactions into its database or private file storage. The connected teacher's Google account performs feed reads and verifies class membership. Student access is allowed only for an enrolled student whose Google Chat membership is in the `JOINED` state; an unaccepted invitation is not sufficient.

On the ordinary teacher grant, the teacher can read messages, send text messages/replies, and manage the teacher account's reactions. A student with a separate student Chat connection can send text messages and reply to a teacher's message within its existing thread; the student's connection does not receive message-read or reaction permissions. When a teacher or student expressly opts in to message management, SAGA requests `chat.messages` incrementally and enables edit/delete only for messages authored by that connected Google account. SAGA checks authorship and class-Space membership before each write. Thread replies remain grouped under the parent message and are not mixed into the main Space timeline in SAGA. The UI previews existing card content as read-only. Threaded replies are available only when Google reports that the linked named Space supports message threading; the Space threading state is output-only, so unthreaded legacy Spaces must be replaced by a threaded Space rather than converted in place. With user authentication, Google supports text-only message creation and text-field updates; creating or updating card payloads is not implemented by SAGA.

## Separate Google Drive connections for Learning and assignment submissions

Teachers and students each have a separate **Connect Google Drive** action and separate encrypted token records. The teacher connection is used for Learning lesson and Assignment/Resource materials. The student connection is used for the signed-in student's assignment submissions. Both request only `https://www.googleapis.com/auth/drive.file`; neither is Google Sign-In nor does either grant broad access to unrelated Drive files. Google Chat uses its own OAuth grant and token record.

Files up to and including **3 MB** use private Cloudflare R2 storage. Files larger than 3 MB are uploaded directly from the browser to the connected teacher's or student's own Google Drive through a resumable upload session. Any file type is accepted, subject to Google Drive's **5 TB per-file limit**, available account storage, account upload quotas, and school Workspace policy. **To review Drive functionality, upload a file larger than 3 MB**; smaller files never reach Drive by design.

For teacher-provided materials, SAGA verifies the school/class/teacher metadata. For student submissions, SAGA verifies the school/student/assignment metadata against the signed-in student before attaching the file to the submission. SAGA then creates an **Anyone with the link · Viewer** permission (`type=anyone`, `role=reader`, `allowFileDiscovery=false`) and automatically fills the editable share-link field. This is public-link access: anyone who obtains the URL can view or download the file without signing in, not only enrolled classmates or the teacher. A school/Workspace administrator may block this permission. Do not upload confidential or restricted materials through this workflow.

Teachers and students may also use **Add external download link** to create a link-only attachment without uploading a local file. The user enters a display name and pastes an HTTPS share/download URL from Google Drive, OneDrive/SharePoint, Dropbox, Box, MEGA, MediaFire, pCloud, iCloud, or WeTransfer. SAGA validates that the URL belongs to a supported host, but cannot verify that the external provider's permissions allow the intended recipient to open it. This link-only path does not call any Google API.

Students see their submitted files in the assignment workspace; teachers see student files in the submissions workspace. Students see teacher-provided materials in the activity workspace. R2 files are downloaded through SAGA's authenticated ownership/enrollment checks; Drive and external links open the shared URL. Removing an attachment or disconnecting a Drive account does not delete the original Drive file or revoke its anyone-with-the-link permission. The person who connected the Drive account must manage that permission in Google Drive.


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
4. In the Google Chat Space management panel, select **Connect Google account**. Complete the teacher's ordinary OAuth flow. On the consent screen, select **Show all services** and show the six Chat baseline scopes: `chat.spaces.readonly`, `chat.spaces.create`, `chat.memberships`, `chat.messages.readonly`, `chat.messages.create`, and `chat.messages.reactions`. The full `chat.messages` scope must not appear in this baseline authorization request. Keep the browser address bar visible for the OAuth client ID.
5. Approve the baseline access request and return to SAGA. The Class Chats management panel should show the connected Google email. Existing teacher connections must reconnect and approve the six granular baseline scopes before the message feed and associated Chat actions are available. Do not approve the broader `chat.messages` scope during this baseline step.
6. To demonstrate `chat.spaces.readonly`, select **Refresh existing Spaces**. Show the available Spaces in the existing-Space selector.
7. To demonstrate `chat.spaces.create`, select **Create class Space**. Show the newly created and linked class Space in the card.
8. To demonstrate `chat.memberships` (add), select **Sync class members**. Sign in to Google Chat with the separate test-student Google account and show the new invitation.
9. To demonstrate `chat.messages.readonly`, select the **Google Chat Space** tab. Show existing messages, a read-only card preview, and new/updated/deleted message events arriving in the feed.
10. To demonstrate `chat.messages.create`, send a new teacher text message and reply to a parent message in an existing native thread. Show the reply grouped under its parent in SAGA and visible in Google Chat.
11. To demonstrate `chat.messages.reactions`, expand **Reactions**, list existing reactions, add a quick emoji reaction, and remove the reaction created by the connected teacher account.
12. To demonstrate the optional `chat.messages` grant, choose **Enable edit and delete for my own messages**. Show the second incremental consent request with the broader scope expanded and readable. Approve it, edit a teacher-authored test message, and save. Then delete a separate teacher-authored test message. Open Google Chat in the source account and show that the message text is updated and the deleted message no longer appears. Also show that SAGA does not offer edit/delete controls for messages authored by other participants.
13. Sign in to SAGA as the enrolled test student. Before accepting the Google Chat invitation, show that the embedded Google Chat feed is unavailable. Accept the invitation in Google Chat, return to SAGA, and show that the student can now view the linked Space messages through the teacher-authorized read-only connection. In SAGA, separately connect the student's own Google account using the same verified email as the SAGA student account and approve only the `chat.messages.create` permission plus identity scopes. Send a student-authored text message and verify it appears in Google Chat.
14. In the student's Class Chats view, open a teacher-authored message, choose **Reply**, and send a response in the nested thread panel. Confirm that the reply is grouped under the teacher's parent message in SAGA and appears in that same thread in Google Chat. Verify that the student can send/reply with only `chat.messages.create`. Then separately choose **Enable edit and delete for my own messages**, show the incremental consent screen requesting `chat.messages`, approve it, and edit/delete only a student-authored test message. Open the source Google Chat account to show the update and deletion reflected there. Reaction and Space-management controls remain teacher-only.
15. To demonstrate `chat.memberships` (remove), return to the SAGA class roster and use **Remove** for the prepared test student. The server removes that student's tracked Google Chat membership before deleting the SAGA enrollment. Return to **Class Chats** and confirm that SAGA-native messages remain separate from the Google Chat feed and **Open in Google Chat** opens the linked external Space.

### Google Drive (teacher or student)

1. Teacher: open a lesson or activity editor under **My Classes**. Student: open the assignment you are submitting.
2. Select **Connect Google Drive**. On the consent screen, select **Show all services** and show the single Drive permission, `https://www.googleapis.com/auth/drive.file`. Approve.
3. Add a file **larger than 3 MB**. It uploads directly to the connected account's Drive.
4. Open drive.google.com to show the uploaded file, then return to SAGA to show the attachment and its share link.

### Google Sign-In (teacher or student)

1. On the login page, select the test school, then **Continue with Google**.
2. On the consent screen, select **Show all services** and show `openid`, `userinfo.email`, and `userinfo.profile`. Approve.
3. SAGA signs in the existing account whose verified email matches the Google email. Google Sign-In never creates an account and never requests Drive or Chat access.

Use fictional test data only. Do not use real student information in the recording.

## Recording checklist

- [ ] Record the same production SAGA app and branding included in the verification submission.
- [ ] Show the OAuth start, complete Google consent screen, and successful return to SAGA for Google Sign-In, Drive, teacher Chat baseline, student Chat baseline, teacher message-management incremental consent, and student message-management incremental consent.
- [ ] Keep the consent screen in English and expand **Show all services**. All scope names must be visible and readable, not cropped or obscured.
- [ ] Keep the browser address bar visible while each OAuth consent screen is displayed.
- [ ] For the teacher baseline consent, show only the identity scopes and six teacher Chat baseline scopes. For the student baseline consent, show the identity scopes and `chat.messages.create` only.
- [ ] For each optional message-management flow, show the incremental consent prompt for `chat.messages`; do not merge it into the baseline request.
- [ ] Demonstrate message read, text send, threaded reply, edit/delete after opt-in, reactions, membership invite/removal, and joined-member student access. Show edits and deletions reflected in the connected user's Google Chat source account.
- [ ] Demonstrate a Drive upload larger than 3 MB.
- [ ] Upload the recording to YouTube as **Unlisted**, then add the link to Google's verification response.

## Privacy and data use

The public privacy notice is https://my.sagaportal.online/privacy. It explains the separated read/create/reactions scopes, the optional incremental `chat.messages` edit/delete grant, accepted-membership access for students, transient message processing, and the separate Google Drive and Google Sign-In grants. Google Chat messages are not stored in a SAGA message archive.
