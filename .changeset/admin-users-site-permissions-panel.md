---
"@emdash-cms/admin": minor
---

On a multi-site admin, opening a person on a site's Users page now shows their permissions in a side panel instead of only pointing to the organization page. Organization admins can change the person's role on this site (or return them to their organization role), give or take back the organization's custom roles on this site, and, when `multiSite.resourceAccess` is on, grant or remove their access to the site or one of its collections. The panel uses the organization APIs and their permission checks, and changing resource access still asks for a sign-in from the last 5 minutes. People who can't manage members see the panel read-only. A link to the organization page stays for membership and the organization role.
