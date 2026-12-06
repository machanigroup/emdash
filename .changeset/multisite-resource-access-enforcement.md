---
"emdash": minor
---

Adds `multiSite.resourceAccess` (off by default). When it is on, a member of a site's organization can be granted access to particular collections and entries through relationship tuples: viewer, editor, publisher or approver on a collection, folder or entry, inherited from the organization and the site. Tuples only add access: a content request, MCP content tool or co-editing save that the person's role doesn't allow runs at the built-in level the request needs (Contributor to view, Editor otherwise) when their tuples allow it on that entry or collection. A grant on an entry applies only when the request names the entry by its exact ID, not a slug, and the route that sets an entry's terms keeps the role check, since it changes every translation of the entry. With the option off, or no tuples stored, nothing changes.

People who leave an organization lose their tuples in it.
