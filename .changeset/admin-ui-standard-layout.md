---
"@emdash-cms/admin": patch
"@emdash-cms/blocks": patch
"@emdash-cms/plugin-forms": patch
"@emdash-cms/plugin-webhook-notifier": patch
"@emdash-cms/plugin-audit-log": patch
---

Fits the multi-site, settings and plugin screens to every width without sideways scrolling, and styles plugin screens like the rest of the admin:

- Settings sections no longer stretch to their longest unbroken text, so General settings and the Organization page fit phones. Multi-site rows, Site health and the deployment Audit history lay out by their own width, with less important columns moving under each row's name.
- Block Kit tables list each row as a labeled card when narrower than 36rem, code blocks wrap long lines, and Block Kit page headers match EmDash's page titles.
- Plugin cards in the Plugins list wrap their details and actions on narrow screens.
- The Forms plugin uses EmDash's page header, Kumo colors and table layout, readable field type names, and no longer overlaps the form picker and status filter on Submissions.
- Webhook Notifier shows its payload preview as a code block instead of raw Markdown, and has a display name. The Audit Log dashboard widget is titled "Audit History" so it no longer repeats EmDash's "Recent Activity".
- The signed-in sessions list shows five sessions with the rest behind "Show more", and the backup restore section shows what to do before a file is chosen.
