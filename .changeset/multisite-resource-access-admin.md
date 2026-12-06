---
"emdash": minor
"@emdash-cms/admin": minor
---

Adds an **Access** tab to each organization's page on the admin host, for its Admins and deployment Admins, when `multiSite.resourceAccess` is on: a paged list of who can view, edit, publish or approve on a site, a collection or one entry beyond their role, with **Grant access** for a member or a team and a remove button on each row.

The same grants are available through `/_emdash/api/multisite/orgs/{orgId}/access` (`GET` to list, `POST` to grant, `DELETE` to revoke) and `/_emdash/api/multisite/orgs/{orgId}/access/check`, which answers whether a person has a relation on a resource and the path through the grants that explains it. Granting and revoking need the `multisite:people` scope; reading needs `multisite:read`. OAuth tokens are refused, as on every multi-site management route. Every grant and revoke is written to the audit log (`fga_tuple_write`, `fga_tuple_delete`). Grants take effect when `multiSite.resourceAccess` is on.
