---
"emdash": minor
"@emdash-cms/admin": minor
"@emdash-cms/auth": minor
---

Adds API token scopes for managing a multi-site deployment, so the IT team's desktop app can work with a token limited to what it needs instead of `admin`.

- **New scopes:** `multisite:read`, `multisite:sites`, `multisite:people`, `multisite:teams`, `multisite:plugins`, `multisite:settings`, `multisite:webhooks` and `audit:read`. Every `multisite:` scope includes `multisite:read`, and `admin` still grants everything, so existing tokens keep working.
- **Every multi-site route checks its scope.** Each method under `/_emdash/api/multisite` names the scope it needs; the routes outside these areas (Group library, For me, insights, connected applications, other sites' media and rollback, and the plugin store's approvals, repositories and GitHub token) still need `admin`. Sessions are unchanged.
- **Who can hold them:** only a Deployment Admin, signed in in the last 5 minutes with a passkey, the sign-in provider or a magic link (the admin asks them to sign in again when needed; the API answers `403 REAUTHENTICATION_REQUIRED`). On the admin host, create them under **Settings, API tokens, IT dashboard tokens** (new routes `GET/POST /_emdash/api/multisite/tokens` and `DELETE /_emdash/api/multisite/tokens/{id}`); on a single site, from the usual form. OAuth and device-flow approvals never grant them, OAuth discovery no longer lists them, and an OAuth token is refused on every `/_emdash/api/multisite` route with `403 OAUTH_TOKEN_NOT_ALLOWED`, even one with `admin`. Use an IT dashboard token instead.
- **Expiry is required**, at most 90 days ahead. A token with these scopes stops working on its next request once its holder is no longer an Admin or is disabled.
- **Audit:** migration `110_audit_actor_token` adds `actor_token_id` and `actor_token_name` to `audit_logs`, and entries written during a token request record the token. Creating and revoking an IT dashboard token writes `api_token_create` and `api_token_revoke` with who, their IP, and the token's id, name, scopes and expiry. Every multi-site route now records the client's IP on its audit entries. Token names can't contain control characters.
- **Admin:** an **IT dashboard (mgneb desktop)** preset selects exactly these scopes with a 30-day expiry, and shows the token once. Token lists show each scope by its name instead of its identifier.
