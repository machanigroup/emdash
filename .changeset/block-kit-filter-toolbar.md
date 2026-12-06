---
"@emdash-cms/blocks": minor
"@emdash-cms/admin": minor
---

Block Kit filter toolbars line up and apply as you go:

- Inline forms lay their fields out in a grid: one row on a wide table (the first field, usually the search, widest), an even two-row grid on a tablet, and on a phone the first field beside the admin's Filter button, which opens the other fields and the actions in a sheet, with 36px controls (40px on phones) under labels on one line. A table's actions, such as Export, end the row.
- `auto_submit: true` sends the form as soon as a field changes (text after a short pause) and drops the submit button. `clearable: true` adds a Clear filters button while any field has a value.
- A new `date_range` element picks a range of days in one control, a Kumo calendar in a popover, in place of two native date inputs.
- A select option whose value is `""`, such as "Anyone", now reads as a chosen value instead of a dim placeholder.
- A `header` block can carry an `accessory` element beside its title, such as a link to a wider scope.
- Paged tables put row density and column choice in one labelled View menu beside the page size, in place of two unlabelled icon buttons.
