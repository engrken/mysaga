# Private Cloudflare R2 storage for SAGA Learning and assignment files

## 1. Create a private bucket and scoped access key

Use the existing dedicated Cloudflare R2 bucket for private Learning materials and assignment attachments. The SAGA code release changes new assignment downloads to authenticated, short-lived links. If the bucket currently has a public \`r2.dev\` URL or public custom domain, keep that setting unchanged until the new Production release is deployed and the authenticated download flow has passed a smoke test. Then disable public access as described in Section 4; do not leave public access enabled after cutover.

Create an R2 API token scoped only to this bucket with **Object Read** and **Object Write** permissions. **Object Delete** is recommended so replacing a submission also removes its previous objects; without it, obsolete objects remain in the bucket for manual cleanup. Keep the Access Key ID and Secret Access Key server-side only.

Configure these variables in Vercel Production, Preview, and local development:

~~~dotenv
R2_ENDPOINT=https://<ACCOUNT_ID>.r2.cloudflarestorage.com
R2_ACCESS_KEY_ID=
R2_SECRET_ACCESS_KEY=
R2_BUCKET_NAME=
~~~

Use the S3 API endpoint from the Cloudflare account. Do not use the Cloudflare dashboard URL, a bucket URL, or a public \`r2.dev\` URL. Never prefix credentials with \`NEXT_PUBLIC_\`. The public \`R2_PUBLIC_URL\` setting is not used by this private download flow.

## 2. Configure bucket CORS

The browser uploads file bytes directly to R2 using a short-lived presigned PUT URL. The browser does not fetch object data directly: downloads are authorized by SAGA and then redirected to a short-lived presigned GET URL. Configure CORS for the exact SAGA browser origins:

~~~json
[
  {
    "AllowedOrigins": [
      "https://my.sagaportal.online",
      "https://mysaga.vercel.app",
      "http://localhost:3000"
    ],
    "AllowedMethods": ["PUT"],
    "AllowedHeaders": ["Content-Type", "Content-Disposition"],
    "ExposeHeaders": ["ETag"],
    "MaxAgeSeconds": 3600
  }
]
~~~

Add the exact Vercel Preview hostname when testing from a Preview URL. The browser must send the Content-Type and Content-Disposition headers returned with the presigned upload URL.

## 3. Per-file upload policy

- **3 MB or smaller:** ordinary lesson attachments, Assignment/Resource materials, and student submission files upload directly from the teacher's or student's browser to private R2. Any browser file type is accepted. The 3 MB cap applies per file, not to the combined attachment set.
- **Content Canvas inline images:** image files pasted from the clipboard or dropped into the editor use separate private R2 prefixes, `content-images/lms/{classId}/{teacherId}/{imageId}` for modern LMS lessons and `content-images/activity/{classId}/{teacherId}/{imageId}` for Assignments, Resources, and legacy activities, and are limited to 5 MB each. JPEG, PNG, WebP, and GIF are accepted; large images are resized to a 2,560-pixel maximum dimension when browser decoding is available, and JPEG images are converted to WebP when the result is smaller. Images inserted using an HTTPS image URL remain hosted externally and are not copied into R2. Saved image references use existing lesson/activity attachment rows and are returned only through authenticated teacher or enrolled-student access checks. This is a separate image allowance and does not raise the 3 MB limit for ordinary attachments.
- **Larger than 3 MB:** SAGA starts a Google Drive resumable upload session. Teachers upload class Learning materials to their connected teacher Drive; students upload assignment files to their separately connected student Drive. Each file can be up to Google's documented 5 TB per-file maximum, subject to account storage, quotas, and Workspace policy.
- After SAGA verifies the file's school/class/teacher or school/student/assignment metadata, it grants a direct Google Drive **user / reader** permission to the verified Google account(s) authorized for that class material or submission. The Drive URL is not made public; an unrelated Google account is denied. SAGA records the permission ID and recipient context for reconciliation. Historical files may still retain legacy public permissions until individually audited and migrated.
- Teachers and students can also add link-only attachments from supported HTTPS file-storage hosts without uploading a local copy. SAGA checks the provider host but cannot verify external sharing permissions.
- Teacher Assignment and Resource materials are stored as activity attachments; lesson materials use lesson attachment records. Student submissions store one related attachment record per file/link. Resubmission replaces the attachment list for that submission.
- A learning item or submission can contain up to 40 attachments.

## 4. Download authorization and privacy

R2 object keys are stored server-side in the database. SAGA does not expose public object URLs or accept arbitrary object keys from the download request. The download endpoint checks that the signed-in student owns the submission or that the signed-in teacher owns the class. Only then does it issue a **three-minute** presigned R2 GET redirect, with the response forced to download as \`application/octet-stream\`.

Existing R2 object keys remain usable through the authenticated endpoint, including older single-file submission records. Google Drive links and legacy Vercel Blob files continue using their existing access paths.

**Important rollout step:** after the private-storage code has been deployed and verified, disable public access to the R2 bucket in Cloudflare (including the \`r2.dev\` URL and any public custom domain attached to the bucket). Do not disable public access before the SAGA authenticated download route is available and tested. This repository change cannot change Cloudflare bucket-public-access settings by itself.

## 5. Upload flow

1. The authenticated teacher or student requests a presigned PUT URL for each selected file of 3 MB or less; larger files use the corresponding teacher or student Google Drive connection.
2. The browser uploads each small file directly to private R2. File bytes do not pass through a Next.js route or Server Action.
3. For large files, the browser uploads directly to the Drive resumable session, then asks SAGA to verify the file's owner/class/assignment metadata and set its Viewer share permission.
4. The browser posts only submission text and attachment metadata to the submissions API, or activity metadata to the teacher activity API. SAGA verifies R2 objects with HeadObject and verifies managed Drive files before saving attachment records.
5. When a student opens an R2 class material or an owner/teacher opens an R2 submission, SAGA authorizes the database record and returns a three-minute signed download redirect.
