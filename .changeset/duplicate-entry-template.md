---
"emdash": minor
"@emdash-cms/admin": minor
---

Adds **Duplicate** to the content editor and makes a duplicate a better starting point for a new entry.

- The editor's settings sidebar has a **Duplicate** button above **Move to Trash**. When the entry has other translations, it offers **Duplicate this translation** or **Duplicate all translations**. Duplicating from the editor or from a list row's menu opens the new draft in the editor.
- A copy now takes the values the editor shows: when the entry has unpublished draft changes, the copy starts from those rather than from the published version.
- The copy's title gets " (copy)" in the collection's configured title field, then `title` or `name`. Its slug is the original's slug plus `-copy`, then `-copy-2`, `-copy-3` for further copies in the same locale. Previously the title got " (Copy)" and the slug was made from the new title, with `-1`, `-2` suffixes.
- `POST /_emdash/api/content/{collection}/{id}/duplicate` accepts an optional body `{ "allTranslations": true }` to copy every translation into one new translation group; the response then also lists the other copies in `translations`. Without a body the endpoint behaves as before. Copying all translations needs `content:edit_any`, or ownership of every translation.
- Duplicating now runs `content:afterSave` hooks for each copy as a new entry, so plugins such as the audit log record it.
