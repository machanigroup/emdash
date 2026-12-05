---
"emdash": minor
"@emdash-cms/admin": minor
---

Adds teams to multi-site organizations. On an organization's page under Organizations, its Admins and deployment Admins can create, rename and delete teams, such as Marketing, Legal or Brand, and add or remove members. Only members of the organization can be in its teams, a person can be in several, and removing someone from the organization takes them out of its teams. **Add member** can put people straight into teams: someone with an account joins them at once, and someone invited joins them when they accept the invitation.

Teams are managed through `/_emdash/api/multisite/orgs/{orgId}/teams` on the admin host. `GET /_emdash/api/teams` lists the teams of the current site's organization with their members, for features that pick a team; it returns an empty list outside a multi-site deployment. Every change is written to the control plane's audit log (`team_create`, `team_update`, `team_delete`, `team_member_add`, `team_member_remove`).

New control-plane migration `006_teams` adds the `_emdash_teams`, `_emdash_team_members` and `_emdash_org_invite_teams` tables to the control-plane database. Site databases are not changed.
