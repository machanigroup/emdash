---
"emdash": minor
"@emdash-cms/admin": minor
---

Adds an internal plugin store to multi-site deployments. The deployment admin saves a read-only GitHub token (encrypted with `EMDASH_ENCRYPTION_KEY` and never returned), chooses the repositories whose `<slug>@<version>` releases the store reads, and approves which plugins are listed. A site's admins install and remove approved plugins on their own site; the deployment admin can do it on every site. The store checks for new releases every six hours or on request, and says when an update to a plugin built into the CMS needs a CMS release. Every change is recorded in the audit log.

#### API

All under `/_emdash/api/multisite/plugin-store` on the shared admin host:

- `GET /` (deployment admin): token status, repositories, every listing and which sites run each plugin.
- `PUT` and `DELETE /token`, `POST` and `DELETE /repos`, `PATCH /listings/{slug}` with `{ "approved": boolean }` (deployment admin).
- `POST /check` with `{ "siteId"?: string }`: checks GitHub for new releases now.
- `GET /sites/{siteId}`: the approved plugins and the site's state for each. `POST` and `DELETE /sites/{siteId}/{slug}` install and remove. These check the person's role on that site.
