---
"emdash": minor
"@emdash-cms/admin": patch
---

Adding a passkey to a signed-in account now needs a fresh sign-in. Before this, anyone holding a session could register their own passkey, then use it to pass **Confirm it's you** and create an IT dashboard token, or to clear the passkey step after a provider sign-in.

- **Fresh sign-in:** `POST /_emdash/api/auth/passkey/register/options` and `/register/verify` answer `403 REAUTHENTICATION_REQUIRED` unless the session signed in during the last 5 minutes with a passkey, the sign-in provider or a magic link. This is the same rule as creating an IT dashboard token, and it applies to the first passkey too. Setup, invites and sign-up use their own routes and are unchanged. A sign-in link to a new address is a magic link, so adding a passkey there still works.
- **Admin:** **Settings, Security** shows **Confirm it's you** when a fresh sign-in is needed, then the person registers the passkey again. The passkey step after a provider sign-in explains that the sign-in is too old and offers **Sign out**.
- **Audit:** adding and removing a passkey write `passkey_add` and `passkey_remove` entries with who, their IP, and the passkey's id and name.

If you register passkeys through the API from a long-lived session, sign in again first.
