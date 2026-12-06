---
"@emdash-cms/admin": patch
---

Fixes how the dashboard's Team activity cuts off titles in another script. An entry's title is isolated from the sentence around it and cut off on its own, at its own end, so an Arabic title in an English sentence (or an English title in Arabic) keeps its first words; the full sentence stays in the row's tooltip.
