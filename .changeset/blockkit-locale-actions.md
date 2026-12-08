---
"@emdash-cms/blocks": patch
---

Fixes Block Kit `relative_time` table cells, which were always in English: they now read in the admin's language (for example Arabic), and `formatRelativeTime` takes an optional locale. A `link` element without an `appearance` in an `actions` row is now drawn as a ghost button, so it lines up with the buttons beside it; set `appearance: "inline"` to keep a text link.
