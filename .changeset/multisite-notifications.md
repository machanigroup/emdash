---
"emdash": minor
---

Adds `GET /_emdash/api/multisite/notifications` on the multi-site admin host. It returns the signed-in person's latest notifications and unread count on every site where they have editorial access, one section per site, so a client that shows notifications across companies needs one request instead of one per site. It takes `limit` (1 to 50, default 20) and `status` (`all` or `unread`). A site that can't be read comes back with `error: true` while the others are still listed.
