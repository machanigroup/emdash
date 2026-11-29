---
"emdash": minor
"@emdash-cms/admin": minor
---

Lets AI clients such as Claude and Codex connect over MCP to a multi-site deployment's shared admin host, and act on one site chosen at sign-in.

- The admin host now serves `/.well-known/oauth-protected-resource` and `/.well-known/oauth-authorization-server/_emdash`, so MCP clients connecting to `https://<admin host>/_emdash/api/mcp` find the OAuth sign-in by themselves. Before, both returned 404.
- OAuth consent, client registration, and token issuing on the admin host run against the control plane. The consent page asks which of your sites the application may use, and the token is bound to that site.
- Requests with such a token run as the bound site. Your role on that site is rechecked on every request, and the token's permissions never exceed it. Losing access to the site, or the site being disabled, stops the token and its refresh.
- Settings → Connected applications lists the applications you connected, with their site and permissions, and disconnects them. It is backed by `GET /_emdash/api/multisite/connections` and `DELETE /_emdash/api/multisite/connections/:id`.
- Migration `101_oauth_token_site` adds a nullable `site_id` column to `_emdash_oauth_tokens` and `_emdash_authorization_codes`. Single-site deployments are unaffected and leave it empty.
