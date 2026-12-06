---
"emdash": minor
"@emdash-cms/admin": minor
---

Adds plugin block types to blocks fields. A plugin enabled on a site that declares namespaced Portable Text blocks (`<company>.<block>` in `admin.portableTextBlocks`) now provides block types that the site's blocks fields, such as a page layout, can allow. Before, a blocks field only accepted block types stored in the database, so a company's blocks could only be used inside rich text.

- A plugin block type has version 1, and its Block Kit fields become block fields that store the same values as in rich text. Writes are validated against them.
- `GET /_emdash/api/schema/block-types` lists plugin block types after the database's, with `source: "plugin"` and `pluginId`. The field settings and the content types page show them with a **Plugin** badge.
- `validation.allowedTypes` and `validation.retiredTypes` accept namespaced types. A field can only gain one while a plugin on the site declares it.
- When the plugin is disabled or removed, the field still loads without the type. Its stored blocks are kept unchanged when the entry is saved, and new blocks of that type are refused.

Plugin block types are never written to the database, and no migration is needed. The Blocks guide describes how Block Kit fields map to block fields.
