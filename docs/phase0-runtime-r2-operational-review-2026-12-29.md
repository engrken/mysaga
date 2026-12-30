# Phase 0 runtime and R2 operational review

**Reviewed:** 2026-12-29  
**Scope:** source configuration and Vercel metadata only. No environment values were decrypted or printed; no environment variable, Cloudflare setting, secret, deployment, or database was changed.

## Runtime and framework — source/configuration verified

- SAGA `package.json` declares Node.js `24.x` and pins Next.js `16.5.3`.
- Vercel project `faculty-grade-portal` reports Node.js `24.x`, function default region `sin1`, 300-second default function timeout, standard memory, fixed basic build machine, and Fluid Compute enabled.
- `vercel.json` disables Git deployments for all branches. Releases remain deliberate/manual.
- This closes the source and Vercel Node-runtime portion of Phase 0. It does not prove every deployed function's effective runtime or validate application behavior; the consolidated validation cycle remains pending.

## R2 application controls — source reviewed

- Ordinary assignment/activity/LMS attachments: 3 MiB per file.
- Content Canvas images and Class Chat attachments: 5 MiB per file.
- LMS essay attachments: 5 files and 10 MiB combined.
- Six presigned PUT handlers bind validated Content-Length into the SigV4 signature; finalization checks provider object metadata before persisting references.
- Manual orphan cleanup is dry-run-first, prefix-allowlisted, age-gated, bounded, rechecks references immediately before deletion, and requires a dedicated read-only cross-tenant maintenance DB role plus a maintenance window with writes paused.
- No automatic cleanup or broad expiry rule is safe for active attachment prefixes.

## R2 operational blockers — not verified through GitHub/Vercel

- Current Vercel metadata shows production and preview R2 endpoint/access-key entries, but this is not proof of Cloudflare token scope or bucket policy.
- The prior storage inventory recorded `R2_BUCKET_NAME` as absent. The current Vercel environment listing is truncated (101 returned entries), so its absence must not be reasserted from that response alone; obtain a targeted key-presence read-back without decrypting values.
- Cloudflare-side read-only inspection is still required for the exact bucket, API-token bucket scope and least-privilege permissions, public access, lifecycle rules, retention/versioning, and any bucket-level controls. Do not print or retrieve credential values.
- Do not run orphan cleanup in apply mode until the bucket, maintenance principal, candidate report, and no-active-writes window are independently confirmed.

## OAuth origin follow-up

The Vercel environment inventory shows `NEXT_PUBLIC_GOOGLE_OAUTH_CALLBACK_ORIGIN` targeted to Production and Preview with the legacy `https://mysaga.vercel.app` origin, while the canonical production portal is `https://my.sagaportal.online`. This value may be intentional for the popup callback flow; do not change it blindly. Confirm the actual callback/postMessage flow and Google OAuth authorized origins/redirect URIs before proposing a coordinated update.

## Exit status

- Framework/Node version alignment: **complete at source and Vercel project configuration level**.
- R2 application-side size enforcement and guarded cleanup source: **implemented; final consolidated verification pending**.
- R2 provider configuration and credential scope: **external operational verification pending**.
- Bucket name presence and legacy OAuth origin: **targeted confirmation pending**.
- No tests, lint, type-check, builds, workflows, Neon operations, object listing/deletion, or deployment were run as part of this review.


## 2026-12-31 — targeted Vercel metadata read-back

- Read-only Vercel project metadata currently reports `faculty-grade-portal` on Node.js `24.x`, matching the repository's declared Node runtime.
- The available non-decrypted environment metadata includes Production/Preview entries for `R2_ENDPOINT`, `R2_ACCESS_KEY_ID` and `R2_SECRET_ACCESS_KEY`. No values were retrieved, decrypted or printed.
- The environment listing returned 101 entries and includes an incomplete/blank item; it is not a complete key inventory. Therefore the presence or absence of `R2_BUCKET_NAME` remains unverified. Do not add or change it based on this truncated listing.
- `NEXT_PUBLIC_GOOGLE_OAUTH_CALLBACK_ORIGIN` is present for both Production and Preview by metadata, but its value was not retrieved. The callback-origin and Google authorized redirect/origin relationship still needs a source-flow review and provider-side comparison before any coordinated change.
- No environment variable, Vercel setting, Cloudflare token/bucket, Neon resource, deployment or secret value was changed or accessed.


## 2026-12-31 OAuth callback-origin comparison

The non-secret Production `GOOGLE_SSO_REDIRECT_URI` metadata points to the canonical `my.sagaportal.online` Google Sign-In callback. This is a separate flow from the Drive/Chat popup callback used by `NEXT_PUBLIC_GOOGLE_OAUTH_CALLBACK_ORIGIN`; the latter is checked against `event.origin` by the popup listeners. The Drive/Chat provider redirect uses the separate `GOOGLE_REDIRECT_URI` variable, whose value was not retrieved because it is stored as an encrypted environment variable. Therefore the current legacy popup-origin value is not proven wrong: it may correctly match the Drive/Chat callback origin. Do not change either value until the exact `GOOGLE_REDIRECT_URI` origin and callback response origin are compared without exposing secrets.
