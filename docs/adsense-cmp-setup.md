# SAGA Portal — AdSense CMP setup and activation checklist

Last reviewed: December 22, 2026

## Publisher account

- Public publisher/editorial name: **SAGA Learning Hub**.
- AdSense publisher ID supplied by the account owner: `pub-7416698538862641`.
- Verified contact mailbox: `privacy@sagaportal.online`.
- The app-side publisher ID is a non-secret setting named `ADSENSE_PUBLISHER_ID`; enter the 16 digits only, without the `ca-pub-` or `pub-` prefix.

## Recommended CMP: Google's built-in solution

1. Sign in to the AdSense account that owns publisher ID `pub-7416698538862641`.
2. Open **Privacy & messaging**.
3. Open the **European regulations** card and create a message for `sagaportal.online`.
4. Choose Google's own certified CMP option when prompted. Do not select a third-party CMP unless it appears on Google's current certified-CMP list and is configured for IAB Europe TCF.
5. Prefer the three-button message with **Consent**, **Manage options**, and **Do not consent**. Review the wording, vendors/advertising partners, purpose disclosures, and links before publishing.
6. Publish the message. Use the AdSense message preview to inspect first-visit presentation, Manage options, a refusal path, and how a returning visitor can revisit or change the choice.
7. Confirm the message is associated with the correct site and account, and verify the CMP produces the expected TCF consent signal. A screenshot of the message alone is not proof of a valid signal.
8. Keep SAGA's app-side CMP gate off until the message is published and tested on a valid Learning Hub article. Also verify that the Privacy Notice and the site's actual data/consent behavior match the published message.

Google requires a Google-certified CMP integrated with TCF when serving personalized ads to users in the EEA and UK (requirement effective January 16, 2024) and Switzerland (effective July 31, 2024). Google's own CMP is the simplest first-party option. Re-check Google's live requirements and certified CMP list before making changes because certification lists and product UI can change.

## SAGA activation gates

SAGA loads the AdSense script only on valid individual Learning Hub articles on `sagaportal.online` and `www.sagaportal.online`. It never loads the script on the hub/index, platform-guide drafts, product landing page, privacy/terms/contact pages, login, registration, Quick Check, demo, or authenticated academic routes.

The following settings are server-side and fail closed:

- `ADSENSE_PUBLISHER_ID=7416698538862641`
- `SAGA_ADSENSE_CMP_READY=true` only after the Google CMP is published and the actual consent signal is verified.
- `SAGA_ADSENSE_EDITORIAL_REVIEW_READY=true` only after the ten indexed articles, bylines, revised-edition dates, references, and technical review are verified.

Neither boolean is itself a consent mechanism. Do not enable the CMP gate merely to make the AdSense preview display. A valid CMP must be active first.

## What remains disabled pending a separate owner decision

- No display ad slots or auto-ad exclusions/placements are manually configured in code.
- No AdSense script is loaded until both readiness gates are true.
- No Vercel production deployment is made by this document.
- The AdSense preview link is account-authenticated; review it inside the owner's AdSense session.

## References

- Google AdSense: [Connect your site to AdSense](https://support.google.com/adsense/answer/7584263)
- Google AdSense: [Consent management requirements for EEA, UK, and Switzerland publishers](https://support.google.com/adsense/answer/13554116)
- Google AdSense: [How the Google CMP works](https://support.google.com/adsense/answer/16918505)
