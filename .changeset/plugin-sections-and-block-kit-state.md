---
"@emdash-cms/blocks": minor
"@emdash-cms/admin": minor
"emdash": minor
---

Plugins can give their admin screens a section with several pages, and Block Kit pages can keep state in the URL, offer downloads, and show a timeline.

- **Sections.** When two or more of a plugin's admin pages share a `group`, each of them opens with links to the others above it, as well as forming one sidebar folder. Declare the pages in the order they should appear:

  ```jsonc
  "pages": [
  	{ "path": "/endpoints", "label": "Endpoints", "group": "Webhooks" },
  	{ "path": "/deliveries", "label": "Deliveries", "group": "Webhooks" },
  	{ "path": "/settings", "label": "Settings", "group": "Webhooks" },
  ]
  ```

- **URL query.** A Block Kit response can return `query` to replace the page's URL query without reloading, so filters can be shared and survive a reload. `page_load`, `block_action` and `form_submit` carry the current query in `query` when there is one, and a `plugin-page` link target accepts a `query`.
- **Downloads.** A response can return `download: { route, query }`; the admin requests that route of the plugin with `GET` and saves the file it returns, such as a CSV export from a `response: "raw"` route.
- **Paged tables and panels.** A `table` with `pagination` is drawn compact, one line per row, with a sticky header, a Columns menu, a density switch, a page-size selector (25, 50, 100) and first, previous, next and last page controls, at a fixed height; below 28rem it shows cards. A table's `filters` form and `actions` sit in its toolbar, and a `form` can take `layout: "inline"`. `row_action_id` makes rows open, and a response's `panel` shows their details in a side panel. The admin's new `PagedDataTable` and `DetailsPanel` components draw them, for admin screens too.
- **Timeline block.** `{ type: "timeline", items }` lists events grouped by day in the viewer's timezone and language, each with an avatar, a sentence, an optional badge and context line, field-by-field changes, and actions, with a **Show older** button for the next page.
- **Admin links.** A link target `{ kind: "admin", path }` opens one of EmDash's own screens, such as `/organizations/audit`. It is hidden from users who can't open the screen.
- **Secret setting families.** A settings schema key ending in `*`, such as `"endpointSecret:*"`, makes every setting key with that prefix an encrypted secret, for plugins that keep a secret per item. The generated settings form leaves families out.

All of these are additive; existing pages, responses and settings work as before.
