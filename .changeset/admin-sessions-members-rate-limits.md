---
"@emdash-cms/admin": minor
"emdash": minor
---

Adds sign-in session controls, a passkey step for Admins, an overview of people in a multi-site deployment, expiring invitations, and rate limits on sign-in.

Sessions:

- Every sign-in is now recorded in a new `_emdash_user_sessions` table (migration `102_user_sessions`). Settings → Security lists your signed-in sessions with the device, address, sign-in method, and when each was started and last used, and lets you sign out any of them or all others.
- Sessions end after 30 days, or after 7 days without use. Change this with the new `sessions` option: `sessions: { maxAgeSeconds, idleTimeoutSeconds }`. Sessions started before this release are recorded on their next admin request, and their lifetime counts from then, so nobody is signed out by the upgrade.
- Signing out, signing in again, and disabling a user end the session records. Admins can list and end a user's sessions with `GET` and `DELETE /_emdash/api/admin/users/:id/sessions`.
- `sessions: { adminSecondFactor: true }` requires Admins to use a passkey. An Admin who signs in another way, such as with Google or an email link, sees a "Confirm it's you" step and must use their passkey, or add their first one, before the admin and its API respond; until then the API answers `403 SECOND_FACTOR_REQUIRED`. On a shared multi-site admin host this covers deployment Admins and the Admins of any organization. It is off by default and has no effect with an external auth provider.

Multi-site:

- A new People page (`GET /_emdash/api/multisite/people`) lists everyone who can sign in to the shared admin, with their organizations, roles, per-site roles, last sign-in, and active sessions. Deployment Admins see everyone and can sign a person out everywhere (`DELETE /_emdash/api/multisite/people/:userId/sessions`); organization Admins see the members of the organizations they administer.
- Organization invitations now expire after 7 days (control-plane migration `004_invite_expiry`; pending invitations get 7 days from the upgrade). Inviting the same address again renews the invitation. The organization page shows when each invitation expires.
- Invitations, revoked invitations, accepted invitations, added and removed members, and role changes are recorded in the control plane's audit log.
- Removing someone from an organization also ends their sessions on that organization's site hostnames.

Rate limits:

- Sign-in with a passkey, email link, or OAuth provider, starting OAuth, invitation acceptance, and device-code approval are now rate-limited per address, and email-link requests also per address and email. After 20 failed sign-ins in 15 minutes from one address or for one account, further attempts get `429`. At 10 failures, a `[emdash:security]` warning is logged and a `security_alert` entry is written to the audit log.
- Public API routes such as search and comments allow 300 requests a minute per address on each worker instance. This limit is kept in memory, so it adds no database queries.
