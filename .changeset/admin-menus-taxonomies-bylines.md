---
"@emdash-cms/admin": patch
---

Tidies the headers of Menus, Taxonomies, Bylines and Import from WordPress, and the field rows of a content type:

- Menus are listed as full-width rows, so long menu names no longer wrap beside their actions. A long menu name in the menu editor is clamped to two lines, with the full name in its tooltip.
- A taxonomy's Add button is its one primary action. New taxonomy and Add to posts (for hierarchical taxonomies) are in the More actions menu, so the header fits one row on phones.
- New byline is the Bylines page's primary action, and Byline schema is in its More actions menu.
- On phones, Import from WordPress shows its progress as one line ("Step 1 of 3: Connect"), and the connect cards put their icon above the text so the fields use the card's full width.
- Each custom field in the content type editor has one actions menu with Edit and Delete in place of a bare pencil and a red trash icon. Delete still asks for confirmation.
