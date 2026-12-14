---
"emdash": minor
---

Adds `GET /_emdash/api/multisite/roles` on the multi-site admin host: the plain role names (Viewer, Contributor, Author, Editor, Site admin, Company admin, Group admin), what each allows, the EmDash role each one is, and where it can be set. It needs the `multisite:read` scope when called with a token. No permission changes: every name is exactly one existing EmDash role.
