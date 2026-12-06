---
"@emdash-cms/admin": patch
---

Fixes an image selection being lost when an editor clicks an image in an entry while its co-editing room is still joining. The editor is read-only until the room is live, so the click used to do nothing. Now the click is kept, and once the room is live the image is selected in the room's editor with its toolbar ready. A click anywhere else while the room joins clears it.
