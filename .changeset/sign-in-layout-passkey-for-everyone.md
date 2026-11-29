---
"emdash": minor
"@emdash-cms/admin": minor
---

Adds `sessions.secondFactor`, which can require a passkey from everyone, not only Admins, and gives the providers-only sign-in page and the passkey step the same layout as the regular sign-in page.

- `sessions: { secondFactor: "everyone" }` asks every user who signs in another way, such as with Google, to confirm with a passkey before the admin and its API accept the session. `"admins"` keeps the previous Admins-only behavior, and `"off"` is the default. `sessions: { adminSecondFactor: true }` still works and means `secondFactor: "admins"`; when both are set, `secondFactor` wins.
- Someone with no passkey yet sees "Set up your passkey" right after signing in. Adding that first passkey now confirms the session, so they continue into the admin without a second passkey prompt. Someone who has a passkey sees "Confirm it's you".
- The sign-in page of a multi-site admin host shows the logos from `admin.loginLogos` rotating on a large tile, a visible "Sign in" heading, a card with one full-width button per provider (for example "Continue with Google"), and the language selector. The passkey screens use the same layout.
- The Google, GitHub and Microsoft `LoginButton` components accept an optional `label` that replaces the provider name as the button text.
