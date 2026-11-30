# SAGA Portal — Google Chat OAuth verification reviewer guide

**Google Cloud project:** `saga-portal-515422`  
**Application:** SAGA Portal (School Assessment, Grading & Analytics)  
**Production URL:** https://mysaga.vercel.app  
**Privacy notice:** https://mysaga.vercel.app/privacy

This guide describes the live, authenticated teacher workflow. The public demo's Chat simulator is fictional and does not call Google APIs; use the live teacher account to review the actual integration.

## Requested Chat scopes and their purpose

| OAuth scope | Live SAGA action | Why SAGA needs it |
| --- | --- | --- |
| `https://www.googleapis.com/auth/chat.spaces.readonly` | **Refresh existing Spaces** loads the teacher's available Google Chat Spaces and displays eligible Spaces in the class-link selector. | A teacher must be able to view the Spaces they may link to a SAGA class and check whether external users are allowed. SAGA does not read message history. |
| `https://www.googleapis.com/auth/chat.spaces.create` | **Create class Space** creates and links a dedicated Space for the selected SAGA class. | The teacher can choose to create a new dedicated Space rather than link an existing one. |
| `https://www.googleapis.com/auth/chat.memberships` | **Sync class members** invites verified students in the linked class. When a student is removed from that SAGA roster, SAGA removes the tracked membership from the linked Space. | Membership changes keep the class Space aligned with the teacher-managed class roster. SAGA operates only on the Space linked to the teacher's class. |
| `https://www.googleapis.com/auth/chat.messages.create` | **Send announcement** posts the text written by the teacher to the linked class Space. | The teacher can send class notices to the students in that Space. SAGA creates messages but does not read existing messages or provide a message archive. |

SAGA also requests `openid` and `https://www.googleapis.com/auth/userinfo.email` to identify the Google account connected by the teacher. This Chat grant does not request Gmail mailbox or Google Drive file access. Google Drive Learning uploads use a separate teacher-initiated grant for `https://www.googleapis.com/auth/drive.file`; the two integrations have separate connection records and encrypted tokens. Google Sign-In is not part of this flow.

## Separate Google Drive connections for Learning and assignment submissions

Teachers and students each have a separate **Connect Google Drive** action and separate encrypted token records. The teacher connection is used for Learning lesson and Assignment/Resource materials. The student connection is used for the signed-in student's assignment submissions. Both request only `https://www.googleapis.com/auth/drive.file`; neither is Google Sign-In nor does either grant broad access to unrelated Drive files. Google Chat uses its own OAuth grant and token record.

Files up to and including **3 MB** use private Cloudflare R2 storage. Files larger than 3 MB are uploaded directly from the browser to the connected teacher's or student's own Google Drive through a resumable upload session. Any file type is accepted, subject to Google Drive's **5 TB per-file limit**, available account storage, account upload quotas, and school Workspace policy.

For teacher-provided materials, SAGA verifies the school/class/teacher metadata. For student submissions, SAGA verifies the school/student/assignment metadata against the signed-in student before attaching the file to the submission. SAGA then creates an **Anyone with the link · Viewer** permission (`type=anyone`, `role=reader`, `allowFileDiscovery=false`) and automatically fills the editable share-link field. This is public-link access: anyone who obtains the URL can view or download the file without signing in, not only enrolled classmates or the teacher. A school/Workspace administrator may block this permission. Do not upload confidential or restricted materials through this workflow.

Teachers and students may also use **Add external download link** to create a link-only attachment without uploading a local file. The user enters a display name and pastes an HTTPS share/download URL from Google Drive, OneDrive/SharePoint, Dropbox, Box, MEGA, MediaFire, pCloud, iCloud, or WeTransfer. SAGA validates that the URL belongs to a supported host, but cannot verify that the external provider's permissions allow the intended recipient to open it.

Students see their submitted files in the assignment workspace; teachers see student files in the submissions workspace. Students see teacher-provided materials in the activity workspace. R2 files are downloaded through SAGA's authenticated ownership/enrollment checks; Drive and external links open the shared URL. Removing an attachment or disconnecting a Drive account does not delete the original Drive file or revoke its anyone-with-the-link permission. The person who connected the Drive account must manage that permission in Google Drive.


