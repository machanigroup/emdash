---
"@emdash-cms/admin": minor
"@emdash-cms/plugin-audit-log": minor
---

The dashboard always fits the screen, and Audit History reads well on phones.

- **Dashboard.** The widgets sit in balanced columns: one on phones, two from 28rem of width and three from 56rem. From 28rem the dashboard takes exactly the height under the greeting, so neither the window nor the page scrolls; summaries keep their size, lists share the rest, and a widget whose content is longer scrolls inside itself. On phones the dashboard is the one region that scrolls, and each widget stops at 20rem. The greeting, quick actions and the This site / All companies switch share one row on wide screens.
- **Audit history (multi-site).** Each change is said in words, such as "Priya published “Old news”", with the site and time beside it. On phones the changes are cards, the filters open in a sheet behind a **Filter** button, the page controls are only previous and next, and a change opens full screen. On wider screens the paged table keeps aligned columns under a fixed header; Who, Action and Collection can be shown from the Columns menu.
- **Audit Log plugin.** Its Audit History page is a paged table (25, 50 or 100 changes a page, with first, previous and next) that fills the screen, says each change in words, and opens a change's details, with **View version** and **Roll back**, in a side panel. The page and the open change are kept in the URL. The dashboard widget lists recent changes as a timeline.
- `PagedDataTable` takes a `card` renderer for its phone cards, and its page controls shrink to previous and next below 28rem. `ToolbarFilters` opens its filters in a sheet below 48rem and can offer **Clear filters**. A paged Block Kit table now fills the screen.

On tablets (768 to 1023 px wide) the sidebar starts as an icon rail, so the dashboard gets two full-width columns. Desktops are unchanged, and a sidebar the user opens or closes stays that way.
