---
"emdash": minor
"@emdash-cms/admin": minor
---

Adds the Group library to multi-site deployments: media every company's sites can pick from, kept once in its own storage. Name its storage with `multiSite.groupLibrary: { storage: "<name in multiSite.storages>" }`.

**Organizations > Group library** on the admin host lists the assets in company folders, with alt text, caption, photographer, credit, licence and licence end date, tags, and the companies allowed to use each one, all edited as forms. Several assets can be edited at once. Each company's folder has a brand kit with its colours, fonts, logos, icon and approved photography. Deployment Admins add, edit, replace and delete assets, and can name brand admins who may do the same.

Every media picker on a site offers a **Group library** source with the assets the site's company may use, searchable by tag, credit and licence, with a warning on assets whose licence has ended. A pick is stored as `{ provider: "group", id, src }` with the file's absolute URL, so it renders without another lookup and each site's media usage index records it. The library shows where each asset is used across sites, refuses to delete an asset that is in use, and **Replace file** keeps the URL so every use updates.

New control-plane migration `007_group_library` adds the `_emdash_group_media`, `_emdash_group_media_tags`, `_emdash_group_media_orgs`, `_emdash_brand_admins` and `_emdash_brand_kit_tokens` tables to the control-plane database. Site databases are not changed by it.
