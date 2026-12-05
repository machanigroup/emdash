---
"@emdash-cms/plugin-types": minor
"@emdash-cms/plugin-cli": minor
"emdash": minor
---

Sandboxed plugin bundles can now declare `admin.portableTextBlocks`. Until now the manifest schema dropped them and `emdash-plugin bundle` warned that they would be ignored.

A plugin with blocks declares its company in `admin.company` (for example `"tresa"`), and every block type must be namespaced as `<company>.<block>` with that company (for example `tresa.vehicle_spec`). A bundled block is data only: that type, a label, optional icon, description, placeholder and category, and Block Kit form fields (`text_input`, `number_input`, `select`, `toggle`, `checkbox`, `date_input`, `combobox`, `radio`, `media_picker` and `repeater`). Any other property, including components, module specifiers and option routes, fails validation, as do duplicate block types, duplicate field ids, a missing company and a block outside the plugin's company. `emdash-plugin bundle` writes valid blocks into `manifest.json` and fails on invalid ones.

`@emdash-cms/plugin-types` exports the validators as `portableTextBlocksSchema`, `portableTextBlocksAdminSchema` and `checkPortableTextBlockCompany`.
