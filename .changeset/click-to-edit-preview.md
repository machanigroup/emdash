---
"emdash": minor
"@emdash-cms/admin": minor
---

Adds click-to-edit to the preview beside the content editor. With `clickToEdit: true` in the `emdash()` integration, preview renders (a valid `_preview` token only) emit the entries' `edit` annotations and include a small bridge script. In the editor's preview, clicking an annotated element focuses its field, opening its section, the section's **Advanced** row, or the settings panel as needed; focusing a field outlines it in the preview; typed text shows in the preview before it is saved; and sections marked with the new `editSection()` helper can be dragged (or moved with the arrow keys) to reorder them, which saves a draft. Clicking a link in the preview offers to open the linked page's entry. Public responses are unchanged.

Sites that read the database without the EmDash runtime can use the same contract from the new `emdash/preview-bridge` export: `previewRef()`, `previewSectionRef()` and `renderPreviewBridge()`.
