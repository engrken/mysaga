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
5. A Google-verified email is accepted as an alternative proof of email ownership; if the matching SAGA account has not yet been email-verified, SAGA marks that address verified before creating the session.

A Google account cannot register a new SAGA user, change a user's email address, cross school boundaries, or sign in as a tenant manager account unless it matches an eligible existing teacher account and the existing manager identity check succeeds.

## Security controls

The flow uses short-lived signed state, a nonce, PKCE with S256, HttpOnly/SameSite cookies, exact redirect-URI matching, Google JWKS signature verification, issuer/audience checks, and school-scoped account lookup. Callback errors are reduced to fixed safe reason codes; provider tokens and raw error descriptions are not returned to the browser.

Google Sign-In is independent of teacher Drive, student Drive, and Google Chat. Signing in with Google does not automatically grant file or messaging permissions.