# AdSense status and implementation guardrails

AdSense advertising is intentionally disabled throughout the SAGA Portal application.

## Current safeguards

- The shared application layout must not load the AdSense JavaScript library.
- No AdSense display unit may be mounted in the teacher or student Portal, class workspaces, chats, announcements, LMS, grades, attendance, profile, login, registration, Quick Check, or interactive demo.
- The publisher-verification metadata in the root layout may remain. It verifies the publisher relationship; it does not load ad code or request ads.
- Keep `public/ads.txt` as the publisher's authorized-seller declaration. It does not itself display advertisements.
- The previous authenticated ad-slot variable `NEXT_PUBLIC_ADSENSE_LOGIN_SLOT` is retired and should remain empty.
- Do not configure `NEXT_PUBLIC_ADSENSE_LANDING_SLOT` for the current product-marketing landing page.

## Reconsidering advertising

Do not re-enable AdSense merely by adding a slot or restoring the old components. SAGA is an academic software application, and Google's AdSense policies restrict ads integrated into software applications, private-communication screens, and non-content pages.

Any future monetization proposal must first identify a genuinely separate, public, content-first publishing surface that is not an application workflow. Review the then-current Google Publisher Policies, AdSense Program Policies, Auto ads settings, page accessibility, traffic sources, and account Policy Center before implementation. Update the Privacy Notice and Terms before enabling any advertising. Do not assume that product marketing, support, login, demo, or portal screens are eligible.
