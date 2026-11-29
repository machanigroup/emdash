---
"emdash": minor
"@emdash-cms/admin": minor
---

Adds a **Landing page** item at the top of the admin sidebar's Content group that opens the site's home page entry in the editor, in the language being edited, so editors don't need to know which collection holds it.

- **Setting:** an Admin chooses the entry in Settings → General, under Landing page, from the site's entries. It is stored in the site's own options table as `site:landingPage` with the value `{ "collection": "<collection slug>", "id": "<entry id>" }`. The id can name any translation of the entry; the admin opens the translation in the current language, or the stored entry when there is none. `POST /_emdash/api/settings` accepts an optional `landingPage` (or `null` to remove it) and refuses an entry that doesn't exist. `GET /_emdash/api/settings` and the admin manifest return it.
- **Seeds:** `settings.landingPage` can name seeded content as `{ "collection": "pages", "id": "$ref:home" }`. It is applied after the content, and skipped with a warning when that content isn't applied. Like other settings, it doesn't replace a value a site already has unless the seed is applied with `onConflict: "update"`. `emdash export-seed --with-content` writes it as such a reference, and leaves it out when the entry isn't exported.
- **Visibility:** people who can't edit the entry don't see the item. With no landing page set, the item is hidden, and Admins see a "Choose a landing page" link to the setting instead. The dashboard shows an "Edit landing page" card at the top when the item is shown.

Public pages make no extra queries; the setting is read in the admin manifest's existing options query.
