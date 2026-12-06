---
"emdash": minor
"@emdash-cms/admin": patch
---

Adding or removing a passkey on a signed-in account now needs a fresh sign-in. Before this, anyone holding a session could register their own passkey, then use it to pass **Confirm it's you** and create an IT dashboard token, or to clear the passkey step after a provider sign-in.

- **Fresh sign-in:** `POST /_emdash/api/auth/passkey/register/options` and `/register/verify` answer `403 REAUTHENTICATION_REQUIRED` unless the session signed in during the last 5 minutes with a passkey, the sign-in provider or a magic link. This is the same rule as creating an IT dashboard token, and it applies to the first passkey too. Setup, invites and sign-up use their own routes and are unchanged. A sign-in link to a new address is a magic link, so adding a passkey there still works.
- **Removing a passkey:** `DELETE /_emdash/api/auth/passkey/:id` needs the same fresh sign-in, so a stolen session can't remove the owner's passkeys and lock them out.
- **Passkey names:** at most 100 characters, with no control characters or line breaks, when adding (`register/options`, `register/verify`) and renaming a passkey. Longer or unprintable names get `400`.
- **Admin:** **Settings, Security** shows **Confirm it's you** when a fresh sign-in is needed. For a new passkey, the person registers it again. For a removal, confirming with a passkey removes it right away. The passkey step after a provider sign-in explains that the sign-in is too old and offers **Sign out**.
- **Audit:** adding and removing a passkey write `passkey_add` and `passkey_remove` entries with who, their IP, and the passkey's id and name. Each entry is saved in the same transaction as the passkey change, so a failed audit write leaves the passkeys as they were. Refused attempts are recorded too, with status `denied`.

If you add or remove passkeys through the API from a long-lived session, sign in again first.
