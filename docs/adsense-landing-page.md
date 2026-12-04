# Landing-page AdSense placement

The AdSense publisher ID is already configured in the SAGA root layout. The public landing-page ad unit is deliberately disabled until a dedicated responsive display ad unit has been created in AdSense.

After creating that ad unit, set this environment variable in Vercel for the **Production** environment:

- `NEXT_PUBLIC_ADSENSE_LANDING_SLOT`: the numeric ad-slot ID only (not the publisher ID or a full HTML snippet).

The ad component renders only on `sagaportal.online` and `www.sagaportal.online`. It returns no markup when the slot is unset or invalid. Keep this slot separate from `NEXT_PUBLIC_ADSENSE_LOGIN_SLOT`, which is reserved for the authenticated portal placement. Do not use a placeholder slot ID.
