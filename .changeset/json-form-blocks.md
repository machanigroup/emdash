---
"@emdash-cms/admin": patch
---

The form for a `json` field with a declared shape now fits the editor column at any width. Long text, URLs and wide images wrap or shrink to the column instead of making the page scroll sideways.

Each object and list in the form is now a collapsible block. Items in a list are collapsible cards that show their first text value as a summary. When the field is first shown, only the first block with a value starts open. Nested objects with more than four fields, and lists with more than three items, start collapsed. A block opens by itself when the browser flags a control inside it on save.

A shape with more than 15 top-level fields shows only the fields this entry uses. The others are listed under "Other fields" for you to add, and a "Find a field" box finds a field by its label. Values, including keys the shape does not declare, are kept as before, and "Edit as JSON" still switches to the raw editor.
