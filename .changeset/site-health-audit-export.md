---
"emdash": minor
"@emdash-cms/admin": minor
---

Adds operations views for multi-site deployments, a media list export, and upcoming scheduled publishing on the dashboard.

- **Site health.** Deployment Admins can open Organizations > Site health on the shared admin. It shows one row per site: whether the site's database answers and how fast, the last publish and whether the webhook notifier's last call worked, the newest stored backup and whether daily backups are on, the media count and the number of files in the site's storage that no media item points to, and scheduled publishing (upcoming entries, entries that missed their time, entries a content policy refused, and a stale scheduler). The unregistered-file check compares up to 1,000 files per site and says when a site has more. Served by `GET /_emdash/api/multisite/health`.
- **Audit history across sites.** Deployment Admins can open Organizations > Audit history to read every site's Audit Log plugin entries in one list, newest first, filtered by organization, site, user, action, collection and date, and download the same selection as CSV. Served by `GET /_emdash/api/multisite/audit` (`format=csv` for the download, up to 10,000 rows; narrow the dates for more). Sites without the Audit Log plugin have no entries.
- **Media list export.** Settings > Transfer has a new Media list section that downloads the site's media library as CSV, with each file's absolute public URL, beside the existing site package export. Served by `GET /_emdash/api/admin/media-export` and available to the site's Admins (`transfer:export`).
- **Upcoming scheduled publishing.** The dashboard lists the next scheduled entries when the site has any, for roles that can read drafts.

`GET /_emdash/api/multisite/orgs` now also returns `canMonitor`. Both multi-site routes need `sites:manage` on the deployment and answer on the shared admin host only. No migrations.
