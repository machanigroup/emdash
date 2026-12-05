---
"emdash": minor
---

Adds `POST /_emdash/api/multisite/orgs/{orgId}/access/import-roles`, which copies an organization's custom-role assignments into resource access grants so the Access tab shows them. A grant is written only when the custom role has every action it allows, so grants never allow more than the role did; what can't be carried over (media and settings access, and actions such as creating without editing) is listed in the response and stays with the custom role. Running it again writes only what is new, and every grant written is audited. Custom roles stay in force. The multi-site guide documents resource access.
