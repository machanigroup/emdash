---
"@emdash-cms/admin": minor
"emdash": minor
---

The multi-site screens fit one screen and page their lists.

- **Organizations, People, Site health and the all-companies Audit history** are compact tables with one line per row, 50 rows a page (25, 50 or 100), a sticky header and toolbar, and first, previous, next and last page controls. Each row opens its details in a side panel: a person's organizations and site roles and **Sign out everywhere**, a site's full health checks, and a change with **Roll back** and a filter for that person's changes. Site health counts each site's problems in a **Status** column; Organization, Media and Scheduled can be shown from the **Columns** menu.
- **An organization's page** has **Sites**, **Members** and **Invitations** tabs, each with search and pages. A site's row opens **Edit site**.
- **Page, page size, search, filters, the open tab and the open row are in the URL**, so a list can be reloaded, bookmarked and shared where it was, and **Back** returns to the previous page.
- `GET /_emdash/api/multisite/orgs` takes optional `cursor`, `limit` (default 50, at most 100) and `search`, and then returns one page with `nextCursor`. Without them it returns every organization, as before.
- `PagedDataTable` takes `fill` to grow a paged table to the bottom of the screen, so a page with a table fits the screen at any height.
