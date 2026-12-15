# SAGA Google Sign-In setup

Google Sign-In is an optional login method for existing SAGA teacher and student accounts. It does not create a new SAGA account and does not request Google Drive or Google Chat access.

## Google Cloud configuration

Use the Google OAuth web application client already configured for SAGA's Google integrations, or a dedicated web client. Configure the client ID and secret as server-side environment variables:

- `GOOGLE_CLIENT_ID`
- `GOOGLE_CLIENT_SECRET`
- `GOOGLE_SSO_REDIRECT_URI`

Set `GOOGLE_SSO_REDIRECT_URI` to the exact callback URL, for example:

```text
https://mysaga.vercel.app/api/auth/google/callback
```

Add that exact URL to the OAuth client's **Authorized redirect URIs**. For local development, add the exact localhost callback used in the local environment. The existing Google Chat callback remains separate at `GOOGLE_REDIRECT_URI`.

The login flow requests only `openid email profile`. Drive and Chat scopes continue to use their own explicit authorization flows and separate connection records.

## Account matching and verification

1. The user must select the school on the SAGA login page.
2. Google must return a cryptographically verified ID token with a verified email address.
3. SAGA finds an existing teacher or student whose registered email matches that Google email within the selected school.
4. The school must be active and its subscription must be current.
5. Google Sign-In does not bypass SAGA email verification. If the matching SAGA account is still pending OTP verification, the user must complete the existing SAGA email-code flow first.

A Google account cannot register a new SAGA user, change a user's email address, cross school boundaries, or sign in as a tenant manager account unless it matches an eligible existing teacher account and the existing manager identity check succeeds.

## Security controls

The flow uses short-lived signed state, a nonce, PKCE with S256, HttpOnly/SameSite cookies, exact redirect-URI matching, Google JWKS signature verification, issuer/audience checks, and school-scoped account lookup. Callback errors are reduced to fixed safe reason codes; provider tokens and raw error descriptions are not returned to the browser.

Google Sign-In is independent of teacher Drive, student Drive, and Google Chat. Signing in with Google does not automatically grant file or messaging permissions.

## Student identity-only linking for restricted class-material access

Existing students who used email/password sign-in can link their verified Google identity without signing out or using the broader Drive connection flow:

1. Sign in to the existing SAGA student account and verify its registered email address first.
2. Open **Account menu → Edit profile**.
3. Under **Verified Google identity**, select **Link my Google account**.
4. Choose the Google account with the exact same email address as the verified SAGA sign-in email.
5. Return to Profile and confirm the linked status.

This action uses the existing SSO callback and only `openid email profile`. It verifies the active SAGA student session and school, checks Google's signed ID token and nonce, enforces exact email equality, and rejects a Google subject already linked to another student or a SAGA account linked to another Google identity.

The Profile action is intentionally identity-only. It writes the verified `GoogleIdentity` record and a minimal audit event but does not connect student Google Drive, request Drive or Chat scopes, synchronize class-material permissions, grant file access, or revoke sharing. The student’s Drive upload connection remains a separate feature.


## Student reminder popup

After the student identity reminder is released, regular signed-in students whose identity status is not linked will see a dismissible reminder. **Remind me later** suppresses it for the current browser session only; it may be shown again in a later session until the account is linked. The popup is not shown to teachers, demo users or linked students. If the identity-status endpoint is unavailable, the popup stays hidden so it does not interrupt portal access. Students can also open **Account menu → Edit profile → Verified Google identity** at any time. The reminder uses the existing identity-only flow and does not request Drive or Chat scopes or grant access to class files.
