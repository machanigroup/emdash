---
"emdash": minor
"@emdash-cms/admin": minor
---

Editors no longer see or type JSON in a `json` field.

- A shape can declare a `map`: an object whose keys are data the editor chooses, such as a price per truck class (`{ "12T": 25, "18T": 32 }`). `values` is the shape every value matches, and `keyLabel` names the keys. Keys that can't be field names, like `"12T"` or `"1.5"`, now have a shape. Writes are checked against it, and `emdash types` generates `Record<string, …>`.

  ```json
  {
  	"key": "icePriceLakh",
  	"type": "map",
  	"keyLabel": "Truck class",
  	"values": { "type": "number", "min": 0 }
  }
  ```

- A value that doesn't match its shape, and a `json` field with no shape, are drawn as a form built from the value they hold, instead of a JSON box. Keys an entry holds that its shape doesn't declare are drawn the same way under a closed "Other values" block. Nothing in them is lost.
- "Edit as JSON" is shown only to admins, under an Advanced toggle below the field.
- The block picker also finds a block type by words in its description.
- With the site open beside the editor, the form keeps at least 20rem and the site gives way, so the form no longer shrinks to a letter per line on a 1280px screen. A table entry's key and value no longer overlap when they sit side by side.
- The preview beside the editor accepts `emdash:preview:select-section` (`{ key }`) and `emdash:preview:move-section` (`{ key, to }`) messages from the previewed page, sent with `window.parent.postMessage`. A click on a section can open that block in the editor, and a move goes through the same function the blocks field uses. Messages are read only from the preview frame's own origin.
