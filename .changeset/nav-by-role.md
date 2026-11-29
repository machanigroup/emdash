---
"@emdash-cms/admin": patch
---

Fixes the admin sidebar, dashboard shortcuts, command palette and Settings page offering areas the signed-in person can't use. Each entry now follows the permission it needs from the person's role on the current site, so Editors, Authors and Contributors no longer see Users, Plugins, Import, Organizations or site-wide settings pages, and every role can open Settings for their own security and sidebar preferences. Opening Site health or Audit history directly without Deployment Admin access shows an "Access denied" page instead of a failed load.
