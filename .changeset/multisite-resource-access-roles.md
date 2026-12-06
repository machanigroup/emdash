---
"emdash": minor
---

Adds `GET /_emdash/api/multisite/orgs/{orgId}/access/import-roles`, which reports what an organization's custom-role assignments would map to as resource access relations (`mappings`) and what no relation covers exactly (`gaps`), such as media and settings access, editing without creating and publishing without deleting. It writes nothing: grants copied from a role would outlive changes to the role, so custom roles stay in force and stay the only source of that access. The access model gains `creator` and `deleter` relations, so create-only and delete-only access map exactly. The multi-site guide documents resource access.
