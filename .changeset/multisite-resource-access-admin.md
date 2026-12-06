---
"emdash": minor
"@emdash-cms/admin": minor
"@emdash-cms/auth": minor
---

Adds an **Access** tab to each organization's page on the admin host, for its Admins and deployment Admins, when `multiSite.resourceAccess` is on: a paged list of who can view, create, edit, publish, delete or approve on a site, a collection or one entry beyond their role, with **Grant access** for a member or a team and a remove button on each row.

The same grants are available through `/_emdash/api/multisite/orgs/{orgId}/access` (`GET` to list, `POST` to grant, `DELETE` to revoke) and `/_emdash/api/multisite/orgs/{orgId}/access/check`, which answers whether a person has a relation on a resource and the path through the grants that explains it. Granting and revoking need a session with a sign-in from the last 5 minutes, as creating an IT dashboard token does, or a token that holds the new `multisite:access` scope itself (not part of the IT dashboard preset; creating one needs a fresh sign-in and an expiry). An `admin` token doesn't stand in for it. Reading needs `multisite:read`. OAuth tokens are refused, as on every multi-site management route. While `multiSite.resourceAccess` is off, granting answers `409 RESOURCE_ACCESS_OFF`; revoking still works, so a bad grant can be removed before access is turned back on.

Every grant and revoke is written to the audit log (`fga_tuple_write`, `fga_tuple_delete`) in the same transaction as the change, so a grant that can't be audited isn't stored. Refused attempts are audited as failures, including permission refusals, `409` answers, stale sessions and tokens without the scope. The grants removed when a member leaves or a team is deleted are audited one by one in the same transaction, so a removal that can't be audited doesn't happen. An entry grant names the entry by its ID; a slug or an unknown ID is refused.
