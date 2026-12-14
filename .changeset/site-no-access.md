---
"emdash": minor
"@emdash-cms/admin": minor
---

A member of an organization can now have **No access** to one of its sites while keeping their organization role on the others. Set it from a site's Users panel or the organization's site roles dialog, or with `PUT /_emdash/api/multisite/sites/:siteId/roles/:userId` and `{ "role": 0 }`. The site drops out of their site switcher and they can't open it; clearing the site role restores their organization role there. Organization Admins always keep every site, so it isn't offered for them. Nothing else about how roles resolve changes.

A Site admin who isn't an organization Admin can now invite people to the sites they run through `PUT /_emdash/api/multisite/invitations/{email}`. Such an invitation gives no access to the organization's other sites, can't make a Company admin or add teams, and can't change an existing member. Sites the organization adds later give such a person no access (the membership is marked `site_limited`, a column migration `011_invite_access` adds to `_emdash_org_invites` and `_emdash_org_members`); a Company admin setting their access again lifts the mark.
