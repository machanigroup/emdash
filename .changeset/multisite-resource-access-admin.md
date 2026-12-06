---
"emdash": minor
"@emdash-cms/admin": minor
"@emdash-cms/auth": minor
---

Adds an **Access** tab to each organization's page on the admin host, for its Admins and deployment Admins, when `multiSite.resourceAccess` is on: a paged list of who can view, create, edit, publish, delete or approve on a site, a collection or one entry beyond their role, with **Grant access** for a member or a team and a remove button on each row.

The same grants are available through `/_emdash/api/multisite/orgs/{orgId}/access` (`GET` to list, `POST` to grant, `DELETE` to revoke) and `/_emdash/api/multisite/orgs/{orgId}/access/check`, which answers whether a person has a relation on a resource and the path through the grants that explains it. Granting and revoking need the new `multisite:access` scope (not part of the IT dashboard preset), and a session needs a sign-in from the last 5 minutes, as creating an IT dashboard token does; reading needs `multisite:read`. OAuth tokens are refused, as on every multi-site management route. While `multiSite.resourceAccess` is off, granting and revoking answer `409 RESOURCE_ACCESS_OFF`.

Every grant and revoke is written to the audit log (`fga_tuple_write`, `fga_tuple_delete`) in the same transaction as the change, so a grant that can't be audited isn't stored. Refused attempts are audited as failures, and the grants removed when a member leaves or a team is deleted are audited one by one. An entry grant names the entry by its ID; a slug or an unknown ID is refused.
