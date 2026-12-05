---
"emdash": minor
"@emdash-cms/admin": minor
"@emdash-cms/auth": minor
"@emdash-cms/plugin-webhook-notifier": minor
---

Adds content releases: a named group of entries whose pending changes are previewed, published, scheduled and reverted together. **Releases** in the admin lists a site's releases in a paged table with a side panel showing each entry, the fields it would change, its review status and anything that would stop it from publishing. Entries are added from the panel or with **Add to release** in the editor; an entry belongs to one open or scheduled release at a time, and publishing or scheduling it on its own is refused with `ENTRY_IN_RELEASE` (HTTP 409) while it does.

**Publish now** checks every entry first (field validation, `content:beforePublish` plugin rules, and the site's required approvals) and publishes none when one fails, answering `RELEASE_INVALID` (HTTP 422) with the problems. **Schedule** runs the same checks and publishes the release in the scheduled-publishing sweep. **Revert release** restores each entry's earlier published version and unpublishes entries the release published first. **Preview site** opens a signed link that shows the whole site with the release's drafts, including collection lists, while visitors see the published site; the preview is kept in an `emdash-release-preview` cookie and `?_preview=exit` ends it. Sites that cache pages at the edge should bypass the cache for requests with that cookie.

`content:afterPublish` and `content:afterUnpublish` events for a release's entries carry `content.release` (`{ id, name, action, last, entries }`). The webhook notifier sends one `release:publish` or `release:revert` delivery per release instead of one per entry. The calendar shows each release as one item. New permissions `releases:read` (Contributor) and `releases:manage` (Editor).

New migration `108_content_releases` adds the `_emdash_releases` and `_emdash_release_items` tables.
