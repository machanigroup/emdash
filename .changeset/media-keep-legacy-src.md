---
"emdash": patch
---

Fixes saving an image or file value that has an address but no media id, such as seeded content stored as `{ src, alt }`. Saving it no longer removes its `src`: a value marked local with no id, a file field, a block's file field and an image's dark variant now keep the address as external media, or resolve it to the library item when the local provider finds it. Media picked from the library saves as before.
