---
"emdash": minor
"@emdash-cms/admin": minor
---

Lets deployment Admins of a multi-site deployment set each site's content languages, logo, and hostnames from Manage organizations, instead of with database scripts.

- **Content languages:** a site can use some of the languages in the deployment's `i18n.locales`. The site's admin then offers only those, and shows the language switch and translation links only when the site has more than one. Creating content in a language the site doesn't use is refused. The deployment's default language can't be turned off, and a site with no choice saved keeps every language, as before. The choice is stored in a new `_emdash_sites.locales` column, added by control-plane migration `003_site_locales`. Public pages read it from the hostname table each worker already caches, so they make no extra queries.
- **Logo:** upload a PNG, JPEG, WebP, GIF, or AVIF image into the site's media library, or choose an image already there. The logo is saved as the site's `site:logo` setting at once. New routes: `PUT` and `POST /_emdash/api/multisite/sites/:siteId/logo`.
- **Hostnames:** add and remove hostnames one at a time and choose the primary one. Hostnames are normalized like the router does, so `https://Shop.Example.com/` becomes `shop.example.com`. A refused save now lists every invalid hostname (`details.invalid`) and every hostname another site already uses, with that site's name (`details.conflicts`), and the admin marks those hostnames.

`GET /_emdash/api/multisite/orgs/:orgId` returns additive `contentLocales`, and each site's `locales` and, for deployment Admins, `logo`. `PATCH /_emdash/api/multisite/sites/:siteId` accepts an optional `locales` list, or `null` for every language.