## Reviewer test-account preparation

Complete this before submitting the verification response. Never place passwords, recovery codes, OAuth client secrets, or access tokens in this repository or a public issue.

- [ ] Create or designate an active **teacher** SAGA test account with a working login password.
- [ ] Mark that account's email as already verified so no email OTP blocks the reviewer. Do not require phone verification, payment details, or a credit card.
- [ ] Ensure it belongs to a test school/workspace and owns an active-period test class.
- [ ] Add at least one test student portal account to the class. The student's SAGA email must be verified and must match a Google account address that can receive a Chat invitation.
- [ ] Ensure the teacher Google account and test student Google account both have Google Chat enabled and may interact under their respective organization settings.
- [ ] Keep the teacher's Google connection unlinked before the recording so the reviewer can see the full consent flow.
- [ ] Enter the SAGA username and password in Google's private verification/test-account fields only.

**Fill these in Google's private verification fields:**

- SAGA login URL: https://mysaga.vercel.app
- SAGA teacher login email: `[ADD ACTIVE VERIFIED TEACHER TEST EMAIL]`
- SAGA teacher password: `[ADD TEST PASSWORD IN GOOGLE'S PRIVATE REVIEW FORM]`
- Test school/workspace: `[ADD TEST WORKSPACE]`
- Test class: `[ADD CLASS CODE AND NAME]`
- Teacher Google account for OAuth: `[ADD CHAT-ENABLED GOOGLE ACCOUNT]`
- Test student's Google Chat email: `[ADD SEPARATE CHAT-ENABLED STUDENT ACCOUNT]`

## Live functionality review steps

1. Open https://mysaga.vercel.app and sign in using the SAGA teacher test credentials entered privately in Google's verification form.
2. From the teacher portal, open **My Classes** and select the prepared test class for the active academic period.
3. Open the class **Class Roll / Roster** section. The **Google Chat Space** integration card appears above the student roster.
4. Select **Connect Google account**. Complete Google's OAuth flow. On the consent screen, select **Show all services** so all four Chat permissions are expanded and readable. Keep the browser address bar visible for the OAuth client ID.
5. Approve the access request and return to SAGA. The integration card should show the connected Google email.
6. To demonstrate `chat.spaces.readonly`, select **Refresh existing Spaces**. Show the available Spaces in the existing-Space selector.
7. To demonstrate `chat.spaces.create`, select **Create class Space**. Show the newly created and linked class Space in the card.
8. To demonstrate `chat.memberships` (add), select **Sync class members**. Sign in to Google Chat with the separate test-student Google account and show the new invitation or membership.
9. To demonstrate `chat.messages.create`, type a short test notice in **Send a class announcement**, then select **Send announcement**. Show the posted message in the linked Google Chat Space.
10. To demonstrate `chat.memberships` (remove), return to the SAGA class roster and use **Remove** for the prepared test student. The server removes that student's tracked Google Chat membership before deleting the SAGA enrollment. Show the resulting membership state in Google Chat.
11. Optionally open **Class chats** from SAGA's top navigation to show the overview of connected class Spaces.

Use fictional test data only. Do not use real student information in the recording.

## Recording checklist

- [ ] Record the same production SAGA app and branding included in the verification submission.
- [ ] Show the OAuth start, complete Google consent screen, and successful return to SAGA.
- [ ] Keep the consent screen in English and expand **Show all services**. All four scope names must be visible and readable, not cropped or obscured.
- [ ] Keep the browser address bar visible while the OAuth consent screen is displayed.
- [ ] Demonstrate the real live actions in steps 6–10, including adding and removing a test student membership.
- [ ] Upload the recording to YouTube as **Unlisted**, then add the link to Google's verification response.

## Privacy and data use

The public privacy notice is https://mysaga.vercel.app/privacy. It explains that Google Chat and Google Drive use separate optional OAuth grants and encrypted token records. The Chat connection does not read message history or grant Drive access. The Drive connection is limited to SAGA-created Learning attachments and is not used for Google Sign-In.
