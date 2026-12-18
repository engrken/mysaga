# SAGA Portal — Google OAuth verification reviewer guide

**Google Cloud project:** `saga-portal-515422`  
**Application:** SAGA Portal (School Assessment, Grading & Analytics)  
**Production URL:** https://my.sagaportal.online  
**Privacy notice:** https://my.sagaportal.online/privacy

This guide documents the current Google Sign-In, Google Drive, and Google Chat integration boundaries. The public demo's Google Chat simulator is fictional and does not call Google APIs.

SAGA separates its native messaging service from the Google integration:

- **Portal Chat** is the native in-app class messaging feature. It uses SAGA authentication, PostgreSQL message metadata, and private Cloudflare R2 attachments. It does not call Google Chat APIs or use Google OAuth.
- **Google Chat** is an optional teacher-authorized Space provisioning, membership synchronization, and external launch feature. SAGA does not send or read Google Chat messages through the API.

## Separate Google authorization requests

| Request | Who | Scopes |
| --- | --- | --- |
| Google Sign-In | Teachers and students | `openid`, `https://www.googleapis.com/auth/userinfo.email`, `https://www.googleapis.com/auth/userinfo.profile` |
| Google Drive | Teachers and students (separate connections) | `openid`, `https://www.googleapis.com/auth/userinfo.email`, `https://www.googleapis.com/auth/drive.file` |
| Google Chat Space management | Teachers only | `openid`, `https://www.googleapis.com/auth/userinfo.email`, `https://www.googleapis.com/auth/chat.spaces.readonly`, `https://www.googleapis.com/auth/chat.memberships`, `https://www.googleapis.com/auth/chat.spaces.create` |

There is no student Google Chat OAuth grant. Student Portal Chat messages remain inside SAGA and do not require a student Google account connection. Existing historical student Google Chat credential rows from older versions are not used by the current Portal Chat and have not been destructively removed in this release.

Until Google completes verification, the consent screen may show "Google hasn't verified this app." Select **Advanced**, then **Go to SAGA Portal (unsafe)** to continue.

## Google Chat scope purposes

| Scope | Current SAGA action | Purpose |
| --- | --- | --- |
| `https://www.googleapis.com/auth/chat.spaces.readonly` | **Refresh existing Spaces** / inspect linked Space status | Lists available Spaces and verifies a linked class Space's metadata. |
| `https://www.googleapis.com/auth/chat.memberships` | **Sync class members** / retry roster sync | Invites verified enrolled students and removes tracked memberships when students leave the class. |
| `https://www.googleapis.com/auth/chat.spaces.create` | **Create class Space** | Creates a dedicated external Space for the selected class. |

SAGA requests `openid` and `userinfo.email` in the teacher flow to identify the connected teacher account. Google Chat does not receive or store Portal Chat messages or attachments. The external launch link opens the selected Space in Google Chat in a separate tab. Unlinking a class Space removes only SAGA's local association and tracking state; it does not delete the external Space or remove participants. An owner must use Google Chat itself to archive or delete an external Space.

## Portal Chat and private attachment handling

Portal Chat is a standalone in-app feature. Teachers see classes they teach within their school tenant. Students see only same-school classes in which their account is enrolled. Message text, sender/class identifiers, timestamps, read receipts, and attachment metadata are stored in PostgreSQL. Supported attachments are stored in private Cloudflare R2 and accessed only through signed uploads and authenticated downloads that re-check class access. The user interface does not call Google Chat APIs.

Relevant R2 environment variables (values must be configured in the deployment environment and never committed to this repository):

- `R2_BUCKET_NAME`
- `R2_ENDPOINT`
- `R2_ACCESS_KEY_ID`
- `R2_SECRET_ACCESS_KEY`

These are the existing SAGA R2 variables; this workstream does not introduce a new public bucket or require public object URLs.

## Separate Google Drive connections

Teachers and students have separate **Connect Google Drive** actions and encrypted token records. The teacher connection is used for Learning lesson and Assignment/Resource materials. The student connection is used for that student's assignment submissions. Both request `https://www.googleapis.com/auth/drive.file`; neither is Google Sign-In nor does either grant broad access to unrelated Drive files.

Files up to and including **3 MB** use private Cloudflare R2 storage. Larger files use the connected teacher's or student's own Google Drive through a resumable upload session. New uploads receive an individual Google Drive **user / reader** permission for each verified Google identity authorized for the class or submission. The saved Drive URL is not public: recipients must sign in using the exact Google account that was granted access. Historical legacy Drive permissions remain subject to the separate audited migration and are not changed by this communications work.

## Reviewer test-account preparation

Complete this before submitting a verification response. Never place passwords, recovery codes, OAuth client secrets, or access tokens in this repository or a public issue.

- [ ] Create an active, verified teacher SAGA test account with a working password.
- [ ] Ensure the teacher belongs to a test school and owns an active-period test class.
- [ ] Add at least one verified student SAGA account to the class roster.
- [ ] Ensure the teacher Google account has Google Chat enabled and may create Spaces/invite members under its organization policy.
- [ ] Ensure the OAuth consent screen is **In production** and the scopes match the teacher-only Space-management list above.
- [ ] Enter test account credentials in Google's private verification fields only.

**Fill these in Google's private verification fields:**

- SAGA login URL: https://my.sagaportal.online
- Teacher login email: `[ADD ACTIVE VERIFIED TEACHER TEST EMAIL]`
- Teacher password: `[ADD TEST PASSWORD IN GOOGLE'S PRIVATE REVIEW FORM]`
- Test school/workspace: `[ADD TEST WORKSPACE]`
- Test class: `[ADD CLASS CODE AND NAME]`
- Teacher Google account for OAuth: `[ADD CHAT-ENABLED GOOGLE ACCOUNT]`

## Live functionality review steps

### Google Chat (teacher only)

1. Sign in to https://my.sagaportal.online with the teacher test account.
2. Open **Google Chat** from the SAGA portal navigation.
3. Select the prepared test class. If no teacher connection exists, choose **Connect Google account**.
4. On Google's consent screen, show the three Chat scopes: `chat.spaces.readonly`, `chat.memberships`, and `chat.spaces.create`, together with the identity scopes.
5. For `chat.spaces.readonly`, select **Refresh existing Spaces** and show the available Space picker and linked Space status.
6. For `chat.spaces.create`, select **Create class Space** or let the selected class auto-provision on first open. Show the linked Space and external launch link.
7. For `chat.memberships`, select **Sync class members**. Show the invitation for the enrolled test student, then remove the test student from the SAGA roster and show that SAGA removes the tracked membership.
8. Select **Open in Google Chat** to launch the external Space in a new tab. Do not present Google Chat messages or replies as an in-app SAGA feature.

### Portal Chat (native SAGA service)

1. Sign in as the teacher and open **Portal Chat**. Verify that only teacher-assigned classes appear.
2. Select a class, send a message, and attach a small permitted test document or image. Verify that the message appears in the active thread.
3. Sign in as the enrolled student and verify that only enrolled same-school class conversations are available.
4. Open the same class conversation, reply, and download the permitted attachment. Verify that no Google Chat connection prompt is shown.
5. Confirm that another school or non-enrolled account cannot load the message or attachment endpoints.

### Google Drive and Google Sign-In

Continue using the existing separate Google Drive and Google Sign-In review steps. For Drive, upload a file larger than 3 MB to demonstrate the direct Google Drive path. For Google Sign-In, show `openid`, `userinfo.email`, and `userinfo.profile` and confirm that the account is linked to an existing verified SAGA account.

Use fictional test data only. Do not use real student information in a recording.
