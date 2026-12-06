---
"@emdash-cms/admin": minor
---

On a multi-site admin, the plugin store is now the Store tab of the Plugins page, next to the Installed tab, instead of a separate sidebar entry. The old `/plugins/store` address redirects to `/plugins-manager?tab=store`, so bookmarks and links keep working. The retired `/plugins/marketplace` and `/themes/marketplace` pages, which showed Page Not Found, now redirect there too. Single-site admins land on the Plugins page as before. In the Store tab an installed plugin shows an Installed badge and a link to the Installed tab, where "Remove from this site" now lives.
