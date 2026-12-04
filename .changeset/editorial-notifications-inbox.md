---
"emdash": minor
"@emdash-cms/admin": minor
---

Adds a notifications bell to the admin header. A mention in an editorial comment, or a reply on a thread someone started or commented on, now also lands in that person's in-app notifications, with an unread count on the bell. Selecting a notification opens the entry with the thread selected and marks it read; **Mark all as read** clears the rest. The new `GET /_emdash/api/notifications`, `GET /_emdash/api/notifications/unread` and `POST /_emdash/api/notifications/read` routes serve the bell, and migration `104_notifications` adds the table they read.

On a multi-site deployment, editorial comments now follow the site's organization:

- `@` suggestions list the organization's members who can comment on the site, including people who haven't opened it yet, instead of only the accounts the site's database already holds.
- Mentioning or notifying someone rechecks their access first, so a person removed from the organization is no longer mentioned, notified or emailed.
- Comment emails link to the admin host with the site selected, and use the main site's email provider when the site has none, as invitation emails do.
