---
"emdash": minor
---

Adds `multiSite.resourceAccess` (off by default). When it is on, a member of a site's organization can be granted access to particular collections and entries through relationship tuples: viewer, editor, publisher or approver on a collection, folder or entry, inherited from the organization and the site. Tuples only add access: a content request, MCP content tool or co-editing save that the person's role doesn't allow runs at the built-in level the request needs (Contributor to view, Editor otherwise) when their tuples allow it on that entry or collection. With the option off, or no tuples stored, nothing changes.

People who leave an organization lose their tuples in it.
