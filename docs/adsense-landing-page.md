# AdSense status and implementation guardrails

## Current code behavior

- AdSense is **disabled by default**. The server returns a script URL only when `ADSENSE_PUBLISHER_ID` contains the verified 16-digit publisher ID `7416698538862641`, `SAGA_ADSENSE_CMP_READY=true`, and `SAGA_ADSENSE_EDITORIAL_REVIEW_READY=true`.
- The CMP flag is a fail-closed release gate only. It does not provide consent or replace a Google-certified CMP. Do not enable it until the certified CMP, required regional TCF signalling, and real consent paths are integrated and tested.
- The editorial-review flag must remain false until the ten indexed Learning Hub articles display the approved SAGA Learning Hub publisher/editorial byline, the revised-edition date, a last-review date, relevant technical references, and completed technical review. No individual author, degree, license, or professional credential is fabricated.
- The server-only loader is rendered only on a valid, substantive individual Learning Hub article, and only on `sagaportal.online` or `www.sagaportal.online`. The `/learn` hub/index is navigation and remains ad-free. The loader is not part of the root or broad Learning Hub layout, so invalid article slugs do not load ads.
- `/ads.txt` is generated from the same server-side publisher ID. With no valid ID configured, it returns a comment rather than a stale or fabricated seller declaration.
- Publisher verification metadata is emitted only when the same valid publisher ID is configured.
- The product landing page, Learning Hub index, About/Contact/Privacy/Terms pages, Help & Guides outlines, login, registration, Quick Check, demo, dashboard, teacher/student workspaces, classes, chats, announcements, LMS, grades, attendance, profile, and submissions remain ad-free.
- No ad slots or analytics trackers have been added. Do not create empty ad containers or add ads to navigation, account flows, errors, empty states, or academic records.

## Privacy, children, and consent

- The Privacy Notice is version 2.21 (December 22, 2026). The Terms page was updated on December 22, 2026 and now identifies `2026-12-17.1`, the existing version recorded by account-acceptance code. A formal Terms version bump requires a separately approved, coordinated authentication change.
- Disclosures link to [Google My Ad Center](https://myadcenter.google.com/), [Google Ads Settings](https://www.google.com/settings/ads), and [aboutads.info](https://www.aboutads.info/choices/).
- SAGA does not use student education records, grades, attendance, submissions, or student workspace activity to create advertising audiences or select ads.
- Before enabling advertising, confirm the publisher account, Google AdSense site status, certified CMP configuration, regional consent signals, privacy policy behavior, and the operator's contact details.
- The public platform-guide pages are draft outlines and intentionally use `noindex,follow`; they are not in the sitemap and must not be treated as completed support documentation until a named author verifies and completes them.
- The public engineering Learning Hub articles remain the substantive editorial content. Do not add pages solely to increase page count or word count.

## Owner checklist before AdSense review

1. Keep the confirmed publisher contact address `privacy@sagaportal.online` in `SAGA_PRIVACY_CONTACT_EMAIL`.
2. Add the verified publisher ID as `ADSENSE_PUBLISHER_ID` in the production server environment. Do not add the `ca-pub-` prefix.
3. Integrate and test a Google-certified CMP with the required IAB Europe TCF signals for the EEA, UK, and Switzerland. Only then may the operator set `SAGA_ADSENSE_CMP_READY=true`.
4. Review the ten revised Learning Hub articles and their SAGA Learning Hub bylines/date labels; only then may the operator set `SAGA_ADSENSE_EDITORIAL_REVIEW_READY=true`. Keep platform-guide outlines noindex until they are fully authored and technically reviewed.
5. Confirm the site is listed and eligible in AdSense; inspect the Policy Center and only request a new review when the account makes that action available. The owner-provided AdSense site-preview link is account-protected and has not been independently inspected outside the account session.
6. If a new legal Terms version is required, schedule a separate review of the Terms-version checks in the authentication and account-acceptance routes; do not change the display version alone.

Code changes alone do not guarantee AdSense approval, ad serving, a Ready status, or clearance of a previous policy decision.
