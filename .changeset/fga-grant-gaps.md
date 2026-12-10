---
"emdash": patch
---

Resource access (multi-site grants): a grant now covers only what it names.

- An edit grant on an entry no longer lets its holder change the entry's status. Saving with `status: "draft"` (unpublishing) or setting `publishedAt`, over REST or the MCP `content_update` tool, needs the publish grant or a role that already allows it.
- When a grant gave the access, a save or create that changes the links of a reference field on the child side of its relation (which adds or removes children of other entries) needs edit on each of those other entries too, through a role or a grant.
- A view grant only reads. Posting, editing or deleting comment threads and comments, joining the co-editing room, and saving recovery revisions now need an edit grant.
- Granting and revoking access check the organization permission before the sign-in's age or the token's scope, so only people who may change the organization's access leave those audit entries. A token without the `multisite:access` scope and unexpected errors are now audited as refused attempts.

People whose access comes from their role alone, with no grants, see no change.
