---
"@emdash-cms/blocks": minor
"@emdash-cms/admin": patch
"@emdash-cms/plugin-audit-log": patch
"@emdash-cms/plugin-webhook-notifier": patch
---

Adds `submit.style` to Block Kit `form` blocks: `"primary"` makes the submit button the page's main action. Stacked forms are now at most 42rem wide, so their fields share one column width on wide screens.

Fixes mixed-direction text in plugin tables: in the admin's paged tables each value keeps its own direction and is cut off at its own end, so an English title in an Arabic table keeps its first words. Audit History isolates people's names and entry titles inside its sentences, so an Arabic title no longer moves the quotes and numbers around it. The Webhooks settings form saves with a primary button.
