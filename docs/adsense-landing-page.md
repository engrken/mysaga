# AdSense status and implementation guardrails

Google AdSense Auto ads is enabled in code only for the public SAGA Learning Hub editorial pages.

## Active implementation

- The exact publisher script for `ca-pub-7416698538862641` is rendered only by `src/app/learn/layout.tsx`, the nested Learning Hub route layout.
- The layout checks the request host and renders the asynchronous AdSense script only for `sagaportal.online` and `www.sagaportal.online`. The `my.sagaportal.online` and `mysaga.vercel.app` hosts do not receive the script.
- The script is not added to the shared root layout. Only the Learning Hub route segment is dynamic for the host check; ordinary portal pages do not become dynamic because of this integration.
- The public product landing page, legal pages, contact/support pages, login, registration, Quick Check, demo, dashboard, teacher/student workspaces, classes, chats, announcements, LMS, grades, attendance, profile, and submissions remain ad-free.
- No hard-coded display ad units or ad-slot environment variables were added. Auto ads formats and placements remain controlled by the AdSense account.
- Keep `public/ads.txt` as the publisher's authorized-seller declaration. It does not itself display advertisements.
- Keep the publisher-verification metadata in the root layout. It identifies the publisher relationship; it does not load ads.
- Retired `NEXT_PUBLIC_ADSENSE_LOGIN_SLOT` and `NEXT_PUBLIC_ADSENSE_LANDING_SLOT` variables remain unused.

## Privacy, consent and policy controls

- The Privacy Notice is version 2.22 and the Terms of Service is version 2026-12-20.1. The login privacy summary also clarifies that the authenticated portal remains ad-free.
- Google and its advertising partners may use cookies or similar technologies to deliver, measure, limit, and personalize ads, including based on prior visits to this or other websites. Visitors can manage personalized advertising at [Google Ads Settings](https://adssettings.google.com/) or opt out of some third-party personalized advertising at [aboutads.info](https://www.aboutads.info/choices/).
- For personalized advertising to visitors in the EEA, UK, and Switzerland, verify that the site has a Google-certified consent management platform (CMP) integrated with the IAB Europe Transparency and Consent Framework (TCF). The code release does not configure or verify an account-level CMP.
- Do not place ads on navigation, login, registration, support, error, empty-state, or authenticated academic-workspace screens. Google Publisher Policies prohibit Google-served ads on screens without publisher content or screens used mainly for navigation or other behavioral purposes.
- The Learning Hub articles must remain original, useful, edited educational material with complete explanations, worked examples, safety notes, and relevant technical references. Do not add pages solely to increase page count or word count.
- Keep disclosures in sync if the advertising providers, routes, formats, cookies, or data uses change. Re-check the AdSense Policy Center before requesting another review.

## Account-level activation

- The code loader connects only the public Learning Hub to the configured AdSense publisher. It does not guarantee that the site is Ready, Auto ads are enabled in the AdSense account, Google will serve ads, or the previous policy rejection has been cleared.
- In AdSense, confirm that `sagaportal.online` is listed and that Auto ads is enabled for this site. Verify the account's privacy messaging/CMP configuration and consent signals before serving personalized ads in regions where Google requires a certified CMP.
- After Google crawls and reviews the updated pages, inspect the AdSense Policy Center and request a new review only when Google makes that action available.
- Do not add the loader to portal, login, navigation, or other workflow routes to accelerate review.
