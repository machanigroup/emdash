---
"emdash": minor
"@emdash-cms/admin": minor
---

Adds custom roles to multi-site organizations. On an organization's page under **Roles**, its Admins and deployment Admins create roles such as "Careers editor" and choose, per collection or for every collection, which of view, create, edit, publish, delete and approve the role allows, plus media access (none, upload, manage) and settings access (none, view). A role is given to a member or a team, on one site or the whole organization; built-in roles stay the default.

The server enforces custom roles on every request on a site: content routes are narrowed to what the role grants on their collection, media and settings routes to the role's media and settings access, and MCP tools the same way. A collection the role can't open answers 403. Changing or taking back a role applies on the next request, API tokens included. The admin hides collections the role can't open. Role changes are written to the control plane's audit log (`custom_role_create`, `custom_role_update`, `custom_role_delete`, `custom_role_assign`, `custom_role_unassign`).

Roles are managed through `/_emdash/api/multisite/orgs/{orgId}/roles` on the admin host. `GET /_emdash/api/auth/me` includes `customRole` when the user's role on the site is custom.

New control-plane migration `008_custom_roles` adds the `_emdash_custom_roles`, `_emdash_custom_role_grants` and `_emdash_custom_role_assignments` tables. Site databases are not changed.
