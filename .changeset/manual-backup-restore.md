---
"emdash": minor
"@emdash-cms/admin": minor
"@emdash-cms/auth": minor
---

Adds restoring a site's entries from an uploaded backup file on **Settings > Backups**. Admins choose a JSON backup, review how many entries the restore adds, overwrites, and moves to the trash in each collection, then type the site's title to confirm. Before writing, EmDash stores a backup of the site to the configured storage, and it records each restore in the audit log.

A restore brings back entries with their revisions, SEO fields, taxonomy assignments, and taxonomy terms. It doesn't change collection schemas, menus, widgets, settings, media files, or users, and it refuses backups whose collections or fields the site lacks. Uploads are limited to 32 MB and are never stored.

The new `POST /_emdash/api/settings/backups/restore/preview` and `POST /_emdash/api/settings/backups/restore` routes require the new `backups:restore` permission, which Admins hold.
