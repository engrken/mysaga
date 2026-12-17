# AdSense status and implementation guardrails

AdSense advertising is intentionally disabled throughout the SAGA Portal application and the public Learning Hub.

## Verified safeguards

- The shared application layout must not load the AdSense JavaScript library or create ad units.
- No AdSense display unit may be mounted in the teacher or student Portal, class workspaces, chats, announcements, LMS, grades, attendance, profile, login, registration, Quick Check, interactive demo, or public Learning Hub.
- The login page must not contain paid partner cards, sponsored placements, or other promotional units.
- The publisher-verification metadata in the root layout may remain. It verifies the publisher relationship; it does not load ad code or request ads.
- Keep `public/ads.txt` as the publisher's authorized-seller declaration. It does not itself display advertisements.
- The previous authenticated ad-slot variable `NEXT_PUBLIC_ADSENSE_LOGIN_SLOT` is retired and must remain empty.
- Do not configure `NEXT_PUBLIC_ADSENSE_LANDING_SLOT` while the application and Learning Hub are in this no-ad state.
- The public apex domain may be crawled for its public marketing, legal, and Learning Hub content. Authentication, student-data, support-workflow, demo, and app routes are excluded from crawling, including the school-slug routes used for overviews, class workspaces, chats, profiles, submissions, academic assistant, and teacher summaries.
- The `my.sagaportal.online` and `mysaga.vercel.app` hosts allow crawler access only to `/ads.txt`; their application routes are not publisher-content pages.

## Content quality and future review

The Learning Hub articles must remain original, useful, edited educational material with complete explanations, worked examples, safety notes, and relevant technical references. Do not add pages solely to increase a page or word count, and do not treat this starter collection as an automatic guarantee of AdSense approval.

Do not re-enable AdSense merely by adding a slot or restoring old components. SAGA is an academic software application. Google Publisher Policies restrict ads on screens without meaningful publisher content, low-value or under-construction screens, and screens used for navigation or other behavioral purposes.

Any future monetization proposal must first identify a genuinely separate, public, content-first publishing surface that is not an application workflow. Review the then-current Google Publisher Policies, AdSense Program Policies, Auto ads settings, page accessibility, traffic sources, and account Policy Center before implementation. Update the Privacy Notice and Terms before enabling any advertising. Do not assume product marketing, support, login, demo, or portal screens are eligible.
