---
"@emdash-cms/admin": minor
"emdash": minor
---

Redesigns the admin dashboard around a personal greeting and an operations overview.

- The dashboard greets the signed-in person by first name ("Good morning", "Good afternoon" from noon, "Good evening" from 5 pm, on the browser's clock), names the company and site, shows today's date in the admin language, and says how many things need their attention.
- New widgets for the current site, each shown only to roles that can act on it: **Needs attention** (reviews waiting, unread notifications, failing site checks and scheduled items that didn't publish), **Publishing** (recently published, and drafts in progress with your own first), **New leads** (Forms submissions per form since your last visit, Editor and up), **Site health** (last publish, publish notices, backups, scheduled publishing, Admin only) and **Team activity** (who changed what, from the Audit log plugin or saved revisions, Editor and up). Each widget explains what to do when it is empty.
- On a multi-site deployment, Deployment Admins get an **All companies** tab with one card per company: its sites, sites needing attention, scheduled and failed items, failed publish notices, the last publish and the oldest backup.
- Review queue, notifications and plugin store counts appear only on servers that provide those APIs.
- New `GET /_emdash/api/dashboard/overview` endpoint (Contributor and up) returns the sections above that the caller may see. It is admin-only and adds no queries to public pages.

The existing Overview, Content, Recent Activity and plugin widgets, and the `admin.quickActions` option, are unchanged.
